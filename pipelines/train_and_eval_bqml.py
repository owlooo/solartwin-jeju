"""
SolarTwin JEJU - BigQuery ML Training & 4-Model Comparative Evaluation
- Evaluates 4 candidate models + continuous learning versions on an identical unseen test set:
  1. pvlib physical model alone
  2. pvlib + simple scaling factor (fitted on train v1)
  3. BQML BOOSTED_TREE_REGRESSOR (standalone)
  4. Hybrid v1: pvlib + BQML BOOSTED_TREE_REGRESSOR residual (trained on 2024)
  5. Hybrid v2: pvlib + BQML BOOSTED_TREE_REGRESSOR residual (trained on 2024 ~ 2025-06 accumulated)
- Strictly chronological train/val/test split (no data leakage).
- Saves evaluation snapshot to data/manifests/pvdaq_2107_eval.json.
"""

import os
import sys
import json
import logging
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd
from google.cloud import bigquery

# ADC fallback for local execution
if "GOOGLE_APPLICATION_CREDENTIALS" not in os.environ:
    adc_path = Path(os.environ.get("APPDATA", "")) / "gcloud" / "application_default_credentials.json"
    if adc_path.exists():
        os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = str(adc_path)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("train_and_eval_bqml")

PROJECT_ID = os.environ.get("GCP_PROJECT", "iceu-548")
DATASET_ID = "solartwin_jeju_agy"
CLEAN_TABLE = f"`{PROJECT_ID}.{DATASET_ID}.pvdaq_2107_clean`"


def compute_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    """Computes MAE, RMSE, and normalized metrics."""
    # Ensure non-negative power predictions
    y_pred_clipped = np.clip(y_pred, 0.0, None)
    err = y_true - y_pred_clipped
    mae = float(np.mean(np.abs(err)))
    rmse = float(np.sqrt(np.mean(err ** 2)))
    mean_val = float(np.mean(y_true))
    nrmse = (rmse / mean_val * 100.0) if mean_val > 0 else 0.0
    
    return {
        "mae_kw": round(mae, 2),
        "rmse_kw": round(rmse, 2),
        "nrmse_pct": round(nrmse, 2),
        "mean_actual_kw": round(mean_val, 2),
        "mean_predicted_kw": round(float(np.mean(y_pred_clipped)), 2)
    }


def create_views_and_splits(client: bigquery.Client):
    """Creates views for chronological Train v1, Train v2, Val, and Test splits."""
    logger.info("Creating chronological split views in BigQuery...")
    
    # Train v1: 2024-01-01 to 2024-12-31
    sql_train_v1 = f"""
    CREATE OR REPLACE VIEW `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_train_v1` AS
    SELECT * FROM {CLEAN_TABLE}
    WHERE is_valid_train = TRUE
      AND timestamp_utc >= '2024-01-01 00:00:00+00'
      AND timestamp_utc < '2025-01-01 00:00:00+00'
    """
    client.query(sql_train_v1).result()

    # Train v2 (Accumulated): 2024-01-01 to 2025-06-30
    sql_train_v2 = f"""
    CREATE OR REPLACE VIEW `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_train_v2` AS
    SELECT * FROM {CLEAN_TABLE}
    WHERE is_valid_train = TRUE
      AND timestamp_utc >= '2024-01-01 00:00:00+00'
      AND timestamp_utc < '2025-07-01 00:00:00+00'
    """
    client.query(sql_train_v2).result()

    # Val: 2025-07-01 to 2025-08-31
    sql_val = f"""
    CREATE OR REPLACE VIEW `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_val` AS
    SELECT * FROM {CLEAN_TABLE}
    WHERE is_valid_train = TRUE
      AND timestamp_utc >= '2025-07-01 00:00:00+00'
      AND timestamp_utc < '2025-09-01 00:00:00+00'
    """
    client.query(sql_val).result()

    # Test (Unseen): 2025-09-01 to 2025-12-31
    sql_test = f"""
    CREATE OR REPLACE VIEW `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_test` AS
    SELECT * FROM {CLEAN_TABLE}
    WHERE is_valid_train = TRUE
      AND timestamp_utc >= '2025-09-01 00:00:00+00'
      AND timestamp_utc <= '2025-12-31 23:45:00+00'
    """
    client.query(sql_test).result()
    logger.info("Split views created successfully.")


def get_split_stats(client: bigquery.Client) -> dict:
    """Retrieves row counts and time boundaries for each split."""
    splits = ["v_pvdaq_train_v1", "v_pvdaq_train_v2", "v_pvdaq_val", "v_pvdaq_test"]
    stats = {}
    for s in splits:
        q = f"SELECT count(*) as cnt, min(timestamp_utc) as min_t, max(timestamp_utc) as max_t FROM `{PROJECT_ID}.{DATASET_ID}.{s}`"
        row = list(client.query(q).result())[0]
        stats[s] = {
            "rows": row.cnt,
            "min_time_utc": str(row.min_t),
            "max_time_utc": str(row.max_t)
        }
        logger.info(f"Split {s}: {row.cnt} rows ({row.min_t} ~ {row.max_t})")
    return stats


def train_bqml_models(client: bigquery.Client):
    """Trains BQML BOOSTED_TREE_REGRESSOR models for standalone and hybrid residual."""
    
    # 1. Model 3: XGBoost Standalone on Train v1
    model_standalone = f"`{PROJECT_ID}.{DATASET_ID}.model_xgb_standalone_v1`"
    logger.info(f"Training BQML BOOSTED_TREE_REGRESSOR Model 3: {model_standalone}...")
    sql_m3 = f"""
    CREATE OR REPLACE MODEL {model_standalone}
    OPTIONS(
      model_type='BOOSTED_TREE_REGRESSOR',
      input_label_cols=['target_ac_power_kw'],
      max_iterations=20,
      tree_method='HIST',
      early_stop=TRUE,
      min_rel_progress=0.005,
      data_split_method='CUSTOM',
      data_split_col='is_eval'
    ) AS
    SELECT
      target_ac_power_kw,
      poa_irradiance_wm2,
      ambient_temp_degc,
      wind_speed_ms,
      solar_elevation_deg,
      solar_azimuth_deg,
      month,
      hour,
      FALSE AS is_eval
    FROM `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_train_v1`
    UNION ALL
    SELECT
      target_ac_power_kw,
      poa_irradiance_wm2,
      ambient_temp_degc,
      wind_speed_ms,
      solar_elevation_deg,
      solar_azimuth_deg,
      month,
      hour,
      TRUE AS is_eval
    FROM `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_val`
    """
    client.query(sql_m3).result()
    logger.info("Model 3 trained successfully.")

    # 2. Model 4: Hybrid Residual v1 (pvlib + BQML Boosted Tree on Train v1)
    model_hybrid_v1 = f"`{PROJECT_ID}.{DATASET_ID}.model_hybrid_residual_v1`"
    logger.info(f"Training BQML BOOSTED_TREE_REGRESSOR Model 4 (Hybrid v1): {model_hybrid_v1}...")
    sql_m4 = f"""
    CREATE OR REPLACE MODEL {model_hybrid_v1}
    OPTIONS(
      model_type='BOOSTED_TREE_REGRESSOR',
      input_label_cols=['residual_kw'],
      max_iterations=20,
      tree_method='HIST',
      early_stop=TRUE,
      min_rel_progress=0.005,
      data_split_method='CUSTOM',
      data_split_col='is_eval'
    ) AS
    SELECT
      residual_kw,
      poa_irradiance_wm2,
      ambient_temp_degc,
      wind_speed_ms,
      solar_elevation_deg,
      solar_azimuth_deg,
      pvlib_sim_ac_power_kw,
      month,
      hour,
      FALSE AS is_eval
    FROM `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_train_v1`
    UNION ALL
    SELECT
      residual_kw,
      poa_irradiance_wm2,
      ambient_temp_degc,
      wind_speed_ms,
      solar_elevation_deg,
      solar_azimuth_deg,
      pvlib_sim_ac_power_kw,
      month,
      hour,
      TRUE AS is_eval
    FROM `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_val`
    """
    client.query(sql_m4).result()
    logger.info("Hybrid Residual v1 trained successfully.")

    # 3. Model 5: Hybrid Residual v2 (pvlib + BQML Boosted Tree on Train v2 - accumulated)
    model_hybrid_v2 = f"`{PROJECT_ID}.{DATASET_ID}.model_hybrid_residual_v2`"
    logger.info(f"Training BQML BOOSTED_TREE_REGRESSOR Model 5 (Hybrid v2 Accumulated): {model_hybrid_v2}...")
    sql_m5 = f"""
    CREATE OR REPLACE MODEL {model_hybrid_v2}
    OPTIONS(
      model_type='BOOSTED_TREE_REGRESSOR',
      input_label_cols=['residual_kw'],
      max_iterations=20,
      tree_method='HIST',
      early_stop=TRUE,
      min_rel_progress=0.005,
      data_split_method='CUSTOM',
      data_split_col='is_eval'
    ) AS
    SELECT
      residual_kw,
      poa_irradiance_wm2,
      ambient_temp_degc,
      wind_speed_ms,
      solar_elevation_deg,
      solar_azimuth_deg,
      pvlib_sim_ac_power_kw,
      month,
      hour,
      FALSE AS is_eval
    FROM `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_train_v2`
    UNION ALL
    SELECT
      residual_kw,
      poa_irradiance_wm2,
      ambient_temp_degc,
      wind_speed_ms,
      solar_elevation_deg,
      solar_azimuth_deg,
      pvlib_sim_ac_power_kw,
      month,
      hour,
      TRUE AS is_eval
    FROM `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_val`
    """
    client.query(sql_m5).result()
    logger.info("Hybrid Residual v2 trained successfully.")


def evaluate_all_models(client: bigquery.Client, split_stats: dict) -> dict:
    """
    Evaluates all 4 models + cumulative versions on the IDENTICAL unseen test set.
    """
    logger.info("Evaluating all models on the identical unseen test set...")

    # Fetch test set data
    q_test = f"""
    SELECT
      timestamp_utc,
      target_ac_power_kw,
      pvlib_sim_ac_power_kw,
      poa_irradiance_wm2,
      ambient_temp_degc,
      wind_speed_ms,
      solar_elevation_deg,
      solar_azimuth_deg,
      month,
      hour
    FROM `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_test`
    ORDER BY timestamp_utc
    """
    test_df = client.query(q_test).to_dataframe()
    logger.info(f"Loaded {len(test_df)} rows from test split.")
    y_true = test_df["target_ac_power_kw"].to_numpy()

    # --- Model 1: pvlib physical model alone ---
    y_pred_m1 = test_df["pvlib_sim_ac_power_kw"].to_numpy()
    metrics_m1 = compute_metrics(y_true, y_pred_m1)

    # --- Model 2: pvlib + scaling factor from Train v1 ---
    # Query training sums to calculate scaling factor k
    q_k = f"""
    SELECT
      sum(target_ac_power_kw) as sum_target,
      sum(pvlib_sim_ac_power_kw) as sum_pvlib
    FROM `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_train_v1`
    """
    row_k = list(client.query(q_k).result())[0]
    k_factor = float(row_k.sum_target / row_k.sum_pvlib)
    logger.info(f"Model 2 scaling factor k = {k_factor:.4f}")
    y_pred_m2 = y_pred_m1 * k_factor
    metrics_m2 = compute_metrics(y_true, y_pred_m2)
    metrics_m2["scaling_factor_k"] = round(k_factor, 4)

    # --- Model 3: XGBoost Standalone v1 via ML.PREDICT ---
    q_pred_m3 = f"""
    SELECT
      t.timestamp_utc,
      p.predicted_target_ac_power_kw
    FROM ML.PREDICT(
      MODEL `{PROJECT_ID}.{DATASET_ID}.model_xgb_standalone_v1`,
      (SELECT * FROM `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_test`)
    ) p
    JOIN `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_test` t ON t.timestamp_utc = p.timestamp_utc
    ORDER BY t.timestamp_utc
    """
    df_pred_m3 = client.query(q_pred_m3).to_dataframe()
    y_pred_m3 = df_pred_m3["predicted_target_ac_power_kw"].to_numpy()
    metrics_m3 = compute_metrics(y_true, y_pred_m3)

    # --- Model 4: Hybrid v1 (pvlib + residual XGBoost v1) ---
    q_pred_m4 = f"""
    SELECT
      t.timestamp_utc,
      p.predicted_residual_kw,
      t.pvlib_sim_ac_power_kw
    FROM ML.PREDICT(
      MODEL `{PROJECT_ID}.{DATASET_ID}.model_hybrid_residual_v1`,
      (SELECT * FROM `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_test`)
    ) p
    JOIN `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_test` t ON t.timestamp_utc = p.timestamp_utc
    ORDER BY t.timestamp_utc
    """
    df_pred_m4 = client.query(q_pred_m4).to_dataframe()
    y_pred_m4 = df_pred_m4["pvlib_sim_ac_power_kw"].to_numpy() + df_pred_m4["predicted_residual_kw"].to_numpy()
    metrics_m4 = compute_metrics(y_true, y_pred_m4)

    # --- Model 5: Hybrid v2 (pvlib + residual XGBoost v2 accumulated) ---
    q_pred_m5 = f"""
    SELECT
      t.timestamp_utc,
      p.predicted_residual_kw,
      t.pvlib_sim_ac_power_kw
    FROM ML.PREDICT(
      MODEL `{PROJECT_ID}.{DATASET_ID}.model_hybrid_residual_v2`,
      (SELECT * FROM `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_test`)
    ) p
    JOIN `{PROJECT_ID}.{DATASET_ID}.v_pvdaq_test` t ON t.timestamp_utc = p.timestamp_utc
    ORDER BY t.timestamp_utc
    """
    df_pred_m5 = client.query(q_pred_m5).to_dataframe()
    y_pred_m5 = df_pred_m5["pvlib_sim_ac_power_kw"].to_numpy() + df_pred_m5["predicted_residual_kw"].to_numpy()
    metrics_m5 = compute_metrics(y_true, y_pred_m5)

    # Compare models and select best
    all_models = {
        "pvlib_only": {
            "name": "Model 1: pvlib 물리 단독",
            "type": "physics",
            "training_period": "None (Deterministic)",
            "metrics": metrics_m1
        },
        "pvlib_scaled": {
            "name": "Model 2: pvlib + 단순 보정계수",
            "type": "physics_scaled",
            "training_period": "2024 (Train v1)",
            "metrics": metrics_m2
        },
        "xgboost_standalone": {
            "name": "Model 3: BQML XGBoost 단독",
            "type": "ml_standalone",
            "training_period": "2024 (Train v1)",
            "metrics": metrics_m3
        },
        "hybrid_v1": {
            "name": "Model 4: pvlib + XGBoost 잔차 Hybrid (v1)",
            "type": "hybrid",
            "training_period": "2024 (Train v1)",
            "metrics": metrics_m4
        },
        "hybrid_v2": {
            "name": "Model 5: pvlib + XGBoost 잔차 Hybrid (v2 누적학습)",
            "type": "hybrid_cumulative",
            "training_period": "2024 ~ 2025-06 (Train v2)",
            "metrics": metrics_m5
        }
    }

    # Data-driven selection: lowest RMSE on test set
    best_key = min(all_models.keys(), key=lambda k: all_models[k]["metrics"]["rmse_kw"])
    best_model = all_models[best_key]

    eval_snapshot = {
        "evaluation_title": "PVDAQ 2107 4-Model Comparative & Version Evaluation",
        "site_id": 2107,
        "site_name": "Arbuckle, California (893 kW DC)",
        "target_variable": "target_ac_power_kw",
        "target_unit": "kW",
        "test_set": {
            "rows": len(test_df),
            "period": f"{split_stats['v_pvdaq_test']['min_time_utc']} ~ {split_stats['v_pvdaq_test']['max_time_utc']}",
            "description": "Strictly chronological unseen test period identical for all models."
        },
        "splits_summary": split_stats,
        "models": all_models,
        "comparison_table": [
            {
                "model_key": k,
                "name": v["name"],
                "training_period": v["training_period"],
                "mae_kw": v["metrics"]["mae_kw"],
                "rmse_kw": v["metrics"]["rmse_kw"],
                "nrmse_pct": v["metrics"]["nrmse_pct"]
            }
            for k, v in all_models.items()
        ],
        "cumulative_learning_delta": {
            "from_version": "Hybrid v1",
            "to_version": "Hybrid v2",
            "mae_diff_kw": round(metrics_m5["mae_kw"] - metrics_m4["mae_kw"], 2),
            "rmse_diff_kw": round(metrics_m5["rmse_kw"] - metrics_m4["rmse_kw"], 2),
            "improved": bool(metrics_m5["rmse_kw"] < metrics_m4["rmse_kw"])
        },
        "best_model": {
            "key": best_key,
            "name": best_model["name"],
            "selection_criteria": "Lowest RMSE on identical unseen test set",
            "mae_kw": best_model["metrics"]["mae_kw"],
            "rmse_kw": best_model["metrics"]["rmse_kw"]
        },
        "evaluated_at": datetime.utcnow().isoformat()
    }

    return eval_snapshot


def main():
    logger.info("=== Starting BigQuery ML Training and Evaluation Pipeline ===")
    client = bigquery.Client(project=PROJECT_ID)

    # 1. Create Views & Splits
    create_views_and_splits(client)
    split_stats = get_split_stats(client)

    # 2. Train BQML Models
    train_bqml_models(client)

    # 3. Evaluate on identical test set
    eval_snapshot = evaluate_all_models(client, split_stats)

    # 4. Save evaluation snapshot
    out_path = Path("data/manifests/pvdaq_2107_eval.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(eval_snapshot, f, indent=2, ensure_ascii=False)
    logger.info(f"Evaluation snapshot saved to: {out_path}")

    # Print summary table
    print("\n" + "=" * 80)
    print("SOLARTWIN JEJU - PVDAQ 2107 MODEL EVALUATION RESULTS (IDENTICAL UNSEEN TEST SET)")
    print("=" * 80)
    print(f"{'Model':<45} | {'MAE (kW)':<10} | {'RMSE (kW)':<10} | {'NRMSE (%)':<10}")
    print("-" * 80)
    for row in eval_snapshot["comparison_table"]:
        print(f"{row['name']:<45} | {row['mae_kw']:<10} | {row['rmse_kw']:<10} | {row['nrmse_pct']:<10}")
    print("=" * 80)
    print(f"Optimal Model Selected: {eval_snapshot['best_model']['name']}")
    print(f"Selection Criteria: {eval_snapshot['best_model']['selection_criteria']}")
    print(f"Best MAE: {eval_snapshot['best_model']['mae_kw']} kW | Best RMSE: {eval_snapshot['best_model']['rmse_kw']} kW")
    print("=" * 80 + "\n")


if __name__ == "__main__":
    main()
