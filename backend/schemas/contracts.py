"""
SolarTwin JEJU - Pydantic Data Contracts & API Schemas
Aligns with docs/SPEC_AND_CONTRACTS.md and AGENTS.md
"""

from typing import List, Dict, Optional, Any, Literal
from pydantic import BaseModel, Field


# --- Preset & Metadata Schemas ---
class PresetItem(BaseModel):
    id: str
    name: str
    lat: float
    lon: float
    module_count: int
    module_watt: float
    inverter_ac_kw: float
    tilt_deg: float
    azimuth_deg: float


class PresetsResponse(BaseModel):
    presets: List[PresetItem]
    market_assumptions: Dict[str, Any]


# --- Screen 1: Physical Simulation & Financials ---
class PhysicalSimulationRequest(BaseModel):
    preset_id: str = Field(default="jeju_gyorae", description="Preset site ID (jeju_gyorae, jeju_haengwon, jeju_susan)")
    tilt_deg: float = Field(default=25.0, ge=0.0, le=90.0, description="Solar panel tilt in degrees")
    azimuth_deg: float = Field(default=180.0, ge=0.0, le=360.0, description="Solar panel azimuth (180 = South)")
    module_count: int = Field(default=160, gt=0, description="Number of modules")
    module_watt: float = Field(default=625.0, gt=0, description="Watt-peak per module")
    inverter_ac_kw: float = Field(default=100.0, gt=0, description="Inverter AC capacity in kW")
    capex_krw: float = Field(default=130_000_000.0, gt=0)
    annual_opex_krw: float = Field(default=2_000_000.0, ge=0)
    discount_rate: float = Field(default=0.05, ge=0.0, le=1.0)
    project_years: int = Field(default=20, ge=1, le=30)
    smp_krw_per_kwh: float = Field(default=137.0)
    rec_krw_per_rec: float = Field(default=73_000.0)
    rec_weight: float = Field(default=1.2)
    custom_lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0, description="Optional custom parcel latitude (EPSG:4326)")
    custom_lon: Optional[float] = Field(default=None, ge=-180.0, le=180.0, description="Optional custom parcel longitude (EPSG:4326)")


class CurtailmentScenarioItem(BaseModel):
    curtailment_rate: float
    curtailment_pct: str
    annual_generation_kwh: float
    annual_revenue_year1_krw: float
    annual_revenue_loss_krw: float
    revenue_loss_pct: float
    npv_krw: float
    npv_loss_krw: float
    irr_pct: Optional[float]
    payback_years: float
    cumulative_net_profit_krw: Optional[float] = None


class PhysicalSimulationResponse(BaseModel):
    preset_id: str
    name: str
    dc_capacity_kw: float
    inverter_ac_kw: float
    annual_generation_kwh: float
    capacity_factor: float
    monthly_generation_kwh: Dict[int, float]
    financials: Dict[str, Any]
    curtailment_scenarios: List[CurtailmentScenarioItem]


# --- Screen 2: ML Model Comparison ---
class MLCompareRequest(BaseModel):
    test_period_start: Optional[str] = None
    test_period_end: Optional[str] = None


class ModelMetric(BaseModel):
    mae_kw: float
    rmse_kw: float
    nrmse_pct: float
    mean_actual_kw: Optional[float] = None
    mean_predicted_kw: Optional[float] = None


class MLCompareResponse(BaseModel):
    evaluation_title: str
    site_id: int
    site_name: str
    target_variable: str
    target_unit: str
    test_set: Dict[str, Any]
    splits_summary: Dict[str, Any]
    models: Dict[str, Any]
    comparison_table: List[Dict[str, Any]]
    cumulative_learning_delta: Dict[str, Any]
    best_model: Dict[str, Any]
    evaluated_at: str


# --- Screen 2 & 3: Historical Replay & Anomaly Windows ---
class MonitorReplayItem(BaseModel):
    timestamp_utc: str
    actual_ac_power_kw: float
    predicted_ac_power_kw: float
    pvlib_sim_ac_power_kw: Optional[float] = None
    poa_irradiance_wm2: float
    ambient_temp_degc: float
    wind_speed_ms: float
    is_anomaly: bool
    anomaly_type: Optional[str] = None
    residual_kw: float


class AnomalyWindowItem(BaseModel):
    start_time: str
    end_time: str
    anomaly_type: str
    point_count: int
    mean_residual_kw: float
    estimated_loss_kwh: float


class MonitorReplayResponse(BaseModel):
    site_id: int = 2107
    site_name: str = "미국 캘리포니아 Arbuckle (PVDAQ 2107 · 893kW 고정형)"
    period_start: str
    period_end: str
    total_points: int
    anomaly_points: int
    timeseries: List[MonitorReplayItem]
    anomaly_windows: List[AnomalyWindowItem]
    summary: Dict[str, Any]


# --- Screen 3: Agent Analysis & SSE Streaming ---
class AgentAnalyzeStreamRequest(BaseModel):
    scenario: Literal["scenario_a", "scenario_b"] = Field(
        default="scenario_b",
        description="'scenario_a': New site investment review; 'scenario_b': Operational plant diagnosis"
    )
    preset_id: Optional[str] = Field(default="jeju_gyorae", description="For scenario_a: Preset ID")
    tilt_deg: Optional[float] = Field(default=25.0, description="For scenario_a: Tilt degrees")
    azimuth_deg: Optional[float] = Field(default=180.0, description="For scenario_a: Azimuth degrees")
    module_count: Optional[int] = Field(default=160, description="For scenario_a: Module count")
    module_watt: Optional[float] = Field(default=625.0, description="For scenario_a: Module Watt")
    inverter_ac_kw: Optional[float] = Field(default=100.0, description="For scenario_a: Inverter AC capacity")
    capex_krw: Optional[float] = Field(default=130_000_000.0, description="For scenario_a: CAPEX")
    annual_opex_krw: Optional[float] = Field(default=2_000_000.0, description="For scenario_a: OPEX")
    parcel_address: Optional[str] = Field(default=None, description="For scenario_a: Selected Jeju parcel address")
    jimok: Optional[str] = Field(default=None, description="For scenario_a: Land category (지목)")
    parcel_area_sqm: Optional[float] = Field(default=None, description="For scenario_a: Parcel area in sqm")
    idle_area_pct: Optional[float] = Field(default=None, description="For scenario_a: Remaining idle land %")
    strategy_label: Optional[str] = Field(default=None, description="For scenario_a: Selected strategy label")
    custom_lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0, description="For scenario_a: Selected parcel centroid latitude")
    custom_lon: Optional[float] = Field(default=None, ge=-180.0, le=180.0, description="For scenario_a: Selected parcel centroid longitude")
    target_date: Optional[str] = Field(default="2025-10-15", description="For scenario_b: Date to diagnose (YYYY-MM-DD)")
    anomaly_threshold: Optional[float] = Field(default=0.15, description="For scenario_b: Residual deviation threshold")


class AgentEventPayload(BaseModel):
    event: str = Field(description="Event category: status, thought, tool_call, tool_result, state_update, validation, message, final_report, done, error")
    author: str = Field(description="Agent or system author")
    timestamp: str
    data: Dict[str, Any]


# --- Phase 5-1: Jeju Cadastral Parcel Search & Irregular Polygon Packing ---
class ParcelSearchItem(BaseModel):
    pnu: str
    full_address: str
    eupmyeondong: str
    jibun_norm: str
    jimok: str
    area_sqm: float
    centroid_lat: float
    centroid_lon: float


class ParcelSearchResponse(BaseModel):
    query: str
    count: int
    used_search_index: bool
    items: List[ParcelSearchItem]


class FeaturedParcelItem(ParcelSearchItem):
    label: str
    region_label: str
    tagline: str
    nearest_preset_id: str


class FeaturedParcelsResponse(BaseModel):
    items: List[FeaturedParcelItem]


class ParcelPackRequest(BaseModel):
    tilt_deg: float = Field(default=25.0, ge=0.0, le=60.0)
    azimuth_deg: float = Field(default=180.0, ge=90.0, le=270.0)
    boundary_setback_m: float = Field(default=1.5, ge=0.0, le=10.0)


class NearestWeatherInfo(BaseModel):
    preset_id: str
    preset_name: str
    distance_km: float


class ParcelPackResponse(BaseModel):
    parcel: ParcelSearchItem
    parcel_geojson: Dict[str, Any]
    usable_polygon_geojson: Dict[str, Any]
    nearest_weather: NearestWeatherInfo
    feasible: bool
    infeasible_reason: Optional[str] = None
    is_under_100kw_parcel: bool
    boundary_setback_m: float
    tilt_deg: float
    azimuth_deg: float
    row_pitch_m: float
    packing_a: Optional[Dict[str, Any]] = None
    packing_b: Optional[Dict[str, Any]] = None
    simulation_a: Optional[PhysicalSimulationResponse] = None
    simulation_b: Optional[PhysicalSimulationResponse] = None
