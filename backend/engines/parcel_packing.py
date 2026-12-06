"""
SolarTwin JEJU - Phase 5-1 Shapely Irregular Parcel Auto-Packing Engine
Performs deterministic solar module layout inside arbitrary Jeju cadastral polygons:
  1. Projects GeoJSON polygon EPSG:4326 -> EPSG:5186 (Korea Central Belt 2010, meters)
  2. Applies negative boundary setback buffer (default 1.5m)
  3. Computes 625W module (1.134m x 2.278m) row pitch from tilt angle and Jeju winter solstice shading
  4. Generates oriented candidate grid and selects modules strictly contained inside usable_polygon
  5. Produces Strategy B (Max Packing) & Strategy A (<= 154 modules, 96.25 kW DC, strictly < 100 kW)
     plus realistic tiered CAPEX/OPEX cost estimation and nearest PVGIS weather preset matching.
"""

import math
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import shapely
from pyproj import Transformer
from shapely import affinity
from shapely.geometry import MultiPolygon, Polygon, box, mapping, shape

# Commercial 625W N-type TOPCon module dimensions (meters) - 2L horizontal array
MODULE_WIDTH_M = 1.134   # Short side (N-S slope per tier)
MODULE_LENGTH_M = 2.278  # Long side (E-W width in landscape)
MODULE_WATT_DEFAULT = 625.0
COL_GAP_M = 0.02         # 20mm mid-clamp gap between horizontal tables
TIER_GAP_M = 0.02        # 20mm gap between bottom and top tier of a 2L table
ARRAY_TIERS = 2
SHADOW_SAFETY_MARGIN_M = 0.40  # Winter shoulder & O&M clearance beyond noon shadow
MIN_AISLE_M = 0.80             # Minimum maintenance walkway at shallow tilt angles

# Jeju representative latitude & winter solstice solar noon altitude (deg)
JEJU_REF_LAT_DEG = 33.45
WINTER_SOLSTICE_DECL_DEG = -23.44
WINTER_SOLSTICE_ALT_DEG = 90.0 - JEJU_REF_LAT_DEG + WINTER_SOLSTICE_DECL_DEG  # 33.11 deg

# 154 * 625W = 96.25 kW DC (14S x 11P, strictly < 100 kW statutory '100kW 미만' + +3% module tolerance margin)
STRATEGY_A_MAX_MODULES = 154
MAX_GRID_CANDIDATES = 12_000  # Safety guard against huge mountain/forest parcels

# Cached pyproj transformers
_TO_5186 = Transformer.from_crs("EPSG:4326", "EPSG:5186", always_xy=True)
_TO_4326 = Transformer.from_crs("EPSG:5186", "EPSG:4326", always_xy=True)

# 9-Zone Jeju PVGIS TMY weather & DEM horizon stations covering island-wide microclimates
JEJU_WEATHER_STATIONS: Dict[str, Tuple[float, float, str]] = {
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


def _transform_to_5186(coords: np.ndarray) -> np.ndarray:
    xs, ys = _TO_5186.transform(coords[:, 0], coords[:, 1])
    return np.column_stack((xs, ys))


def _transform_to_4326(coords: np.ndarray) -> np.ndarray:
    xs, ys = _TO_4326.transform(coords[:, 0], coords[:, 1])
    return np.column_stack((xs, ys))


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Computes great-circle distance in kilometers between two WGS84 points."""
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def find_nearest_jeju_weather_preset(lat: float, lon: float) -> Dict[str, Any]:
    """Matches an arbitrary Jeju coordinate to the nearest PVGIS TMY weather preset."""
    best_id = "jeju_gyorae"
    best_name = JEJU_WEATHER_STATIONS[best_id][2]
    best_dist = float("inf")

    for pid, (plat, plon, pname) in JEJU_WEATHER_STATIONS.items():
        dist = haversine_km(lat, lon, plat, plon)
        if dist < best_dist:
            best_dist = dist
            best_id = pid
            best_name = pname

    return {
        "preset_id": best_id,
        "preset_name": best_name,
        "distance_km": round(best_dist, 2),
    }


def compute_row_pitch_m(tilt_deg: float) -> Dict[str, float]:
    """
    Computes 2L paired horizontal array projection, array height, and inter-row shading
    plus maintenance clearance for Jeju winter solstice noon altitude (33.11 deg).
    """
    tilt_rad = math.radians(max(0.0, min(60.0, tilt_deg)))
    tier_proj_m = MODULE_WIDTH_M * math.cos(tilt_rad)
    tier_gap_proj_m = TIER_GAP_M * math.cos(tilt_rad)
    array_slope_m = ARRAY_TIERS * MODULE_WIDTH_M + TIER_GAP_M
    proj_length_m = array_slope_m * math.cos(tilt_rad)
    array_height_m = array_slope_m * math.sin(tilt_rad)
    shadow_gap_m = array_height_m / math.tan(math.radians(WINTER_SOLSTICE_ALT_DEG))
    aisle_m = max(MIN_AISLE_M, shadow_gap_m + SHADOW_SAFETY_MARGIN_M)
    row_pitch_m = proj_length_m + aisle_m
    col_pitch_m = MODULE_LENGTH_M + COL_GAP_M
    effective_area_per_module_sqm = (row_pitch_m * col_pitch_m) / ARRAY_TIERS

    return {
        "tier_proj_m": round(tier_proj_m, 4),
        "tier_gap_proj_m": round(tier_gap_proj_m, 4),
        "proj_length_m": round(proj_length_m, 3),
        "shadow_gap_m": round(shadow_gap_m, 3),
        "aisle_m": round(aisle_m, 3),
        "row_pitch_m": round(row_pitch_m, 3),
        "col_pitch_m": round(col_pitch_m, 3),
        "effective_area_per_module_sqm": round(effective_area_per_module_sqm, 2),
    }


def estimate_realistic_solar_costs(dc_kw: float) -> Dict[str, Any]:
    """
    Estimates realistic tiered CAPEX and annual OPEX for Jeju solar installations (2027-aligned):
    - Fixed grid-connection & permitting base cost (prevents overstating tiny parcel returns)
    - Remote telemetry/curtailment terminal (2027.01+ mandatory for >= 20 kW via LTE commercial network, ~2M KRW)
    - < 100 kW ('100kW 미만') small-scale preferred tier vs >= 100 kW substation/transformer & electrical safety surcharge
    """
    if dc_kw <= 0:
        return {
            "capex_krw": 0.0,
            "annual_opex_krw": 0.0,
            "capex_per_kw_krw": 0.0,
            "tier": "none",
            "includes_curtailment_equipment": False,
            "curtailment_equipment_capex_krw": 0.0,
            "grid_safety_surcharge_krw": 0.0,
            "exceeds_100kw_tier": False,
        }

    base_fixed_capex = 12_000_000.0
    # 2027.01+ revised Grid Connection Rule: >= 20 kW commercial solar requires LTE telemetry/control (~2M KRW)
    if dc_kw >= 20.0:
        curtailment_equip_capex = 2_000_000.0
        has_curt_equip = True
    else:
        curtailment_equip_capex = 0.0
        has_curt_equip = False

    if dc_kw < 100.0:
        unit_epc = 1_180_000.0
        grid_safety_surcharge = 0.0
        annual_opex = 600_000.0 + dc_kw * 14_500.0
        tier = "under_100kw_small_preferred"
        exceeds_100kw = False
    elif dc_kw <= 200.0:
        unit_epc = 1_120_000.0
        grid_safety_surcharge = 14_000_000.0
        annual_opex = 1_600_000.0 + dc_kw * 15_500.0
        tier = "mid_scale_100_to_200kw"
        exceeds_100kw = True
    else:
        unit_epc = 1_060_000.0
        grid_safety_surcharge = 20_000_000.0
        annual_opex = 2_000_000.0 + dc_kw * 15_000.0
        tier = "large_scale_over_200kw"
        exceeds_100kw = True

    capex_krw = round(base_fixed_capex + dc_kw * unit_epc + curtailment_equip_capex + grid_safety_surcharge, -4)
    annual_opex_krw = round(annual_opex, -4)

    return {
        "capex_krw": float(capex_krw),
        "annual_opex_krw": float(annual_opex_krw),
        "capex_per_kw_krw": round(capex_krw / dc_kw),
        "tier": tier,
        "includes_curtailment_equipment": has_curt_equip,
        "curtailment_equipment_capex_krw": float(curtailment_equip_capex),
        "grid_safety_surcharge_krw": float(grid_safety_surcharge),
        "exceeds_100kw_tier": exceeds_100kw,
    }


def _rects_to_geojson_4326(rects_5186: List[Polygon]) -> Dict[str, Any]:
    """Reprojects packed EPSG:5186 module rectangles back to a compact EPSG:4326 GeoJSON MultiPolygon."""
    if not rects_5186:
        return {"type": "MultiPolygon", "coordinates": []}

    mp_5186 = MultiPolygon(rects_5186)
    mp_4326 = shapely.transform(mp_5186, _transform_to_4326)
    return mapping(mp_4326)


def _geom_to_geojson_4326(geom_5186) -> Dict[str, Any]:
    if geom_5186 is None or geom_5186.is_empty:
        return {"type": "Polygon", "coordinates": []}
    g_4326 = shapely.transform(geom_5186, _transform_to_4326)
    return mapping(g_4326)


def align_modules_to_inverter_strings(raw_module_count: int) -> Dict[str, Any]:
    """
    Aligns raw packed modules to an exact even series-string multiple (14/16/18 series)
    safe for 625W TOPCon winter Voc and MPPT windows while preserving revenue capacity.
    """
    if raw_module_count <= 0:
        return {
            "aligned_module_count": 0,
            "string_series_count": 0,
            "string_parallel_count": 0,
            "trimmed_orphan_modules": 0,
            "string_spec_label": "-",
        }

    if raw_module_count < 14:
        return {
            "aligned_module_count": raw_module_count,
            "string_series_count": raw_module_count,
            "string_parallel_count": 1,
            "trimmed_orphan_modules": 0,
            "string_spec_label": f"{raw_module_count}직렬 × 1스트링",
        }

    pref_order = {16: 0, 18: 1, 14: 2}
    best_score: Optional[Tuple[int, int]] = None
    best_vals: Optional[Tuple[int, int, int, int]] = None

    for s in (16, 18, 14):
        strings = raw_module_count // s
        if strings <= 0:
            continue
        aligned = s * strings
        loss = raw_module_count - aligned
        score = (loss, pref_order[s])
        if best_score is None or score < best_score:
            best_score = score
            best_vals = (aligned, s, strings, loss)

    assert best_vals is not None
    aligned, best_s, best_strings, loss = best_vals
    return {
        "aligned_module_count": aligned,
        "string_series_count": best_s,
        "string_parallel_count": best_strings,
        "trimmed_orphan_modules": loss,
        "string_spec_label": f"{best_s}직렬 × {best_strings}스트링",
    }


def select_standard_inverter_spec(dc_kw: float) -> Dict[str, Any]:
    """Selects a commercial integer-rated Korean string inverter specification for a given DC capacity."""
    if dc_kw <= 0:
        return {
            "inverter_unit_kw": 0,
            "inverter_count": 0,
            "inverter_ac_kw": 0.0,
            "inverter_spec_label": "-",
        }

    if dc_kw <= 100.0:
        unit = next((u for u in (3, 5, 10, 20, 30, 50, 60, 75, 100) if u >= dc_kw), 100)
        count = 1
    else:
        best_score: Optional[Tuple[int, int, float]] = None
        best_spec: Optional[Tuple[int, int]] = None
        for cand_unit in (100, 125, 75, 50):
            base_count = max(1, round(dc_kw / (cand_unit * 1.08)))
            for delta in (-1, 0, 1):
                cand_count = max(1, base_count + delta)
                ratio = dc_kw / (cand_unit * cand_count)
                if 0.95 <= ratio <= 1.15:
                    score = (cand_count, 0 if cand_unit == 100 else 1, abs(ratio - 1.08))
                    if best_score is None or score < best_score:
                        best_score = score
                        best_spec = (cand_unit, cand_count)
        if best_spec is not None:
            unit, count = best_spec
        else:
            unit = 100
            count = max(1, math.ceil(dc_kw / 115.0))

    ac_kw = float(unit * count)
    return {
        "inverter_unit_kw": int(unit),
        "inverter_count": int(count),
        "inverter_ac_kw": ac_kw,
        "inverter_spec_label": f"{unit}kW × {count}대",
    }


def _build_strategy_summary(
    rects_5186: List[Polygon],
    parcel_area_sqm: float,
    effective_area_per_module_sqm: float,
    module_watt: float,
    string_spec: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    count = len(rects_5186)
    dc_kw = round((count * module_watt) / 1000.0, 2)
    inv = select_standard_inverter_spec(dc_kw)
    str_info = string_spec if string_spec is not None else align_modules_to_inverter_strings(count)
    occupied_sqm = round(min(parcel_area_sqm, count * effective_area_per_module_sqm), 2)
    idle_sqm = round(max(0.0, parcel_area_sqm - occupied_sqm), 2)
    occupied_pct = round((occupied_sqm / parcel_area_sqm) * 100.0, 1) if parcel_area_sqm > 0 else 0.0
    idle_pct = round(max(0.0, 100.0 - occupied_pct), 1) if parcel_area_sqm > 0 else 0.0
    costs = estimate_realistic_solar_costs(dc_kw)

    return {
        "module_count": count,
        "module_watt": module_watt,
        "dc_capacity_kw": dc_kw,
        "inverter_ac_kw": inv["inverter_ac_kw"],
        "inverter_unit_kw": inv["inverter_unit_kw"],
        "inverter_count": inv["inverter_count"],
        "inverter_spec_label": inv["inverter_spec_label"],
        "array_layout_type": "2L",
        "array_layout_label": "가로 2단 (2L)",
        "string_series_count": str_info["string_series_count"],
        "string_parallel_count": str_info["string_parallel_count"],
        "string_spec_label": str_info["string_spec_label"],
        "trimmed_orphan_modules": str_info["trimmed_orphan_modules"],
        "occupied_area_sqm": occupied_sqm,
        "occupied_area_pct": occupied_pct,
        "idle_area_sqm": idle_sqm,
        "idle_area_pct": idle_pct,
        "capex_krw": costs["capex_krw"],
        "annual_opex_krw": costs["annual_opex_krw"],
        "capex_per_kw_krw": costs["capex_per_kw_krw"],
        "cost_tier": costs["tier"],
        "includes_curtailment_equipment": costs["includes_curtailment_equipment"],
        "curtailment_equipment_capex_krw": costs["curtailment_equipment_capex_krw"],
        "grid_safety_surcharge_krw": costs["grid_safety_surcharge_krw"],
        "exceeds_100kw_tier": costs["exceeds_100kw_tier"],
        "modules_geojson": _rects_to_geojson_4326(rects_5186),
    }


def pack_solar_modules_in_parcel(
    geojson_geom: Dict[str, Any],
    tilt_deg: float = 25.0,
    azimuth_deg: float = 180.0,
    boundary_setback_m: float = 1.5,
    module_watt: float = MODULE_WATT_DEFAULT,
    strategy_a_max_modules: int = STRATEGY_A_MAX_MODULES,
) -> Dict[str, Any]:
    """
    Packs 625W solar modules inside an irregular EPSG:4326 GeoJSON parcel polygon.
    Returns deterministic Strategy A (<= 154 modules, 96.25 kW DC, strictly < 100kW) and Strategy B (Max Packing)
    layouts with EPSG:4326 GeoJSON geometries and land-use / cost breakdowns.
    """
    geom_4326 = shape(geojson_geom)
    if not geom_4326.is_valid:
        geom_4326 = shapely.make_valid(geom_4326)

    parcel_5186 = shapely.transform(geom_4326, _transform_to_5186)
    if not parcel_5186.is_valid:
        parcel_5186 = shapely.make_valid(parcel_5186)

    parcel_area_sqm = round(float(parcel_5186.area), 2)
    pitch = compute_row_pitch_m(tilt_deg)
    usable_polygon = parcel_5186.buffer(-boundary_setback_m)

    if usable_polygon.is_empty or usable_polygon.area <= 0:
        return {
            "feasible": False,
            "infeasible_reason": f"경계 이격거리({boundary_setback_m}m) 적용 후 유효 설치 면적이 부족해 태양광 모듈을 배치할 수 없습니다.",
            "parcel_area_sqm": parcel_area_sqm,
            "usable_area_sqm": 0.0,
            "boundary_setback_m": boundary_setback_m,
            "tilt_deg": tilt_deg,
            "azimuth_deg": azimuth_deg,
            "row_pitch_m": pitch["row_pitch_m"],
            "is_under_100kw_parcel": True,
            "usable_polygon_geojson": {"type": "Polygon", "coordinates": []},
            "strategy_a": None,
            "strategy_b": None,
        }

    usable_area_sqm = round(float(usable_polygon.area), 2)
    origin = usable_polygon.centroid
    rot_deg = azimuth_deg - 180.0

    # Rotate usable polygon to align panel rows horizontally if azimuth != 180
    working_poly = affinity.rotate(usable_polygon, rot_deg, origin=origin) if abs(rot_deg) > 1e-6 else usable_polygon
    shapely.prepare(working_poly)

    minx, miny, maxx, maxy = working_poly.bounds
    col_pitch = pitch["col_pitch_m"]
    row_pitch = pitch["row_pitch_m"]
    proj_len = pitch["proj_length_m"]
    tier_proj = pitch["tier_proj_m"]
    tier_gap_proj = pitch["tier_gap_proj_m"]

    xs = np.arange(minx, maxx - MODULE_LENGTH_M + 1e-6, col_pitch)
    ys = np.arange(miny, maxy - proj_len + 1e-6, row_pitch)

    # Guard against enormous parcels (e.g. > 50,000 sqm forest)
    total_candidates = len(xs) * len(ys) * ARRAY_TIERS
    truncated_grid = False
    if total_candidates > MAX_GRID_CANDIDATES and len(xs) > 0 and len(ys) > 0:
        scale = math.sqrt(MAX_GRID_CANDIDATES / total_candidates)
        max_nx = max(1, int(len(xs) * scale))
        max_ny = max(1, int(len(ys) * scale))
        cx = (minx + maxx) / 2.0
        cy = (miny + maxy) / 2.0
        xs = xs[np.argsort(np.abs(xs - cx))[:max_nx]]
        ys = ys[np.argsort(np.abs(ys - cy))[:max_ny]]
        xs.sort()
        ys.sort()
        truncated_grid = True

    bottom_rects: List[Polygon] = []
    top_rects: List[Polygon] = []
    # Iterate South -> North (y ascending), then West -> East (x ascending) in 2L pairs
    for y in ys:
        y_b1 = float(y)
        y_b2 = float(y + tier_proj)
        y_t1 = float(y + tier_proj + tier_gap_proj)
        y_t2 = float(y + proj_len)
        for x in xs:
            x1 = float(x)
            x2 = float(x + MODULE_LENGTH_M)
            bottom_rects.append(box(x1, y_b1, x2, y_b2))
            top_rects.append(box(x1, y_t1, x2, y_t2))

    packed_working: List[Polygon] = []
    if bottom_rects:
        mask_b = shapely.contains(working_poly, bottom_rects)
        mask_t = shapely.contains(working_poly, top_rects)
        for b_rect, t_rect, keep_b, keep_t in zip(bottom_rects, top_rects, mask_b, mask_t):
            if keep_b and keep_t:
                packed_working.append(b_rect)
                packed_working.append(t_rect)

    if not packed_working:
        return {
            "feasible": False,
            "infeasible_reason": "필지 형상이 협소하거나 비정형이어서 625W 가로 2단(2L) 태양광 어레이를 1세트 이상 온전히 배치할 수 없습니다.",
            "parcel_area_sqm": parcel_area_sqm,
            "usable_area_sqm": usable_area_sqm,
            "boundary_setback_m": boundary_setback_m,
            "tilt_deg": tilt_deg,
            "azimuth_deg": azimuth_deg,
            "row_pitch_m": pitch["row_pitch_m"],
            "is_under_100kw_parcel": True,
            "usable_polygon_geojson": _geom_to_geojson_4326(usable_polygon),
            "strategy_a": None,
            "strategy_b": None,
        }

    # Rotate module rectangles back to true EPSG:5186 orientation if azimuth != 180
    if abs(rot_deg) > 1e-6:
        packed_5186 = [affinity.rotate(r, -rot_deg, origin=origin) for r in packed_working]
    else:
        packed_5186 = packed_working

    # Strategy B: Full max packing aligned to inverter string multiples
    str_b = align_modules_to_inverter_strings(len(packed_5186))
    strat_b_rects = packed_5186[: str_b["aligned_module_count"]]

    # Strategy A: Up to 154 modules (96.25 kW DC, 14S x 11P, strictly < 100 kW statutory '100kW 미만') aligned cleanly
    raw_a_count = min(len(packed_5186), strategy_a_max_modules)
    str_a = align_modules_to_inverter_strings(raw_a_count)
    strat_a_rects = packed_5186[: str_a["aligned_module_count"]]
    is_under_100kw_parcel = len(strat_b_rects) <= strategy_a_max_modules

    eff_area = pitch["effective_area_per_module_sqm"]
    strategy_b = _build_strategy_summary(
        strat_b_rects, parcel_area_sqm, eff_area, module_watt, string_spec=str_b
    )
    strategy_a = _build_strategy_summary(
        strat_a_rects, parcel_area_sqm, eff_area, module_watt, string_spec=str_a
    )

    return {
        "feasible": True,
        "infeasible_reason": None,
        "parcel_area_sqm": parcel_area_sqm,
        "usable_area_sqm": usable_area_sqm,
        "boundary_setback_m": boundary_setback_m,
        "tilt_deg": tilt_deg,
        "azimuth_deg": azimuth_deg,
        "row_pitch_m": pitch["row_pitch_m"],
        "effective_area_per_module_sqm": eff_area,
        "is_under_100kw_parcel": is_under_100kw_parcel,
        "truncated_grid": truncated_grid,
        "usable_polygon_geojson": _geom_to_geojson_4326(usable_polygon),
        "strategy_a": strategy_a,
        "strategy_b": strategy_b,
    }
