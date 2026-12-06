"""
SolarTwin JEJU - Jeju Solar Policy & Power-Market RAG Retrieval Tool
Deterministic keyword + land-category (지목) + capacity-tier (20kW / 90kW / 100kW) retriever
over backend.knowledge.jeju_solar_policies.POLICY_DOCUMENTS.
Includes deterministic regulatory freshness & 2027 transition checks and structured citations.
"""

from datetime import date, datetime, timezone
import re
from typing import Any, Dict, List, Optional

from google.adk.tools import ToolContext

from backend.engines.finance import compute_jeju_rps_rec_weight
from backend.knowledge.jeju_solar_policies import ASSUMPTION_CITATIONS, POLICY_DOCUMENTS


def _tokenize(text: str) -> List[str]:
    cleaned = re.sub(r"[^0-9A-Za-z가-힣]+", " ", (text or "").lower())
    return [tok for tok in cleaned.split() if len(tok) >= 1]


def build_policy_citation_entry(doc: Dict[str, Any]) -> Dict[str, Any]:
    """Builds a normalized CitationEntry payload for frontend popovers and audit checks."""
    return {
        "citation_id": doc.get("citation_id") or doc["doc_id"],
        "title": doc["title"],
        "source_org": doc.get("source_org") or doc["source"],
        "law_title": doc.get("law_title") or doc["effective_reference"],
        "official_url": doc.get("official_url") or "https://www.law.go.kr",
        "summary": doc["summary"],
        "effective_from": doc.get("effective_from"),
        "revision_date": doc.get("revision_date"),
        "regulatory_status": doc.get("regulatory_status", "ACTIVE"),
        "last_verified_at": doc.get("last_verified_at", "2026-12-06"),
    }


def evaluate_transition_warnings(
    matched_docs: List[Dict[str, Any]],
    ref_date: Optional[date] = None,
) -> List[Dict[str, Any]]:
    """
    Deterministically detects regulatory transitions (e.g. 2027-01-01 RPS abolition & 20kW remote control)
    within 90 days of revision_date or already active transition notices.
    """
    today = ref_date or datetime.now(timezone.utc).date()
    warnings: List[Dict[str, Any]] = []
    for doc in matched_docs:
        rev_str = doc.get("revision_date")
        if not rev_str:
            continue
        try:
            rev_date = date.fromisoformat(str(rev_str))
        except ValueError:
            continue
        days_left = (rev_date - today).days
        if days_left <= 90:
            warnings.append(
                {
                    "doc_id": doc["doc_id"],
                    "citation_id": doc.get("citation_id") or doc["doc_id"],
                    "title": doc["title"],
                    "revision_date": rev_str,
                    "days_until_effective": days_left,
                    "status": "UPCOMING_TRANSITION" if days_left > 0 else "EFFECTIVE_NOW",
                    "message": (
                        f"{rev_str} 시행 예정({max(0, days_left)}일 후): {doc['law_title']}"
                        if days_left > 0
                        else f"{rev_str}부터 개정 시행 중: {doc['law_title']}"
                    ),
                }
            )
    return warnings


def retrieve_jeju_policies(
    query: str,
    jimok: str = "",
    dc_capacity_kw: float = 96.25,
    top_k: int = 4,
) -> List[Dict[str, Any]]:
    """
    Ranks POLICY_DOCUMENTS deterministically using token overlap, exact land-category match (지목),
    and 20kW / 90kW / 100kW capacity-threshold relevance.
    """
    query_tokens = set(_tokenize(f"{query} {jimok}"))
    jimok_clean = (jimok or "").strip()

    scored: List[Dict[str, Any]] = []
    for doc in POLICY_DOCUMENTS:
        score = 0.0

        title_lower = doc["title"].lower()
        summary_lower = doc["summary"].lower()
        content_lower = doc["content"].lower()
        tags_lower = [t.lower() for t in doc.get("tags", [])]

        for tok in query_tokens:
            if tok in tags_lower:
                score += 3.0
            if tok in title_lower:
                score += 2.5
            if tok in summary_lower:
                score += 1.5
            if tok in content_lower:
                score += 1.0

        # Land-category (지목) boost
        jimok_targets = doc.get("jimok_targets", [])
        if jimok_clean and jimok_targets:
            if any(target in jimok_clean for target in jimok_targets):
                score += 6.0

        # Capacity-threshold boost (20kW+ 2027 remote control, 90kW legacy, 100kW small-scale tier)
        doc_id = doc["doc_id"]
        if dc_capacity_kw >= 20.0 and doc_id == "jeju_curtailment_90kw":
            score += 3.5
        if dc_capacity_kw >= 90.0:
            if doc_id in ("jeju_curtailment_90kw", "jeju_re_bidding_market"):
                score += 4.5
            if dc_capacity_kw >= 100.0 and doc_id == "rps_rec_weight_tiers":
                score += 4.0
        else:
            if doc_id in ("jeju_curtailment_90kw", "rps_rec_weight_tiers"):
                score += 3.0

        # General power market & Jeju grid permitting always carry baseline utility
        if doc_id in ("power_trading_smp_rec_fixed", "land_category_permitting_forest_and_dev"):
            score += 1.5

        scored.append(
            {
                "doc_id": doc["doc_id"],
                "citation_id": doc.get("citation_id") or doc["doc_id"],
                "category": doc["category"],
                "title": doc["title"],
                "source": doc["source"],
                "source_org": doc.get("source_org") or doc["source"],
                "law_title": doc.get("law_title") or doc["effective_reference"],
                "official_url": doc.get("official_url") or "https://www.law.go.kr",
                "effective_reference": doc["effective_reference"],
                "effective_from": doc.get("effective_from"),
                "revision_date": doc.get("revision_date"),
                "regulatory_status": doc.get("regulatory_status", "ACTIVE"),
                "last_verified_at": doc.get("last_verified_at", "2026-12-06"),
                "summary": doc["summary"],
                "checklist_items": doc["checklist_items"],
                "content": doc["content"],
                "relevance_score": round(score, 2),
            }
        )

    scored.sort(key=lambda item: item["relevance_score"], reverse=True)
    return scored[: max(1, top_k)]


def search_jeju_solar_policy_rag_tool(
    query: str = "제주 태양광 출력제어 20kW 원격제어 RPS 폐지 계약시장 REC 가중치 인허가",
    jimok: str = "",
    dc_capacity_kw: float = 96.25,
    parcel_address: str = "",
    tool_context: Optional[ToolContext] = None,
) -> Dict[str, Any]:
    """
    Retrieves relevant Jeju solar regulations, 2027 curtailment telemetry rules (20kW+ LTE),
    RPS REC weighting tiers & 2027 contract market transition, and land-category permitting
    checklists from the grounded policy knowledge base with structured citation metadata.

    Args:
        query: Natural-language search query describing the owner's land or policy question.
        jimok: Land category from cadastral record (e.g., '전', '답', '과', '임', '대', '잡').
        dc_capacity_kw: Proposed DC capacity in kW.
        parcel_address: Optional parcel address for contextual summary.
    """
    matched = retrieve_jeju_policies(
        query=query,
        jimok=jimok,
        dc_capacity_kw=dc_capacity_kw,
        top_k=4,
    )
    rec_weight = compute_jeju_rps_rec_weight(dc_capacity_kw, jimok or None)
    requires_curtailment_control = dc_capacity_kw >= 20.0
    requires_curtailment_control_legacy_90kw = dc_capacity_kw >= 90.0
    exceeds_100kw_small_tier = dc_capacity_kw >= 100.0
    transition_warnings = evaluate_transition_warnings(matched)

    citations: Dict[str, Dict[str, Any]] = {
        k: dict(v) for k, v in ASSUMPTION_CITATIONS.items()
    }
    for doc in POLICY_DOCUMENTS:
        entry = build_policy_citation_entry(doc)
        citations[entry["citation_id"]] = entry

    result = {
        "query": query,
        "parcel_address": parcel_address or "제주 필지",
        "jimok": jimok or "미지정",
        "dc_capacity_kw": dc_capacity_kw,
        "applicable_rec_weight": rec_weight,
        "requires_curtailment_control": requires_curtailment_control,
        "requires_curtailment_control_legacy_90kw": requires_curtailment_control_legacy_90kw,
        "exceeds_100kw_small_tier": exceeds_100kw_small_tier,
        "transition_warnings": transition_warnings,
        "citations": citations,
        "matched_count": len(matched),
        "matched_documents": matched,
        "verification_notice": (
            "본 정책 체크리스트는 2027.01 시행 개정 규정(20kW 이상 원격제어 확대 · RPS 계약시장 전환)을 "
            "반영한 사전 검토용입니다. 개별 필지의 실제 인허가 및 한전 변전소 연계 가능 용량은 "
            "제주시·서귀포시청 및 한전 분산전원 연계정보 사전 확인이 필요합니다."
        ),
    }

    if tool_context is not None and hasattr(tool_context, "state"):
        tool_context.state["policy_result"] = result
        tool_context.state["citations"] = citations

    return result
