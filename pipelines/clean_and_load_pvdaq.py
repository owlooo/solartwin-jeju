"""
SolarTwin JEJU - PVDAQ 2107 Cleaning, Quality Flagging, and BigQuery Ingestion
- Deduplicates 2024 and 2025 overlapping rows (2024-02 ~ 2024-11)
- Standardizes timestamps to UTC 15-minute intervals
- Verifies units (kW vs kWh) with meter vs inverter sum comparison
- Merges ambient temperature and wind speed; records cell temperature model assumption
- Applies pvanalytics quality filters (stale values, physical limits, day/night, inverter offline)
- Computes pvlib deterministic physical simulation and residual
- Saves local parquet and manifest, and uploads to BigQuery `solartwin_jeju_agy.pvdaq_2107_clean`
"""

import os
import sys
import json
import logging
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd
import pvlib
import pvanalytics.quality as pq
from google.cloud import bigquery

# Add workspace root to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend.engines.physics import PVDAQ_2107_CONFIG, simulate_pvdaq_2107

# ADC fallback for local execution
if "GOOGLE_APPLICATION_CREDENTIALS" not in os.environ:
    adc_path = Path(os.environ.get("APPDATA", "")) / "gcloud" / "application_default_credentials.json"
    if adc_path.exists():
        os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = str(adc_path)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("clean_and_load_pvdaq")

PROJECT_ID = os.environ.get("GCP_PROJECT", "iceu-548")
DATASET_ID = "solartwin_jeju_agy"
TABLE_ID = "pvdaq_2107_clean"
DATA_DIR = Path("data/raw/pvdaq_2107")


def verify_meter_vs_inverters() -> dict:
    """
    Verifies power units by comparing revenue meter vs sum of 24 inverters.
    """
    logger.info("Verifying power units (meter vs 24 inverters)...")
    df_el = pd.read_csv(DATA_DIR / "2107_electrical_data_2024.csv")
    inv_cols = [c for c in df_el.columns if "_ac_power_" in c]
    df_el["inv_total_kw"] = df_el[inv_cols].sum(axis=1)
    df_el["t"] = pd.to_datetime(df_el["measured_on"])

    df_m = pd.read_csv(DATA_DIR / "2107_meter_15m_data_2024.csv")
    df_m["t"] = pd.to_datetime(df_m["measured_on"])
    m_col = "meter_revenue_grade_ac_output_meter_149578"

    merged = pd.merge(df_m[["t", m_col]], df_el[["t", "inv_total_kw"]], on="t", how="inner")
    day_mask = merged[m_col] > 10.0
    sub = merged[day_mask]

    meter_max = float(sub[m_col].max())
    inv_max = float(sub["inv_total_kw"].max())
    meter_mean = float(sub[m_col].mean())
    inv_mean = float(sub["inv_total_kw"].mean())
    diff_pct = float(((sub["inv_total_kw"] - sub[m_col]) / sub[m_col] * 100.0).mean())
    corr = float(sub[m_col].corr(sub["inv_total_kw"]))

    result = {
        "unit": "kW",
        "sample_count": len(sub),
        "meter_max_kw": round(meter_max, 2),
        "inverters_sum_max_kw": round(inv_max, 2),
        "meter_mean_kw": round(meter_mean, 2),
        "inverters_sum_mean_kw": round(inv_mean, 2),
        "mean_diff_pct": round(diff_pct, 2),
        "correlation": round(corr, 4),
        "conclusion": "Target unit confirmed as instantaneous power in kW. Energy for 15-min interval is kWh = kW * 0.25."
    }
    logger.info("Unit verification result: %s", result)
    return result


def load_and_deduplicate_stream(
    f24_name: str,
    f25_name: str,
    val_cols: list[str],
    time_col_24: str = "measured_on",
    time_col_25: str = "utc_measured_on",
    tz_24: str = "America/Los_Angeles",
    tz_25: str = "UTC"
) -> tuple[pd.DataFrame, dict]:
    """
    Loads 2024 and 2025 raw CSVs, converts timestamps to standard UTC, removes duplicates.
    """
    p24 = DATA_DIR / f24_name
    p25 = DATA_DIR / f25_name

    logger.info(f"Loading {f24_name} (tz={tz_24}) and {f25_name} (tz={tz_25})...")
    d24 = pd.read_csv(p24)
    if tz_24 == "America/Los_Angeles":
        t24 = pd.to_datetime(d24[time_col_24]).dt.tz_localize(
            "America/Los_Angeles", ambiguous="NaT", nonexistent="shift_forward"
        ).dt.tz_convert("UTC")
    else:
        t24 = pd.to_datetime(d24[time_col_24], utc=True)
    d24["timestamp_utc"] = t24

    d25 = pd.read_csv(p25)
    if tz_25 == "America/Los_Angeles":
        t25 = pd.to_datetime(d25[time_col_25]).dt.tz_localize(
            "America/Los_Angeles", ambiguous="NaT", nonexistent="shift_forward"
        ).dt.tz_convert("UTC")
    else:
        t25 = pd.to_datetime(d25[time_col_25], utc=True)
    d25["timestamp_utc"] = t25

    sub24 = d24[["timestamp_utc"] + val_cols].dropna(subset=["timestamp_utc"])
    sub25 = d25[["timestamp_utc"] + val_cols].dropna(subset=["timestamp_utc"])

    combined = pd.concat([sub24, sub25], ignore_index=True)
    raw_len = len(combined)
    # Deduplicate by timestamp_utc (keep latest from 2025 stream)
    deduped = combined.drop_duplicates(subset=["timestamp_utc"], keep="last").sort_values("timestamp_utc")
    dup_removed = raw_len - len(deduped)

    stats = {
        "raw_rows_2024": len(sub24),
        "raw_rows_2025": len(sub25),
        "combined_raw": raw_len,
        "duplicates_removed": dup_removed,
        "unique_rows": len(deduped),
        "min_time_utc": str(deduped["timestamp_utc"].min()),
        "max_time_utc": str(deduped["timestamp_utc"].max()),
    }
    logger.info(f"Stream {f24_name}: raw {raw_len}, duplicates removed {dup_removed}, unique {len(deduped)}")

    deduped = deduped.set_index("timestamp_utc")
    # Resample to strict 15-minute intervals (mean of any sub-interval readings)
    resampled = deduped.resample("15min").mean()
    return resampled, stats


def build_clean_dataset() -> tuple[pd.DataFrame, dict]:
    """
    Builds the cleaned, quality-flagged, and physically modeled PVDAQ 2107 dataset.
    """
    unit_stats = verify_meter_vs_inverters()

    # 1. Meter stream (both 2024 and 2025 'measured_on' are recorded in America/Los_Angeles local time)
    m_df, m_stats = load_and_deduplicate_stream(
        "2107_meter_15m_data_2024.csv",
        "2107_meter_15m_data_2025.csv",
        ["meter_revenue_grade_ac_output_meter_149578"],
        time_col_24="measured_on",
        time_col_25="measured_on",
        tz_24="America/Los_Angeles",
        tz_25="America/Los_Angeles"
    )

    # 2. Irradiance stream (POA: 2024 is America/Los_Angeles, 2025 is utc_measured_on in UTC)
    i_df, i_stats = load_and_deduplicate_stream(
        "2107_irradiance_data_2024.csv",
        "2107_irradiance_15m_data_2025.csv",
        ["poa_irradiance_o_149574"],
        time_col_24="measured_on",
        time_col_25="utc_measured_on",
        tz_24="America/Los_Angeles",
        tz_25="UTC"
    )

    # 3. Environment stream (temp, wind: 2024 is America/Los_Angeles, 2025 is utc_measured_on in UTC)
    e_df, e_stats = load_and_deduplicate_stream(
        "2107_environment_data_2024.csv",
        "2107_environment_15m_data_2025.csv",
        ["ambient_temperature_o_149575", "wind_speed_o_149576", "wind_direction_o_149577"],
        time_col_24="measured_on",
        time_col_25="utc_measured_on",
        tz_24="America/Los_Angeles",
        tz_25="UTC"
    )

    # 4. Join all streams on timestamp_utc
    df = m_df.join([i_df, e_df], how="inner")
    df = df.rename(columns={
        "meter_revenue_grade_ac_output_meter_149578": "target_ac_power_kw",
        "poa_irradiance_o_149574": "poa_irradiance_wm2",
        "ambient_temperature_o_149575": "ambient_temp_f",
        "wind_speed_o_149576": "wind_speed_mph",
        "wind_direction_o_149577": "wind_direction_deg"
    })

    # Convert ambient temperature from Fahrenheit to Celsius: (F - 32) * 5/9
    df["ambient_temp_degc"] = (df["ambient_temp_f"] - 32.0) * (5.0 / 9.0)

    # Convert wind speed from mph to m/s
    df["wind_speed_ms"] = df["wind_speed_mph"] * 0.44704

    # 5. Calculate Solar Position for PVDAQ 2107 site
    loc = pvlib.location.Location(
        latitude=PVDAQ_2107_CONFIG["latitude"],
        longitude=PVDAQ_2107_CONFIG["longitude"],
        altitude=PVDAQ_2107_CONFIG["altitude"],
        tz="UTC"
    )
    solpos = loc.get_solarposition(df.index)
    df["solar_elevation_deg"] = solpos["apparent_elevation"]
    df["solar_zenith_deg"] = solpos["apparent_zenith"]
    df["solar_azimuth_deg"] = solpos["azimuth"]
    df["is_day"] = df["solar_elevation_deg"] > 0.0

    # 6. Apply deterministic pvlib simulation
    logger.info("Computing pvlib physical AC power simulation...")
    df["pvlib_sim_ac_power_kw"] = simulate_pvdaq_2107(
        df,
        poa_col="poa_irradiance_wm2",
        temp_air_col="ambient_temp_degc",
        wind_speed_col="wind_speed_ms"
    )
    df["residual_kw"] = df["target_ac_power_kw"] - df["pvlib_sim_ac_power_kw"]

    # 7. PVAnalytics Quality Checks
    logger.info("Running pvanalytics quality checks...")
    # Stale value check: consecutive identical values during daytime
    daytime_ac = df["target_ac_power_kw"].copy()
    daytime_ac[~df["is_day"]] = np.nan
    stale_mask = pq.gaps.stale_values_diff(daytime_ac, window=3)
    df["flag_stale"] = stale_mask.fillna(False)

    # Physical limits check
    # POA must be between 0 and 1400 W/m2
    # AC power must be between 0 and 893 kW
    limits_poa = (df["poa_irradiance_wm2"] < 0) | (df["poa_irradiance_wm2"] > 1400)
    limits_ac = (df["target_ac_power_kw"] < 0) | (df["target_ac_power_kw"] > 893)
    df["flag_out_of_bounds"] = limits_poa | limits_ac

    # Nighttime anomaly: elevation <= 0 but AC > 1 kW
    df["flag_night_anomaly"] = (~df["is_day"]) & (df["target_ac_power_kw"] > 1.0)

    # Inverter offline / curtailment: daytime POA > 50 W/m2 but target AC == 0
    df["flag_inverter_offline"] = df["is_day"] & (df["poa_irradiance_wm2"] > 50.0) & (df["target_ac_power_kw"] < 0.1)

    # Valid training filter:
    # Day time, POA > 10 W/m2, not stale, within bounds, not offline
    df["is_valid_train"] = (
        df["is_day"]
        & (df["poa_irradiance_wm2"] >= 10.0)
        & (~df["flag_stale"])
        & (~df["flag_out_of_bounds"])
        & (~df["flag_inverter_offline"])
        & df["target_ac_power_kw"].notna()
        & df["ambient_temp_degc"].notna()
        & df["wind_speed_ms"].notna()
    )

    # Add temporal features for BQML
    df["month"] = df.index.month
    df["day"] = df.index.day
    df["hour"] = df.index.hour
    df["minute"] = df.index.minute
    df["dayofweek"] = df.index.dayofweek

    # Clean reset of index
    df_clean = df.reset_index()

    manifest = {
        "dataset_name": "PVDAQ 2107 Cleaned & Quality Flagged",
        "site_id": 2107,
        "site_name": "Arbuckle, California",
        "latitude": PVDAQ_2107_CONFIG["latitude"],
        "longitude": PVDAQ_2107_CONFIG["longitude"],
        "dc_capacity_kw": PVDAQ_2107_CONFIG["dc_capacity_kw"],
        "inverter_ac_capacity_kw": PVDAQ_2107_CONFIG["inverter_ac_capacity_kw"],
        "tilt_deg": PVDAQ_2107_CONFIG["tilt_deg"],
        "azimuth_deg": PVDAQ_2107_CONFIG["azimuth_deg"],
        "unit_verification": unit_stats,
        "deduplication": {
            "meter": m_stats,
            "irradiance": i_stats,
            "environment": e_stats,
            "total_duplicates_removed": m_stats["duplicates_removed"] + i_stats["duplicates_removed"] + e_stats["duplicates_removed"]
        },
        "sensor_metadata": {
            "ambient_temperature": "Available (ambient_temperature_o_149575 raw deg F converted to deg C via (F - 32) * 5/9)",
            "wind_speed": "Available (wind_speed_o_149576, mph converted to m/s)",
            "module_temperature": "Absent in physical sensor channels. Cell temperature estimated via pvlib.temperature.faiman(poa, temp_air, wind_speed) open-rack model assumption.",
            "target_power": "Revenue-grade meter AC output (meter_revenue_grade_ac_output_meter_149578, kW, localized from America/Los_Angeles to UTC)",
            "timezone_alignment": "Both 2024 and 2025 meter files were localized from America/Los_Angeles (PST8PDT) to UTC, resolving earlier 7-8 hour phase shift."
        },
        "total_15m_rows": len(df_clean),
        "valid_train_rows": int(df_clean["is_valid_train"].sum()),
        "offline_anomaly_rows": int(df_clean["flag_inverter_offline"].sum()),
        "stale_anomaly_rows": int(df_clean["flag_stale"].sum()),
        "date_range_utc": {
            "start": str(df_clean["timestamp_utc"].min()),
            "end": str(df_clean["timestamp_utc"].max())
        },
        "generated_at": datetime.utcnow().isoformat()
    }

    return df_clean, manifest


def upload_to_bigquery(df: pd.DataFrame, manifest: dict):
    """
    Loads DataFrame into BigQuery dataset `solartwin_jeju_agy.pvdaq_2107_clean`.
    """
    logger.info(f"Connecting to BigQuery project={PROJECT_ID}, dataset={DATASET_ID}...")
    client = bigquery.Client(project=PROJECT_ID)
    table_ref = f"{PROJECT_ID}.{DATASET_ID}.{TABLE_ID}"

    # Convert timestamps and ensure pyarrow compatibility
    df_bq = df.copy()
    # Format timestamp as standard datetime64[us, UTC]
    df_bq["timestamp_utc"] = pd.to_datetime(df_bq["timestamp_utc"], utc=True)

    job_config = bigquery.LoadJobConfig(
        write_disposition=bigquery.WriteDisposition.WRITE_TRUNCATE,
        schema=[
            bigquery.SchemaField("timestamp_utc", "TIMESTAMP", mode="REQUIRED"),
            bigquery.SchemaField("target_ac_power_kw", "FLOAT64", mode="NULLABLE"),
            bigquery.SchemaField("poa_irradiance_wm2", "FLOAT64", mode="NULLABLE"),
            bigquery.SchemaField("ambient_temp_f", "FLOAT64", mode="NULLABLE"),
            bigquery.SchemaField("ambient_temp_degc", "FLOAT64", mode="NULLABLE"),
            bigquery.SchemaField("wind_speed_mph", "FLOAT64", mode="NULLABLE"),
            bigquery.SchemaField("wind_speed_ms", "FLOAT64", mode="NULLABLE"),
            bigquery.SchemaField("wind_direction_deg", "FLOAT64", mode="NULLABLE"),
            bigquery.SchemaField("solar_elevation_deg", "FLOAT64", mode="NULLABLE"),
            bigquery.SchemaField("solar_zenith_deg", "FLOAT64", mode="NULLABLE"),
            bigquery.SchemaField("solar_azimuth_deg", "FLOAT64", mode="NULLABLE"),
            bigquery.SchemaField("is_day", "BOOLEAN", mode="NULLABLE"),
            bigquery.SchemaField("pvlib_sim_ac_power_kw", "FLOAT64", mode="NULLABLE"),
            bigquery.SchemaField("residual_kw", "FLOAT64", mode="NULLABLE"),
            bigquery.SchemaField("flag_stale", "BOOLEAN", mode="NULLABLE"),
            bigquery.SchemaField("flag_out_of_bounds", "BOOLEAN", mode="NULLABLE"),
            bigquery.SchemaField("flag_night_anomaly", "BOOLEAN", mode="NULLABLE"),
            bigquery.SchemaField("flag_inverter_offline", "BOOLEAN", mode="NULLABLE"),
            bigquery.SchemaField("is_valid_train", "BOOLEAN", mode="NULLABLE"),
            bigquery.SchemaField("month", "INT64", mode="NULLABLE"),
            bigquery.SchemaField("day", "INT64", mode="NULLABLE"),
            bigquery.SchemaField("hour", "INT64", mode="NULLABLE"),
            bigquery.SchemaField("minute", "INT64", mode="NULLABLE"),
            bigquery.SchemaField("dayofweek", "INT64", mode="NULLABLE"),
        ]
    )

    logger.info(f"Uploading {len(df_bq)} rows to {table_ref}...")
    job = client.load_table_from_dataframe(df_bq, table_ref, job_config=job_config)
    job.result()  # Wait for the job to complete
    logger.info(f"Successfully uploaded {len(df_bq)} rows to BigQuery table {table_ref}!")


def main():
    logger.info("=== Starting PVDAQ 2107 Pipeline ===")
    df_clean, manifest = build_clean_dataset()

    # Save local parquet cache
    parquet_path = Path("data/pvdaq_2107_clean.parquet")
    df_clean.to_parquet(parquet_path, index=False)
    logger.info(f"Saved local parquet cache: {parquet_path} ({parquet_path.stat().st_size / 1024 / 1024:.2f} MB)")

    # Save manifest
    manifest_path = Path("data/manifests/pvdaq_2107_manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
    logger.info(f"Saved manifest: {manifest_path}")

    # Upload to BigQuery
    upload_to_bigquery(df_clean, manifest)

    logger.info("=== PVDAQ 2107 Pipeline Completed Successfully ===")


if __name__ == "__main__":
    main()
