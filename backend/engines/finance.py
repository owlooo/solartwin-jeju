"""
SolarTwin JEJU - Deterministic Financial and Curtailment Engine
Calculates:
- Annual Generation & Curtailment Loss Scenarios (0%, 5%, 10%)
- Revenue breakdown (SMP + REC vs Fixed PPA; strict double-counting prevention)
- 20-year cash flows, NPV (Net Present Value), IRR (Internal Rate of Return), and Simple/Discounted Payback Period
Using numpy-financial.
"""

from typing import List, Dict, Any, Optional
import numpy as np
import numpy_financial as npf


def validate_system_capacity(
    module_count: int,
    module_watt: float,
    expected_dc_kw: Optional[float] = None,
    tolerance: float = 0.01
) -> float:
    """
    Validates that module_count * module_watt equals DC system capacity.
    Returns: DC capacity in kW.
    """
    if module_count <= 0 or module_watt <= 0:
        raise ValueError(f"Module count ({module_count}) and module watt ({module_watt}) must be positive.")
    
    calculated_dc_kw = (module_count * module_watt) / 1000.0
    
    if expected_dc_kw is not None:
        if abs(calculated_dc_kw - expected_dc_kw) > tolerance:
            raise ValueError(
                f"Capacity mismatch: module_count ({module_count}) * module_watt ({module_watt}W) = "
                f"{calculated_dc_kw:.2f} kW, but expected_dc_kw was {expected_dc_kw:.2f} kW."
            )
    
    return calculated_dc_kw


def calculate_cash_flows_and_metrics(
    capex_krw: float,
    annual_opex_krw: float,
    annual_revenue_year1_krw: float,
    project_years: int = 20,
    discount_rate: float = 0.05,
    annual_degradation_rate: float = 0.005,
    opex_inflation_rate: float = 0.0
) -> Dict[str, Any]:
    """
    Computes 20-year cash flows, NPV, IRR, and payback period using numpy-financial.
    """
    # Year 0 initial investment (negative cash flow)
    cash_flows = [-float(capex_krw)]
    annual_records = []
    
    cumulative_cf = -float(capex_krw)
    payback_years: Optional[float] = None
    
    for year in range(1, project_years + 1):
        # Apply annual panel degradation
        deg_factor = (1.0 - annual_degradation_rate) ** (year - 1)
        rev_t = annual_revenue_year1_krw * deg_factor
        
        # Apply OPEX inflation if any
        opex_t = annual_opex_krw * ((1.0 + opex_inflation_rate) ** (year - 1))
        
        net_cf_t = rev_t - opex_t
        cash_flows.append(net_cf_t)
        
        prev_cumulative = cumulative_cf
        cumulative_cf += net_cf_t
        
        # Calculate linear interpolation payback period
        if payback_years is None and cumulative_cf >= 0:
            fraction = (0 - prev_cumulative) / net_cf_t if net_cf_t > 0 else 0.0
            payback_years = round((year - 1) + fraction, 2)
            
        annual_records.append({
            "year": year,
            "revenue_krw": round(rev_t),
            "opex_krw": round(opex_t),
            "net_cash_flow_krw": round(net_cf_t),
            "cumulative_cash_flow_krw": round(cumulative_cf)
        })

    # NPV using numpy-financial (cash_flows contains Year 0 at index 0)
    npv_val = float(npf.npv(discount_rate, cash_flows))
    
    # IRR using numpy-financial
    try:
        irr_val = float(npf.irr(cash_flows))
        if np.isnan(irr_val) or np.isinf(irr_val):
            irr_val = None
        else:
            irr_val = round(irr_val * 100.0, 2)  # Return as percentage
    except Exception:
        irr_val = None

    return {
        "npv_krw": round(npv_val),
        "irr_pct": irr_val,
        "payback_years": payback_years if payback_years is not None else float(project_years),
        "cumulative_net_profit_krw": round(cumulative_cf),
        "cash_flows": [round(c) for c in cash_flows],
        "annual_records": annual_records
    }


def compute_jeju_rps_rec_weight(dc_capacity_kw: float, jimok: Optional[str] = None) -> float:
    """
    Computes Korea RPS REC weight by land category and capacity tier (MOTIE RPS notice):
    - Forest land ('임' / 임야): 0.5
    - Ordinary land < 100 kW ('100kW 미만'): 1.2
    - Ordinary land 100 kW <= cap <= 3,000 kW: capacity-weighted average of 1.2 (first 100kW) + 1.0 (excess)
    - Ordinary land > 3,000 kW: weighted average including 0.8 above 3,000 kW
    """
    if dc_capacity_kw <= 0:
        return 1.2
    if jimok and "임" in jimok:
        return 0.5
    if dc_capacity_kw < 100.0:
        return 1.2
    if dc_capacity_kw <= 3000.0:
        weighted = (100.0 * 1.2 + (dc_capacity_kw - 100.0) * 1.0) / dc_capacity_kw
        return round(weighted, 4)
    weighted = (100.0 * 1.2 + 2900.0 * 1.0 + (dc_capacity_kw - 3000.0) * 0.8) / dc_capacity_kw
    return round(weighted, 4)


def analyze_jeju_business_feasibility(
    module_count: int,
    module_watt: float,
    annual_unconstrained_generation_kwh: float,
    capex_krw: float = 130_000_000,
    annual_opex_krw: float = 2_000_000,
    discount_rate: float = 0.05,
    project_years: int = 20,
    # Market price parameters (Jeju standard)
    revenue_mode: str = "merchant",  # "merchant" (SMP+REC) or "fixed_contract"
    smp_krw_per_kwh: float = 137.0,
    rec_krw_per_rec: float = 73_000.0,
    rec_weight: float = 1.2,
    fixed_contract_price_krw_per_kwh: Optional[float] = None,
    curtailment_scenarios: Optional[List[float]] = None
) -> Dict[str, Any]:
    """
    Main business feasibility and curtailment analysis engine for SolarTwin JEJU.
    
    Rules enforced:
    1. Capacity validation: module_count * module_watt == dc_capacity.
    2. Revenue double-counting prevention:
       - If revenue_mode == "merchant": Unit Price = SMP + (REC/1000 * REC_weight). PPA is NOT added.
       - If revenue_mode == "fixed_contract": Unit Price = fixed_contract_price. SMP and REC are NOT added.
    3. Curtailment scenarios: 0%, 5%, 10% loss rates evaluated deterministically.
    """
    if curtailment_scenarios is None:
        curtailment_scenarios = [0.0, 0.05, 0.10]
        
    # 1. Validate capacity
    dc_capacity_kw = validate_system_capacity(module_count, module_watt)
    
    # 2. Determine Unit Revenue (KRW/kWh) with structural double-counting protection
    if revenue_mode == "fixed_contract":
        if fixed_contract_price_krw_per_kwh is None or fixed_contract_price_krw_per_kwh <= 0:
            raise ValueError("fixed_contract_price_krw_per_kwh must be provided in fixed_contract mode.")
        effective_unit_price_krw = fixed_contract_price_krw_per_kwh
        revenue_breakdown = {
            "mode": "fixed_contract",
            "fixed_contract_price_krw_per_kwh": fixed_contract_price_krw_per_kwh,
            "effective_unit_price_krw_per_kwh": effective_unit_price_krw,
            "smp_included": False,
            "rec_included": False
        }
    else:  # "merchant"
        # 1 REC = 1000 kWh
        rec_unit_krw = (rec_krw_per_rec / 1000.0) * rec_weight
        effective_unit_price_krw = smp_krw_per_kwh + rec_unit_krw
        revenue_breakdown = {
            "mode": "merchant",
            "smp_krw_per_kwh": smp_krw_per_kwh,
            "rec_krw_per_rec": rec_krw_per_rec,
            "rec_weight": rec_weight,
            "rec_effective_krw_per_kwh": round(rec_unit_krw, 2),
            "effective_unit_price_krw_per_kwh": round(effective_unit_price_krw, 2),
            "double_counting_prevented": True
        }

    # 3. Analyze each curtailment scenario
    scenarios_result = []
    base_npv = None
    base_annual_rev = None
    
    for loss_rate in curtailment_scenarios:
        # Generation after curtailment
        effective_gen_kwh = annual_unconstrained_generation_kwh * (1.0 - loss_rate)
        year1_revenue = effective_gen_kwh * effective_unit_price_krw
        
        cf_metrics = calculate_cash_flows_and_metrics(
            capex_krw=capex_krw,
            annual_opex_krw=annual_opex_krw,
            annual_revenue_year1_krw=year1_revenue,
            project_years=project_years,
            discount_rate=discount_rate,
            annual_degradation_rate=0.005
        )
        
        npv = cf_metrics["npv_krw"]
        irr = cf_metrics["irr_pct"]
        payback = cf_metrics["payback_years"]
        
        if loss_rate == 0.0:
            base_npv = npv
            base_annual_rev = year1_revenue
            rev_loss_krw = 0
            rev_loss_pct = 0.0
            npv_loss_krw = 0
        else:
            rev_loss_krw = round(base_annual_rev - year1_revenue) if base_annual_rev else 0
            rev_loss_pct = round((loss_rate * 100.0), 1)
            npv_loss_krw = round(base_npv - npv) if base_npv else 0

        scenarios_result.append({
            "curtailment_rate": loss_rate,
            "curtailment_pct": f"{int(loss_rate * 100)}%",
            "annual_generation_kwh": round(effective_gen_kwh, 2),
            "annual_revenue_year1_krw": round(year1_revenue),
            "annual_revenue_loss_krw": rev_loss_krw,
            "revenue_loss_pct": rev_loss_pct,
            "npv_krw": npv,
            "npv_loss_krw": npv_loss_krw,
            "irr_pct": irr,
            "payback_years": payback,
            "cumulative_net_profit_krw": cf_metrics["cumulative_net_profit_krw"],
            "annual_records": cf_metrics["annual_records"]
        })

    return {
        "system_specs": {
            "module_count": module_count,
            "module_watt": module_watt,
            "dc_capacity_kw": dc_capacity_kw,
            "capex_krw": capex_krw,
            "annual_opex_krw": annual_opex_krw,
            "project_years": project_years,
            "discount_rate": discount_rate
        },
        "revenue_structure": revenue_breakdown,
        "unconstrained_annual_generation_kwh": round(annual_unconstrained_generation_kwh, 2),
        "scenarios": scenarios_result
    }
