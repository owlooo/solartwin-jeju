"""
SolarTwin JEJU - Phase 5-1 Chunked Cadastral ETL to BigQuery GIS
Reads data/raw/AL_D002_50_20261108.shp (887,823 parcels, EPSG:5186, EUC-KR/cp949)
in 50,000-row streaming chunks to keep peak RAM well below 500MB:
  1. Computes exact area_sqm in EPSG:5186
  2. Normalizes mountain parcels (A1[10]=='2' -> '산' + A4) and extracts jimok/eupmyeondong/full_address
  3. Reprojects EPSG:5186 -> EPSG:4326 and extracts centroid_lat/lon + WKT
  4. Streams to temporary Parquet -> loads to BQ staging -> builds clustered GEOGRAPHY table
     `iceu-548.solartwin_jeju_agy.jeju_parcels` + SEARCH INDEX -> cleans up staging artifacts.
"""

import gc
import os
import re
import time
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import pyogrio
import pyogrio.raw
import shapely
from google.cloud import bigquery
from pyproj import Transformer

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SHP_PATH = PROJECT_ROOT / "data" / "raw" / "AL_D002_50_20261108.shp"
STAGING_PARQUET = PROJECT_ROOT / "data" / "raw" / "jeju_parcels_staging.parquet"

GCP_PROJECT = os.environ.get("GOOGLE_CLOUD_PROJECT", "iceu-548")
BQ_DATASET = os.environ.get("BQ_DATASET", "solartwin_jeju_agy")
STAGING_TABLE = f"{GCP_PROJECT}.{BQ_DATASET}._jeju_parcels_staging"
FINAL_TABLE = f"{GCP_PROJECT}.{BQ_DATASET}.jeju_parcels"

CHUNK_SIZE = 50_000
JIMOK_RE = re.compile(r"([가-힣]+)$")

PARQUET_SCHEMA = pa.schema([
    ("pnu", pa.string()),
    ("bjdong_code", pa.string()),
    ("sigungu_code", pa.string()),
    ("bjdong_name", pa.string()),
    ("eupmyeondong", pa.string()),
    ("jibun_norm", pa.string()),
    ("jimok", pa.string()),
    ("full_address", pa.string()),
    ("area_sqm", pa.float64()),
    ("centroid_lat", pa.float64()),
    ("centroid_lon", pa.float64()),
    ("wkt", pa.string()),
])


def _decode_str_array(arr) -> list[str]:
    result = []
    for v in arr:
        if v is None:
            result.append("")
        elif isinstance(v, bytes):
            result.append(v.decode("cp949", errors="replace").strip())
        else:
            result.append(str(v).strip())
    return result


def build_staging_parquet() -> int:
    if not SHP_PATH.exists():
        raise FileNotFoundError(f"Shapefile not found: {SHP_PATH}")

    info = pyogrio.read_info(str(SHP_PATH))
    total_features = int(info["features"])
    print(f"[ETL] Source: {SHP_PATH.name} | Total features: {total_features:,} | CRS: {info.get('crs')}")

    transformer = Transformer.from_crs("EPSG:5186", "EPSG:4326", always_xy=True)

    def _transform_coords(coords: np.ndarray) -> np.ndarray:
        xs, ys = transformer.transform(coords[:, 0], coords[:, 1])
        return np.column_stack((xs, ys))

    if STAGING_PARQUET.exists():
        STAGING_PARQUET.unlink()

    t0 = time.time()
    written_rows = 0

    writer = pq.ParquetWriter(str(STAGING_PARQUET), PARQUET_SCHEMA, compression="snappy")
    try:
        for offset in range(0, total_features, CHUNK_SIZE):
            meta, _fids, wkb_arr, fields = pyogrio.raw.read(
                str(SHP_PATH),
                encoding="cp949",
                skip_features=offset,
                max_features=CHUNK_SIZE,
                columns=["A1", "A2", "A3", "A4", "A5", "A7"],
            )
            n = len(wkb_arr)
            if n == 0:
                break

            a1_list = _decode_str_array(fields[0])
            a2_list = _decode_str_array(fields[1])
            a3_list = _decode_str_array(fields[2])
            a4_list = _decode_str_array(fields[3])
            a5_list = _decode_str_array(fields[4])
            a7_list = _decode_str_array(fields[5])

            # Parse geometries in native EPSG:5186 (meters)
            geoms_5186 = shapely.from_wkb(wkb_arr)
            areas = np.round(shapely.area(geoms_5186), 2)

            # Reproject to EPSG:4326 (lon, lat)
            geoms_4326 = shapely.transform(geoms_5186, _transform_coords)
            centroids = shapely.centroid(geoms_4326)
            centroid_lons = np.round(shapely.get_x(centroids), 6)
            centroid_lats = np.round(shapely.get_y(centroids), 6)
            wkts = shapely.to_wkt(geoms_4326, rounding_precision=6)

            jibun_norms = []
            jimoks = []
            eupmyeondongs = []
            full_addresses = []

            for pnu, bjd, jibun, a5 in zip(a1_list, a3_list, a4_list, a5_list):
                is_san = len(pnu) >= 11 and pnu[10] == "2"
                j_norm = f"산{jibun}" if (is_san and jibun and not jibun.startswith("산")) else jibun
                jibun_norms.append(j_norm)

                m = JIMOK_RE.search(a5)
                jimoks.append(m.group(1) if m else "")

                parts = bjd.split()
                eupmyeondongs.append(parts[-1] if parts else "")
                full_addresses.append(f"{bjd} {j_norm}".strip())

            table = pa.table(
                {
                    "pnu": pa.array(a1_list, type=pa.string()),
                    "bjdong_code": pa.array(a2_list, type=pa.string()),
                    "sigungu_code": pa.array(a7_list, type=pa.string()),
                    "bjdong_name": pa.array(a3_list, type=pa.string()),
                    "eupmyeondong": pa.array(eupmyeondongs, type=pa.string()),
                    "jibun_norm": pa.array(jibun_norms, type=pa.string()),
                    "jimok": pa.array(jimoks, type=pa.string()),
                    "full_address": pa.array(full_addresses, type=pa.string()),
                    "area_sqm": pa.array(areas, type=pa.float64()),
                    "centroid_lat": pa.array(centroid_lats, type=pa.float64()),
                    "centroid_lon": pa.array(centroid_lons, type=pa.float64()),
                    "wkt": pa.array(wkts.tolist(), type=pa.string()),
                },
                schema=PARQUET_SCHEMA,
            )
            writer.write_table(table)
            written_rows += n

            # Release chunk buffers immediately
            del wkb_arr, fields, geoms_5186, geoms_4326, centroids, wkts, table
            gc.collect()

            elapsed = time.time() - t0
            print(f"[ETL] Processed {written_rows:,} / {total_features:,} ({elapsed:.1f}s)")
    finally:
        writer.close()

    size_mb = STAGING_PARQUET.stat().st_size / (1024 * 1024)
    print(f"[ETL] Staging Parquet ready: {STAGING_PARQUET} ({size_mb:.1f} MB, {written_rows:,} rows)")
    return written_rows


def load_to_bigquery():
    client = bigquery.Client(project=GCP_PROJECT)

    print(f"[BQ] Loading staging Parquet into {STAGING_TABLE}...")
    t0 = time.time()
    job_config = bigquery.LoadJobConfig(
        source_format=bigquery.SourceFormat.PARQUET,
        write_disposition=bigquery.WriteDisposition.WRITE_TRUNCATE,
    )
    with open(STAGING_PARQUET, "rb") as f:
        load_job = client.load_table_from_file(f, STAGING_TABLE, job_config=job_config)
    load_job.result()
    print(f"[BQ] Staging load finished in {time.time() - t0:.1f}s.")

    print(f"[BQ] Building clustered GEOGRAPHY table {FINAL_TABLE}...")
    t1 = time.time()
    create_sql = f"""
    CREATE OR REPLACE TABLE `{FINAL_TABLE}`
    CLUSTER BY eupmyeondong, pnu AS
    SELECT
      pnu,
      bjdong_code,
      sigungu_code,
      bjdong_name,
      eupmyeondong,
      jibun_norm,
      jimok,
      full_address,
      ROUND(area_sqm, 2) AS area_sqm,
      ROUND(centroid_lat, 6) AS centroid_lat,
      ROUND(centroid_lon, 6) AS centroid_lon,
      SAFE.ST_GEOGFROMTEXT(wkt, make_valid => TRUE) AS geom
    FROM `{STAGING_TABLE}`
    WHERE SAFE.ST_GEOGFROMTEXT(wkt, make_valid => TRUE) IS NOT NULL
    """
    client.query(create_sql).result()
    print(f"[BQ] Final table created in {time.time() - t1:.1f}s.")

    print("[BQ] Creating SEARCH INDEX idx_jeju_parcels_addr...")
    t2 = time.time()
    idx_sql = f"""
    CREATE SEARCH INDEX IF NOT EXISTS idx_jeju_parcels_addr
    ON `{FINAL_TABLE}`(full_address)
    """
    client.query(idx_sql).result()
    print(f"[BQ] Search index created in {time.time() - t2:.1f}s.")

    # Verify final row count
    final_tbl = client.get_table(FINAL_TABLE)
    print(
        f"[BQ] Final table stats: {final_tbl.num_rows:,} rows, "
        f"{final_tbl.num_bytes / (1024 * 1024):.1f} MB"
    )

    # Cleanup staging table and local staging parquet
    print(f"[Cleanup] Dropping staging table {STAGING_TABLE}...")
    client.delete_table(STAGING_TABLE, not_found_ok=True)
    if STAGING_PARQUET.exists():
        STAGING_PARQUET.unlink()
        print(f"[Cleanup] Deleted local staging file: {STAGING_PARQUET}")


if __name__ == "__main__":
    build_staging_parquet()
    load_to_bigquery()
    print("[DONE] Jeju parcels BigQuery GIS ETL completed successfully.")
