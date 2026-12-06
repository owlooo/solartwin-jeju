"""
SolarTwin JEJU - Physics Engine
Deterministic physical simulation using pvlib-python.
Covers:
1. PVDAQ 2107 Site (Arbuckle, CA - 893 kW DC, fixed 25 deg tilt, 180 deg azimuth)
2. Jeju Presets (Gyorae, Haengwon, Susan - configurable tilt, azimuth, module count/watt)
"""

import numpy as np
import pandas as pd
import pvlib
from typing import Dict, Any, Optional


# PVDAQ Site 2107 Specification
PVDAQ_2107_CONFIG = {
    "latitude": 38.9963,
    "longitude": -122.1341,
    "altitude": 10.0,
    "tz": "UTC",
    "tilt_deg": 25.0,
    "azimuth_deg": 180.0,
    "dc_capacity_kw": 893.0,
    "inverter_ac_capacity_kw": 662.4,  # 24 x 27.6 kW ABB TRIO inverters
    "temp_coeff_p_mp": -0.0038,       # -0.38% / degC
    "inverter_nominal_efficiency": 0.96
}


def compute_cell_temperature(
    poa_global: pd.Series,
    temp_air: pd.Series,
    wind_speed_ms: pd.Series,
    model: str = "faiman"
) -> pd.Series:
    """
    Computes cell temperature from POA irradiance, ambient temperature, and wind speed.
    Default: Faiman model (pvlib.temperature.faiman)
    """
    # Clip negative irradiance to 0
    poa_clean = poa_global.clip(lower=0.0)
    wind_clean = wind_speed_ms.clip(lower=0.1)  # avoid division by zero
    
    if model == "faiman":
        # Faiman default parameters for open-rack silicon: u0=25.0, u1=6.84
        return pvlib.temperature.faiman(
            poa_global=poa_clean,
            temp_air=temp_air,
            wind_speed=wind_clean
        )
    else:
        # Simple SAPM open rack cell glass
        return pvlib.temperature.sapm_cell(
            poa_global=poa_clean,
            temp_air=temp_air,
            wind_speed=wind_clean,
            a=-3.56,
            b=-0.075,
            deltaT=3.0
        )


def simulate_pvdaq_2107(
    df: pd.DataFrame,
    poa_col: str = "poa_irradiance_wm2",
    temp_air_col: str = "ambient_temp_degc",
    wind_speed_col: str = "wind_speed_ms"
) -> pd.Series:
    """
    Simulates instantaneous AC power (kW) for PVDAQ 2107 system using pvlib PVWatts model.
    Inputs:
        df: DataFrame with datetime index (or timestamp column) containing POA, air temp, wind speed.
    Returns:
        pd.Series: Simulated AC power in kW.
    """
    poa = df[poa_col].fillna(0.0).clip(lower=0.0)
    temp_air = df[temp_air_col].fillna(20.0)
    wind_speed = df[wind_speed_col].fillna(1.0)
    
    # 1. Estimate cell temperature
    temp_cell = compute_cell_temperature(poa, temp_air, wind_speed, model="faiman")
    
    # 2. PVWatts DC Power (W)
    # pdc0 is DC capacity in Watts = 893,000 W
    pdc0_w = PVDAQ_2107_CONFIG["dc_capacity_kw"] * 1000.0
    pdc_w = pvlib.pvsystem.pvwatts_dc(
        effective_irradiance=poa,
        temp_cell=temp_cell,
        pdc0=pdc0_w,
        gamma_pdc=PVDAQ_2107_CONFIG["temp_coeff_p_mp"],
        temp_ref=25.0
    )
    pdc_w = pdc_w.clip(lower=0.0)
    
    # 3. PVWatts AC Power (W)
    pac0_w = PVDAQ_2107_CONFIG["inverter_ac_capacity_kw"] * 1000.0
    pac_w = pvlib.inverter.pvwatts(
        pdc=pdc_w,
        pdc0=pdc0_w,
        eta_inv_nom=PVDAQ_2107_CONFIG["inverter_nominal_efficiency"]
    )
    # Clip AC power to inverter maximum rating and 0
    pac_w = pac_w.clip(lower=0.0, upper=pac0_w)
    
    # Convert to kW
    pac_kw = pac_w / 1000.0
    pac_kw.name = "pvlib_sim_ac_power_kw"
    return pac_kw


def simulate_jeju_preset_system(
    lat: float,
    lon: float,
    tilt_deg: float,
    azimuth_deg: float,
    module_count: int,
    module_watt: float,
    inverter_ac_kw: float,
    weather_df: pd.DataFrame,
    system_losses_pct: float = 14.0,
    horizon_profile: Optional[Dict[float, float]] = None,
) -> Dict[str, Any]:
    """
    Simulates annual and monthly solar generation for a Jeju preset system.
    Inputs:
        lat, lon: Geographic coordinates
        tilt_deg: Surface tilt in degrees (default 25)
        azimuth_deg: Surface azimuth in degrees (default 180 = South)
        module_count: Number of modules (e.g. 154)
        module_watt: Watt peak per module (e.g. 625 W)
        inverter_ac_kw: Inverter AC capacity in kW (e.g. 100 kW)
        weather_df: Hourly DataFrame with DatetimeIndex containing:
                    ['dni', 'dhi', 'ghi', 'temp_air', 'wind_speed']
    Returns:
        dict:
            - annual_generation_kwh: float
            - monthly_generation_kwh: Dict[int, float]
            - capacity_factor: float
            - hourly_series: pd.Series of AC power (kW)
            - system_dc_kw: float
            - system_ac_kw: float
    """
    # Verify capacity match
    dc_capacity_w = module_count * module_watt
    dc_capacity_kw = dc_capacity_w / 1000.0
    
    times = weather_df.index
    location = pvlib.location.Location(latitude=lat, longitude=lon, tz="Asia/Seoul")
    solar_position = location.get_solarposition(times)
    
    # Transposition: calculate Plane of Array (POA) irradiance
    # Using Perez model with extraterrestrial irradiance
    surface_tilt = tilt_deg
    surface_azimuth = azimuth_deg
    dni_extra = pvlib.irradiance.get_extra_radiation(times)
    
    dni_clean = weather_df["dni"].clip(lower=0.0).copy()
    ghi_clean = weather_df["ghi"].clip(lower=0.0)
    dhi_clean = weather_df["dhi"].clip(lower=0.0)

    horizon_shaded_hours = 0
    if horizon_profile:
        sorted_items = sorted((float(k), float(v)) for k, v in horizon_profile.items())
        hz_az = np.array([k for k, _ in sorted_items], dtype=float)
        hz_el = np.array([v for _, v in sorted_items], dtype=float)
        if hz_az.size > 0:
            # Ensure periodic wrap at 360 deg matching 0 deg
            if hz_az[0] == 0.0 and hz_az[-1] < 360.0:
                hz_az = np.append(hz_az, 360.0)
                hz_el = np.append(hz_el, hz_el[0])
            solar_az = solar_position["azimuth"].to_numpy()
            solar_el = solar_position["apparent_elevation"].to_numpy()
            horizon_el_interp = np.interp(solar_az, hz_az, hz_el)
            shaded_mask = (solar_el > 0.0) & (solar_el < horizon_el_interp)
            horizon_shaded_hours = int(np.sum(shaded_mask))
            if horizon_shaded_hours > 0:
                dni_clean = dni_clean.where(~shaded_mask, 0.0)

    poa_irradiance = pvlib.irradiance.get_total_irradiance(
        surface_tilt=surface_tilt,
        surface_azimuth=surface_azimuth,
        solar_zenith=solar_position["apparent_zenith"],
        solar_azimuth=solar_position["azimuth"],
        dni=dni_clean,
        ghi=ghi_clean,
        dhi=dhi_clean,
        dni_extra=dni_extra,
        model="perez"
    )
    poa_global = poa_irradiance["poa_global"].fillna(0.0).clip(lower=0.0)
    
    # Cell temperature (Faiman model)
    temp_cell = compute_cell_temperature(
        poa_global=poa_global,
        temp_air=weather_df["temp_air"],
        wind_speed_ms=weather_df["wind_speed"],
        model="faiman"
    )
    
    # DC Power (Watts)
    pdc_w = pvlib.pvsystem.pvwatts_dc(
        effective_irradiance=poa_global,
        temp_cell=temp_cell,
        pdc0=dc_capacity_w,
        gamma_pdc=-0.0035, # Modern n-type TOPCon module temp coeff ~ -0.35%/degC
        temp_ref=25.0
    )
    pdc_w = pdc_w.clip(lower=0.0)
    # Apply standard PVWatts system losses (soiling, wiring, mismatch, availability)
    loss_factor = 1.0 - (max(0.0, min(50.0, system_losses_pct)) / 100.0)
    pdc_w = pdc_w * loss_factor
    
    # AC Power (Watts)
    pac0_w = inverter_ac_kw * 1000.0
    pac_w = pvlib.inverter.pvwatts(
        pdc=pdc_w,
        pdc0=dc_capacity_w,
        eta_inv_nom=0.97 # Modern inverter nominal efficiency
    )
    pac_w = pac_w.clip(lower=0.0, upper=pac0_w)
    pac_kw = pac_w / 1000.0
    
    # Hourly energy in kWh = AC power in kW * 1 hour
    hourly_kwh = pac_kw.copy()
    annual_generation_kwh = float(hourly_kwh.sum())
    
    # Monthly aggregation
    monthly_kwh = hourly_kwh.groupby(hourly_kwh.index.month).sum().to_dict()
    
    # Capacity factor: (annual_kwh) / (dc_capacity_kw * 8760 hours)
    hours_per_year = len(hourly_kwh)
    capacity_factor = float(annual_generation_kwh / (dc_capacity_kw * hours_per_year)) if dc_capacity_kw > 0 else 0.0
    
    return {
        "system_dc_kw": dc_capacity_kw,
        "system_ac_kw": inverter_ac_kw,
        "annual_generation_kwh": round(annual_generation_kwh, 2),
        "monthly_generation_kwh": {int(k): round(float(v), 2) for k, v in monthly_kwh.items()},
        "capacity_factor": round(capacity_factor, 4),
        "horizon_shaded_hours": horizon_shaded_hours,
        "hourly_ac_kw": pac_kw
    }
