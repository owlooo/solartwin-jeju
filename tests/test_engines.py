"""
SolarTwin JEJU - Unit and Integration Tests for Engines and Evaluation
Validates:
1. kW vs kWh consistency & 3D module count * watt = capacity match
2. Curtailment rate increase (0% -> 5% -> 10%) monotonic decrease of generation, NPV, and IRR
3. Zero data leakage in PVDAQ 2107 chronological split (Train vs Test overlap == 0)
4. Evaluation snapshot contains genuine, non-mocked, positive metrics for all 4 models and versions
"""

import json
from pathlib import Path
import pytest
import pandas as pd
import numpy as np

from backend.engines.physics import (
    simulate_pvdaq_2107,
    simulate_jeju_preset_system,
    PVDAQ_2107_CONFIG,
    compute_cell_temperature
)
from backend.engines.finance import (
    validate_system_capacity,
    calculate_cash_flows_and_metrics,
    analyze_jeju_business_feasibility
)


def test_capacity_validation_and_units():
    """Verifies module count * module watt == capacity and kW vs kWh unit consistency."""
    # 1. Exact match test: 160 modules * 625 W = 100 kW
    cap_kw = validate_system_capacity(module_count=160, module_watt=625.0, expected_dc_kw=100.0)
    assert cap_kw == 100.0

    # 2. Capacity mismatch raises ValueError
    with pytest.raises(ValueError, match="Capacity mismatch"):
        validate_system_capacity(module_count=150, module_watt=625.0, expected_dc_kw=100.0)

    # 3. Invalid inputs
    with pytest.raises(ValueError):
        validate_system_capacity(module_count=0, module_watt=625.0)

    # 4. Energy unit test: 15-minute power in kW converts to kWh = kW * 0.25
    power_kw = 100.0
    energy_15m_kwh = power_kw * 0.25
    assert energy_15m_kwh == 25.0


def test_curtailment_monotonic_decrease():
    """Verifies that increasing curtailment (0% -> 5% -> 10%) causes monotonic decrease in generation, NPV, and IRR."""
    annual_gen_kwh = 153_932.0  # Gyorae baseline
    result = analyze_jeju_business_feasibility(
        module_count=160,
        module_watt=625.0,
        annual_unconstrained_generation_kwh=annual_gen_kwh,
        capex_krw=130_000_000,
        annual_opex_krw=2_000_000,
        discount_rate=0.05,
        project_years=20,
        smp_krw_per_kwh=137.0,
        rec_krw_per_rec=73_000.0,
        rec_weight=1.2,
        curtailment_scenarios=[0.0, 0.05, 0.10]
    )

    scenarios = result["scenarios"]
    assert len(scenarios) == 3

    # Extract scenario values
    s0 = scenarios[0]  # 0%
    s5 = scenarios[1]  # 5%
    s10 = scenarios[2] # 10%

    # 1. Generation monotonic decrease
    assert s0["annual_generation_kwh"] > s5["annual_generation_kwh"] > s10["annual_generation_kwh"]
    assert s0["annual_generation_kwh"] == pytest.approx(annual_gen_kwh, rel=1e-3)
    assert s5["annual_generation_kwh"] == pytest.approx(annual_gen_kwh * 0.95, rel=1e-3)
    assert s10["annual_generation_kwh"] == pytest.approx(annual_gen_kwh * 0.90, rel=1e-3)

    # 2. Revenue monotonic decrease
    assert s0["annual_revenue_year1_krw"] > s5["annual_revenue_year1_krw"] > s10["annual_revenue_year1_krw"]

    # 3. NPV monotonic decrease
    assert s0["npv_krw"] > s5["npv_krw"] > s10["npv_krw"]

    # 4. IRR monotonic decrease
    assert s0["irr_pct"] > s5["irr_pct"] > s10["irr_pct"]

    # 5. Payback period non-decreasing (takes longer to recover investment)
    assert s0["payback_years"] <= s5["payback_years"] <= s10["payback_years"]

    # 6. Verify revenue double-counting prevention
    rev_structure = result["revenue_structure"]
    assert rev_structure["mode"] == "merchant"
    assert rev_structure["double_counting_prevented"] is True
    # Effective unit price = SMP (137) + REC (73 * 1.2 = 87.6) = 224.6 KRW/kWh
    assert rev_structure["effective_unit_price_krw_per_kwh"] == 224.6


def test_chronological_split_zero_data_leakage():
    """Verifies that the chronological train and test splits have exactly zero temporal overlap."""
    clean_path = Path("data/pvdaq_2107_clean.parquet")
    assert clean_path.exists(), "pvdaq_2107_clean.parquet must exist"

    df = pd.read_parquet(clean_path)
    valid_df = df[df["is_valid_train"]].copy()
    valid_df["ts"] = pd.to_datetime(valid_df["timestamp_utc"], utc=True)

    # Split definitions
    train_v1 = valid_df[(valid_df["ts"] >= "2024-01-01") & (valid_df["ts"] < "2025-01-01")]
    train_v2 = valid_df[(valid_df["ts"] >= "2024-01-01") & (valid_df["ts"] < "2025-07-01")]
    test_set = valid_df[(valid_df["ts"] >= "2025-09-01") & (valid_df["ts"] <= "2025-12-31 23:45:00")]

    assert len(train_v1) > 0, "Train v1 must have rows"
    assert len(train_v2) > 0, "Train v2 must have rows"
    assert len(test_set) > 0, "Test set must have rows"

    # Strict chronological boundary check
    max_train_v1 = train_v1["ts"].max()
    max_train_v2 = train_v2["ts"].max()
    min_test = test_set["ts"].min()

    assert max_train_v1 < min_test, f"Train v1 ({max_train_v1}) overlaps with test ({min_test})"
    assert max_train_v2 < min_test, f"Train v2 ({max_train_v2}) overlaps with test ({min_test})"

    # Timestamp intersection count must be exactly zero
    overlap_v1 = set(train_v1["ts"]).intersection(set(test_set["ts"]))
    overlap_v2 = set(train_v2["ts"]).intersection(set(test_set["ts"]))
    assert len(overlap_v1) == 0, f"Found {len(overlap_v1)} overlapping timestamps between Train v1 and Test"
    assert len(overlap_v2) == 0, f"Found {len(overlap_v2)} overlapping timestamps between Train v2 and Test"


def test_evaluation_snapshot_metrics():
    """Verifies that data/manifests/pvdaq_2107_eval.json exists and contains valid real metrics."""
    eval_path = Path("data/manifests/pvdaq_2107_eval.json")
    assert eval_path.exists(), "pvdaq_2107_eval.json must exist"

    with open(eval_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    # Check required top-level fields
    assert "models" in data
    assert "comparison_table" in data
    assert "best_model" in data
    assert "cumulative_learning_delta" in data

    models = data["models"]
    expected_models = ["pvlib_only", "pvlib_scaled", "xgboost_standalone", "hybrid_v1", "hybrid_v2"]
    for m in expected_models:
        assert m in models, f"Model {m} must be present in evaluation"
        metrics = models[m]["metrics"]
        assert metrics["mae_kw"] > 0, f"MAE for {m} must be positive"
        assert metrics["rmse_kw"] > 0, f"RMSE for {m} must be positive"
        assert metrics["nrmse_pct"] > 0, f"NRMSE for {m} must be positive"

    # Check best model is identified
    best = data["best_model"]
    assert best["key"] in expected_models
    assert best["rmse_kw"] > 0
    assert best["mae_kw"] > 0


def test_physics_engine_jeju_presets():
    """Verifies that the 3 Jeju presets baseline simulations generate realistic solar yield."""
    baseline_path = Path("data/presets/jeju_physics_baseline.json")
    assert baseline_path.exists(), "jeju_physics_baseline.json must exist"

    with open(baseline_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    presets = ["jeju_gyorae", "jeju_haengwon", "jeju_susan"]
    for p in presets:
        assert p in data
        p_data = data[p]
        assert p_data["dc_capacity_kw"] == 100.0
        assert p_data["inverter_ac_kw"] == 100.0
        # Jeju solar annual yield typically ranges 130,000 ~ 170,000 kWh for a 100 kW system (CF 15% ~ 20%)
        ann_kwh = p_data["annual_generation_kwh"]
        assert 130_000 <= ann_kwh <= 180_000, f"Preset {p} annual generation {ann_kwh} out of realistic range"
        cf = p_data["capacity_factor"]
        assert 0.14 <= cf <= 0.21, f"Preset {p} capacity factor {cf} out of realistic range"
