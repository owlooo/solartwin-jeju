"""Tests for RPS REC weight tiers, PVWatts 14% system losses, cumulative net profit, and Jeju Policy RAG."""

from pathlib import Path
import pandas as pd
import pytest

from backend.agents.validator import validate_agent_execution
from backend.agents.workflow import build_scenario_workflow, create_gemini_model
from backend.engines.finance import (
    calculate_cash_flows_and_metrics,
    compute_jeju_rps_rec_weight,
)
from backend.engines.physics import simulate_jeju_preset_system
from backend.tools.policy_rag import search_jeju_solar_policy_rag_tool


def test_rps_tiered_and_forest_rec_weights():
    assert compute_jeju_rps_rec_weight(87.5, "전") == 1.2
    assert compute_jeju_rps_rec_weight(100.0, "답") == 1.2
    # (100 * 1.2 + 122.5 * 1.0) / 222.5 = 242.5 / 222.5 = 1.0899
    assert compute_jeju_rps_rec_weight(222.5, "전") == pytest.approx(1.0899, abs=1e-4)
    # Forest land (임야) receives 0.5 regardless of size
    assert compute_jeju_rps_rec_weight(87.5, "임") == 0.5
    assert compute_jeju_rps_rec_weight(222.5, "임") == 0.5


def test_physics_system_losses_realistic_jeju_hours():
    weather_path = Path("data/presets/jeju_weather_jeju_gyorae.parquet")
    assert weather_path.exists()
    weather_df = pd.read_parquet(weather_path)

    res_default = simulate_jeju_preset_system(
        lat=33.4351,
        lon=126.6886,
        tilt_deg=25.0,
        azimuth_deg=180.0,
        module_count=140,
        module_watt=625.0,
        inverter_ac_kw=87.5,
        weather_df=weather_df,
    )
    daily_hours = res_default["annual_generation_kwh"] / (87.5 * 365.0)
    assert 3.0 <= daily_hours <= 4.0

    res_ideal = simulate_jeju_preset_system(
        lat=33.4351,
        lon=126.6886,
        tilt_deg=25.0,
        azimuth_deg=180.0,
        module_count=140,
        module_watt=625.0,
        inverter_ac_kw=87.5,
        weather_df=weather_df,
        system_losses_pct=0.0,
    )
    assert res_default["annual_generation_kwh"] == pytest.approx(
        res_ideal["annual_generation_kwh"] * 0.86, rel=0.02
    )


def test_cash_flow_returns_cumulative_net_profit_distinct_from_npv():
    metrics = calculate_cash_flows_and_metrics(
        capex_krw=115_250_000,
        annual_opex_krw=1_870_000,
        annual_revenue_year1_krw=26_000_000,
        project_years=20,
        discount_rate=0.05,
    )
    assert "cumulative_net_profit_krw" in metrics
    assert metrics["cumulative_net_profit_krw"] > metrics["npv_krw"] > 0


def test_policy_rag_retrieval_by_jimok_and_capacity():
    res_farm_large = search_jeju_solar_policy_rag_tool(
        query="전력거래 출력제어 REC 가중치 인허가",
        jimok="전",
        dc_capacity_kw=222.5,
        parcel_address="제주특별자치도 제주시 조천읍 교래리 443",
    )
    assert res_farm_large["requires_curtailment_control"] is True
    assert res_farm_large["applicable_rec_weight"] == pytest.approx(1.0899, abs=1e-4)
    doc_ids = {d["doc_id"] for d in res_farm_large["matched_documents"]}
    assert "jeju_curtailment_90kw" in doc_ids
    assert "rps_rec_weight_tiers" in doc_ids
    assert "land_category_permitting_farmland" in doc_ids
    assert all(d.get("source") for d in res_farm_large["matched_documents"])

    res_forest_small = search_jeju_solar_policy_rag_tool(
        query="인허가 산지 개발행위",
        jimok="임",
        dc_capacity_kw=87.5,
    )
    assert res_forest_small["requires_curtailment_control"] is False
    assert res_forest_small["applicable_rec_weight"] == 0.5
    forest_ids = [d["doc_id"] for d in res_forest_small["matched_documents"]]
    assert "land_category_permitting_forest_and_dev" in forest_ids


def test_validator_and_parallel_scenario_a_graph():
    workflow = build_scenario_workflow("scenario_a", create_gemini_model())
    assert len(workflow.sub_agents) == 2
    assert workflow.sub_agents[0].name == "design_agent"
    assert len(workflow.sub_agents[1].sub_agents) == 2

    policy_res = search_jeju_solar_policy_rag_tool(
        query="제주 태양광 출력제어 인허가",
        jimok="전",
        dc_capacity_kw=87.5,
    )
    report = validate_agent_execution(
        scenario="scenario_a",
        shared_state={
            "design_result": {
                "module_count": 140,
                "module_watt": 625.0,
                "system_dc_kw": 87.5,
                "annual_generation_kwh": 116_000.0,
            },
            "financial_result": {
                "scenarios": [
                    {"npv_krw": 160_000_000},
                    {"npv_krw": 145_000_000},
                    {"npv_krw": 130_000_000},
                ]
            },
            "policy_result": policy_res,
        },
        agent_texts=["Jeju investment & policy briefing verified."],
    )
    assert report.is_valid
    assert any(c.check_name == "Policy RAG Grounding" and c.passed for c in report.details)


def test_nine_jeju_weather_zones_and_terrain_horizon_shading():
    import json
    from backend.engines.parcel_packing import (
        JEJU_WEATHER_STATIONS,
        find_nearest_jeju_weather_preset,
    )

    assert len(JEJU_WEATHER_STATIONS) == 9
    for pid in JEJU_WEATHER_STATIONS:
        assert Path(f"data/presets/jeju_weather_{pid}.parquet").exists()

    horizons_path = Path("data/presets/jeju_horizons.json")
    assert horizons_path.exists()
    with open(horizons_path, "r", encoding="utf-8") as f:
        horizons = json.load(f)
    assert set(JEJU_WEATHER_STATIONS.keys()).issubset(set(horizons.keys()))

    assert find_nearest_jeju_weather_preset(33.2541, 126.5601)["preset_id"] == "jeju_seogwipo"
    assert find_nearest_jeju_weather_preset(33.2271, 126.2512)["preset_id"] == "jeju_daejeong"

    weather_df = pd.read_parquet("data/presets/jeju_weather_jeju_city.parquet")
    hz_profile = {float(k): float(v) for k, v in horizons["jeju_city"]["profile"].items()}

    sim_flat = simulate_jeju_preset_system(
        lat=33.4996,
        lon=126.5312,
        tilt_deg=25.0,
        azimuth_deg=180.0,
        module_count=140,
        module_watt=625.0,
        inverter_ac_kw=87.5,
        weather_df=weather_df,
        horizon_profile=None,
    )
    sim_terrain = simulate_jeju_preset_system(
        lat=33.4996,
        lon=126.5312,
        tilt_deg=25.0,
        azimuth_deg=180.0,
        module_count=140,
        module_watt=625.0,
        inverter_ac_kw=87.5,
        weather_df=weather_df,
        horizon_profile=hz_profile,
    )
    assert sim_terrain["horizon_shaded_hours"] > 0
    assert sim_terrain["annual_generation_kwh"] <= sim_flat["annual_generation_kwh"]
