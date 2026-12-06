"""
SolarTwin JEJU - Jeju Solar Policy & Power-Market RAG Retrieval Tool
Deterministic keyword + land-category (지목) + capacity-tier (90kW / 100kW) retriever
over backend.knowledge.jeju_solar_policies.POLICY_DOCUMENTS.
"""

import re
from typing import Any, Dict, List, Optional

from google.adk.tools import ToolContext

from backend.engines.finance import compute_jeju_rps_rec_weight
from backend.knowledge.jeju_solar_policies import POLICY_DOCUMENTS


def _tokenize(text: str) -> List[str]:
    cleaned = re.sub(r"[^0-9A-Za-z가-힣]+", " ", (text or "").lower())
    return [tok for tok in cleaned.split() if len(tok) >= 1]


def retrieve_jeju_policies(
    query: str,
    jimok: str = "",
    dc_capacity_kw: float = 87.5,
    top_k: int = 4,
) -> List[Dict[str, Any]]:
    """
    Ranks POLICY_DOCUMENTS deterministically using token overlap, exact land-category match (지목),
    and 제주 90kW 출력제어 / 100kW REC 구간 threshold relevance.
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

        # Capacity-threshold boost (90kW curtailment, 100kW REC tiers)
        doc_id = doc["doc_id"]
        if dc_capacity_kw >= 90.0:
            if doc_id in ("jeju_curtailment_90kw", "jeju_re_bidding_market"):
                score += 4.5
            if dc_capacity_kw > 100.0 and doc_id == "rps_rec_weight_tiers":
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
                "category": doc["category"],
                "title": doc["title"],
                "source": doc["source"],
                "effective_reference": doc["effective_reference"],
                "summary": doc["summary"],
                "checklist_items": doc["checklist_items"],
                "content": doc["content"],
                "relevance_score": round(score, 2),
            }
        )

    scored.sort(key=lambda item: item["relevance_score"], reverse=True)
    return scored[: max(1, top_k)]


def search_jeju_solar_policy_rag_tool(
    query: str = "제주 태양광 출력제어 REC 가중치 전력거래 인허가 체크리스트",
    jimok: str = "",
    dc_capacity_kw: float = 87.5,
    parcel_address: str = "",
    tool_context: Optional[ToolContext] = None,
) -> Dict[str, Any]:
    """
    Retrieves relevant Jeju solar regulations, curtailment rules (90kW threshold), RPS REC weighting tiers,
    power-trading options (SMP+REC vs fixed bid / Jeju RE bidding pilot), and land-category permitting
    checklists from the grounded policy knowledge base.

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
    requires_curtailment_control = dc_capacity_kw >= 90.0

    result = {
        "query": query,
        "parcel_address": parcel_address or "제주 필지",
        "jimok": jimok or "미지정",
        "dc_capacity_kw": dc_capacity_kw,
        "applicable_rec_weight": rec_weight,
        "requires_curtailment_control": requires_curtailment_control,
        "matched_count": len(matched),
        "matched_documents": matched,
        "verification_notice": (
            "본 정책 체크리스트는 제주·산업부 기준 문서에 근거한 사전 검토용입니다. "
            "개별 필지의 실제 인허가(농지·산지·개발행위) 및 한전 변전소 연계 가능 용량은 "
            "제주시·서귀포시청 및 한전 분산전원 연계정보 사전 확인이 필요합니다."
        ),
    }

    if tool_context is not None and hasattr(tool_context, "state"):
        tool_context.state["policy_result"] = result

    return result
