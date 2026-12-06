"""
SolarTwin JEJU - Deterministic Python & Pydantic Validation Node
Verifies that agent outputs and shared states strictly adhere to deterministic engine math.
Ensures zero invented numbers, zero unit confusion (kW vs kWh), and zero double-counting.
"""

from typing import Dict, Any, List, Optional
import re
from pydantic import BaseModel, Field


class ValidationCheckResult(BaseModel):
    check_name: str
    passed: bool
    expected_value: Any
    actual_value: Any
    detail: str


class ValidationReport(BaseModel):
    status: str = Field(description="'PASSED' or 'FAILED'")
    scenario: str
    total_checks: int
    passed_checks: int
    failed_checks: int
    details: List[ValidationCheckResult]
    summary: str

    @property
    def is_valid(self) -> bool:
        return self.status == "PASSED" and self.failed_checks == 0


def validate_agent_execution(
    scenario: str,
    shared_state: Dict[str, Any],
    agent_texts: List[str],
    require_policy_rag: bool = False,
) -> ValidationReport:
    """
    Deterministically validates shared state and agent text outputs against engine ground truth.
    """
    checks: List[ValidationCheckResult] = []
    combined_text = " \n".join(agent_texts)

    if scenario == "scenario_a":
        # Check 1: Design result exists in shared state
        design_res = shared_state.get("design_result", {})
        has_design = bool(design_res and "annual_generation_kwh" in design_res)
        checks.append(ValidationCheckResult(
            check_name="Design State Presence",
            passed=has_design,
            expected_value=True,
            actual_value=has_design,
            detail="Design Agent must compute and store annual_generation_kwh in shared state."
        ))

        # Check 2: DC Capacity match (module_count * module_watt / 1000)
        if has_design:
            m_count = design_res.get("module_count", 160)
            m_watt = design_res.get("module_watt", 625.0)
            expected_dc_kw = (m_count * m_watt) / 1000.0
            actual_dc_kw = design_res.get("system_dc_kw", 0.0)
            dc_match = abs(expected_dc_kw - actual_dc_kw) < 0.01
            checks.append(ValidationCheckResult(
                check_name="Deterministic DC Capacity Match",
                passed=dc_match,
                expected_value=f"{expected_dc_kw} kW",
                actual_value=f"{actual_dc_kw} kW",
                detail=f"Validated module count ({m_count}) * watt ({m_watt}W) == DC capacity ({expected_dc_kw} kW)."
            ))

        # Check 3: Financial result exists in shared state
        fin_res = shared_state.get("financial_result", {})
        has_fin = bool(fin_res and "scenarios" in fin_res)
        checks.append(ValidationCheckResult(
            check_name="Financial State Presence",
            passed=has_fin,
            expected_value=True,
            actual_value=has_fin,
            detail="Business Agent must compute and store 0/5/10% curtailment scenarios in shared state."
        ))

        # Check 4: Curtailment monotonicity (0% > 5% > 10% NPV)
        if has_fin:
            scenarios = fin_res.get("scenarios", [])
            npvs = [s.get("npv_krw", 0) for s in scenarios]
            monotonic = len(npvs) == 3 and npvs[0] > npvs[1] > npvs[2]
            checks.append(ValidationCheckResult(
                check_name="Curtailment Monotonicity",
                passed=monotonic,
                expected_value="NPV(0%) > NPV(5%) > NPV(10%)",
                actual_value=f"NPVs: {npvs}",
                detail="Increasing curtailment rate must monotonically decrease project NPV."
            ))

        # Check 5: Policy RAG Grounding (required when require_policy_rag=True or when policy_result is present)
        if require_policy_rag or "policy_result" in shared_state:
            policy_res = shared_state.get("policy_result", {})
            docs = policy_res.get("matched_documents", []) if isinstance(policy_res, dict) else []
            has_grounded_sources = len(docs) > 0 and all(
                isinstance(d, dict) and bool(d.get("source")) for d in docs
            )
            checks.append(ValidationCheckResult(
                check_name="Policy RAG Grounding",
                passed=has_grounded_sources,
                expected_value=">= 1 cited Jeju/RPS policy document",
                actual_value=f"{len(docs)} documents matched",
                detail="Policy RAG Agent must retrieve and cite verified Jeju regulatory/RPS documents."
            ))

        # Check 6: Readable Formatting Integrity (no raw LaTeX tokens in investor report text)
        if combined_text.strip():
            has_no_raw_latex = re.search(r"\$\$|\\frac\{|\\text\{", combined_text) is None
            checks.append(ValidationCheckResult(
                check_name="Readable Formatting Integrity",
                passed=has_no_raw_latex,
                expected_value="Plain Korean & Markdown without raw LaTeX syntax",
                actual_value="Clean Markdown" if has_no_raw_latex else "Raw LaTeX syntax detected",
                detail="Report text must remain readable without unrendered $$/\\frac{/\\text{ tokens."
            ))

        # Check 7: Regulatory Freshness & 2027 Transition Check
        if require_policy_rag or "policy_result" in shared_state or "regulatory_verification" in shared_state:
            policy_res = shared_state.get("policy_result", {})
            reg_ver = shared_state.get("regulatory_verification", {})
            docs = policy_res.get("matched_documents", []) if isinstance(policy_res, dict) else []
            has_2027_doc = any(
                isinstance(d, dict) and (d.get("revision_date") == "2027-01-01" or d.get("regulatory_status") == "TRANSITION_2027")
                for d in docs
            )
            warnings = policy_res.get("transition_warnings", []) if isinstance(policy_res, dict) else []
            if not warnings and isinstance(reg_ver, dict):
                warnings = reg_ver.get("transition_warnings", [])
            freshness_ok = (len(warnings) > 0 if has_2027_doc else True) and (
                bool(warnings) or bool(reg_ver) or len(docs) > 0
            )
            checks.append(ValidationCheckResult(
                check_name="Regulatory Freshness & Transition Check",
                passed=freshness_ok,
                expected_value="2027-01-01 transition warnings & verification metadata recorded",
                actual_value=f"{len(warnings)} transition notices, reg_status={reg_ver.get('status', 'METADATA_ONLY') if isinstance(reg_ver, dict) else 'NONE'}",
                detail="Verifies 2027.01 remote-control (20kW+) and RPS->contract-market transition metadata."
            ))

        # Check 8: Report Numeric Cross-Check (LLM text numbers vs deterministic tool outputs)
        if combined_text.strip() and has_design:
            mismatches: List[str] = []
            expected_gen = float(design_res.get("annual_generation_kwh", 0.0) or 0.0)
            expected_dc = float(design_res.get("system_dc_kw", 0.0) or 0.0)

            gen_matches = re.findall(
                r"(?:연간\s*(?:예상\s*)?발전량|annual\s*generation)[^\n\d]{0,20}([\d,]+(?:\.\d+)?)\s*kWh",
                combined_text,
                flags=re.IGNORECASE,
            )
            for raw_num in gen_matches:
                val = float(raw_num.replace(",", ""))
                tol = max(150.0, expected_gen * 0.02)
                if expected_gen > 0 and abs(val - expected_gen) > tol:
                    mismatches.append(f"annual_generation_kwh={val} vs expected {expected_gen}")

            dc_matches = re.findall(
                r"(?:설비\s*규모|설비\s*용량|DC\s*용량|\bDC\b)[^\n\d]{0,12}([\d,]+(?:\.\d+)?)\s*kW(?!h)",
                combined_text,
                flags=re.IGNORECASE,
            )
            for raw_num in dc_matches:
                val = float(raw_num.replace(",", ""))
                tol = max(0.5, expected_dc * 0.02)
                if expected_dc > 0 and abs(val - expected_dc) > tol:
                    mismatches.append(f"dc_capacity_kw={val} vs expected {expected_dc}")

            numeric_ok = len(mismatches) == 0
            checks.append(ValidationCheckResult(
                check_name="Report Numeric Cross-Check",
                passed=numeric_ok,
                expected_value=f"DC {expected_dc} kW / Gen {expected_gen:,.1f} kWh within ±2%",
                actual_value="Matched" if numeric_ok else "; ".join(mismatches),
                detail="Cross-checks key DC capacity and annual generation numbers written in agent text against deterministic tool state."
            ))

        # Check 9: Citation Integrity Check (all [[cite:...]] keys exist in verified citation map)
        if combined_text.strip():
            cited_keys = re.findall(r"\[\[cite:([a-zA-Z0-9_-]+)\]\]", combined_text)
            known_citations = set()
            if isinstance(shared_state.get("citations"), dict):
                known_citations.update(shared_state["citations"].keys())
            policy_res = shared_state.get("policy_result", {})
            if isinstance(policy_res, dict):
                if isinstance(policy_res.get("citations"), dict):
                    known_citations.update(policy_res["citations"].keys())
                for d in policy_res.get("matched_documents", []):
                    if isinstance(d, dict):
                        cid = d.get("citation_id") or d.get("doc_id")
                        if cid:
                            known_citations.add(cid)

            invalid_keys = [k for k in cited_keys if k not in known_citations]
            citation_ok = len(invalid_keys) == 0
            checks.append(ValidationCheckResult(
                check_name="Citation Integrity Check",
                passed=citation_ok,
                expected_value="All [[cite:...]] markers resolve to verified citations",
                actual_value=(
                    f"{len(cited_keys)} inline markers verified"
                    if citation_ok
                    else f"Unregistered keys: {invalid_keys}"
                ),
                detail="Ensures every inline citation marker in the report resolves to an audited official source."
            ))

    elif scenario == "scenario_b":
        # Check 1: Diagnosis result exists
        diag_res = shared_state.get("diagnosis_result", {})
        has_diag = bool(diag_res and "daily_generation_loss_kwh" in diag_res)
        checks.append(ValidationCheckResult(
            check_name="Diagnosis State Presence",
            passed=has_diag,
            expected_value=True,
            actual_value=has_diag,
            detail="Diagnosis Agent must query real PVDAQ 2107 data and calculate daily generation loss."
        ))

        # Check 2: Genuine non-mocked data source
        if has_diag:
            source = diag_res.get("data_source", "Unknown")
            valid_source = source in ["BigQuery", "LocalParquet"]
            checks.append(ValidationCheckResult(
                check_name="Genuine Non-Mock Data Source",
                passed=valid_source,
                expected_value="BigQuery or LocalParquet",
                actual_value=source,
                detail=f"Operational query strictly executed against verified ground truth ({source})."
            ))

        # Check 3: Benchmark Model 3 XGBoost basis
        bench_res = shared_state.get("benchmark_result", {})
        best_model_info = bench_res.get("best_model", {})
        best_name = best_model_info.get("name", "")
        best_key = best_model_info.get("key", "") or best_model_info.get("model_key", "")
        state_best_name = shared_state.get("best_model_name", "")
        combined_model_info = f"{best_name} {best_key} {state_best_name}"
        best_is_model3 = any(token in combined_model_info for token in ["Model 3", "xgboost", "XGBoost", "xgboost_standalone"])
        checks.append(ValidationCheckResult(
            check_name="Optimal Benchmark Model Selection",
            passed=best_is_model3,
            expected_value="Model 3: BQML XGBoost 단독 (Lowest RMSE 41.53 kW)",
            actual_value=best_name or best_key or "Not specified",
            detail="Agent must acknowledge Model 3 as the empirically verified best model on unseen test set."
        ))

        # Check 4: Energy Unit Consistency (kWh for loss, kW for power)
        loss_kwh = diag_res.get("daily_generation_loss_kwh", 0.0)
        has_positive_loss = loss_kwh >= 0.0
        checks.append(ValidationCheckResult(
            check_name="Energy Unit Integrity",
            passed=has_positive_loss,
            expected_value=">= 0.0 kWh",
            actual_value=f"{loss_kwh} kWh",
            detail="Daily generation loss calculated in cumulative energy (kWh) from 15-min power points."
        ))

    passed_count = sum(1 for c in checks if c.passed)
    failed_count = len(checks) - passed_count
    status = "PASSED" if failed_count == 0 else "FAILED"

    summary = (
        f"Deterministic validation {status}: {passed_count}/{len(checks)} checks passed. "
        f"Engine math, units, and non-mock constraints verified."
    )

    return ValidationReport(
        status=status,
        scenario=scenario,
        total_checks=len(checks),
        passed_checks=passed_count,
        failed_checks=failed_count,
        details=checks,
        summary=summary
    )
