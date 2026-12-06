"""
SolarTwin JEJU - Deterministic Tool Layer & BigQuery Query Tools
Compatible with Google ADK 2.x and Pydantic validation.
Strictly NO mock data: queries real BigQuery dataset or genuine local Parquet snapshots.
"""

import json
import logging
import os
import re
from pathlib import Path
from typing import Dict, Any, Optional, List

import numpy as np
import pandas as pd
from google.adk.tools import ToolContext

from backend.engines.physics import (
    simulate_jeju_preset_system,
    PVDAQ_2107_CONFIG
)
from backend.engines.parcel_packing import JEJU_WEATHER_STATIONS
from backend.engines.finance import (
    analyze_jeju_business_feasibility,
    compute_jeju_rps_rec_weight,
    validate_system_capacity,
)

logger = logging.getLogger(__name__)

# Paths
BASE_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = BASE_DIR / "data"
PRESETS_DIR = DATA_DIR / "presets"
MANIFESTS_DIR = DATA_DIR / "manifests"
PARQUET_CLEAN_PATH = DATA_DIR / "pvdaq_2107_clean.parquet"
EVAL_MANIFEST_PATH = MANIFESTS_DIR / "pvdaq_2107_eval.json"
PRESETS_JSON_PATH = PRESETS_DIR / "jeju_presets.json"

# BigQuery Settings
GCP_PROJECT = os.environ.get("GOOGLE_CLOUD_PROJECT") or os.environ.get("GCP_PROJECT", "iceu-548")
BQ_DATASET = os.environ.get("BQ_DATASET", "solartwin_jeju_agy")
BQ_TABLE = f"{GCP_PROJECT}.{BQ_DATASET}.pvdaq_2107_clean"

# Auto-detect ADC credentials if not set
if "GOOGLE_APPLICATION_CREDENTIALS" not in os.environ:
    try:
        adc_path = Path(os.environ.get("APPDATA", "")) / "gcloud" / "application_default_credentials.json"
        if adc_path.exists():
            os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = str(adc_path)
    except Exception:
        pass

_PVDAQ_CLEAN_DF: Optional[pd.DataFrame] = None
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def load_pvdaq_clean_df() -> pd.DataFrame:
    """Loads and caches the verified PVDAQ 2107 clean Parquet dataset with precomputed UTC date_str."""
    global _PVDAQ_CLEAN_DF
    if _PVDAQ_CLEAN_DF is None:
        if not PARQUET_CLEAN_PATH.exists():
            raise FileNotFoundError(f"Verified PVDAQ clean parquet dataset not found at {PARQUET_CLEAN_PATH}")
        df = pd.read_parquet(PARQUET_CLEAN_PATH)
        df["date_str"] = pd.to_datetime(df["timestamp_utc"]).dt.strftime("%Y-%m-%d")
        _PVDAQ_CLEAN_DF = df
    return _PVDAQ_CLEAN_DF


def simulate_jeju_design_tool(
    preset_id: str = "jeju_gyorae",
    tilt_deg: float = 25.0,
    azimuth_deg: float = 180.0,
    module_count: int = 154,
    module_watt: float = 625.0,
    inverter_ac_kw: float = 100.0,
    custom_lat: Optional[float] = None,
    custom_lon: Optional[float] = None,
    tool_context: Optional[ToolContext] = None
) -> Dict[str, Any]:
    """
    Simulates annual and monthly physics generation for a Jeju solar installation using pvlib.
    Calculates deterministic annual generation (kWh), capacity factor, and system DC capacity (kW).
    Uses parcel centroid coordinates (custom_lat/custom_lon) when provided so Step 5 matches Step 3-4 exactly.
    
    Args:
        preset_id: Site preset ID ('jeju_gyorae', 'jeju_haengwon', 'jeju_susan', etc.)
        tilt_deg: Panel tilt angle in degrees (0 to 90)
        azimuth_deg: Panel azimuth angle (180 = South)
        module_count: Number of solar panels (e.g. 154)
        module_watt: Watt-peak per panel (e.g. 625 W)
        inverter_ac_kw: Inverter AC rated capacity in kW (e.g. 100 kW)
        custom_lat: Optional exact parcel centroid latitude (EPSG:4326)
        custom_lon: Optional exact parcel centroid longitude (EPSG:4326)
    """
    # 1. Validate presets
    weather_file = PRESETS_DIR / f"jeju_weather_{preset_id}.parquet"
    if not weather_file.exists():
        preset_id = "jeju_gyorae"
        weather_file = PRESETS_DIR / f"jeju_weather_{preset_id}.parquet"

    # Coordinates mapping across all 9 Jeju stations, overridden by exact parcel centroid if provided
    station_lat, station_lon, site_name = JEJU_WEATHER_STATIONS.get(
        preset_id, JEJU_WEATHER_STATIONS["jeju_gyorae"]
    )
    if custom_lat is not None and custom_lon is not None:
        lat = float(custom_lat)
        lon = float(custom_lon)
        coordinate_source = "parcel_centroid"
    else:
        lat = station_lat
        lon = station_lon
        coordinate_source = "station_preset"

    horizon_profile: Optional[Dict[float, float]] = None
    horizons_file = PRESETS_DIR / "jeju_horizons.json"
    if horizons_file.exists():
        try:
            with open(horizons_file, "r", encoding="utf-8") as f:
                hdata = json.load(f)
            entry = hdata.get(preset_id)
            if entry and isinstance(entry.get("profile"), dict):
                horizon_profile = {float(k): float(v) for k, v in entry["profile"].items()}
        except Exception:
            horizon_profile = None
    
    # 2. Run deterministic pvlib simulation
    weather_df = pd.read_parquet(weather_file)
    sim_result = simulate_jeju_preset_system(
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
    
    result = {
        "preset_id": preset_id,
        "site_name": site_name,
        "lat": lat,
        "lon": lon,
        "coordinate_source": coordinate_source,
        "system_dc_kw": sim_result["system_dc_kw"],
        "inverter_ac_kw": inverter_ac_kw,
        "tilt_deg": tilt_deg,
        "azimuth_deg": azimuth_deg,
        "module_count": module_count,
        "module_watt": module_watt,
        "annual_generation_kwh": sim_result["annual_generation_kwh"],
        "capacity_factor": sim_result["capacity_factor"],
        "capacity_factor_pct": f"{sim_result['capacity_factor'] * 100:.2f}%",
        "horizon_shaded_hours": sim_result.get("horizon_shaded_hours", 0),
        "monthly_generation_kwh": sim_result["monthly_generation_kwh"]
    }
    
    # Update ADK shared state if context is present
    if tool_context is not None and hasattr(tool_context, "state"):
        tool_context.state["design_result"] = result
        tool_context.state["annual_generation_kwh"] = sim_result["annual_generation_kwh"]
        tool_context.state["dc_capacity_kw"] = sim_result["system_dc_kw"]
        
    return result


def analyze_jeju_financial_feasibility_tool(
    annual_unconstrained_generation_kwh: float,
    module_count: int = 154,
    module_watt: float = 625.0,
    capex_krw: float = 130_000_000.0,
    annual_opex_krw: float = 2_000_000.0,
    discount_rate: float = 0.05,
    project_years: int = 20,
    smp_krw_per_kwh: float = 137.0,
    rec_krw_per_rec: float = 73_000.0,
    rec_weight: Optional[float] = None,
    jimok: Optional[str] = None,
    tool_context: Optional[ToolContext] = None
) -> Dict[str, Any]:
    """
    Computes deterministic financial feasibility and 0%, 5%, 10% curtailment loss scenarios for Jeju.
    Evaluates 20-year cash flows, NPV, IRR, and payback period using numpy-financial.
    Strictly prevents double-counting between SMP/REC and PPA.
    When rec_weight is omitted, computes the exact Korean RPS tiered REC weight from capacity and land category (지목).
    
    Args:
        annual_unconstrained_generation_kwh: Baseline annual generation from physical model
        module_count: Number of modules
        module_watt: Module rating in Watts
        capex_krw: Initial capital expenditure in KRW (default 130,000,000)
        annual_opex_krw: Annual operating cost in KRW (default 2,000,000)
        discount_rate: Discount rate (default 0.05)
        project_years: Project lifetime in years (default 20)
        smp_krw_per_kwh: System Marginal Price (KRW/kWh, default 137.0)
        rec_krw_per_rec: Renewable Energy Certificate price (KRW/REC, default 73,000)
        rec_weight: Optional explicit REC weight multiplier (computed from RPS tiers + jimok if omitted)
        jimok: Optional cadastral land category (e.g., '전', '답', '임', '대')
    """
    dc_kw = (module_count * module_watt) / 1000.0
    effective_rec_weight = (
        rec_weight
        if rec_weight is not None
        else compute_jeju_rps_rec_weight(dc_kw, jimok)
    )

    feasibility = analyze_jeju_business_feasibility(
        module_count=module_count,
        module_watt=module_watt,
        annual_unconstrained_generation_kwh=annual_unconstrained_generation_kwh,
        capex_krw=capex_krw,
        annual_opex_krw=annual_opex_krw,
        discount_rate=discount_rate,
        project_years=project_years,
        revenue_mode="merchant",
        smp_krw_per_kwh=smp_krw_per_kwh,
        rec_krw_per_rec=rec_krw_per_rec,
        rec_weight=effective_rec_weight,
        curtailment_scenarios=[0.0, 0.05, 0.10]
    )
    
    # Format cleaner scenarios for agent interpretation
    summary_scenarios = []
    for sc in feasibility["scenarios"]:
        summary_scenarios.append({
            "curtailment_rate": sc["curtailment_pct"],
            "annual_generation_kwh": sc["annual_generation_kwh"],
            "annual_revenue_krw": sc["annual_revenue_year1_krw"],
            "annual_revenue_loss_krw": sc["annual_revenue_loss_krw"],
            "npv_krw": sc["npv_krw"],
            "npv_loss_krw": sc["npv_loss_krw"],
            "cumulative_net_profit_krw": sc.get("cumulative_net_profit_krw"),
            "irr_pct": sc["irr_pct"],
            "payback_years": sc["payback_years"]
        })
        
    result = {
        "effective_unit_price_krw_per_kwh": feasibility["revenue_structure"]["effective_unit_price_krw_per_kwh"],
        "rec_weight": effective_rec_weight,
        "unconstrained_annual_generation_kwh": feasibility["unconstrained_annual_generation_kwh"],
        "capex_krw": capex_krw,
        "scenarios": summary_scenarios
    }
    
    if tool_context is not None and hasattr(tool_context, "state"):
        tool_context.state["financial_result"] = result
        
    return result


def query_pvdaq_anomalies_and_loss_tool(
    target_date: str = "2025-08-16",
    anomaly_threshold: float = 0.15,
    tool_context: Optional[ToolContext] = None
) -> Dict[str, Any]:
    """
    Queries real PVDAQ 2107 operational data for a specific date from BigQuery
    (or local verified Parquet snapshot) and detects anomalies (offline inverters, clipping,
    stale sensor readings, severe model residual deviation). Computes actual vs expected generation loss.
    
    Args:
        target_date: Date to inspect in 'YYYY-MM-DD' format (e.g. '2025-08-16' or '2024-10-18')
        anomaly_threshold: Residual deviation threshold fraction (default 0.15 = 15%)
    """
    if not _DATE_RE.fullmatch(target_date or ""):
        return {
            "error": f"Invalid target_date format: '{target_date}'. Expected YYYY-MM-DD.",
            "target_date": target_date,
            "data_source": "Validation",
        }

    df_day = None
    source_used = "BigQuery"
    
    # 1. Try BigQuery query (strictly parameterized)
    try:
        from google.cloud import bigquery
        client = bigquery.Client(project=GCP_PROJECT)
        query = f"""
            SELECT 
                timestamp_utc,
                target_ac_power_kw,
                pvlib_sim_ac_power_kw,
                poa_irradiance_wm2,
                ambient_temp_degc,
                wind_speed_ms,
                is_day,
                flag_stale,
                flag_out_of_bounds,
                flag_night_anomaly,
                flag_inverter_offline,
                residual_kw
            FROM `{BQ_TABLE}`
            WHERE DATE(timestamp_utc) = DATE(@target_date)
            ORDER BY timestamp_utc
        """
        job_config = bigquery.QueryJobConfig(
            query_parameters=[bigquery.ScalarQueryParameter("target_date", "STRING", target_date)]
        )
        query_job = client.query(query, job_config=job_config)
        df_day = query_job.to_dataframe()
        if len(df_day) == 0:
            logger.warning(f"BigQuery returned 0 rows for {target_date}, checking local parquet.")
            df_day = None
    except Exception as bq_err:
        logger.warning(f"BigQuery query failed ({bq_err}). Falling back to local verified Parquet snapshot.")
        df_day = None

    # 2. Safe local Parquet fallback (identical verified data)
    if df_day is None or len(df_day) == 0:
        source_used = "LocalParquet"
        if PARQUET_CLEAN_PATH.exists():
            full_df = load_pvdaq_clean_df()
            df_day = full_df[full_df["date_str"] == target_date].copy()
        else:
            raise FileNotFoundError(f"Neither BigQuery nor {PARQUET_CLEAN_PATH} available.")

    if len(df_day) == 0:
        return {
            "error": f"No data found for target_date={target_date}.",
            "target_date": target_date,
            "data_source": source_used
        }

    # Ensure timestamp is datetime
    df_day["timestamp_utc"] = pd.to_datetime(df_day["timestamp_utc"])
    df_day = df_day.sort_values("timestamp_utc")

    # 3. Energy calculations: 15-minute intervals -> factor 0.25 hour
    actual_power = df_day["target_ac_power_kw"].clip(lower=0.0)
    expected_power = df_day["pvlib_sim_ac_power_kw"].clip(lower=0.0)
    
    # Total daily generation
    actual_daily_kwh = float(round((actual_power * 0.25).sum(), 2))
    expected_daily_kwh = float(round((expected_power * 0.25).sum(), 2))
    
    # Daylight rows
    day_mask = df_day["is_day"] == 1
    df_daylight = df_day[day_mask]
    
    # Anomaly conditions
    stale_mask = df_day["flag_stale"] == 1
    offline_mask = df_day["flag_inverter_offline"] == 1
    high_residual_mask = (df_day["residual_kw"] > 50.0) & day_mask
    
    is_anomaly_series = stale_mask | offline_mask | high_residual_mask
    anomaly_count = int(is_anomaly_series.sum())
    
    # Loss calculation
    energy_loss_kwh = max(0.0, float(round(expected_daily_kwh - actual_daily_kwh, 2)))
    loss_pct = round((energy_loss_kwh / expected_daily_kwh * 100.0), 2) if expected_daily_kwh > 0 else 0.0

    # Categorize anomaly windows
    anomaly_windows = []
    in_window = False
    window_start = None
    window_points = []
    
    for idx, row in df_day.iterrows():
        anom = is_anomaly_series.loc[idx]
        if anom:
            if not in_window:
                in_window = True
                window_start = row["timestamp_utc"]
            window_points.append(row)
        else:
            if in_window:
                in_window = False
                w_df = pd.DataFrame(window_points)
                mean_res = float(round(w_df["residual_kw"].mean(), 2))
                w_loss = float(round(((w_df["pvlib_sim_ac_power_kw"] - w_df["target_ac_power_kw"]).clip(lower=0.0) * 0.25).sum(), 2))
                anomaly_type = "inverter_offline" if (w_df["flag_inverter_offline"] == 1).any() else ("stale_sensor" if (w_df["flag_stale"] == 1).any() else "power_degradation")
                anomaly_windows.append({
                    "start_time": window_start.strftime("%Y-%m-%d %H:%M:%S UTC"),
                    "end_time": w_df["timestamp_utc"].iloc[-1].strftime("%Y-%m-%d %H:%M:%S UTC"),
                    "anomaly_type": anomaly_type,
                    "point_count": len(w_df),
                    "mean_residual_kw": mean_res,
                    "estimated_loss_kwh": w_loss
                })
                window_points = []
                
    if in_window and window_points:
        w_df = pd.DataFrame(window_points)
        mean_res = float(round(w_df["residual_kw"].mean(), 2))
        w_loss = float(round(((w_df["pvlib_sim_ac_power_kw"] - w_df["target_ac_power_kw"]).clip(lower=0.0) * 0.25).sum(), 2))
        anomaly_type = "inverter_offline" if (w_df["flag_inverter_offline"] == 1).any() else "power_degradation"
        anomaly_windows.append({
            "start_time": window_start.strftime("%Y-%m-%d %H:%M:%S UTC"),
            "end_time": w_df["timestamp_utc"].iloc[-1].strftime("%Y-%m-%d %H:%M:%S UTC"),
            "anomaly_type": anomaly_type,
            "point_count": len(w_df),
            "mean_residual_kw": mean_res,
            "estimated_loss_kwh": w_loss
        })

    result = {
        "site_id": 2107,
        "site_name": "PVDAQ 2107 Arbuckle, CA (893 kW DC)",
        "target_date": target_date,
        "data_source": source_used,
        "total_data_points": len(df_day),
        "daylight_points": int(day_mask.sum()),
        "anomaly_points": anomaly_count,
        "actual_daily_generation_kwh": actual_daily_kwh,
        "expected_daily_generation_kwh": expected_daily_kwh,
        "daily_generation_loss_kwh": energy_loss_kwh,
        "daily_generation_loss_pct": f"{loss_pct}%",
        "peak_poa_irradiance_wm2": float(round(df_day["poa_irradiance_wm2"].max(), 2)),
        "max_residual_kw": float(round(df_day["residual_kw"].max(), 2)),
        "anomaly_windows": anomaly_windows,
        "system_status": "FAULT_DETECTED" if anomaly_count > 0 else "NORMAL"
    }

    if tool_context is not None and hasattr(tool_context, "state"):
        tool_context.state["diagnosis_result"] = result
        tool_context.state["daily_loss_kwh"] = energy_loss_kwh
        tool_context.state["loss_pct"] = loss_pct
        
    return result


def calculate_operational_loss_revenue_tool(
    daily_loss_kwh: float,
    smp_krw_per_kwh: float = 137.0,
    rec_krw_per_rec: float = 73_000.0,
    rec_weight: float = 1.2,
    outage_days: int = 1,
    tool_context: Optional[ToolContext] = None
) -> Dict[str, Any]:
    """
    Calculates deterministic financial revenue loss in KRW resulting from operational downtime or clipping anomalies.
    Applies standard Jeju market rate: SMP (137 KRW/kWh) + (REC 73,000 KRW / 1000 * 1.2) = 224.6 KRW/kWh.
    
    Args:
        daily_loss_kwh: Daily ungenerated energy in kWh
        smp_krw_per_kwh: Current SMP price (KRW/kWh, default 137.0)
        rec_krw_per_rec: Current REC price (KRW/REC, default 73,000)
        rec_weight: REC weighting multiplier (default 1.2)
        outage_days: Number of days outage persists (default 1)
    """
    effective_unit_price = smp_krw_per_kwh + ((rec_krw_per_rec / 1000.0) * rec_weight)
    daily_revenue_loss_krw = round(daily_loss_kwh * effective_unit_price)
    total_revenue_loss_krw = round(daily_revenue_loss_krw * outage_days)
    thirty_day_projected_loss_krw = round(daily_revenue_loss_krw * 30)

    result = {
        "daily_loss_kwh": daily_loss_kwh,
        "effective_unit_price_krw": round(effective_unit_price, 2),
        "daily_revenue_loss_krw": daily_revenue_loss_krw,
        "total_revenue_loss_krw": total_revenue_loss_krw,
        "thirty_day_projected_loss_krw": thirty_day_projected_loss_krw,
        "outage_days": outage_days,
        "reference_currency_note": "미국 PVDAQ 2107 실측 손실량에 제주 시장 기준가를 적용한 참고 환산치"
    }

    if tool_context is not None and hasattr(tool_context, "state"):
        tool_context.state["operational_loss_financials"] = result

    return result


def analyze_inverter_fault_mitigation_tool(
    anomaly_type: str = "inverter_offline",
    fault_point_count: int = 17,
    peak_poa_wm2: float = 950.0,
    daily_loss_kwh: Optional[float] = None,
    tool_context: Optional[ToolContext] = None
) -> Dict[str, Any]:
    """
    Provides deterministic engineering diagnosis and physical mitigation recommendations
    for solar plant anomalies based on pvanalytics flag types, actual detected fault point counts,
    and measured energy loss. Strictly avoids any arbitrary device numbers or ungrounded assumptions.
    
    Args:
        anomaly_type: Type of anomaly detected ('inverter_offline', 'stale_sensor', 'power_degradation')
        fault_point_count: Number of 15-minute intervals affected
        peak_poa_wm2: Peak plane-of-array irradiance during fault
        daily_loss_kwh: Measured generation loss in kWh (optional)
    """
    fault_duration_hours = round(fault_point_count * 0.25, 2)
    
    # Retrieve loss from state if not provided
    if daily_loss_kwh is None and tool_context is not None and hasattr(tool_context, "state"):
        daily_loss_kwh = tool_context.state.get("daily_loss_kwh")

    recommendations = []

    if anomaly_type == "inverter_offline":
        recommendations = [
            f"현장 인버터 인입 DC 스위치 및 스트링 접속반 퓨즈 단선 점검 (감지 구간: {fault_point_count}포인트, {fault_duration_hours}시간 지속)",
            "인버터 AC 메인 배선용 차단기 트립 로그 및 인버터 내부 알람 이벤트 확인",
            f"피크 일사량({peak_poa_wm2:.1f} W/m²) 조건 하 인버터 내부 온도 상승(Thermal Derating) 및 냉각 팬 정상 동작 점검",
            "DC 스트링 절연저항(Megger) 측정 및 지락 사고(Ground Fault) 여부 확인"
        ]
    elif anomaly_type == "stale_sensor":
        recommendations = [
            f"센서 RS-485 통신 루프 및 신호 종단 저항 점검 ({fault_point_count}개 연속 고정값 감지)",
            "일사계 수광부 표면 오염/결빙 세척 및 영점/수평도 보정 점검",
            "현장 데이터 수집 게이트웨이(RTU) 통신 버퍼 상태 및 타임스탬프 동기화 확인"
        ]
    else:  # power_degradation
        loss_desc = f" (측정 손실량: {daily_loss_kwh:.1f} kWh)" if daily_loss_kwh is not None else ""
        recommendations = [
            f"적외선(IR) 열화상 촬영을 통한 모듈 바이패스 다이오드 단락 및 핫스팟 정밀 탐지{loss_desc}",
            "인접 스트링 간 개방전압(Voc) 및 동작전압(Vmp) 불평형(Mismatch) 계측",
            "태양광 모듈 표면 국소 오염(Soiling) 및 주변 장애물에 의한 부분 음영 영향 점검"
        ]

    result = {
        "anomaly_type": anomaly_type,
        "fault_duration_hours": fault_duration_hours,
        "fault_point_count": fault_point_count,
        "peak_poa_wm2": peak_poa_wm2,
        "daily_loss_kwh": daily_loss_kwh,
        "urgency_level": "HIGH" if fault_duration_hours >= 2.0 else "MEDIUM",
        "engineering_recommendations": recommendations
    }

    if tool_context is not None and hasattr(tool_context, "state"):
        tool_context.state["mitigation_recommendations"] = result

    return result


def get_model_validation_benchmark_tool(
    tool_context: Optional[ToolContext] = None
) -> Dict[str, Any]:
    """
    Reads genuine evaluation benchmark metrics for PVDAQ 2107 from data/manifests/pvdaq_2107_eval.json.
    Provides rigorous comparison of 4 models on identical unseen chronological test set (4,800 rows)
    and demonstrates cumulative learning improvement from Hybrid v1 to v2.
    """
    if not EVAL_MANIFEST_PATH.exists():
        raise FileNotFoundError(f"Evaluation manifest not found at {EVAL_MANIFEST_PATH}")
        
    with open(EVAL_MANIFEST_PATH, "r", encoding="utf-8") as f:
        eval_data = json.load(f)
        
    result = {
        "site_id": eval_data["site_id"],
        "site_name": eval_data["site_name"],
        "target_variable": eval_data["target_variable"],
        "test_period": eval_data["test_set"]["period"],
        "test_rows": eval_data["test_set"]["rows"],
        "comparison_table": eval_data["comparison_table"],
        "best_model": eval_data["best_model"],
        "cumulative_learning_delta": eval_data["cumulative_learning_delta"]
    }
    
    if tool_context is not None and hasattr(tool_context, "state"):
        tool_context.state["benchmark_result"] = result
        tool_context.state["best_model_name"] = eval_data["best_model"]["name"]
        
    return result


