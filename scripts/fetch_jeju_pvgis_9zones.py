"""
SolarTwin JEJU - Fetch 9-Zone Jeju PVGIS TMY Weather & DEM Terrain Horizon Profiles
Fetches missing regional TMY parquet files (6 new stations alongside the existing 3 eastern stations)
and stores PVGIS DEM horizon profiles (0..360 deg, 0=North, 180=South) in data/presets/jeju_horizons.json.
"""

import json
from pathlib import Path
from typing import Dict, Tuple

import pvlib

PRESETS_DIR = Path(__file__).resolve().parent.parent / "data" / "presets"

JEJU_9_ZONES: Dict[str, Tuple[float, float, str]] = {
    "jeju_gyorae": (33.4351, 126.6886, "조천읍 교래리 중산간"),
    "jeju_haengwon": (33.5574, 126.8090, "구좌읍 행원리 동북부 해안"),
    "jeju_susan": (33.4467, 126.8803, "성산읍 수산리 동부 내륙"),
    "jeju_city": (33.4996, 126.5312, "제주시 북부 도심·해안"),
    "jeju_aewol": (33.4622, 126.3289, "애월읍 서북부 중산간"),
    "jeju_hallim": (33.4105, 126.2690, "한림읍 서부 해안"),
    "jeju_daejeong": (33.2271, 126.2512, "대정읍 서남부 평야"),
    "jeju_seogwipo": (33.2541, 126.5601, "서귀포시 남부 해안"),
    "jeju_namwon": (33.2799, 126.7197, "남원읍 동남부 해안"),
}

TARGET_COLS = [
    "temp_air",
    "ghi",
    "dni",
    "dhi",
    "wind_speed",
    "wind_direction",
    "relative_humidity",
]


def main() -> None:
    PRESETS_DIR.mkdir(parents=True, exist_ok=True)
    horizons_out: Dict[str, dict] = {}

    for pid, (lat, lon, name) in JEJU_9_ZONES.items():
        parquet_path = PRESETS_DIR / f"jeju_weather_{pid}.parquet"
        if not parquet_path.exists():
            print(f"[TMY] Fetching PVGIS TMY for {pid} ({name})...")
            tmy_df, _meta = pvlib.iotools.get_pvgis_tmy(
                latitude=lat,
                longitude=lon,
                outputformat="json",
                usehorizon=True,
                map_variables=True,
            )
            if tmy_df.index.tz is None:
                tmy_df.index = tmy_df.index.tz_localize("UTC")
            tmy_df.index = tmy_df.index.tz_convert("Asia/Seoul")

            for col in TARGET_COLS:
                if col not in tmy_df.columns:
                    tmy_df[col] = 0.0
            tmy_df = tmy_df[TARGET_COLS].copy()
            tmy_df.to_parquet(parquet_path)
            print(f"  -> Saved {parquet_path.name} ({len(tmy_df)} rows)")
        else:
            print(f"[TMY] Existing {parquet_path.name} kept.")

        print(f"[Horizon] Fetching PVGIS DEM horizon profile for {pid}...")
        horizon_series, _hmeta = pvlib.iotools.get_pvgis_horizon(lat, lon)
        # pvlib 0.16 returns horizon_azimuth in 0..360 (0=N, 90=E, 180=S, 270=W)
        profile = {
            str(float(az)): round(float(elev), 2)
            for az, elev in horizon_series.items()
        }
        horizons_out[pid] = {
            "lat": lat,
            "lon": lon,
            "name": name,
            "max_elevation_deg": round(float(horizon_series.max()), 2),
            "south_elevation_deg": round(float(horizon_series.loc[180.0]), 2)
            if 180.0 in horizon_series.index
            else 0.0,
            "profile": profile,
        }

    horizons_path = PRESETS_DIR / "jeju_horizons.json"
    with open(horizons_path, "w", encoding="utf-8") as f:
        json.dump(horizons_out, f, ensure_ascii=False, indent=2)
    print(f"[Done] Wrote {horizons_path} with {len(horizons_out)} zones.")


if __name__ == "__main__":
    main()
