"""
SolarTwin JEJU - Pydantic Data Contracts & API Schemas
Aligns with docs/SPEC_AND_CONTRACTS.md
"""

from typing import List, Dict, Optional, Any
from pydantic import BaseModel, Field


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
    site_name: str
    test_period: str
    comparison_table: List[Dict[str, Any]]
    models: Dict[str, Any]
    cumulative_learning_delta: Dict[str, Any]
    best_model: Dict[str, Any]


# --- Screen 3: Agent Anomaly Diagnosis ---
class AnomalyDiagnosisRequest(BaseModel):
    target_date: str = Field(..., description="Date to diagnose (YYYY-MM-DD)")
    anomaly_threshold: float = Field(default=0.15, description="Residual deviation threshold")
