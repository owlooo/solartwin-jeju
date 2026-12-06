# 제주해봄 (SolarTwin JEJU)

제주 토지주 및 예비 투자자를 위한 **실제 연속지적도 기반 5단계 대화형 태양광 투자 의사결정 시뮬레이터 & 멀티에이전트 리포트 플랫폼**입니다.

---

## 1. 제품 방향성 및 타겟 포지셔닝

* **핵심 타겟 (Scenario A · 메인 5단계 흐름)**: 제주에 토지를 보유한 예비 투자자/토지주.
  * *주소 검색 → 지적도 위 소규모 효율형(≤100kW 우대·160장 100.0kW) vs 최대 수익형 선택 → 초기 투자금·연간 순수익·손익분기·20년 순이익 확인 → 1:1 상세 비교 → AI 멀티에이전트 투자·인허가·현행성 검증 리포트(AnimatedBeam DAG 트래커·판단 매트릭스·출력제어 시나리오 전환·인라인 출처 Popover) 및 A4 PDF 저장*까지 단일 서사로 연결됩니다.
  * 상단 5단계 필 네비게이션 바(`주소 → 배치 → 요약 → 상세 → 리포트`)로 완료된 단계 간 즉시 이동을 지원합니다.
* **ML 신뢰 검증 근거 (`ValidationReportView`)**: 첫 화면 푸터 및 리포트 `4. 검증 · 근거` 탭의 검증 근거 모달을 통해 2단계 라이프사이클(착공 전 `pvlib` 물리 설계 → 준공 후 `BQML XGBoost` 운영 고도화) 및 PVDAQ 2107 실측 데이터(70,143행 중 4,800행 미학습 테스트셋) 4모델 공정 비교 결과를 투명하게 공개합니다.
* **운영 O&M 이상진단 (Scenario B · 백엔드 확장 모듈)**: `POST /api/agents/analyze/stream` (`scenario="scenario_b"`) 및 `GET /api/monitor/replay`는 기존 발전소 운영 이상진단 확장 모듈로 백엔드에 유지하며, 메인 UI는 토지주 투자 사전검토 경험에 집중합니다.

---

## 2. 핵심 구현 기능

### ① 제주 연속지적도 BigQuery GIS & Shapely 비정형 자동 패킹
* **887,823필지 BigQuery GIS**: `AL_D002_50_20261108.shp`를 `iceu-548.solartwin_jeju_agy.jeju_parcels` (`GEOGRAPHY` + `SEARCH INDEX`)에 적재하여 고속 주소 검색 및 단건 폴리곤 조회 지원(대표 3필지 로컬 GeoJSON 폴백 캐시 포함).
* **비정형 폴리곤 자동 배치** ([parcel_packing.py](backend/engines/parcel_packing.py)): `EPSG:4326 ↔ EPSG:5186` 투영 후 표준 경계 이격(`1.5m`)과 경사각(`25°`) 기준 동지 남중고도(33.11°) 음영 이격을 반영해 625W 모듈(`1.134m × 2.278m`)을 **가로 2단(2L) 수평 어레이**로 배치하고 인버터 스트링 직병렬(`align_modules_to_inverter_strings`) 및 표준 정수 용량 인버터(`100kW × N대` 등)에 맞춰 정렬합니다.
  * **Strategy A (소규모 효율형)**: 최대 160장(`100.0kW DC · 16직렬 × 10스트링 · 100kW × 1대`) 제한으로 100kW 이하 소규모 우대 구간을 유지하고, 100kW 초과 시 발생하는 수전설비·안전관리 초기 증분 회피 및 유휴부지 확보.
  * **Strategy B (최대 수익형)**: 필지 내 최대 배치 및 2027.01 시행 20kW+ LTE 원격제어 단말(~200만 원) + 100kW 초과 수전설비·안전관리 증분 비용 반영.

### ② 제주 9개 권역 물리 시뮬레이션 & 한국형 RPS/계약시장·출력제어 재무 엔진
* **9개 권역 PVGIS TMY + DEM 지형 음영** ([physics.py](backend/engines/physics.py)): 교래·행원·수산·제주시·애월·한림·대정·서귀포·남원 9개 기상 데이터셋과 방위각별 지평선 고도각([jeju_horizons.json](data/presets/jeju_horizons.json))을 반영한 `pvlib` Perez + Faiman 모델(시스템 손실 14% 반영). Step 5 에이전트 호출 시에도 선택 필지의 실제 중심좌표(`custom_lat`/`custom_lon`)로 계산을 동기화합니다.
* **결정론적 재무/출력제어 엔진** ([finance.py](backend/engines/finance.py)):
  * 한국 RPS 용량 구간별 가중평균 REC(`≤100kW 1.2`, `100~3,000kW 1.0`, `>3,000kW 0.8`, 임야 `0.5`) 및 2027년 1월 RPS 폐지·장기 고정가격 계약시장 전환 안내.
  * SMP+REC vs 고정계약 이중계산 구조적 차단, 20년 누적 순이익과 할인현금흐름 NPV(5%) 명확 분리.
  * 제주 출력제어 `0% / 5% / 10%` 시나리오별 발전량·매출 손실·NPV·IRR·회수기간 산출.

### ③ Google ADK 2.16.0 병렬 멀티에이전트 · 현행성 교차검증 · 출처 Popover
* **워크플로우 그래프** ([workflow.py](backend/agents/workflow.py)): Vertex AI (`location="global"`, 2티어 모델 라우팅: `gemini-3.5-flash-lite` 요약 에이전트 + `gemini-3.8-flash` 검증·진단 에이전트) 기반 SSE 스트리밍.
  * `design_agent` (물리·음영) → `ParallelAgent[business_agent (재무·출력제어), policy_rag_agent (제주 정책·지목 인허가 RAG)]` → `regulatory_verifier_agent` (`google_search` 기반 2027 법령·전력거래 현행성 교차검증 + 일 단위 캐시) → `validator` ([validator.py](backend/agents/validator.py)).
* **9항목 결정론적 검증 노드**: 상태 존재 여부, DC 용량 일치성, 출력제어 단조감소성, 정책 RAG 출처 인용 필수 여부, 원시 LaTeX 미포함 여부, **2027 개정 시효·전환기 점검**, **LLM 본문 수치 ↔ 도구 결과 교차 대조**, **인용 키(`[[cite:...]]`) 무결성 검증**을 자동 감사하며, LLM 호출 장애 시 결정론적 폴백 파이프라인이 동작합니다.
* **클릭 고정형 인라인 출처 Popover & PDF 각주** ([CitationPopover.tsx](frontend/src/components/common/CitationPopover.tsx)): 리포트 본문과 KPI 가정 옆의 `[1]` 배지/아이콘을 클릭하면 기관명·법령명·현행/2027 개정예정 상태·확인일·공식 원문 링크가 열리며, A4 인쇄 시 하단 각주가 자동 출력됩니다.

### ④ 실측 ML 모델 검증 요약 (PVDAQ 2107 · 테스트셋 4,800행)
* `2025-09-01 ~ 2025-12-31` 동일 미학습 테스트 구간 기준 ([pvdaq_2107_eval.json](data/manifests/pvdaq_2107_eval.json)):
  * **Model 1 (`pvlib` 물리 단독)**: MAE 61.90 kW / RMSE 87.87 kW (NRMSE 35.05%)
  * **Model 2 (`pvlib` + 보정계수 `k=0.8963`)**: MAE 39.49 kW / RMSE 61.01 kW (NRMSE 24.34%)
  * **Model 3 (`BQML XGBoost 단독` · 최적 모델)**: **MAE 26.75 kW / RMSE 41.53 kW (NRMSE 16.56%)**
  * **Model 4 (`Hybrid v1`, 2024 학습)**: MAE 30.51 kW / RMSE 48.24 kW (NRMSE 19.24%)
  * **Model 5 (`Hybrid v2`, 2024~25.06 누적)**: MAE 30.76 kW / RMSE 47.20 kW (v1 대비 RMSE `-1.04 kW` 개선)

---

## 3. 기술 스택

* **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, Leaflet (Canvas), Recharts, Motion (`motion/react`), Lucide Icons
* **Backend**: FastAPI, Pydantic v2, SSE (`StreamingResponse`), Python 3.12
* **Engines**: `pvlib`, `pvanalytics`, `shapely`, `pyproj`, `numpy-financial`, `pandas`
* **AI & Data**: Google ADK 2.16.0 (`google-adk`), Vertex AI (`gemini-3.8-flash` · `gemini-3.5-flash-lite`, `location="global"`), Google Cloud BigQuery / BQML
* **Deployment**: 단일 멀티스테이지 Docker 컨테이너 (Cloud Run)

---

## 4. 주요 API 엔드포인트

| Method | Path | 설명 |
| --- | --- | --- |
| `GET` | `/api/health` | 서비스 상태, ADK 버전, Vertex AI 및 BigQuery 설정 조회 |
| `GET` | `/api/presets` | 제주 대표 3개 권역 프리셋 및 시장 기본 가정 조회 |
| `GET` | `/api/parcels/search` | 제주 연속지적도 주소 검색 (`SEARCH INDEX` 우선 + `CONTAINS_SUBSTR` 폴백) |
| `GET` | `/api/parcels/featured` | 대표 3필지(교래리 443 · 행원리 905 · 수산리 216) 메타데이터 |
| `POST` | `/api/parcels/{pnu}/pack` | 실측 지적도 폴리곤 모듈 자동 패킹(Strategy A/B) + 9권역 물리/재무 시뮬레이션 |
| `POST` | `/api/simulate/design` | 9개 제주 권역(또는 커스텀 위경도) 결정론적 물리·출력제어 재무 시뮬레이션 |
| `GET` | `/api/models/validation` | PVDAQ 2107 4-모델 + v1/v2 누적학습 실측 검증 지표 조회 |
| `POST` | `/api/agents/analyze/stream` | Google ADK 2.16.0 멀티에이전트 협업 그래프 SSE 스트리밍 |
| `GET` | `/api/monitor/replay` | *(백엔드 확장)* PVDAQ 2107 일별 15분 시계열 및 `pvanalytics` 이상 구간 리플레이 |

---

## 5. 로컬 실행 및 검증

### 백엔드 실행 & 테스트
```powershell
# 가상환경 활성화 후 실행
.venv\Scripts\uvicorn.exe backend.main:app --host 0.0.0.0 --port 8001 --reload

# 전체 단위/통합 테스트 실행
.venv\Scripts\pytest.exe -v
```

### 프론트엔드 개발 & 프로덕션 빌드
```powershell
cd frontend
npm ci
npm run dev    # 개발 서버 (API 프록시는 vite.config.ts 참고)
npm run build  # tsc && vite build -> frontend/dist
```

### 단일 Docker 컨테이너 빌드 (Cloud Run)
```bash
docker build -t solartwin-jeju .
docker run -p 8080:8080 -e PORT=8080 solartwin-jeju
```
