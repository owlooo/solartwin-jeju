"""
SolarTwin JEJU - Google ADK 2.16.0 Multi-Agent Collaboration Graph
Implements:
- Design Agent, Business Agent, Diagnosis Agent using Gemini 3.8 Flash on Vertex AI (location="global")
- Scenario A: Sequential workflow (Design -> Business -> Validation)
- Scenario B: Sequential + Parallel workflow (Diagnosis -> Parallel[Business, Design] -> Validation)
- SSE Event Generator for real-time frontend streaming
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
from backend.agents.validator import validate_agent_execution

logger = logging.getLogger(__name__)

# Vertex AI Settings
VERTEX_LOCATION = "global"
VERTEX_MODEL = "gemini-3.8-flash"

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


def build_agents(gemini_model: Gemini) -> Dict[str, LlmAgent]:
    """Instantiates the 3 specialized domain agents."""
    
    design_agent = LlmAgent(
        name="design_agent",
        model=gemini_model,
        instruction=(
            "You are the Design Engineering Agent for SolarTwin JEJU.\n"
            "Your role is physical layout analysis, pvlib simulation, panel tilt/azimuth optimization, "
            "and operational fault mitigation analysis.\n"
            "CRITICAL RULES:\n"
            "1. In investment reviews, call simulate_jeju_design_tool.\n"
            "2. In operational diagnosis, call analyze_inverter_fault_mitigation_tool to assess hardware/thermal issues.\n"
            "3. Distinguish kW (capacity/instantaneous power) from kWh (energy generation)."
        ),
        tools=[simulate_jeju_design_tool, analyze_inverter_fault_mitigation_tool]
    )

    business_agent = LlmAgent(
        name="business_agent",
        model=gemini_model,
        instruction=(
            "You are the Business Feasibility Agent for SolarTwin JEJU.\n"
            "Your role is financial analysis, cash flow modeling, and curtailment/outage revenue loss assessment.\n"
            "CRITICAL RULES:\n"
            "1. In investment reviews, call analyze_jeju_financial_feasibility_tool for 0/5/10% curtailment NPV/IRR.\n"
            "2. In operational diagnosis, call calculate_operational_loss_revenue_tool for exact revenue loss in KRW.\n"
            "3. Enforce Jeju market rules: Unit price = SMP + (REC/1000 * REC_weight). Never double-count PPA."
        ),
        tools=[analyze_jeju_financial_feasibility_tool, calculate_operational_loss_revenue_tool]
    )

    diagnosis_agent = LlmAgent(
        name="diagnosis_agent",
        model=gemini_model,
        instruction=(
            "You are the Operations & Diagnosis Agent for SolarTwin JEJU.\n"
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
        "diagnosis_agent": diagnosis_agent
    }


def build_scenario_workflow(scenario: str, gemini_model: Gemini) -> Any:
    """Builds a fresh ADK 2.x multi-agent workflow for the requested scenario."""
    agents = build_agents(gemini_model)
    
    if scenario == "scenario_a":
        return SequentialAgent(
            name="scenario_a_investment_workflow",
            sub_agents=[agents["design_agent"], agents["business_agent"]]
        )
    else:  # scenario_b
        return SequentialAgent(
            name="scenario_b_diagnosis_workflow",
            sub_agents=[
                agents["diagnosis_agent"],
                ParallelAgent(
                    name="parallel_biz_design_analysis",
                    sub_agents=[agents["business_agent"], agents["design_agent"]]
                )
            ]
        )


async def stream_agent_workflow(
    scenario: str,
    params: Dict[str, Any]
) -> AsyncGenerator[str, None]:
    """
    Executes the ADK 2.x Multi-Agent collaboration graph and yields Server-Sent Events (SSE) formatted lines.
    Format: `data: <json_string>\n\n`
    """
    now_iso = lambda: datetime.now(timezone.utc).isoformat()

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
        "message": f"Initializing SolarTwin Multi-Agent Graph for {scenario}..."
    })

    # Prepare shared state
    shared_state: Dict[str, Any] = {}
    collected_agent_messages: List[str] = []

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
            module_count = params.get("module_count", 160)
            module_watt = params.get("module_watt", 625.0)
            inverter_ac_kw = params.get("inverter_ac_kw", 100.0)
            capex = params.get("capex_krw", 130_000_000.0)
            opex = params.get("annual_opex_krw", 2_000_000.0)

            user_prompt = (
                f"Perform end-to-end solar investment feasibility review for preset '{preset_id}'.\n"
                f"Parameters: tilt={tilt_deg} deg, azimuth={azimuth_deg} deg, module_count={module_count}, "
                f"module_watt={module_watt}W, inverter_ac_kw={inverter_ac_kw}kW, capex={capex} KRW, opex={opex} KRW.\n"
                f"Step 1: Design Agent calculates physical generation using simulate_jeju_design_tool.\n"
                f"Step 2: Business Agent reads physical generation and calculates 0%, 5%, 10% curtailment scenarios.\n"
                f"Step 3: Provide investment recommendation."
            )
        else: # scenario_b
            target_date = params.get("target_date", "2025-08-16")
            threshold = params.get("anomaly_threshold", 0.15)
            user_prompt = (
                f"Investigate operational telemetry and anomalous event for date '{target_date}'.\n"
                f"Step 1: Diagnosis Agent queries BigQuery PVDAQ 2107 data using query_pvdaq_anomalies_and_loss_tool "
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

        async for event in runner.run_async(user_id=user_id, session_id=session_id, new_message=msg):
            author = event.author or "system"
            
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
                            yield format_sse("message", author, {
                                "text": text_str
                            })

        # Check session state from session service
        session = await session_service.get_session(user_id=user_id, session_id=session_id, app_name=app_name)
        if session and session.state:
            for k, v in session.state.items():
                if k not in shared_state:
                    shared_state[k] = v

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
                module_count=params.get("module_count", 160),
                module_watt=params.get("module_watt", 625.0),
                inverter_ac_kw=params.get("inverter_ac_kw", 100.0)
            )
            shared_state["design_result"] = d_res
            yield format_sse("tool_result", "design_agent", {"tool_name": "simulate_jeju_design_tool", "result": d_res})
            
            f_res = analyze_jeju_financial_feasibility_tool(
                annual_unconstrained_generation_kwh=d_res["annual_generation_kwh"],
                module_count=params.get("module_count", 160),
                module_watt=params.get("module_watt", 625.0),
                capex_krw=params.get("capex_krw", 130_000_000.0),
                annual_opex_krw=params.get("annual_opex_krw", 2_000_000.0)
            )
            shared_state["financial_result"] = f_res
            yield format_sse("tool_result", "business_agent", {"tool_name": "analyze_jeju_financial_feasibility_tool", "result": f_res})

            msg_text = (
                f"### [Investment Review Summary - {d_res['site_name']}]\n"
                f"- **DC Capacity:** {d_res['system_dc_kw']} kW ({d_res['module_count']} panels x {d_res['module_watt']}W)\n"
                f"- **Annual Expected Generation:** {d_res['annual_generation_kwh']:,.1f} kWh (Capacity Factor: {d_res['capacity_factor_pct']})\n"
                f"- **Base Financials (0% Curtailment):** NPV ₩{f_res['scenarios'][0]['npv_krw']:,}, IRR {f_res['scenarios'][0]['irr_pct']}%, Payback {f_res['scenarios'][0]['payback_years']} yrs\n"
                f"- **Curtailment Risk (10% Curtailment):** NPV drops by ₩{f_res['scenarios'][2]['npv_loss_krw']:,} to ₩{f_res['scenarios'][2]['npv_krw']:,}."
            )
            collected_agent_messages.append(msg_text)
            yield format_sse("message", "business_agent", {"text": msg_text})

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
        agent_texts=collected_agent_messages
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
