"""
SolarTwin JEJU - FastAPI Main Application
Provides:
- GET /api/health : Health check, ADK version, Vertex AI model info, BigQuery dataset
- GET /api/presets : Jeju 3 site presets with market assumptions
- POST /api/simulate/design : Instant deterministic physical & curtailment financial simulation (<100ms, NO LLM)
- GET /api/models/validation : Empirical 4-model comparison and v1/v2 continuous learning evaluation (Model 3 XGBoost best)
- GET /api/monitor/replay : Historical PVDAQ 2107 actual vs predicted time series and pvanalytics anomaly windows
- POST /api/agents/analyze/stream : Google ADK 2.16.0 Multi-Agent Collaboration Graph SSE streaming
- Static files serving for frontend build if present
"""

import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Any, List, Optional

import pandas as pd
from fastapi import FastAPI, Query, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.schemas.contracts import (
    PresetsResponse,
    PhysicalSimulationRequest,
    PhysicalSimulationResponse,
    CurtailmentScenarioItem,
    MLCompareResponse,
    MonitorReplayResponse,
    MonitorReplayItem,
    AnomalyWindowItem,
    AgentAnalyzeStreamRequest,
    ParcelSearchItem,
    ParcelSearchResponse,
    FeaturedParcelItem,
    FeaturedParcelsResponse,
    ParcelPackRequest,
    NearestWeatherInfo,
    ParcelPackResponse,
)
from backend.engines.physics import simulate_jeju_preset_system
from backend.engines.finance import (
    analyze_jeju_business_feasibility,
    compute_jeju_rps_rec_weight,
)
from backend.engines.parcel_packing import (
    JEJU_WEATHER_STATIONS,
    pack_solar_modules_in_parcel,
    find_nearest_jeju_weather_preset,
)
from backend.services.parcel_service import (
    FEATURED_PARCELS,
    ParcelServiceUnavailableError,
    search_jeju_parcels,
    get_parcel_with_geometry_by_pnu,
)
from backend.tools.solar_tools import (
    get_model_validation_benchmark_tool,
    load_pvdaq_clean_df,
    query_pvdaq_anomalies_and_loss_tool,
    GCP_PROJECT,
    BQ_DATASET,
    PARQUET_CLEAN_PATH
)
from backend.agents.workflow import (
    stream_agent_workflow,
    VERTEX_MODEL,
    VERTEX_FAST_MODEL,
    VERTEX_LOCATION,
    VERTEX_MODEL_ROUTING,
)

# Configure Logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("solartwin_api")

app = FastAPI(
    title="제주해봄 API",
    version="0.1.0",
    description="제주 특화 태양광 AI 디지털 트윈 백엔드 (FastAPI + Google ADK 2.16.0 + BigQuery ML + Vertex AI)"
)

# CORS Middleware (Allow all origins for frontend development)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
PRESETS_DIR = PROJECT_ROOT / "data" / "presets"
PRESETS_FILE = PRESETS_DIR / "jeju_presets.json"
EVAL_FILE = PROJECT_ROOT / "data" / "manifests" / "pvdaq_2107_eval.json"


# ---------------------------------------------------------------------------
# 1. Health Check
# ---------------------------------------------------------------------------
@app.get("/api/health", summary="Health check and environment status")
def get_health() -> Dict[str, Any]:
    """Returns service health, ADK version, Vertex AI model configuration, and BigQuery connection details."""
    return {
        "status": "ok",
        "version": "0.1.0",
        "adk_version": "2.16.0",
        "vertex_ai": {
            "model": VERTEX_MODEL,
            "fast_model": VERTEX_FAST_MODEL,
            "location": VERTEX_LOCATION,
            "routing": VERTEX_MODEL_ROUTING,
        },
        "bigquery": {
            "project": GCP_PROJECT,
            "dataset": BQ_DATASET
        },
        "timestamp": datetime.now(timezone.utc).isoformat()
    }


# ---------------------------------------------------------------------------
# 2. Jeju Presets
# ---------------------------------------------------------------------------
@app.get("/api/presets", response_model=PresetsResponse, summary="Get Jeju 3 presets and market parameters")
def get_presets() -> PresetsResponse:
    """Returns the 3 predefined Jeju site presets (Gyorae, Haengwon, Susan) and market assumptions."""
    if PRESETS_FILE.exists():
        with open(PRESETS_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
            return PresetsResponse(**data)
    
    # Fallback to hardcoded defaults if file missing
    return PresetsResponse(
        presets=[
            {
                "id": "jeju_gyorae",
                "name": "조천읍 교래리 중산간",
                "lat": 33.4351,
                "lon": 126.6886,
                "module_count": 160,
                "module_watt": 625.0,
                "inverter_ac_kw": 100.0,
                "tilt_deg": 25.0,
                "azimuth_deg": 180.0
            },
            {
                "id": "jeju_haengwon",
                "name": "구좌읍 행원리 동북부 해안",
                "lat": 33.5574,
                "lon": 126.8090,
                "module_count": 160,
                "module_watt": 625.0,
                "inverter_ac_kw": 100.0,
                "tilt_deg": 25.0,
                "azimuth_deg": 180.0
            },
            {
                "id": "jeju_susan",
                "name": "성산읍 수산리 동부 내륙",
                "lat": 33.4467,
                "lon": 126.8803,
                "module_count": 160,
                "module_watt": 625.0,
                "inverter_ac_kw": 100.0,
                "tilt_deg": 25.0,
                "azimuth_deg": 180.0
            }
        ],
        market_assumptions={
            "smp_krw_per_kwh": 137.0,
            "rec_krw_per_rec": 73_000.0,
            "rec_weight": 1.2,
            "project_years": 20,
            "discount_rate": 0.05,
            "capex_krw": 130_000_000.0,
            "annual_opex_krw": 2_000_000.0,
            "curtailment_loss_rate_scenarios": [0.0, 0.05, 0.10]
        }
    )


_WEATHER_CACHE: Dict[str, pd.DataFrame] = {}
_HORIZONS_DATA: Optional[Dict[str, Any]] = None


def _load_weather_df(preset_id: str) -> pd.DataFrame:
    if preset_id in _WEATHER_CACHE:
        return _WEATHER_CACHE[preset_id]
    weather_file = PRESETS_DIR / f"jeju_weather_{preset_id}.parquet"
    if not weather_file.exists():
        weather_file = PRESETS_DIR / "jeju_weather_jeju_gyorae.parquet"
    df = pd.read_parquet(weather_file)
    _WEATHER_CACHE[preset_id] = df
    return df


def _load_horizon_profile(preset_id: str) -> Optional[Dict[float, float]]:
    global _HORIZONS_DATA
    if _HORIZONS_DATA is None:
        horizons_file = PRESETS_DIR / "jeju_horizons.json"
        if horizons_file.exists():
            with open(horizons_file, "r", encoding="utf-8") as f:
                _HORIZONS_DATA = json.load(f)
        else:
            _HORIZONS_DATA = {}
    entry = _HORIZONS_DATA.get(preset_id)
    if not entry or not isinstance(entry.get("profile"), dict):
        return None
    return {float(k): float(v) for k, v in entry["profile"].items()}


def _run_simulation_core(
    *,
    preset_id: str,
    site_name: str,
    lat: float,
    lon: float,
    weather_preset_id: str,
    tilt_deg: float,
    azimuth_deg: float,
    module_count: int,
    module_watt: float,
    inverter_ac_kw: float,
    capex_krw: float,
    annual_opex_krw: float,
    discount_rate: float = 0.05,
    project_years: int = 20,
    smp_krw_per_kwh: float = 137.0,
    rec_krw_per_rec: float = 73_000.0,
    rec_weight: float = 1.2,
) -> PhysicalSimulationResponse:
    weather_df = _load_weather_df(weather_preset_id)
    horizon_profile = _load_horizon_profile(weather_preset_id)

    phys_res = simulate_jeju_preset_system(
        lat=lat,
        lon=lon,
        tilt_deg=tilt_deg,
        azimuth_deg=azimuth_deg,
        module_count=module_count,
        module_watt=module_watt,
        inverter_ac_kw=inverter_ac_kw,
        weather_df=weather_df,
        horizon_profile=horizon_profile,
    )

    fin_res = analyze_jeju_business_feasibility(
        module_count=module_count,
        module_watt=module_watt,
        annual_unconstrained_generation_kwh=phys_res["annual_generation_kwh"],
        capex_krw=capex_krw,
        annual_opex_krw=annual_opex_krw,
        discount_rate=discount_rate,
        project_years=project_years,
        revenue_mode="merchant",
        smp_krw_per_kwh=smp_krw_per_kwh,
        rec_krw_per_rec=rec_krw_per_rec,
        rec_weight=rec_weight,
        curtailment_scenarios=[0.0, 0.05, 0.10],
    )

    curtailment_items = []
    scenarios_list = fin_res.get("scenarios", fin_res.get("curtailment_scenarios", []))
    for sc in scenarios_list:
        curtailment_items.append(CurtailmentScenarioItem(
            curtailment_rate=sc["curtailment_rate"],
            curtailment_pct=sc["curtailment_pct"],
            annual_generation_kwh=sc["annual_generation_kwh"],
            annual_revenue_year1_krw=sc["annual_revenue_year1_krw"],
            annual_revenue_loss_krw=sc["annual_revenue_loss_krw"],
            revenue_loss_pct=sc["revenue_loss_pct"],
            npv_krw=sc["npv_krw"],
            npv_loss_krw=sc["npv_loss_krw"],
            irr_pct=sc["irr_pct"],
            payback_years=sc["payback_years"],
            cumulative_net_profit_krw=sc.get("cumulative_net_profit_krw"),
        ))

    return PhysicalSimulationResponse(
        preset_id=preset_id,
        name=site_name,
        dc_capacity_kw=phys_res["system_dc_kw"],
        inverter_ac_kw=inverter_ac_kw,
        annual_generation_kwh=phys_res["annual_generation_kwh"],
        capacity_factor=phys_res["capacity_factor"],
        monthly_generation_kwh=phys_res["monthly_generation_kwh"],
        financials={
            "effective_unit_price_krw_per_kwh": fin_res["revenue_structure"]["effective_unit_price_krw_per_kwh"],
            "smp_krw_per_kwh": fin_res["revenue_structure"]["smp_krw_per_kwh"],
            "rec_krw_per_rec": fin_res["revenue_structure"]["rec_krw_per_rec"],
            "rec_weight": fin_res["revenue_structure"]["rec_weight"],
            "capex_krw": capex_krw,
            "annual_opex_krw": annual_opex_krw,
            "discount_rate": discount_rate,
            "project_years": project_years,
        },
        curtailment_scenarios=curtailment_items,
    )


# ---------------------------------------------------------------------------
# 3. Deterministic Physical & Financial Simulation (Screen 1, Ultra-Fast <100ms, NO LLM)
# ---------------------------------------------------------------------------
@app.post("/api/simulate/design", response_model=PhysicalSimulationResponse, summary="Instant deterministic design & curtailment simulation")
def simulate_design(req: PhysicalSimulationRequest) -> PhysicalSimulationResponse:
    """
    Computes exact physical generation via pvlib and financial returns (NPV, IRR, Payback)
    across 0%, 5%, and 10% curtailment scenarios in <100ms.
    Strictly deterministic - does NOT call any LLM or external network APIs.
    """
    resolved_preset_id = req.preset_id if req.preset_id in JEJU_WEATHER_STATIONS else "jeju_gyorae"
    lat, lon, site_name = JEJU_WEATHER_STATIONS[resolved_preset_id]
    weather_preset_id = resolved_preset_id

    if req.custom_lat is not None and req.custom_lon is not None:
        lat = req.custom_lat
        lon = req.custom_lon
        nearest = find_nearest_jeju_weather_preset(lat, lon)
        weather_preset_id = nearest["preset_id"]

    return _run_simulation_core(
        preset_id=resolved_preset_id,
        site_name=site_name,
        lat=lat,
        lon=lon,
        weather_preset_id=weather_preset_id,
        tilt_deg=req.tilt_deg,
        azimuth_deg=req.azimuth_deg,
        module_count=req.module_count,
        module_watt=req.module_watt,
        inverter_ac_kw=req.inverter_ac_kw,
        capex_krw=req.capex_krw,
        annual_opex_krw=req.annual_opex_krw,
        discount_rate=req.discount_rate,
        project_years=req.project_years,
        smp_krw_per_kwh=req.smp_krw_per_kwh,
        rec_krw_per_rec=req.rec_krw_per_rec,
        rec_weight=req.rec_weight,
    )


# ---------------------------------------------------------------------------
# 3-B. Phase 5-1: Jeju Cadastral Parcel Search, Featured Parcels & Auto-Packing
# ---------------------------------------------------------------------------
@app.get("/api/parcels/search", response_model=ParcelSearchResponse, summary="Search Jeju cadastral parcels via BigQuery GIS (lightweight, no geom)")
def api_search_parcels(
    q: str = Query(..., min_length=1, description="Address/jibun search query (e.g. 교래리, 조천읍 교래리 443)"),
    limit: int = Query(10, ge=1, le=50, description="Maximum number of results to return"),
) -> ParcelSearchResponse:
    try:
        rows, used_index = search_jeju_parcels(query=q, limit=limit)
    except ParcelServiceUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    items = [ParcelSearchItem(**r) for r in rows]
    return ParcelSearchResponse(
        query=q.strip(),
        count=len(items),
        used_search_index=used_index,
        items=items,
    )


@app.get("/api/parcels/featured", response_model=FeaturedParcelsResponse, summary="Get 3 verified featured Jeju flat parcels (Gyorae, Haengwon, Susan)")
def api_featured_parcels() -> FeaturedParcelsResponse:
    return FeaturedParcelsResponse(items=[FeaturedParcelItem(**p) for p in FEATURED_PARCELS])


@app.post("/api/parcels/{pnu}/pack", response_model=ParcelPackResponse, summary="Auto-pack solar modules inside a real Jeju cadastral parcel polygon and simulate Strategy A & B")
def api_pack_parcel(pnu: str, req: Optional[ParcelPackRequest] = None) -> ParcelPackResponse:
    req = req or ParcelPackRequest()
    try:
        parcel_row = get_parcel_with_geometry_by_pnu(pnu)
    except ParcelServiceUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    if not parcel_row or not parcel_row.get("geojson"):
        raise HTTPException(status_code=404, detail=f"Parcel PNU '{pnu}' not found in BigQuery GIS.")

    parcel_geojson = parcel_row["geojson"]
    parcel_meta = ParcelSearchItem(
        pnu=parcel_row["pnu"],
        full_address=parcel_row["full_address"],
        eupmyeondong=parcel_row["eupmyeondong"],
        jibun_norm=parcel_row["jibun_norm"],
        jimok=parcel_row["jimok"],
        area_sqm=parcel_row["area_sqm"],
        centroid_lat=parcel_row["centroid_lat"],
        centroid_lon=parcel_row["centroid_lon"],
    )

    nearest_weather = find_nearest_jeju_weather_preset(parcel_meta.centroid_lat, parcel_meta.centroid_lon)
    pack_res = pack_solar_modules_in_parcel(
        geojson_geom=parcel_geojson,
        tilt_deg=req.tilt_deg,
        azimuth_deg=req.azimuth_deg,
        boundary_setback_m=req.boundary_setback_m,
    )

    sim_a: Optional[PhysicalSimulationResponse] = None
    sim_b: Optional[PhysicalSimulationResponse] = None

    if pack_res["feasible"] and pack_res["strategy_a"] and pack_res["strategy_b"]:
        pa = pack_res["strategy_a"]
        pb = pack_res["strategy_b"]
        rec_a = compute_jeju_rps_rec_weight(pa["dc_capacity_kw"], parcel_meta.jimok)
        rec_b = compute_jeju_rps_rec_weight(pb["dc_capacity_kw"], parcel_meta.jimok)

        sim_a = _run_simulation_core(
            preset_id=nearest_weather["preset_id"],
            site_name=parcel_meta.full_address,
            lat=parcel_meta.centroid_lat,
            lon=parcel_meta.centroid_lon,
            weather_preset_id=nearest_weather["preset_id"],
            tilt_deg=req.tilt_deg,
            azimuth_deg=req.azimuth_deg,
            module_count=pa["module_count"],
            module_watt=pa["module_watt"],
            inverter_ac_kw=pa["inverter_ac_kw"],
            capex_krw=pa["capex_krw"],
            annual_opex_krw=pa["annual_opex_krw"],
            rec_weight=rec_a,
        )

        if pack_res["is_under_100kw_parcel"]:
            sim_b = sim_a
        else:
            sim_b = _run_simulation_core(
                preset_id=nearest_weather["preset_id"],
                site_name=parcel_meta.full_address,
                lat=parcel_meta.centroid_lat,
                lon=parcel_meta.centroid_lon,
                weather_preset_id=nearest_weather["preset_id"],
                tilt_deg=req.tilt_deg,
                azimuth_deg=req.azimuth_deg,
                module_count=pb["module_count"],
                module_watt=pb["module_watt"],
                inverter_ac_kw=pb["inverter_ac_kw"],
                capex_krw=pb["capex_krw"],
                annual_opex_krw=pb["annual_opex_krw"],
                rec_weight=rec_b,
            )

    return ParcelPackResponse(
        parcel=parcel_meta,
        parcel_geojson=parcel_geojson,
        usable_polygon_geojson=pack_res["usable_polygon_geojson"],
        nearest_weather=NearestWeatherInfo(**nearest_weather),
        feasible=pack_res["feasible"],
        infeasible_reason=pack_res["infeasible_reason"],
        is_under_100kw_parcel=pack_res["is_under_100kw_parcel"],
        boundary_setback_m=pack_res["boundary_setback_m"],
        tilt_deg=pack_res["tilt_deg"],
        azimuth_deg=pack_res["azimuth_deg"],
        row_pitch_m=pack_res["row_pitch_m"],
        packing_a=pack_res["strategy_a"],
        packing_b=pack_res["strategy_b"],
        simulation_a=sim_a,
        simulation_b=sim_b,
    )


# ---------------------------------------------------------------------------
# 4. ML Model Validation Benchmark (Screen 2)
# ---------------------------------------------------------------------------
@app.get("/api/models/validation", response_model=MLCompareResponse, summary="Get empirical 4-model and v1/v2 benchmark metrics")
def get_model_validation() -> MLCompareResponse:
    """
    Returns empirical evaluation results from the unseen test set (4,800 rows, 2025-09~2025-12).
    Shows Model 3 (BigQuery ML XGBoost) as optimal standalone model (MAE 26.75 kW, RMSE 41.53 kW),
    and Hybrid v2 continuous learning delta (+1.04 kW RMSE improvement over v1).
    """
    if not EVAL_FILE.exists():
        raise HTTPException(status_code=404, detail="Model evaluation manifest not found.")
    with open(EVAL_FILE, "r", encoding="utf-8") as f:
        eval_data = json.load(f)
    return MLCompareResponse(**eval_data)


# ---------------------------------------------------------------------------
# 5. Monitor Replay & Anomaly Windows (Screen 2 & 3)
# ---------------------------------------------------------------------------
@app.get("/api/monitor/replay", response_model=MonitorReplayResponse, summary="Historical PVDAQ 2107 replay with anomaly windows")
def get_monitor_replay(
    target_date: str = Query("2025-08-16", description="Target date in YYYY-MM-DD (e.g. 2025-08-16 with Inverter 8 fault)"),
    limit: int = Query(96, ge=1, le=500, description="Number of 15-minute points to return (96 = 24h)")
) -> MonitorReplayResponse:
    """
    Provides real operational telemetry from PVDAQ 2107 for time-travel replay.
    Includes actual AC power, predicted AC power, pvlib expectation, irradiance, weather,
    and pvanalytics anomaly windows (e.g., severe inverter offline event on 2025-08-16).
    """
    # 1. Run anomaly query tool to get windows and summary
    summary_data = query_pvdaq_anomalies_and_loss_tool(target_date=target_date, anomaly_threshold=0.15)
    if "error" in summary_data:
        raise HTTPException(status_code=404, detail=summary_data["error"])

    # 2. Read full day's timeseries points from cached clean Parquet
    if not PARQUET_CLEAN_PATH.exists():
        raise HTTPException(status_code=500, detail="Verified PVDAQ clean parquet dataset not found.")

    full_df = load_pvdaq_clean_df()
    df_day = full_df[full_df["date_str"] == target_date].copy()

    if len(df_day) == 0:
        raise HTTPException(status_code=404, detail=f"No data points for {target_date}.")

    df_day["timestamp_utc"] = pd.to_datetime(df_day["timestamp_utc"])
    df_day = df_day.sort_values("timestamp_utc").head(limit)

    timeseries_items: List[MonitorReplayItem] = []
    for _, row in df_day.iterrows():
        act_kw = float(round(row["target_ac_power_kw"], 2))
        sim_kw = float(round(row["pvlib_sim_ac_power_kw"], 2))
        res_kw = float(round(row["residual_kw"], 2))
        
        # Determine anomaly flag
        is_anom = bool(row["flag_stale"] == 1 or row["flag_inverter_offline"] == 1 or (res_kw > 50.0 and row["is_day"] == 1))
        anom_type = None
        if row["flag_inverter_offline"] == 1:
            anom_type = "inverter_offline"
        elif row["flag_stale"] == 1:
            anom_type = "stale_sensor"
        elif is_anom:
            anom_type = "power_degradation"

        timeseries_items.append(MonitorReplayItem(
            timestamp_utc=row["timestamp_utc"].strftime("%Y-%m-%d %H:%M:%S UTC"),
            actual_ac_power_kw=act_kw,
            predicted_ac_power_kw=sim_kw,  # Baseline expected AC power
            pvlib_sim_ac_power_kw=sim_kw,
            poa_irradiance_wm2=float(round(row["poa_irradiance_wm2"], 2)),
            ambient_temp_degc=float(round(row["ambient_temp_degc"], 2)),
            wind_speed_ms=float(round(row["wind_speed_ms"], 2)),
            is_anomaly=is_anom,
            anomaly_type=anom_type,
            residual_kw=res_kw
        ))

    # Format anomaly windows
    windows: List[AnomalyWindowItem] = []
    for w in summary_data.get("anomaly_windows", []):
        windows.append(AnomalyWindowItem(
            start_time=w["start_time"],
            end_time=w["end_time"],
            anomaly_type=w["anomaly_type"],
            point_count=w["point_count"],
            mean_residual_kw=w["mean_residual_kw"],
            estimated_loss_kwh=w["estimated_loss_kwh"]
        ))

    return MonitorReplayResponse(
        site_id=2107,
        site_name="미국 캘리포니아 Arbuckle (PVDAQ 2107 · 893kW 고정형)",
        period_start=timeseries_items[0].timestamp_utc if timeseries_items else target_date,
        period_end=timeseries_items[-1].timestamp_utc if timeseries_items else target_date,
        total_points=len(timeseries_items),
        anomaly_points=summary_data.get("anomaly_points", 0),
        timeseries=timeseries_items,
        anomaly_windows=windows,
        summary=summary_data
    )


# ---------------------------------------------------------------------------
# 6. Real-Time ADK Multi-Agent Collaboration Graph SSE Stream (Screen 3)
# ---------------------------------------------------------------------------
@app.post("/api/agents/analyze/stream", summary="Stream ADK 2.x multi-agent collaboration graph execution via SSE")
async def stream_agent_analysis(req: AgentAnalyzeStreamRequest):
    """
    Executes Google ADK 2.16.0 Multi-Agent Workflow and streams live tool executions,
    shared states, deterministic Pydantic validator checks, and synthesized briefings via SSE.
    """
    params = req.model_dump()
    generator = stream_agent_workflow(scenario=req.scenario, params=params)

    return StreamingResponse(
        generator,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no"
        }
    )


# ---------------------------------------------------------------------------
# 7. Static Files & SPA Fallback (Frontend Production Build for Single Container Cloud Run)
# ---------------------------------------------------------------------------
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"
if FRONTEND_DIST.exists():
    from fastapi.responses import FileResponse

    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa_or_static(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        
        target_file = FRONTEND_DIST / full_path
        if target_file.is_file():
            return FileResponse(target_file)
        
        index_file = FRONTEND_DIST / "index.html"
        if index_file.exists():
            return FileResponse(index_file)
        raise HTTPException(status_code=404, detail="Frontend index.html not found")
else:
    logger.info("frontend/dist not found. Running in API-only mode.")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.main:app", host="0.0.0.0", port=8001, reload=True)
