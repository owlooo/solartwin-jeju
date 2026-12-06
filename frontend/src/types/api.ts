// TypeScript Contracts matching backend/schemas/contracts.py and AGENTS.md

export interface PresetItem {
  id: string;
  name: string;
  lat: number;
  lon: number;
  module_count: number;
  module_watt: number;
  inverter_ac_kw: number;
  tilt_deg: number;
  azimuth_deg: number;
}

export interface MarketAssumptions {
  smp_krw_per_kwh: number;
  rec_krw_per_rec: number;
  rec_weight: number;
  project_years: number;
  discount_rate: number;
  capex_krw: number;
  annual_opex_krw: number;
  curtailment_loss_rate_scenarios: number[];
}

export interface PresetsResponse {
  presets: PresetItem[];
  market_assumptions: MarketAssumptions;
}

export interface PhysicalSimulationRequest {
  preset_id: string;
  tilt_deg: number;
  azimuth_deg: number;
  module_count: number;
  module_watt: number;
  inverter_ac_kw: number;
  capex_krw?: number;
  annual_opex_krw?: number;
  discount_rate?: number;
  project_years?: number;
  smp_krw_per_kwh?: number;
  rec_krw_per_rec?: number;
  rec_weight?: number;
  custom_lat?: number;
  custom_lon?: number;
}

export interface CurtailmentScenarioItem {
  curtailment_rate: number;
  curtailment_pct: string;
  annual_generation_kwh: number;
  annual_revenue_year1_krw: number;
  annual_revenue_loss_krw: number;
  revenue_loss_pct: number;
  npv_krw: number;
  npv_loss_krw: number;
  irr_pct: number | null;
  payback_years: number;
  cumulative_net_profit_krw?: number;
}

export interface PhysicalSimulationResponse {
  preset_id: string;
  name: string;
  dc_capacity_kw: number;
  inverter_ac_kw: number;
  annual_generation_kwh: number;
  capacity_factor: number;
  monthly_generation_kwh: Record<number, number>;
  financials: {
    effective_unit_price_krw_per_kwh: number;
    smp_krw_per_kwh: number;
    rec_krw_per_rec: number;
    rec_weight: number;
    capex_krw: number;
    annual_opex_krw: number;
    discount_rate: number;
    project_years: number;
  };
  curtailment_scenarios: CurtailmentScenarioItem[];
}

export interface ModelComparisonRow {
  model_key: string;
  name: string;
  type: string;
  training_period: string;
  mae_kw: number;
  rmse_kw: number;
  nrmse_pct: number;
  mae_reduction_vs_physics_pct?: number;
  scaling_factor_k?: number;
}

export interface MLCompareResponse {
  evaluation_title: string;
  site_id: number;
  site_name: string;
  target_variable: string;
  target_unit: string;
  test_set: {
    rows: number;
    period: string;
    description: string;
  };
  splits_summary: Record<string, {
    rows: number;
    min_time_utc: string;
    max_time_utc: string;
  }>;
  models: Record<string, any>;
  comparison_table: ModelComparisonRow[];
  cumulative_learning_delta: {
    from_version?: string;
    to_version?: string;
    mae_diff_kw?: number;
    rmse_diff_kw?: number;
    improved?: boolean;
    mae_delta_kw?: number;
    rmse_delta_kw?: number;
    rmse_improvement_pct?: number;
    note?: string;
  };
  best_model: {
    key: string;
    name: string;
    mae_kw: number;
    rmse_kw: number;
    selection_criteria?: string;
    selection_reason?: string;
  };
  evaluated_at: string;
}

export interface MonitorReplayItem {
  timestamp_utc: string;
  actual_ac_power_kw: number;
  predicted_ac_power_kw: number;
  pvlib_sim_ac_power_kw?: number;
  poa_irradiance_wm2: number;
  ambient_temp_degc: number;
  wind_speed_ms: number;
  is_anomaly: boolean;
  anomaly_type?: string;
  residual_kw: number;
}

export interface AnomalyWindowItem {
  start_time: string;
  end_time: string;
  anomaly_type: string;
  point_count: number;
  mean_residual_kw: number;
  estimated_loss_kwh: number;
}

export interface MonitorReplayResponse {
  site_id: number;
  site_name: string;
  period_start: string;
  period_end: string;
  total_points: number;
  anomaly_points: number;
  timeseries: MonitorReplayItem[];
  anomaly_windows: AnomalyWindowItem[];
  summary: {
    actual_daily_generation_kwh: number;
    expected_daily_generation_kwh: number;
    daily_generation_loss_kwh: number;
    daily_generation_loss_pct: string;
    status: string;
    data_source: string;
  };
}

export interface SSEAgentEvent {
  event_type:
    | 'status'
    | 'tool_call'
    | 'tool_result'
    | 'state_update'
    | 'message'
    | 'validation'
    | 'final_report'
    | 'done'
    | 'complete'
    | 'error';
  agent: string;
  payload: Record<string, any>;
  timestamp?: string;
}

export interface CitationEntry {
  citation_id: string;
  title: string;
  source_org: string;
  law_title?: string;
  official_url?: string;
  summary?: string;
  effective_from?: string;
  revision_date?: string | null;
  regulatory_status?: 'ACTIVE' | 'TRANSITION_2027' | 'WEB_GROUNDED' | string;
  last_verified_at?: string;
}

export interface AgentAnalyzeStreamRequest {
  scenario: 'scenario_a' | 'scenario_b';
  preset_id?: string;
  tilt_deg?: number;
  azimuth_deg?: number;
  module_count?: number;
  module_watt?: number;
  inverter_ac_kw?: number;
  capex_krw?: number;
  annual_opex_krw?: number;
  parcel_address?: string;
  jimok?: string;
  parcel_area_sqm?: number;
  idle_area_pct?: number;
  strategy_label?: string;
  custom_lat?: number;
  custom_lon?: number;
  target_date?: string;
  anomaly_threshold?: number;
}

// --- Phase 5: Jeju Cadastral Parcel Search & Irregular Polygon Packing ---
export interface GeoJSONGeometry {
  type: 'Polygon' | 'MultiPolygon' | string;
  coordinates: any[];
}

export interface ParcelSearchItem {
  pnu: string;
  full_address: string;
  eupmyeondong: string;
  jibun_norm: string;
  jimok: string;
  area_sqm: number;
  centroid_lat: number;
  centroid_lon: number;
}

export interface ParcelSearchResponse {
  query: string;
  count: number;
  used_search_index: boolean;
  items: ParcelSearchItem[];
}

export interface FeaturedParcelItem extends ParcelSearchItem {
  label: string;
  region_label: string;
  tagline: string;
  nearest_preset_id: string;
}

export interface FeaturedParcelsResponse {
  items: FeaturedParcelItem[];
}

export interface ParcelPackRequest {
  tilt_deg?: number;
  azimuth_deg?: number;
  boundary_setback_m?: number;
}

export interface NearestWeatherInfo {
  preset_id: string;
  preset_name: string;
  distance_km: number;
}

export interface ParcelStrategyPacking {
  module_count: number;
  module_watt: number;
  dc_capacity_kw: number;
  inverter_ac_kw: number;
  inverter_unit_kw?: number;
  inverter_count?: number;
  inverter_spec_label?: string;
  array_layout_type?: string;
  array_layout_label?: string;
  string_series_count?: number;
  string_parallel_count?: number;
  string_spec_label?: string;
  trimmed_orphan_modules?: number;
  occupied_area_sqm: number;
  occupied_area_pct: number;
  idle_area_sqm: number;
  idle_area_pct: number;
  capex_krw: number;
  annual_opex_krw: number;
  capex_per_kw_krw: number;
  cost_tier: string;
  includes_curtailment_equipment: boolean;
  modules_geojson: GeoJSONGeometry;
}

export interface ParcelPackResponse {
  parcel: ParcelSearchItem;
  parcel_geojson: GeoJSONGeometry;
  usable_polygon_geojson: GeoJSONGeometry;
  nearest_weather: NearestWeatherInfo;
  feasible: boolean;
  infeasible_reason: string | null;
  is_under_100kw_parcel: boolean;
  boundary_setback_m: number;
  tilt_deg: number;
  azimuth_deg: number;
  row_pitch_m: number;
  packing_a: ParcelStrategyPacking | null;
  packing_b: ParcelStrategyPacking | null;
  simulation_a: PhysicalSimulationResponse | null;
  simulation_b: PhysicalSimulationResponse | null;
}
