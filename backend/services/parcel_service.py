"""
SolarTwin JEJU - Phase 5-1 BigQuery GIS Parcel Service
Provides lightweight address search (excluding geom) and single-PNU geometry lookup
against `iceu-548.solartwin_jeju_agy.jeju_parcels`.
"""

import json
import logging
import os
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from google.cloud import bigquery

logger = logging.getLogger(__name__)

GCP_PROJECT = os.environ.get("GOOGLE_CLOUD_PROJECT", "iceu-548")
BQ_DATASET = os.environ.get("BQ_DATASET", "solartwin_jeju_agy")
PARCELS_TABLE = f"`{GCP_PROJECT}.{BQ_DATASET}.jeju_parcels`"
FEATURED_CACHE_PATH = (
    Path(__file__).resolve().parent.parent.parent / "data" / "presets" / "featured_parcels_cache.json"
)

_bq_client: Optional[bigquery.Client] = None
_FEATURED_PARCELS_CACHE: Optional[Dict[str, Dict[str, Any]]] = None


class ParcelServiceUnavailableError(RuntimeError):
    """Raised when BigQuery GIS cannot be queried and no local fallback exists."""

# Verified real Jeju representative parcels (1,500~3,500 sqm flat agricultural/mixed-use)
FEATURED_PARCELS: List[Dict[str, Any]] = [
    {
        "pnu": "5011025929104430000",
        "full_address": "제주특별자치도 제주시 조천읍 교래리 443",
        "eupmyeondong": "교래리",
        "jibun_norm": "443",
        "jimok": "전",
        "area_sqm": 2204.17,
        "centroid_lat": 33.438313,
        "centroid_lon": 126.673107,
        "label": "조천읍 교래리 443",
        "region_label": "제주시 조천읍 · 중산간",
        "tagline": "평탄한 중산간 농지, 연중 안정적인 일사량 확보",
        "nearest_preset_id": "jeju_gyorae",
    },
    {
        "pnu": "5011025627109050000",
        "full_address": "제주특별자치도 제주시 구좌읍 행원리 905",
        "eupmyeondong": "행원리",
        "jibun_norm": "905",
        "jimok": "잡",
        "area_sqm": 2196.18,
        "centroid_lat": 33.547904,
        "centroid_lon": 126.812355,
        "label": "구좌읍 행원리 905",
        "region_label": "제주시 구좌읍 · 동북부 해안",
        "tagline": "해풍 냉각 효과가 뛰어난 동북부 해안 잡종지",
        "nearest_preset_id": "jeju_haengwon",
    },
    {
        "pnu": "5013025925102160000",
        "full_address": "제주특별자치도 서귀포시 성산읍 수산리 216",
        "eupmyeondong": "수산리",
        "jibun_norm": "216",
        "jimok": "전",
        "area_sqm": 2196.96,
        "centroid_lat": 33.441336,
        "centroid_lon": 126.891819,
        "label": "성산읍 수산리 216",
        "region_label": "서귀포시 성산읍 · 동부 내륙",
        "tagline": "탁 트인 동부 평지, 우수한 일조 조건의 대표 필지",
        "nearest_preset_id": "jeju_susan",
    },
]


def _get_bq_client() -> bigquery.Client:
    global _bq_client
    if _bq_client is None:
        _bq_client = bigquery.Client(project=GCP_PROJECT)
    return _bq_client


def _load_featured_parcels_cache() -> Dict[str, Dict[str, Any]]:
    global _FEATURED_PARCELS_CACHE
    if _FEATURED_PARCELS_CACHE is None:
        if FEATURED_CACHE_PATH.exists():
            try:
                with open(FEATURED_CACHE_PATH, "r", encoding="utf-8") as f:
                    data = json.load(f)
                _FEATURED_PARCELS_CACHE = data if isinstance(data, dict) else {}
            except Exception as exc:
                logger.warning("Failed to read featured parcels cache %s: %s", FEATURED_CACHE_PATH, exc)
                _FEATURED_PARCELS_CACHE = {}
        else:
            _FEATURED_PARCELS_CACHE = {}
    return _FEATURED_PARCELS_CACHE


_PARCEL_SEARCH_FIELDS = (
    "pnu",
    "full_address",
    "eupmyeondong",
    "jibun_norm",
    "jimok",
    "area_sqm",
    "centroid_lat",
    "centroid_lon",
)


def _search_featured_parcels_fallback(query: str, limit: int) -> List[Dict[str, Any]]:
    q_lower = query.lower()
    matches: List[Dict[str, Any]] = []
    for p in FEATURED_PARCELS:
        haystack = " ".join(
            str(p.get(k, "") or "") for k in ("full_address", "eupmyeondong", "jibun_norm", "label")
        ).lower()
        if q_lower in haystack:
            matches.append({k: p[k] for k in _PARCEL_SEARCH_FIELDS})
    return matches[:limit]


def search_jeju_parcels(query: str, limit: int = 10) -> Tuple[List[Dict[str, Any]], bool]:
    """
    Searches `jeju_parcels` excluding the heavy `geom` column.
    First leverages BigQuery SEARCH INDEX (`SEARCH(full_address, @q)`);
    falls back to `CONTAINS_SUBSTR` only if token search yields 0 rows.
    """
    q_clean = query.strip()
    if not q_clean:
        return [], True

    try:
        client = _get_bq_client()

        indexed_sql = f"""
        SELECT
          pnu,
          full_address,
          eupmyeondong,
          jibun_norm,
          jimok,
          area_sqm,
          centroid_lat,
          centroid_lon
        FROM {PARCELS_TABLE}
        WHERE SEARCH(full_address, @q)
        ORDER BY
          CASE WHEN jimok IN ('전', '답', '과', '잡', '목', '대') THEN 0 ELSE 1 END,
          area_sqm DESC
        LIMIT @limit
        """
        job_config = bigquery.QueryJobConfig(
            query_parameters=[
                bigquery.ScalarQueryParameter("q", "STRING", q_clean),
                bigquery.ScalarQueryParameter("limit", "INT64", limit),
            ]
        )
        rows = [dict(r) for r in client.query(indexed_sql, job_config=job_config).result()]
        if rows:
            return rows, True

        # Graceful fallback for partial substrings (e.g. 2-char prefix like "교래")
        fallback_sql = f"""
        SELECT
          pnu,
          full_address,
          eupmyeondong,
          jibun_norm,
          jimok,
          area_sqm,
          centroid_lat,
          centroid_lon
        FROM {PARCELS_TABLE}
        WHERE CONTAINS_SUBSTR(full_address, @q)
        ORDER BY
          CASE WHEN jimok IN ('전', '답', '과', '잡', '목', '대') THEN 0 ELSE 1 END,
          area_sqm DESC
        LIMIT @limit
        """
        rows = [dict(r) for r in client.query(fallback_sql, job_config=job_config).result()]
        return rows, False
    except Exception as exc:
        logger.warning("BigQuery parcel search failed for query=%r: %s", q_clean, exc)
        fallback_rows = _search_featured_parcels_fallback(q_clean, limit)
        if fallback_rows:
            return fallback_rows, False
        raise ParcelServiceUnavailableError("제주 지적도 BigQuery GIS 서비스에 일시적으로 연결할 수 없습니다.") from exc


def get_parcel_with_geometry_by_pnu(pnu: str) -> Optional[Dict[str, Any]]:
    """Fetches a single parcel's metadata and EPSG:4326 GeoJSON polygon by exact PNU."""
    pnu_clean = pnu.strip()
    try:
        client = _get_bq_client()
        sql = f"""
        SELECT
          pnu,
          full_address,
          eupmyeondong,
          jibun_norm,
          jimok,
          area_sqm,
          centroid_lat,
          centroid_lon,
          ST_ASGEOJSON(geom) AS geojson_str
        FROM {PARCELS_TABLE}
        WHERE pnu = @pnu
        LIMIT 1
        """
        job_config = bigquery.QueryJobConfig(
            query_parameters=[bigquery.ScalarQueryParameter("pnu", "STRING", pnu_clean)]
        )
        rows = list(client.query(sql, job_config=job_config).result())
        if not rows:
            return None

        r = dict(rows[0])
        geojson_str = r.pop("geojson_str")
        r["geojson"] = json.loads(geojson_str) if geojson_str else None
        return r
    except Exception as exc:
        logger.warning("BigQuery parcel geometry lookup failed for pnu=%s: %s", pnu_clean, exc)
        cached = _load_featured_parcels_cache().get(pnu_clean)
        if cached and cached.get("geojson"):
            return dict(cached)
        raise ParcelServiceUnavailableError("필지 경계 정보를 BigQuery GIS에서 조회할 수 없습니다.") from exc
