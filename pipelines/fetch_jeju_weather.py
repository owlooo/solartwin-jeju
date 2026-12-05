"""
SolarTwin JEJU - Jeju Weather (PVGIS TMY) Fetcher & Physics Baseline Simulation
Fetches official PVGIS TMY hourly meteorological data for the 3 Jeju preset sites:
1. jeju_gyorae (33.4351, 126.6886)
2. jeju_haengwon (33.5574, 126.8090)
3. jeju_susan (33.4467, 126.8803)
Saves local parquet caches and computes baseline pvlib generation.
"""

import json
import logging
from pathlib import Path
import pandas as pd
import pvlib.iotools as iotools
import sys

# Add workspace root to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend.engines.physics import simulate_jeju_preset_system

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("fetch_jeju_weather")


def main():
    presets_path = Path("data/presets/jeju_presets.json")
    with open(presets_path, "r", encoding="utf-8") as f:
        presets_data = json.load(f)

    presets = presets_data["presets"]
    summary = {}

    for p in presets:
        preset_id = p["id"]
        lat = p["lat"]
        lon = p["lon"]
        name = p["name"]
        tilt = p["tilt_deg"]
        azimuth = p["azimuth_deg"]
        module_count = p["module_count"]
        module_watt = p["module_watt"]
        inverter_ac_kw = p["inverter_ac_kw"]

        logger.info(f"Fetching PVGIS TMY data for {preset_id} ({name}, lat={lat}, lon={lon})...")
        tmy_data, meta = iotools.get_pvgis_tmy(lat, lon, map_variables=True)
        
        # Standardize index to a fixed leap/non-leap reference year (e.g. 2024 or 2025)
        # PVGIS TMY uses 1990 by default. Let's create continuous 8760 hourly index in KST (UTC+9)
        tmy_df = tmy_data.copy()
        # Ensure UTC timezone and convert to Asia/Seoul
        if tmy_df.index.tz is None:
            tmy_df.index = pd.to_datetime(tmy_df.index).tz_localize("UTC").tz_convert("Asia/Seoul")
        else:
            tmy_df.index = tmy_df.index.tz_convert("Asia/Seoul")

        # Map required columns: ['dni', 'dhi', 'ghi', 'temp_air', 'wind_speed']
        weather_df = pd.DataFrame({
            "temp_air": tmy_df["temp_air"],
            "ghi": tmy_df["ghi"],
            "dni": tmy_df["dni"],
            "dhi": tmy_df["dhi"],
            "wind_speed": tmy_df["wind_speed"],
            "wind_direction": tmy_df.get("wind_direction", 0.0),
            "relative_humidity": tmy_df.get("relative_humidity", 60.0)
        }, index=tmy_df.index)

        # Save parquet cache
        cache_path = Path(f"data/presets/jeju_weather_{preset_id}.parquet")
        weather_df.to_parquet(cache_path)
        logger.info(f"Saved weather cache to {cache_path} ({len(weather_df)} hourly rows)")

        # Run deterministic physics simulation
        sim_res = simulate_jeju_preset_system(
            lat=lat,
            lon=lon,
            tilt_deg=tilt,
            azimuth_deg=azimuth,
            module_count=module_count,
            module_watt=module_watt,
            inverter_ac_kw=inverter_ac_kw,
            weather_df=weather_df
        )

        summary[preset_id] = {
            "name": name,
            "latitude": lat,
            "longitude": lon,
            "dc_capacity_kw": sim_res["system_dc_kw"],
            "inverter_ac_kw": sim_res["system_ac_kw"],
            "tilt_deg": tilt,
            "azimuth_deg": azimuth,
            "annual_generation_kwh": sim_res["annual_generation_kwh"],
            "capacity_factor": sim_res["capacity_factor"],
            "monthly_generation_kwh": sim_res["monthly_generation_kwh"]
        }
        logger.info(f"{preset_id} simulated annual generation: {sim_res['annual_generation_kwh']:,} kWh (CF: {sim_res['capacity_factor'] * 100:.2f}%)")

    # Save physics baseline summary
    out_summary_path = Path("data/presets/jeju_physics_baseline.json")
    with open(out_summary_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2, ensure_ascii=False)
    logger.info(f"Jeju physics baseline summary saved to {out_summary_path}")


if __name__ == "__main__":
    main()
