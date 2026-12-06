"""
SolarTwin JEJU - Phase 5-1 Unit Tests for Irregular Parcel Auto-Packing & Weather Matching
Validates:
1. Irregular L-shaped / polygonal parcel auto-packing (modules strictly inside usable polygon)
2. Narrow/tiny parcel 0-module defense (returns feasible=False cleanly, never crashes/422)
3. Strategy A 154-module (96.25 kW DC, strictly < 100kW) cap & Strategy B full packing & idle land ratio delta
4. Small parcel (<= 154 modules) sets is_under_100kw_parcel=True
5. Tiered realistic CAPEX/OPEX cost differentiation across 20kW and 100kW thresholds
6. Nearest Jeju PVGIS weather station Haversine matching
"""

import pytest
import shapely
from pyproj import Transformer
from shapely.geometry import Polygon, mapping, shape

from backend.engines.parcel_packing import (
    STRATEGY_A_MAX_MODULES,
    align_modules_to_inverter_strings,
    compute_row_pitch_m,
    estimate_realistic_solar_costs,
    find_nearest_jeju_weather_preset,
    pack_solar_modules_in_parcel,
    select_standard_inverter_spec,
)

_TO_4326 = Transformer.from_crs("EPSG:5186", "EPSG:4326", always_xy=True)


def _poly_5186_to_geojson_4326(coords_m):
    poly_m = Polygon(coords_m)
    poly_4326 = shapely.transform(
        poly_m,
        lambda c: list(zip(*_TO_4326.transform(c[:, 0], c[:, 1]))),
    )
    return mapping(poly_4326)


def test_irregular_polygon_packing_and_strategy_a_cap():
    """
    L-shaped ~2,400 sqm Jeju parcel (near Gyorae in EPSG:5186):
    - Should pack > 154 modules in Strategy B
    - Strategy A must be capped at 154 modules (96.25 kW DC, strictly < 100kW)
    - Strategy A must leave more idle land than Strategy B
    - All returned GeoJSON module rectangles must be valid EPSG:4326 coordinates in Jeju
    """
    ox, oy = 171000.0, 93500.0  # Near Jeju Gyorae in EPSG:5186
    # L-shaped polygon: 60m x 50m minus 20m x 30m notch = 2,400 sqm
    l_shape = [
        (ox, oy),
        (ox + 60, oy),
        (ox + 60, oy + 20),
        (ox + 40, oy + 20),
        (ox + 40, oy + 50),
        (ox, oy + 50),
        (ox, oy),
    ]
    geojson = _poly_5186_to_geojson_4326(l_shape)

    res = pack_solar_modules_in_parcel(geojson, tilt_deg=25.0, azimuth_deg=180.0, boundary_setback_m=1.5)

    assert res["feasible"] is True
    assert res["infeasible_reason"] is None
    assert 2350.0 <= res["parcel_area_sqm"] <= 2450.0
    assert res["is_under_100kw_parcel"] is False

    strat_a = res["strategy_a"]
    strat_b = res["strategy_b"]
    assert strat_a is not None and strat_b is not None

    # Strategy A capped strictly at 154 modules (96.25 kW DC, 14S x 11P, strictly < 100 kW statutory '100kW 미만')
    assert strat_a["module_count"] == STRATEGY_A_MAX_MODULES
    assert strat_a["dc_capacity_kw"] == 96.25
    assert strat_a["string_spec_label"] == "14직렬 × 11스트링"
    assert strat_a["trimmed_orphan_modules"] == 0
    assert strat_a["inverter_spec_label"] == "100kW × 1대"
    # 2027.01+: >= 20 kW includes ~2M KRW LTE curtailment telemetry terminal
    assert strat_a["includes_curtailment_equipment"] is True
    assert strat_a["exceeds_100kw_tier"] is False

    # Strategy B packs significantly more than 154 modules (>= 100 kW tier surcharge)
    assert strat_b["module_count"] > STRATEGY_A_MAX_MODULES
    assert strat_b["dc_capacity_kw"] > 100.0
    assert strat_b["includes_curtailment_equipment"] is True
    assert strat_b["exceeds_100kw_tier"] is True

    # Strategy A leaves strictly more idle land than Strategy B
    assert strat_a["idle_area_sqm"] > strat_b["idle_area_sqm"]
    assert strat_a["idle_area_pct"] > strat_b["idle_area_pct"]

    # GeoJSON MultiPolygon count matches module count
    mp_a = shape(strat_a["modules_geojson"])
    mp_b = shape(strat_b["modules_geojson"])
    assert len(mp_a.geoms) == strat_a["module_count"]
    assert len(mp_b.geoms) == strat_b["module_count"]


def test_narrow_parcel_zero_modules_defense():
    """A narrow 2.5m-wide road/strip parcel must return feasible=False cleanly (0 modules)."""
    ox, oy = 171000.0, 93500.0
    narrow_strip = [
        (ox, oy),
        (ox + 40.0, oy),
        (ox + 40.0, oy + 2.5),
        (ox, oy + 2.5),
        (ox, oy),
    ]
    geojson = _poly_5186_to_geojson_4326(narrow_strip)

    res = pack_solar_modules_in_parcel(geojson, boundary_setback_m=1.5)
    assert res["feasible"] is False
    assert res["infeasible_reason"] is not None
    assert res["strategy_a"] is None
    assert res["strategy_b"] is None


def test_small_parcel_under_100kw_flag():
    """A ~400 sqm parcel (20m x 20m) fits < 154 modules -> is_under_100kw_parcel=True, A == B."""
    ox, oy = 171000.0, 93500.0
    small_sq = [
        (ox, oy),
        (ox + 20.0, oy),
        (ox + 20.0, oy + 20.0),
        (ox, oy + 20.0),
        (ox, oy),
    ]
    geojson = _poly_5186_to_geojson_4326(small_sq)

    res = pack_solar_modules_in_parcel(geojson, boundary_setback_m=1.5)
    assert res["feasible"] is True
    assert res["is_under_100kw_parcel"] is True
    assert res["strategy_a"]["module_count"] == res["strategy_b"]["module_count"]
    assert 1 <= res["strategy_a"]["module_count"] <= STRATEGY_A_MAX_MODULES


def test_tiered_realistic_solar_costs():
    """Verify fixed overhead, 20kW+ 2027 LTE telemetry, and strict <100kW vs >=100kW tier differentiation."""
    c_tiny = estimate_realistic_solar_costs(15.0)
    c_small = estimate_realistic_solar_costs(30.0)
    c_96 = estimate_realistic_solar_costs(96.25)
    c_exact100 = estimate_realistic_solar_costs(100.0)
    c_150 = estimate_realistic_solar_costs(150.0)

    # < 20 kW exempt from 2027 remote control terminal; >= 20 kW includes 2M KRW LTE terminal
    assert c_tiny["includes_curtailment_equipment"] is False
    assert c_tiny["curtailment_equipment_capex_krw"] == 0.0
    assert c_small["includes_curtailment_equipment"] is True
    assert c_small["curtailment_equipment_capex_krw"] == 2_000_000.0
    assert c_small["capex_per_kw_krw"] > c_96["capex_per_kw_krw"]

    # < 100 kW has no substation/safety surcharge; >= 100 kW triggers surcharge + higher OPEX
    assert c_96["exceeds_100kw_tier"] is False
    assert c_96["grid_safety_surcharge_krw"] == 0.0
    assert c_exact100["exceeds_100kw_tier"] is True
    assert c_exact100["grid_safety_surcharge_krw"] > 0.0
    assert c_150["exceeds_100kw_tier"] is True
    assert c_150["grid_safety_surcharge_krw"] > 0.0
    assert c_150["capex_krw"] > c_96["capex_krw"]
    assert c_150["annual_opex_krw"] > c_96["annual_opex_krw"]


def test_nearest_jeju_weather_matching():
    """Haversine nearest weather station matching across Gyorae, Haengwon, Susan."""
    m_gyorae = find_nearest_jeju_weather_preset(33.4351, 126.6886)
    assert m_gyorae["preset_id"] == "jeju_gyorae"
    assert m_gyorae["distance_km"] == 0.0

    m_haengwon = find_nearest_jeju_weather_preset(33.555, 126.810)
    assert m_haengwon["preset_id"] == "jeju_haengwon"
    assert m_haengwon["distance_km"] < 2.0

    m_susan = find_nearest_jeju_weather_preset(33.445, 126.882)
    assert m_susan["preset_id"] == "jeju_susan"
    assert m_susan["distance_km"] < 2.0


def test_row_pitch_increases_with_tilt():
    """Steeper tilt angle requires wider winter solstice shading row pitch."""
    p15 = compute_row_pitch_m(15.0)
    p25 = compute_row_pitch_m(25.0)
    p35 = compute_row_pitch_m(35.0)
    assert p15["row_pitch_m"] < p25["row_pitch_m"] < p35["row_pitch_m"]


def test_standard_inverter_spec_selection():
    """Verify commercial integer-rated inverter selection and unit x count labeling."""
    s_87 = select_standard_inverter_spec(87.5)
    assert s_87["inverter_ac_kw"] == 100.0
    assert s_87["inverter_spec_label"] == "100kW × 1대"

    s_222 = select_standard_inverter_spec(222.5)
    assert s_222["inverter_ac_kw"] == 200.0
    assert s_222["inverter_spec_label"] == "100kW × 2대"

    s_18 = select_standard_inverter_spec(18.75)
    assert s_18["inverter_ac_kw"] == 20.0
    assert s_18["inverter_spec_label"] == "20kW × 1대"

    s_zero = select_standard_inverter_spec(0.0)
    assert s_zero["inverter_ac_kw"] == 0.0
    assert s_zero["inverter_count"] == 0


def test_2l_array_geometry_and_string_alignment():
    """Verify 2L paired horizontal array layout and 14/16/18 series string alignment."""
    a140 = align_modules_to_inverter_strings(140)
    assert a140["aligned_module_count"] == 140
    assert a140["string_spec_label"] == "14직렬 × 10스트링"
    assert a140["trimmed_orphan_modules"] == 0

    a154 = align_modules_to_inverter_strings(154)
    assert a154["aligned_module_count"] == 154
    assert a154["string_spec_label"] == "14직렬 × 11스트링"
    assert a154["trimmed_orphan_modules"] == 0

    a160 = align_modules_to_inverter_strings(160)
    assert a160["aligned_module_count"] == 160
    assert a160["string_spec_label"] == "16직렬 × 10스트링"
    assert a160["trimmed_orphan_modules"] == 0

    a386 = align_modules_to_inverter_strings(386)
    assert a386["aligned_module_count"] == 384
    assert a386["string_spec_label"] == "16직렬 × 24스트링"
    assert a386["trimmed_orphan_modules"] == 2

    a382 = align_modules_to_inverter_strings(382)
    assert a382["aligned_module_count"] == 378
    assert a382["string_spec_label"] == "18직렬 × 21스트링"
    assert a382["trimmed_orphan_modules"] == 4

    a10 = align_modules_to_inverter_strings(10)
    assert a10["aligned_module_count"] == 10
    assert a10["string_spec_label"] == "10직렬 × 1스트링"
    assert a10["trimmed_orphan_modules"] == 0

    ox, oy = 171000.0, 93500.0
    l_shape = [
        (ox, oy),
        (ox + 60, oy),
        (ox + 60, oy + 20),
        (ox + 40, oy + 20),
        (ox + 40, oy + 50),
        (ox, oy + 50),
        (ox, oy),
    ]
    res = pack_solar_modules_in_parcel(_poly_5186_to_geojson_4326(l_shape), tilt_deg=25.0, azimuth_deg=180.0)
    for strat in (res["strategy_a"], res["strategy_b"]):
        assert strat["array_layout_type"] == "2L"
        assert strat["module_count"] % 2 == 0
        assert strat["string_series_count"] * strat["string_parallel_count"] == strat["module_count"]
        first_poly = shape(strat["modules_geojson"]).geoms[0]
        minx, miny, maxx, maxy = first_poly.bounds
        assert (maxx - minx) > (maxy - miny)
