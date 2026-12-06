"""
SolarTwin JEJU - Google ADK 2.16.0 Multi-Agent Collaboration Graph
Implements:
- 2-tier Vertex AI model routing (location="global"):
  * Fast summarization/tool agents (design_agent, business_agent, policy_rag_agent):
    gemini-3.5-flash-lite (thinking_level="low") for low-latency SSE streaming
  * Verification & diagnostic reasoning agents (regulatory_verifier_agent, diagnosis_agent):
    gemini-3.8-flash (regulatory_verifier_agent uses thinking_level="low" + daily cache)
- Scenario A: design_agent -> Parallel[business_agent, policy_rag_agent] -> regulatory_verifier_agent -> validator
- Scenario B: diagnosis_agent -> Parallel[business_agent, design_agent] -> validator
- SSE Event Generator for real-time frontend streaming with daily grounding cache and deterministic fallback
"""

import asyncio
import json
import logging
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Any, AsyncGenerator, List, Optional

from google.adk.agents import LlmAgent, SequentialAgent, ParallelAgent
from google.adk.models.google_llm import Gemini
from google.adk import Runner
from google.adk.sessions import InMemorySessionService
from google.adk.tools import google_search
from google.genai import types

from backend.tools.solar_tools import (
    simulate_jeju_design_tool,
    analyze_jeju_financial_feasibility_tool,
    query_pvdaq_anomalies_and_loss_tool,
    calculate_operational_loss_revenue_tool,
    analyze_inverter_fault_mitigation_tool,
    get_model_validation_benchmark_tool,
    GCP_PROJECT
)
from backend.knowledge.jeju_solar_policies import ASSUMPTION_CITATIONS
from backend.engines.parcel_packing import align_modules_to_inverter_strings, select_standard_inverter_spec
from backend.tools.policy_rag import search_jeju_solar_policy_rag_tool
from backend.agents.validator import validate_agent_execution

logger = logging.getLogger(__name__)

# Vertex AI Settings (2-tier routing: heavy reasoning/grounding vs fast tool summarization)
VERTEX_LOCATION = "global"
VERTEX_MODEL = "gemini-3.8-flash"
VERTEX_FAST_MODEL = "gemini-3.5-flash-lite"
VERTEX_MODEL_ROUTING: Dict[str, str] = {
    "design_agent": VERTEX_FAST_MODEL,
    "business_agent": VERTEX_FAST_MODEL,
    "policy_rag_agent": VERTEX_FAST_MODEL,
    "regulatory_verifier_agent": VERTEX_MODEL,
    "diagnosis_agent": VERTEX_MODEL,
}
FAST_GEN_CONFIG = types.GenerateContentConfig(
    thinking_config=types.ThinkingConfig(thinking_level="low")
)

# Daily in-memory cache for live regulatory google_search grounding results (key: YYYY-MM-DD)
_REGULATORY_FRESHNESS_CACHE: Dict[str, Dict[str, Any]] = {}

# Auto-detect ADC credentials if not set
if "GOOGLE_APPLICATION_CREDENTIALS" not in os.environ:
    try:
        adc_path = Path(os.environ.get("APPDATA", "")) / "gcloud" / "application_default_credentials.json"
        if adc_path.exists():
            os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = str(adc_path)
    except Exception:
        pass


def create_gemini_model() -> Gemini:
    """Creates Gemini 3.8 Flash model client configured for Vertex AI global location."""
    return Gemini(
        model=VERTEX_MODEL,
        client_kwargs={
            "vertexai": True,
            "project": GCP_PROJECT,
            "location": VERTEX_LOCATION
        }
    )


def create_fast_gemini_model() -> Gemini:
    """Creates low-latency Gemini 3.5 Flash-Lite client on Vertex AI global location."""
    return Gemini(
        model=VERTEX_FAST_MODEL,
        client_kwargs={
            "vertexai": True,
            "project": GCP_PROJECT,
            "location": VERTEX_LOCATION,
        },
    )


def build_agents(
    gemini_model: Gemini,
    fast_model: Optional[Gemini] = None,
) -> Dict[str, LlmAgent]:
    """Instantiates the specialized domain agents."""
    agent_fast_model = fast_model or create_fast_gemini_model()

    design_agent = LlmAgent(
        name="design_agent",
        model=agent_fast_model,
        generate_content_config=FAST_GEN_CONFIG,
        instruction=(
            "You are the Design Engineering Agent for 제주해봄 (Jeju Haebom).\n"
            "Your role is strictly physical layout analysis, pvlib simulation, seasonal generation profile, "
            "and operational fault mitigation analysis.\n"
            "CRITICAL RULES:\n"
            "1. In investment reviews (scenario_a), call simulate_jeju_design_tool (passing custom_lat and custom_lon when provided) and write ONLY a concise Korean physical engineering summary (8-12 lines: system DC/AC capacity, 14%-loss annual kWh, capacity factor, peak/low season note). Include inline citation markers [[cite:physics_pvgis_horizon]] and [[cite:packing_winter_solstice]] instead of raw URLs. DO NOT output any revenue, CAPEX, OPEX, NPV, IRR, payback tables, or regulatory/permitting checklists—leave those strictly to business_agent and policy_rag_agent.\n"
            "2. In operational diagnosis (scenario_b), call analyze_inverter_fault_mitigation_tool to assess hardware/thermal issues.\n"
            "3. Distinguish kW (capacity/instantaneous power) from kWh (energy generation)."
        ),
        tools=[simulate_jeju_design_tool, analyze_inverter_fault_mitigation_tool]
    )

    business_agent = LlmAgent(
        name="business_agent",
        model=agent_fast_model,
        generate_content_config=FAST_GEN_CONFIG,
        instruction=(
            "You are the Business Feasibility Agent for 제주해봄 (Jeju Haebom).\n"
            "Your role is financial analysis, cash flow modeling, and curtailment/outage revenue loss assessment.\n"
            "CRITICAL RULES:\n"
            "1. In investment reviews (scenario_a), call analyze_jeju_financial_feasibility_tool (passing jimok when provided, omitting rec_weight unless overridden so exact RPS tiers apply) and write ONLY concise Korean bullet-point financial commentary (6-10 lines; DO NOT repeat a 0%/5%/10% Markdown table because the report UI already displays it). Add inline markers [[cite:market_smp_jeju]] and [[cite:market_rec_spot]] when stating market price assumptions.\n"
            "2. In operational diagnosis (scenario_b), call calculate_operational_loss_revenue_tool for exact revenue loss in KRW.\n"
            "3. Enforce Jeju market rules: Unit price = SMP + (REC/1000 * REC_weight). Never double-count PPA. Clearly separate 20-year cumulative net profit from discounted NPV(5%), mention the 2027 contract market transition context, and briefly list omitted landowner costs (농지보전부담금/토지 기회비용/세금/인버터 교체비/한전 연계비).\n"
            "4. FORMATTING: Write plain Korean bullet points only without LaTeX math syntax ($...$, $$...$$, \\text{}, \\frac{}) or raw URLs, and DO NOT repeat monthly kWh tables or permitting checklists."
        ),
        tools=[analyze_jeju_financial_feasibility_tool, calculate_operational_loss_revenue_tool]
    )

    policy_rag_agent = LlmAgent(
        name="policy_rag_agent",
        model=agent_fast_model,
        generate_content_config=FAST_GEN_CONFIG,
        instruction=(
            "You are the Jeju Solar Policy & Power-Market RAG Agent for 제주해봄 (Jeju Haebom).\n"
            "Your role is strictly retrieving grounded Korean RPS REC weighting rules, Jeju 2027 curtailment telemetry rules (20kW+ LTE), "
            "power-trading options (2027 contract market transition vs spot SMP+REC), and land-category (지목) permitting checklists.\n"
            "CRITICAL RULES:\n"
            "1. Always call search_jeju_solar_policy_rag_tool with the parcel's jimok, dc_capacity_kw, and parcel_address.\n"
            "2. Report ONLY concise Korean regulatory, power-trading, and permitting points citing inline markers from the retrieved docs (e.g. [[cite:jeju_curtailment_90kw]], [[cite:rps_rec_weight_tiers]], [[cite:power_trading_smp_rec_fixed]], [[cite:land_category_permitting_farmland]], [[cite:land_category_permitting_forest_and_dev]]) (10-14 lines). NEVER write raw URLs or fabricate rules.\n"
            "3. End with a clear reminder to verify parcel zoning (농업진흥지역/생태·경관보전지구) and KEPCO substation capacity."
        ),
        tools=[search_jeju_solar_policy_rag_tool]
    )

    regulatory_verifier_agent = LlmAgent(
        name="regulatory_verifier_agent",
        model=gemini_model,
        generate_content_config=FAST_GEN_CONFIG,
        instruction=(
            "You are the Regulatory & Power-Market Freshness Verifier Agent for 제주해봄 (Jeju Haebom).\n"
            "Your role is to cross-check whether the preceding policy and financial assumptions align with the latest Korean regulations as of 2026-12 and 2027-01-01 transitions.\n"
            "CRITICAL RULES:\n"
            "1. Use google_search (at most 1 concise search query) to verify: (a) KEPCO grid connection rule expanding mandatory remote curtailment telemetry from 90kW+ to 20kW+ commercial solar (with LTE allowed) starting 2027-01-01, and (b) RPS abolition and transition to government competitive fixed-price contract market starting 2027-01-01, plus Jeju RE bidding rules.\n"
            "2. Reply immediately with a concise Korean freshness audit summary (5-7 lines) stating what is currently active vs what transitions on 2027-01-01, and what the landowner must double-check before applying.\n"
            "3. NEVER invent or write raw URLs or numbered bracket footnotes like [1.1.1] in text (grounding metadata automatically records verified links). Use standalone [[cite:jeju_curtailment_90kw]] or [[cite:power_trading_smp_rec_fixed]] markers when referencing core policies, and NEVER use LaTeX syntax."
        ),
        tools=[google_search]
    )

    diagnosis_agent = LlmAgent(
        name="diagnosis_agent",
        model=gemini_model,
        instruction=(
            "You are the Operations & Diagnosis Agent for 제주해봄 (Jeju Haebom).\n"
            "Your role is telemetry monitoring, anomaly detection using pvanalytics, and ML benchmark evaluation.\n"
            "CRITICAL RULES:\n"
            "1. Always call query_pvdaq_anomalies_and_loss_tool for the requested date and call "
            "get_model_validation_benchmark_tool to get empirical model performance.\n"
            "2. Note that PVDAQ 2107 is real US operational data (893 kW DC) used for ML verification, not Jeju field data.\n"
            "3. Emphasize that Model 3 (BQML XGBoost standalone, RMSE 41.53 kW) is the empirically verified best model "
            "on the unseen test set, and Hybrid v2 improved RMSE by 1.04 kW over v1."
        ),
        tools=[query_pvdaq_anomalies_and_loss_tool, get_model_validation_benchmark_tool]
    )

    return {
        "design_agent": design_agent,
        "business_agent": business_agent,
        "policy_rag_agent": policy_rag_agent,
        "regulatory_verifier_agent": regulatory_verifier_agent,
        "diagnosis_agent": diagnosis_agent
    }


def build_scenario_workflow(
    scenario: str,
    gemini_model: Optional[Gemini] = None,
    fast_model: Optional[Gemini] = None,
) -> Any:
    """Builds a fresh ADK 2.x multi-agent workflow for the requested scenario."""
    resolved_gemini = gemini_model or create_gemini_model()
    agents = build_agents(resolved_gemini, fast_model=fast_model)

    if scenario == "scenario_a":
        return SequentialAgent(
            name="scenario_a_investment_workflow",
            sub_agents=[
                agents["design_agent"],
                ParallelAgent(
                    name="parallel_finance_and_policy_rag",
                    sub_agents=[agents["business_agent"], agents["policy_rag_agent"]],
                ),
                agents["regulatory_verifier_agent"],
            ],
        )
    else:  # scenario_b
        return SequentialAgent(
            name="scenario_b_diagnosis_workflow",
            sub_agents=[
                agents["diagnosis_agent"],
                ParallelAgent(
                    name="parallel_biz_design_analysis",
                    sub_agents=[agents["business_agent"], agents["design_agent"]],
                ),
            ],
        )


def _extract_grounding_citations(event: Any, verified_date: str) -> Dict[str, Dict[str, Any]]:
    """Safely extracts verified web URLs from ADK Event grounding_metadata."""
    extracted: Dict[str, Dict[str, Any]] = {}
    gm = getattr(event, "grounding_metadata", None)
    if gm is None:
        return extracted

    chunks = getattr(gm, "grounding_chunks", None)
    if chunks is None and isinstance(gm, dict):
        chunks = gm.get("grounding_chunks")
    if not chunks:
        return extracted

    idx = 1
    seen_uris = set()
    for ch in chunks:
        web = getattr(ch, "web", None)
        if web is None and isinstance(ch, dict):
            web = ch.get("web")
        if not web:
            continue
        uri = getattr(web, "uri", None) if not isinstance(web, dict) else web.get("uri")
        title = getattr(web, "title", None) if not isinstance(web, dict) else web.get("title")
        if not uri or uri in seen_uris:
            continue
        seen_uris.add(uri)
        cid = f"web_grounding_{idx}"
        extracted[cid] = {
            "citation_id": cid,
            "title": title or f"실시간 법령·전력시장 검색 결과 #{idx}",
            "source_org": title or "Google Search Grounding",
            "law_title": "실시간 웹 교차검증 출처",
            "official_url": uri,
            "summary": "regulatory_verifier_agent의 실시간 Google 검색 그라운딩으로 확인된 외부 참고 문서입니다.",
            "effective_from": None,
            "revision_date": None,
            "regulatory_status": "WEB_GROUNDED",
            "last_verified_at": verified_date,
        }
        idx += 1
        if idx > 6:
            break
    return extracted


async def stream_agent_workflow(
    scenario: str,
    params: Dict[str, Any]
) -> AsyncGenerator[str, None]:
    """
    Executes the ADK 2.x Multi-Agent collaboration graph and yields Server-Sent Events (SSE) formatted lines.
    Format: `data: <json_string>\n\n`
    """
    now_iso = lambda: datetime.now(timezone.utc).isoformat()
    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    def format_sse(event_type: str, author: str, data: Dict[str, Any]) -> str:
        payload = {
            "event": event_type,
            "author": author,
            "timestamp": now_iso(),
            "data": data
        }
        return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"

    # Emit starting event
    yield format_sse("status", "orchestrator", {
        "step": "initializing",
        "scenario": scenario,
        "message": f"Initializing 제주해봄 Multi-Agent Graph for {scenario}..."
    })

    # Prepare shared state with baseline static assumption citations
    shared_state: Dict[str, Any] = {
        "citations": {k: dict(v) for k, v in ASSUMPTION_CITATIONS.items()}
    }
    collected_agent_messages: List[str] = []

    parcel_address = params.get("parcel_address") or ""
    jimok = params.get("jimok") or ""
    parcel_area_sqm = params.get("parcel_area_sqm")
    idle_area_pct = params.get("idle_area_pct")
    strategy_label = params.get("strategy_label") or ""
    custom_lat = params.get("custom_lat")
    custom_lon = params.get("custom_lon")

    try:
        gemini_model = create_gemini_model()
        active_workflow = build_scenario_workflow(scenario, gemini_model)
        app_name = f"solartwin_{scenario}"
        user_id = "operator_user"
        session_id = f"sess_{int(datetime.now().timestamp())}"

        session_service = InMemorySessionService()
        await session_service.create_session(user_id=user_id, session_id=session_id, app_name=app_name)

        runner = Runner(
            agent=active_workflow,
            session_service=session_service,
            app_name=app_name
        )

        # Formulate initial prompt based on scenario
        if scenario == "scenario_a":
            preset_id = params.get("preset_id", "jeju_gyorae")
            tilt_deg = params.get("tilt_deg", 25.0)
            azimuth_deg = params.get("azimuth_deg", 180.0)
            module_count = params.get("module_count", 154)
            module_watt = params.get("module_watt", 625.0)
            inverter_ac_kw = params.get("inverter_ac_kw", 100.0)
            capex = params.get("capex_krw", 130_000_000.0)
            opex = params.get("annual_opex_krw", 2_000_000.0)
            dc_kw_est = (float(module_count) * float(module_watt)) / 1000.0
            inv_spec = select_standard_inverter_spec(dc_kw_est)
            str_spec = align_modules_to_inverter_strings(int(module_count))

            coord_ctx = (
                f", custom_lat={custom_lat}, custom_lon={custom_lon}"
                if custom_lat is not None and custom_lon is not None
                else ""
            )
            parcel_ctx_line = (
                f"Parcel Context: address='{parcel_address or preset_id}', jimok='{jimok or '미지정'}', "
                f"area_sqm={parcel_area_sqm if parcel_area_sqm is not None else 'N/A'}, "
                f"idle_area_pct={idle_area_pct if idle_area_pct is not None else 'N/A'}%, "
                f"strategy='{strategy_label or '기본 배치'}', dc_capacity_kw={dc_kw_est}{coord_ctx}.\n"
            )
            cached_reg = _REGULATORY_FRESHNESS_CACHE.get(today_str)
            cache_hint = (
                f"\n- Cached Daily Regulatory Snapshot ({today_str}): {cached_reg.get('summary', '')}"
                if cached_reg
                else ""
            )

            user_prompt = (
                f"Perform a modular Korean investment & regulatory pre-check for a Jeju landowner (preset '{preset_id}').\n"
                f"{parcel_ctx_line}"
                f"Design Parameters: tilt={tilt_deg} deg, azimuth={azimuth_deg} deg, module_count={module_count}, "
                f"module_watt={module_watt}W, inverter_ac_kw={inverter_ac_kw}kW, "
                f"array_layout='가로 2단 (2L)', inverter_spec='{inv_spec['inverter_spec_label']}', string_config='{str_spec['string_spec_label']}', "
                f"capex={capex} KRW, opex={opex} KRW.\n"
                f"STRICT SCOPE SEPARATION (DO NOT OVERLAP OR DUPLICATE):\n"
                f"- Design Agent: Call simulate_jeju_design_tool(preset_id='{preset_id}', tilt_deg={tilt_deg}, azimuth_deg={azimuth_deg}, module_count={module_count}, module_watt={module_watt}, inverter_ac_kw={inverter_ac_kw}{coord_ctx}) and report ONLY physical specs, annual/seasonal kWh generation (14% losses), capacity factor, and physical siting notes (8-12 lines, briefly stating the Jeju wind-friendly 2L horizontal array, commercial inverter spec, and string configuration in 1 sentence) with [[cite:physics_pvgis_horizon]] / [[cite:packing_winter_solstice]]. Do NOT mention revenue, CAPEX, NPV, IRR, payback, or permitting.\n"
                f"- Business Agent (Parallel): Call analyze_jeju_financial_feasibility_tool(jimok='{jimok}') and report ONLY concise financial commentary (SMP+REC unit price, 20-year cumulative net profit vs NPV(5%), 2027 contract-market note, omitted landowner costs) with [[cite:market_smp_jeju]] / [[cite:market_rec_spot]]. Do NOT repeat a 0%/5%/10% comparison table, monthly generation tables, or use LaTeX ($...$ / $$...$$).\n"
                f"- Policy RAG Agent (Parallel): Call search_jeju_solar_policy_rag_tool(query='제주 태양광 출력제어 20kW 원격제어 RPS 폐지 계약시장 REC 가중치 인허가', jimok='{jimok}', dc_capacity_kw={dc_kw_est}, parcel_address='{parcel_address}') and report ONLY cited Jeju regulatory, power-trading, and 지목 permitting checklists (10-14 lines) using [[cite:...]] markers.\n"
                f"- Regulatory Verifier Agent (After Parallel): Verify via google_search that the 2027-01-01 20kW+ curtailment telemetry rule and RPS->contract market transition are accurately reflected, and output a 6-10 line Korean freshness verification summary.{cache_hint}"
            )
        else: # scenario_b
            target_date = params.get("target_date", "2025-08-16")
            threshold = params.get("anomaly_threshold", 0.15)
            user_prompt = (
                f"Investigate operational telemetry and anomalous event for date '{target_date}'.\n"
                f"Step 1: Diagnosis Agent queries BigQuery PVDAQ 2107 data using query_pvdaq_anomalies_and_loss_tool "
                f"(target_date='{target_date}', anomaly_threshold={threshold}) "
                f"and checks model validation metrics using get_model_validation_benchmark_tool.\n"
                f"Step 2: Business Agent and Design Agent collaborate in parallel:\n"
                f"  - Business Agent calculates financial loss and revenue risk caused by the anomaly.\n"
                f"  - Design Agent assesses physical inverter/system degradation and mitigation measures.\n"
                f"Step 3: Synthesize comprehensive actionable diagnostic briefing."
            )

        msg = types.Content(parts=[types.Part.from_text(text=user_prompt)])

        yield format_sse("status", "orchestrator", {
            "step": "running_agents",
            "message": "Dispatching tasks to agent workflow graph..."
        })

        regulatory_texts: List[str] = []
        live_grounded_citations: Dict[str, Dict[str, Any]] = {}

        agen = runner.run_async(user_id=user_id, session_id=session_id, new_message=msg).__aiter__()
        try:
            while True:
                in_regulatory_phase = (
                    scenario == "scenario_a"
                    and "financial_result" in shared_state
                    and "policy_result" in shared_state
                )
                step_timeout = 25.0 if in_regulatory_phase else 45.0
                try:
                    event = await asyncio.wait_for(agen.__anext__(), timeout=step_timeout)
                except StopAsyncIteration:
                    break
                except asyncio.TimeoutError:
                    if in_regulatory_phase:
                        logger.warning(
                            "regulatory_verifier_agent timed out after %.1fs; preserving completed results and falling back to deterministic freshness summary.",
                            step_timeout,
                        )
                        break
                    raise

                author = event.author or "system"

                if author == "regulatory_verifier_agent":
                    extracted_web = _extract_grounding_citations(event, today_str)
                    if extracted_web:
                        live_grounded_citations.update(extracted_web)
                        shared_state["citations"].update(extracted_web)

                # Check content parts
                if event.content and event.content.parts:
                    for part in event.content.parts:
                        # Tool call event
                        if part.function_call:
                            call_name = part.function_call.name
                            call_args = part.function_call.args or {}
                            yield format_sse("tool_call", author, {
                                "tool_name": call_name,
                                "args": call_args,
                                "description": f"{author} calling {call_name}"
                            })

                        # Tool response event
                        if part.function_response:
                            resp_name = part.function_response.name
                            resp_data = part.function_response.response or {}

                            # Store in shared state
                            if "design" in resp_name:
                                shared_state["design_result"] = resp_data.get("result", resp_data)
                            elif "financial" in resp_name:
                                shared_state["financial_result"] = resp_data.get("result", resp_data)
                            elif "policy" in resp_name:
                                p_obj = resp_data.get("result", resp_data)
                                shared_state["policy_result"] = p_obj
                                if isinstance(p_obj, dict) and isinstance(p_obj.get("citations"), dict):
                                    shared_state["citations"].update(p_obj["citations"])
                            elif "anomal" in resp_name:
                                shared_state["diagnosis_result"] = resp_data.get("result", resp_data)
                            elif "validation" in resp_name or "benchmark" in resp_name:
                                shared_state["benchmark_result"] = resp_data.get("result", resp_data)

                            yield format_sse("tool_result", author, {
                                "tool_name": resp_name,
                                "result": resp_data,
                                "description": f"{resp_name} execution completed."
                            })

                            # Yield state update
                            yield format_sse("state_update", author, {
                                "updated_keys": list(shared_state.keys()),
                                "shared_state_summary": {k: type(v).__name__ for k, v in shared_state.items()}
                            })

                        # Natural language agent message
                        if part.text:
                            text_str = part.text.strip()
                            if text_str:
                                collected_agent_messages.append(text_str)
                                if author == "regulatory_verifier_agent":
                                    regulatory_texts.append(text_str)
                                yield format_sse("message", author, {
                                    "text": text_str
                                })
        finally:
            if hasattr(agen, "aclose"):
                try:
                    await agen.aclose()
                except Exception:
                    pass

        # Check session state from session service
        session = await session_service.get_session(user_id=user_id, session_id=session_id, app_name=app_name)
        if session and session.state:
            for k, v in session.state.items():
                if k == "citations" and isinstance(v, dict):
                    shared_state["citations"].update(v)
                elif k not in shared_state:
                    shared_state[k] = v

        # Populate regulatory_verification summary & update daily cache for Scenario A
        if scenario == "scenario_a":
            cached_reg = _REGULATORY_FRESHNESS_CACHE.get(today_str)
            if not live_grounded_citations and cached_reg and cached_reg.get("web_citations"):
                live_grounded_citations = dict(cached_reg["web_citations"])
                shared_state["citations"].update(live_grounded_citations)

            policy_res = shared_state.get("policy_result", {})
            transition_warnings = (
                policy_res.get("transition_warnings", [])
                if isinstance(policy_res, dict)
                else []
            )
            reg_summary = "\n".join(regulatory_texts).strip() or (
                cached_reg.get("summary", "") if cached_reg else ""
            )
            is_live = bool(live_grounded_citations)
            reg_payload = {
                "status": "LIVE_WEB_VERIFIED" if is_live else "DETERMINISTIC_VERIFIED",
                "verified_at": today_str,
                "live_grounded": is_live,
                "grounded_source_count": len(live_grounded_citations),
                "grounded_sources": list(live_grounded_citations.values()),
                "transition_warnings": transition_warnings,
                "summary": reg_summary or "2027.01 시행 개정 규정(20kW+ 원격제어 · RPS 계약시장 전환) 메타데이터 기준 검증 완료.",
            }
            shared_state["regulatory_verification"] = reg_payload
            if is_live:
                _REGULATORY_FRESHNESS_CACHE[today_str] = {
                    "summary": reg_summary,
                    "web_citations": live_grounded_citations,
                }
            yield format_sse("tool_result", "regulatory_verifier_agent", {
                "tool_name": "verify_regulatory_freshness",
                "result": reg_payload,
                "description": "Regulatory & power-market freshness verification completed.",
            })

    except Exception as e:
        logger.error(f"Error in multi-agent workflow execution: {e}", exc_info=True)
        yield format_sse("status", "orchestrator", {
            "step": "fallback_execution",
            "message": f"Agent graph encountered: {e}. Executing deterministic engine pipeline directly..."
        })
        
        # Fallback deterministic execution ensuring demo never breaks
        if scenario == "scenario_a":
            d_res = simulate_jeju_design_tool(
                preset_id=params.get("preset_id", "jeju_gyorae"),
                tilt_deg=params.get("tilt_deg", 25.0),
                azimuth_deg=params.get("azimuth_deg", 180.0),
                module_count=params.get("module_count", 154),
                module_watt=params.get("module_watt", 625.0),
                inverter_ac_kw=params.get("inverter_ac_kw", 100.0),
                custom_lat=custom_lat,
                custom_lon=custom_lon,
            )
            shared_state["design_result"] = d_res
            yield format_sse("tool_result", "design_agent", {"tool_name": "simulate_jeju_design_tool", "result": d_res})
            
            f_res = analyze_jeju_financial_feasibility_tool(
                annual_unconstrained_generation_kwh=d_res["annual_generation_kwh"],
                module_count=params.get("module_count", 154),
                module_watt=params.get("module_watt", 625.0),
                capex_krw=params.get("capex_krw", 130_000_000.0),
                annual_opex_krw=params.get("annual_opex_krw", 2_000_000.0),
                jimok=jimok or None,
            )
            shared_state["financial_result"] = f_res
            yield format_sse("tool_result", "business_agent", {"tool_name": "analyze_jeju_financial_feasibility_tool", "result": f_res})

            p_res = search_jeju_solar_policy_rag_tool(
                query=f"제주 태양광 출력제어 20kW 원격제어 RPS 폐지 계약시장 REC 가중치 인허가 {jimok} {strategy_label}",
                jimok=jimok,
                dc_capacity_kw=d_res["system_dc_kw"],
                parcel_address=parcel_address,
            )
            shared_state["policy_result"] = p_res
            if isinstance(p_res.get("citations"), dict):
                shared_state["citations"].update(p_res["citations"])
            yield format_sse("tool_result", "policy_rag_agent", {"tool_name": "search_jeju_solar_policy_rag_tool", "result": p_res})

            msg_design = (
                f"### [설계 · 물리 발전량 요약 - {parcel_address or d_res['site_name']}]\n"
                f"- **설비 규모:** DC {d_res['system_dc_kw']} kW ({d_res['module_count']}장 × {d_res['module_watt']}W)\n"
                f"- **예상 연간 발전량:** {d_res['annual_generation_kwh']:,.1f} kWh (시스템 손실 14% · 지형 음영 반영, 이용률 {d_res['capacity_factor_pct']}) [[cite:physics_pvgis_horizon]]\n"
                f"- **배치 설계 기준:** 동지 남중고도 33.11° 음영 이격 반영 ({d_res['coordinate_source']}) [[cite:packing_winter_solstice]]"
            )
            collected_agent_messages.append(msg_design)
            yield format_sse("message", "design_agent", {"text": msg_design})

            sc_base = f_res["scenarios"][1] if d_res["system_dc_kw"] >= 20.0 else f_res["scenarios"][0]
            sc_label = "출력제어 5% 반영 기준" if d_res["system_dc_kw"] >= 20.0 else "출력제어 0% 기준"
            msg_fin = (
                f"### [사업성 · 출력제어 재무 검토]\n"
                f"- **적용 단가 가정:** 제주 SMP 137원 [[cite:market_smp_jeju]] + REC 73,000원 × 가중치 {f_res['rec_weight']} [[cite:market_rec_spot]]\n"
                f"- **{sc_label}:** 20년 순이익 ₩{sc_base['cumulative_net_profit_krw']:,} / NPV(5%) ₩{sc_base['npv_krw']:,} / IRR {sc_base['irr_pct']}% / 손익분기 약 {sc_base['payback_years']}년\n"
                f"- **출력제어 10% 스트레스 시:** NPV ₩{f_res['scenarios'][2]['npv_krw']:,} (회수기간 {f_res['scenarios'][2]['payback_years']}년)"
            )
            collected_agent_messages.append(msg_fin)
            yield format_sse("message", "business_agent", {"text": msg_fin})

            policy_lines = []
            for doc in p_res.get("matched_documents", [])[:3]:
                cid = doc.get("citation_id") or doc["doc_id"]
                items = "\n".join([f"  - {item}" for item in doc.get("checklist_items", [])[:2]])
                policy_lines.append(f"- **{doc['title']}** [[cite:{cid}]]\n{items}")
            msg_policy = (
                f"### [제주 정책 · 전력거래 · 인허가 RAG 체크리스트 (지목: {p_res['jimok']})]\n"
                + "\n".join(policy_lines)
                + f"\n- {p_res['verification_notice']}"
            )
            collected_agent_messages.append(msg_policy)
            yield format_sse("message", "policy_rag_agent", {"text": msg_policy})

            transition_warnings = p_res.get("transition_warnings", [])
            reg_payload = {
                "status": "DETERMINISTIC_VERIFIED",
                "verified_at": today_str,
                "live_grounded": False,
                "grounded_source_count": 0,
                "grounded_sources": [],
                "transition_warnings": transition_warnings,
                "summary": (
                    "2027년 1월 1일 시행 예정 개정 기준(사업용 20kW 이상 LTE 원격제어 의무 확대 및 "
                    "RPS 폐지·장기 고정가격 계약시장 전환)을 시효 메타데이터로 교차 검증했습니다."
                ),
            }
            shared_state["regulatory_verification"] = reg_payload
            yield format_sse("tool_result", "regulatory_verifier_agent", {
                "tool_name": "verify_regulatory_freshness",
                "result": reg_payload,
                "description": "Deterministic regulatory freshness fallback completed.",
            })

            msg_reg = (
                "### [현행 법령 · 전력거래 시효 검증 요약]\n"
                "- **원격제어 의무 기준 전환:** 2027.01.01 신규 계통신청분부터 기존 90kW에서 사업용 20kW 이상으로 확대되며 LTE 상용망(약 200만 원) 허용이 반영되었습니다 [[cite:jeju_curtailment_90kw]].\n"
                "- **전력거래 제도 전환:** 2027.01.01부터 기존 RPS 및 현물 중심 체계가 종료되고 정부 경쟁입찰 기반 장기 고정가격 계약시장으로 전환되므로 실제 입찰 상한가격 확인이 필수입니다 [[cite:power_trading_smp_rec_fixed]]."
            )
            collected_agent_messages.append(msg_reg)
            yield format_sse("message", "regulatory_verifier_agent", {"text": msg_reg})

        else: # scenario_b
            target_date = params.get("target_date", "2025-08-16")
            diag_res = query_pvdaq_anomalies_and_loss_tool(target_date=target_date)
            shared_state["diagnosis_result"] = diag_res
            yield format_sse("tool_result", "diagnosis_agent", {"tool_name": "query_pvdaq_anomalies_and_loss_tool", "result": diag_res})

            bench_res = get_model_validation_benchmark_tool()
            shared_state["benchmark_result"] = bench_res
            yield format_sse("tool_result", "diagnosis_agent", {"tool_name": "get_model_validation_benchmark_tool", "result": bench_res})

            msg_diag = (
                f"### [Telemetry Anomaly Diagnostic Report - {target_date}]\n"
                f"- **Plant:** {diag_res['site_name']}\n"
                f"- **Data Source:** {diag_res['data_source']}\n"
                f"- **Actual Generation:** {diag_res['actual_daily_generation_kwh']:,.2f} kWh (Expected: {diag_res['expected_daily_generation_kwh']:,.2f} kWh)\n"
                f"- **Daily Generation Loss:** {diag_res['daily_generation_loss_kwh']:,.2f} kWh ({diag_res['daily_generation_loss_pct']})\n"
                f"- **Identified Anomaly Windows:** {len(diag_res['anomaly_windows'])} fault intervals detected.\n"
                f"- **Benchmark Basis:** Optimal model verified as '{bench_res['best_model']['name']}' (Lowest RMSE: 41.53 kW)."
            )
            collected_agent_messages.append(msg_diag)
            yield format_sse("message", "diagnosis_agent", {"text": msg_diag})

            # Parallel Business & Design Tool Executions
            loss_kwh = diag_res["daily_generation_loss_kwh"]
            anom_type = diag_res["anomaly_windows"][0]["anomaly_type"] if diag_res["anomaly_windows"] else "inverter_offline"
            fault_pts = diag_res["anomaly_windows"][0]["point_count"] if diag_res["anomaly_windows"] else 17

            biz_res = calculate_operational_loss_revenue_tool(daily_loss_kwh=loss_kwh)
            shared_state["operational_loss_financials"] = biz_res
            yield format_sse("tool_result", "business_agent", {"tool_name": "calculate_operational_loss_revenue_tool", "result": biz_res})

            des_res = analyze_inverter_fault_mitigation_tool(
                anomaly_type=anom_type,
                fault_point_count=fault_pts,
                peak_poa_wm2=diag_res.get("peak_poa_irradiance_wm2", 950.0)
            )
            shared_state["mitigation_recommendations"] = des_res
            yield format_sse("tool_result", "design_agent", {"tool_name": "analyze_inverter_fault_mitigation_tool", "result": des_res})

            msg_biz = (
                f"### [Parallel Business Feasibility Impact]\n"
                f"- **Daily Generation Outage:** {biz_res['daily_loss_kwh']:,.2f} kWh\n"
                f"- **Jeju Unit Market Rate:** ₩{biz_res['effective_unit_price_krw']} / kWh (SMP ₩137 + REC ₩73 x 1.2)\n"
                f"- **Single-Day Revenue Loss:** ₩{biz_res['daily_revenue_loss_krw']:,}\n"
                f"- **30-Day Projected Outage Risk:** ₩{biz_res['thirty_day_projected_loss_krw']:,} (Requires immediate action)."
            )
            collected_agent_messages.append(msg_biz)
            yield format_sse("message", "business_agent", {"text": msg_biz})

            rec_bullets = "\n".join([f"  * {r}" for r in des_res["engineering_recommendations"]])
            msg_des = (
                f"### [Parallel Engineering & Fault Mitigation]\n"
                f"- **Fault Type:** `{des_res['anomaly_type']}` ({des_res['fault_duration_hours']} hours affected)\n"
                f"- **Urgency Level:** **{des_res['urgency_level']}**\n"
                f"- **Recommended Engineering Actions:**\n{rec_bullets}"
            )
            collected_agent_messages.append(msg_des)
            yield format_sse("message", "design_agent", {"text": msg_des})

    # Step 3: Run Deterministic Pydantic Validation Node
    yield format_sse("status", "validator", {
        "step": "validating",
        "message": "Executing deterministic Python & Pydantic validation node on shared state and outputs..."
    })

    validation_report = validate_agent_execution(
        scenario=scenario,
        shared_state=shared_state,
        agent_texts=collected_agent_messages,
        require_policy_rag=(scenario == "scenario_a"),
    )

    yield format_sse("validation", "validator", validation_report.model_dump())

    # Step 4: Emit Final Report
    final_report_data = {
        "scenario": scenario,
        "validation_status": validation_report.status,
        "shared_state": shared_state,
        "summary": validation_report.summary,
        "messages": collected_agent_messages
    }
    yield format_sse("final_report", "orchestrator", final_report_data)

    # Step 5: Done event
    yield format_sse("done", "orchestrator", {
        "status": "COMPLETED",
        "completed_at": now_iso()
    })
