# SolarTwin JEJU - API Specifications & Contracts

## Screen 1: 3D Design & Physical Simulation
**Endpoint**: `POST /api/v1/simulate/physical`
**Request**:
```json
{
  "preset_id": "jeju_gyorae",
  "tilt_deg": 25,
  "azimuth_deg": 180
}
```
**Response**:
```json
{
  "annual_generation_kwh": 135000.5,
  "hourly_generation": [...], // 8760 points
  "financials": {
    "npv_krw": 45000000,
    "irr": 0.085,
    "payback_years": 8.2
  },
  "curtailment_scenarios": {
    "0%": {"npv": ..., "irr": ...},
    "5%": {"npv": ..., "irr": ...},
    "10%": {"npv": ..., "irr": ...}
  }
}
```

## Screen 2: Real Data vs ML Model Comparison
**Endpoint**: `POST /api/v1/ml/compare`
**Request**:
```json
{
  "test_period_start": "2025-01-01T00:00:00Z",
  "test_period_end": "2025-01-31T23:59:59Z"
}
```
**Response**:
```json
{
  "metrics": {
    "pvlib_only": {"mae": 15.2, "rmse": 20.1},
    "pvlib_factor": {"mae": 12.5, "rmse": 16.8},
    "xgboost_only": {"mae": 10.1, "rmse": 14.2},
    "hybrid_residual": {"mae": 8.5, "rmse": 11.3}
  },
  "version_history": [
    {"version": "v1", "mae": 10.5},
    {"version": "v2", "mae": 8.5}
  ],
  "timeseries_comparison": [...]
}
```

## Screen 3: Agent Diagnostics & Timeline
**Endpoint**: `POST /api/v1/agent/diagnose` (SSE Streaming)
**Request**:
```json
{
  "target_date": "2025-01-15",
  "anomaly_threshold": 0.15
}
```
**Response (SSE Events)**:
```text
event: tool_call
data: {"tool": "fetch_weather", "status": "running"}

event: tool_result
data: {"tool": "fetch_weather", "result": "Cloudy, irradiance 200W/m2"}

event: final_diagnosis
data: {"diagnosis": "Inverter clipping detected...", "confidence": 0.88}
```