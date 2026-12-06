# 제주해봄 (SolarTwin JEJU) - API Specifications & Contracts

실제 운영 중인 FastAPI 백엔드([backend/main.py](../backend/main.py)) 및 Pydantic 스키마([backend/schemas/contracts.py](../backend/schemas/contracts.py)) 기준 API 명세입니다.

---

## 1. Health & Presets

### `GET /api/health`
서비스 상태, ADK 버전(`2.16.0`), Vertex AI 2티어 모델 설정(`model: gemini-3.8-flash`, `fast_model: gemini-3.5-flash-lite`, `routing`, `location: global`), BigQuery(`iceu-548.solartwin_jeju_agy`) 설정을 반환합니다.

### `GET /api/presets`
대표 3개 제주 프리셋(`jeju_gyorae`, `jeju_haengwon`, `jeju_susan`)과 기본 시장 가정(`smp_krw_per_kwh=137`, `rec_krw_per_rec=73000`, `rec_weight=1.2`, `discount_rate=0.05`, `project_years=20`)을 반환합니다.

---

## 2. Jeju Cadastral Parcels & Irregular Auto-Packing (Phase 5)

### `GET /api/parcels/search?q={query}&limit={limit}`
BigQuery GIS `jeju_parcels` 테이블에서 `geom` 컬럼을 제외하고 주소를 경량 검색합니다(`SEARCH INDEX` 우선, 부분 문자열은 `CONTAINS_SUBSTR` 폴백; BigQuery 장애 시 대표 3필지 로컬 폴백 또는 `503`).

### `GET /api/parcels/featured`
검증된 제주 대표 3필지(`5011025929104430000` 교래리 443, `5011025627109050000` 행원리 905, `5013025925102160000` 수산리 216) 목록을 반환합니다.

### `POST /api/parcels/{pnu}/pack`
**Request (`ParcelPackRequest`)**:
```json
{
  "tilt_deg": 25.0,
  "azimuth_deg": 180.0,
  "boundary_setback_m": 1.5
}
```
**Response (`ParcelPackResponse`)**:
- `parcel`, `parcel_geojson`, `usable_polygon_geojson`, `nearest_weather` (9개 제주 권역 중 최근접 기상/지형음영 매칭)
- `feasible`, `infeasible_reason`, `is_under_100kw_parcel`, `row_pitch_m`
- `packing_a` (소규모 효율형 ≤154장 / 96.25kW DC · 14직렬×11스트링 · 100kW×1대 인버터 · 100kW 미만 우대 및 +3% 출력공차 안전마진), `packing_b` (최대 수익형 · 2L 어레이 및 스트링 정렬 + 20kW+ LTE 원격제어 ~200만 원 + ≥100kW 수전·안전관리 증분 반영)
- `simulation_a`, `simulation_b` (`PhysicalSimulationResponse`: 14% 손실·지형 음영·RPS 구간별 REC 가중치·0/5/10% 출력제어 재무 포함)

---

## 3. Deterministic Physical & Financial Simulation

### `POST /api/simulate/design`
**Request (`PhysicalSimulationRequest`)**:
```json
{
  "preset_id": "jeju_gyorae",
  "tilt_deg": 25.0,
  "azimuth_deg": 180.0,
  "module_count": 154,
  "module_watt": 625.0,
  "inverter_ac_kw": 100.0,
  "capex_krw": 130000000.0,
  "annual_opex_krw": 2000000.0,
  "discount_rate": 0.05,
  "project_years": 20,
  "smp_krw_per_kwh": 137.0,
  "rec_krw_per_rec": 73000.0,
  "rec_weight": 1.2
}
```
- 9개 제주 권역 ID(`JEJU_WEATHER_STATIONS`) 및 `custom_lat`/`custom_lon` 입력을 모두 지원합니다.
- LLM 호출 없이 결정론적 `pvlib` + `numpy-financial` 결과를 반환합니다 (`PhysicalSimulationResponse`).

---

## 4. Empirical ML Model Validation

### `GET /api/models/validation`
`data/manifests/pvdaq_2107_eval.json` 기반의 미학습 테스트셋(4,800행, `2025-09-01 ~ 2025-12-31`) 평가 결과를 반환합니다 (`MLCompareResponse`).
- 4가지 모델 + 누적 학습(`pvlib_only`, `pvlib_scaled`, `xgboost_standalone`, `hybrid_v1`, `hybrid_v2`)의 MAE/RMSE/NRMSE 비교
- `best_model`: `xgboost_standalone` (MAE 26.75 kW, RMSE 41.53 kW)
- `cumulative_learning_delta`: Hybrid v1 → v2 (`rmse_diff_kw: -1.04`)

---

## 5. Multi-Agent Collaboration Graph (SSE Streaming)

### `POST /api/agents/analyze/stream`
Google ADK 2.16.0 + Vertex AI(`location="global"`, 2티어 라우팅: `design/business/policy_rag`는 `gemini-3.5-flash-lite`, `regulatory_verifier/diagnosis`는 `gemini-3.8-flash`) 워크플로우를 실행하고 `text/event-stream`으로 스트리밍합니다.
- **`scenario_a` (메인 UI · 토지주 투자 검토)**: `design_agent` (`custom_lat`/`custom_lon` 필지 중심좌표 동기화) → `ParallelAgent[business_agent, policy_rag_agent]` → `regulatory_verifier_agent` (`google_search` 현행성 교차검증 + 일 단위 캐시) → `validator` (9항목 감사)
- **`scenario_b` (백엔드 확장 · 운영 이상진단)**: `diagnosis_agent` → `ParallelAgent[business_agent, design_agent]` → `validator`
- `shared_state.citations`: 정책 문서, 시장·물리 가정(`ASSUMPTION_CITATIONS`), 실시간 웹 그라운딩 URL(`web_grounding_*`)을 통합 관리하며, 본문 `[[cite:id]]` 마커와 1:1 매핑됩니다.

**SSE Payload Format**:
```text
data: {"event": "status|tool_call|tool_result|state_update|message|validation|final_report|done", "author": "...", "timestamp": "...", "data": {...}}
```

---

## 6. Backend Extension: Historical Telemetry Replay

### `GET /api/monitor/replay?target_date=2025-08-16&limit=96`
PVDAQ 2107 실측/예측 15분 시계열과 `pvanalytics` 이상 구간(`inverter_offline`, `stale_sensor`, `power_degradation`)을 반환합니다 (`MonitorReplayResponse`). `target_date`는 `YYYY-MM-DD` 형식으로 엄격 검증되며, BigQuery 쿼리는 파라미터 바인딩으로 실행됩니다.
