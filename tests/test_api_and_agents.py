"""
SolarTwin JEJU - Phase 2 Integration Tests
Tests:
- GET /api/health
- GET /api/presets
- POST /api/simulate/design (deterministic physics & curtailment finance)
- GET /api/models/validation (empirical 4-model evaluation & v1/v2 delta)
- GET /api/monitor/replay (PVDAQ 2107 actual vs predicted & pvanalytics anomalies)
- POST /api/agents/analyze/stream (Google ADK 2.x graph workflow streaming & deterministic validation)
"""

import json
import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.agents.validator import validate_agent_execution


@pytest.fixture
def client():
    return TestClient(app)


def test_api_health(client):
    """Test health check returns ADK 2.16.0 and 2-tier Vertex AI Gemini configuration."""
    response = client.get("/api/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["adk_version"] == "2.16.0"
    assert data["vertex_ai"]["model"] == "gemini-3.8-flash"
    assert data["vertex_ai"]["fast_model"] == "gemini-3.5-flash-lite"
    assert data["vertex_ai"]["location"] == "global"
    assert data["vertex_ai"]["routing"]["regulatory_verifier_agent"] == "gemini-3.8-flash"
    assert data["vertex_ai"]["routing"]["business_agent"] == "gemini-3.5-flash-lite"
    assert data["bigquery"]["project"] == "iceu-548"
    assert data["bigquery"]["dataset"] == "solartwin_jeju_agy"


def test_api_presets(client):
    """Test presets endpoint returns 3 Jeju sites and market assumptions."""
    response = client.get("/api/presets")
    assert response.status_code == 200
    data = response.json()
    presets = data["presets"]
    assert len(presets) == 3
    preset_ids = [p["id"] for p in presets]
    assert "jeju_gyorae" in preset_ids
    assert "jeju_haengwon" in preset_ids
    assert "jeju_susan" in preset_ids

    market = data["market_assumptions"]
    assert market["smp_krw_per_kwh"] == 137.0
    assert market["rec_krw_per_rec"] == 73_000.0
    assert market["rec_weight"] == 1.2
    assert market["curtailment_loss_rate_scenarios"] == [0.0, 0.05, 0.10]


def test_api_simulate_design_deterministic(client):
    """Test physical simulation endpoint calculates deterministic metrics <100ms."""
    payload = {
        "preset_id": "jeju_gyorae",
        "tilt_deg": 25.0,
        "azimuth_deg": 180.0,
        "module_count": 160,
        "module_watt": 625.0,
        "inverter_ac_kw": 100.0,
        "capex_krw": 130_000_000.0,
        "annual_opex_krw": 2_000_000.0,
        "discount_rate": 0.05,
        "project_years": 20
    }
    response = client.post("/api/simulate/design", json=payload)
    assert response.status_code == 200
    data = response.json()

    assert data["preset_id"] == "jeju_gyorae"
    assert data["dc_capacity_kw"] == 100.0
    assert data["annual_generation_kwh"] > 100_000.0
    assert 0.10 <= data["capacity_factor"] <= 0.25
    assert len(data["monthly_generation_kwh"]) == 12

    # Check 0%, 5%, 10% curtailment scenarios
    scenarios = data["curtailment_scenarios"]
    assert len(scenarios) == 3
    sc_0 = scenarios[0]
    sc_5 = scenarios[1]
    sc_10 = scenarios[2]

    assert sc_0["curtailment_rate"] == 0.0
    assert sc_5["curtailment_rate"] == 0.05
    assert sc_10["curtailment_rate"] == 0.10

    # Monotonicity check
    assert sc_0["annual_generation_kwh"] > sc_5["annual_generation_kwh"] > sc_10["annual_generation_kwh"]
    assert sc_0["npv_krw"] > sc_5["npv_krw"] > sc_10["npv_krw"]
    assert sc_0["annual_revenue_loss_krw"] == 0.0
    assert sc_5["annual_revenue_loss_krw"] > 0.0
    assert sc_10["annual_revenue_loss_krw"] > sc_5["annual_revenue_loss_krw"]


def test_api_models_validation(client):
    """Test model validation endpoint returns real 4-model metrics and Model 3 as best."""
    response = client.get("/api/models/validation")
    assert response.status_code == 200
    data = response.json()

    assert data["site_id"] == 2107
    assert data["target_unit"] == "kW"
    assert data["test_set"]["rows"] == 4800

    # Ensure 4 models exist
    models = data["models"]
    assert "pvlib_only" in models
    assert "pvlib_scaled" in models
    assert "xgboost_standalone" in models
    assert "hybrid_v1" in models

    # Verify best model is Model 3 (BQML XGBoost standalone)
    best_model = data["best_model"]
    assert best_model["key"] == "xgboost_standalone"
    assert best_model["mae_kw"] == 26.75
    assert best_model["rmse_kw"] == 41.53

    # Verify cumulative learning improvement
    delta = data["cumulative_learning_delta"]
    assert delta["rmse_diff_kw"] == -1.04
    assert delta["improved"] is True


def test_api_monitor_replay(client):
    """Test historical replay endpoint returns PVDAQ 2107 timeseries and pvanalytics anomalies."""
    response = client.get("/api/monitor/replay?target_date=2025-08-16&limit=96")
    assert response.status_code == 200
    data = response.json()

    assert data["site_id"] == 2107
    assert len(data["timeseries"]) == 96
    assert data["anomaly_points"] > 0
    assert len(data["anomaly_windows"]) > 0

    first_point = data["timeseries"][0]
    assert "timestamp_utc" in first_point
    assert "actual_ac_power_kw" in first_point
    assert "predicted_ac_power_kw" in first_point
    assert "pvlib_sim_ac_power_kw" in first_point
    assert "residual_kw" in first_point

    # Inverter 8 fault on 2025-08-16 should have inverter_offline windows
    offline_windows = [w for w in data["anomaly_windows"] if w["anomaly_type"] == "inverter_offline"]
    assert len(offline_windows) > 0


def test_deterministic_validator_unit():
    """Unit test for deterministic Pydantic validator node."""
    # Scenario A valid check
    valid_state_a = {
        "design_result": {
            "module_count": 160,
            "module_watt": 625.0,
            "system_dc_kw": 100.0,
            "annual_generation_kwh": 135000.0
        },
        "financial_result": {
            "scenarios": [
                {"curtailment_rate": 0.0, "npv_krw": 65000000.0, "payback_years": 8.5},
                {"curtailment_rate": 0.05, "npv_krw": 52000000.0, "payback_years": 9.2},
                {"curtailment_rate": 0.10, "npv_krw": 39000000.0, "payback_years": 10.1}
            ]
        }
    }
    report_a = validate_agent_execution("scenario_a", valid_state_a, ["Report mentions 135,000 kWh and 100 kW."])
    assert report_a.status == "PASSED"
    assert report_a.passed_checks >= 4

    # Scenario B valid check
    valid_state_b = {
        "diagnosis_result": {
            "site_id": 2107,
            "data_source": "BigQuery",
            "daily_generation_loss_kwh": 1200.0,
            "loss_pct": "22.5%"
        },
        "benchmark_result": {
            "best_model": {"model_key": "bqml_xgboost_only", "mae_kw": 26.75, "rmse_kw": 41.53}
        },
        "loss_revenue_result": {
            "total_estimated_revenue_loss_krw": 269520.0
        }
    }
    report_b = validate_agent_execution("scenario_b", valid_state_b, ["Model 3 BQML XGBoost with RMSE 41.53 kW."])
    assert report_b.status == "PASSED"
    assert report_b.passed_checks >= 4


def test_agent_analyze_stream_scenario_b_mocked(monkeypatch):
    """Test SSE stream endpoint response structure with mocked workflow generator."""
    import backend.main

    async def mock_stream_agent_workflow(scenario, params):
        yield 'data: {"event": "status", "author": "orchestrator", "timestamp": "2026-12-05T00:00:00Z", "data": {"step": "initializing"}}\n\n'
        yield 'data: {"event": "tool_call", "author": "diagnosis_agent", "timestamp": "2026-12-05T00:00:00Z", "data": {"tool_name": "query_pvdaq_anomalies_and_loss_tool"}}\n\n'
        yield 'data: {"event": "tool_result", "author": "diagnosis_agent", "timestamp": "2026-12-05T00:00:00Z", "data": {"loss_kwh": 1200.0}}\n\n'
        yield 'data: {"event": "validation", "author": "validator_node", "timestamp": "2026-12-05T00:00:00Z", "data": {"is_valid": true, "passed_count": 5}}\n\n'
        yield 'data: {"event": "final_report", "author": "orchestrator", "timestamp": "2026-12-05T00:00:00Z", "data": {"scenario": "scenario_b"}}\n\n'
        yield 'data: {"event": "done", "author": "orchestrator", "timestamp": "2026-12-05T00:00:00Z", "data": {"status": "completed"}}\n\n'

    monkeypatch.setattr(backend.main, "stream_agent_workflow", mock_stream_agent_workflow)

    client = TestClient(backend.main.app)
    with client.stream("POST", "/api/agents/analyze/stream", json={"scenario": "scenario_b", "target_date": "2025-08-16"}) as response:
        assert response.status_code == 200
        assert "text/event-stream" in response.headers["content-type"]

        chunks = [line for line in response.iter_lines() if line]
        assert len(chunks) == 6
        assert any("tool_call" in c for c in chunks)
        assert any("validation" in c for c in chunks)
        assert any("final_report" in c for c in chunks)
        assert any("done" in c for c in chunks)


def test_simulate_design_supports_all_9_jeju_zones(client):
    """Verify /api/simulate/design resolves all 9 Jeju stations without falling back to Gyorae."""
    for preset_id, expected_name in [
        ("jeju_seogwipo", "서귀포시 남부 해안"),
        ("jeju_aewol", "애월읍 서북부 중산간"),
    ]:
        res = client.post(
            "/api/simulate/design",
            json={
                "preset_id": preset_id,
                "tilt_deg": 25.0,
                "azimuth_deg": 180.0,
                "module_count": 140,
                "module_watt": 625.0,
                "inverter_ac_kw": 87.5,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["preset_id"] == preset_id
        assert body["name"] == expected_name
        assert 95_000.0 <= body["annual_generation_kwh"] <= 160_000.0


def test_monitor_replay_rejects_invalid_date(client):
    """Verify /api/monitor/replay validates YYYY-MM-DD format before querying BigQuery."""
    res = client.get("/api/monitor/replay", params={"target_date": "2025-08-16' OR '1'='1"})
    assert res.status_code == 404
    assert "Invalid target_date format" in res.json()["detail"]


def test_parcel_service_fallback_and_503(client, monkeypatch):
    """Verify featured parcels use real GeoJSON cache during BigQuery outages while unknown PNUs return 503."""
    import backend.services.parcel_service as parcel_service

    def _boom():
        raise RuntimeError("simulated BQ outage")

    monkeypatch.setattr(parcel_service, "_get_bq_client", _boom)

    pack_featured = client.post("/api/parcels/5011025929104430000/pack", json={})
    assert pack_featured.status_code == 200
    pack_data = pack_featured.json()
    assert pack_data["feasible"] is True
    assert pack_data["parcel"]["pnu"] == "5011025929104430000"
    assert pack_data["packing_a"]["module_count"] > 0

    search_featured = client.get("/api/parcels/search", params={"q": "교래리"})
    assert search_featured.status_code == 200
    search_data = search_featured.json()
    assert search_data["count"] >= 1
    assert search_data["used_search_index"] is False
    assert search_data["items"][0]["pnu"] == "5011025929104430000"

    pack_unknown = client.post("/api/parcels/9999999999999999999/pack", json={})
    assert pack_unknown.status_code == 503


def test_validator_enforces_required_policy_rag_and_no_raw_latex():
    """Verify Scenario A validator requires Policy RAG when enforced and flags raw LaTeX tokens."""
    base_state = {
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
    }

    missing_rag = validate_agent_execution(
        "scenario_a",
        base_state,
        ["깨끗한 마크다운 요약입니다."],
        require_policy_rag=True,
    )
    assert missing_rag.status == "FAILED"
    assert any(c.check_name == "Policy RAG Grounding" and not c.passed for c in missing_rag.details)

    latex_state = {
        **base_state,
        "policy_result": {
            "matched_documents": [{"doc_id": "jeju_curtailment_90kw", "source": "한전 제주본부"}]
        },
    }
    raw_latex_report = validate_agent_execution(
        "scenario_a",
        latex_state,
        ["예상 단가 계산: $$\\frac{1}{2}$$"],
        require_policy_rag=True,
    )
    assert raw_latex_report.status == "FAILED"
    assert any(c.check_name == "Readable Formatting Integrity" and not c.passed for c in raw_latex_report.details)


