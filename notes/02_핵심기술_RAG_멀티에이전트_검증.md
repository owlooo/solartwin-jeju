# 핵심 기술 구조 · Policy RAG · 멀티에이전트 · 검증 상세

---

## 1. 전체 시스템 아키텍처

```mermaid
flowchart LR
  UI["React 5-Step UI (Leaflet Canvas + Motion)"] -->|"REST JSON / SSE"| API["FastAPI Backend"]
  API -->|"SEARCH INDEX / ST_ASGEOJSON"| BQ["BigQuery GIS (887,823 Jeju Parcels)"]
  API -->|"Fallback GeoJSON"| CACHE["featured_parcels_cache.json"]
  API -->|"9-Zone TMY + DEM Horizon"| ENGINE["Deterministic Engines (pvlib + Shapely + numpy-financial)"]
  API -->|"POST /api/agents/analyze/stream"| ADK["ADK 2.16.0 Graph (2-Tier Gemini 3.5 Flash-Lite / 3.8 Flash)"]
  ADK -->|"Step 1 (Parcel Centroid)"| DESIGN["design_agent (simulate_jeju_design_tool)"]
  DESIGN -->|"Step 2 Parallel"| BIZ["business_agent (analyze_jeju_financial_feasibility_tool)"]
  DESIGN -->|"Step 2 Parallel"| RAG["policy_rag_agent (search_jeju_solar_policy_rag_tool)"]
  RAG --> KB["jeju_solar_policies.py (6 Policy Docs + Citations)"]
  BIZ --> REG["regulatory_verifier_agent (google_search + Daily Cache)"]
  RAG --> REG
  REG --> VAL["Deterministic Validator (validator.py · 9 Checks)"]
  VAL -->|"SSE validation + citations + final_report + done"| UI
```

---

## 2. 데이터 & 실측 ML 검증 (`No Mock` 원칙)

### ① PVDAQ 2107 실측 데이터 정제 ([pvdaq_2107_manifest.json](file:///c:/Users/이도훈/Desktop/googleAIBootCamp/test1/data/manifests/pvdaq_2107_manifest.json))
* 미국 캘리포니아 Arbuckle 실측 발전소(DC 893 kW, AC 662.4 kW, 고정 25°/180°).
* 15분 간격 **70,143행**(유효 학습행 32,464행, 중복 124,462건 제거, `pvanalytics` 기반 offline 402행 · stale 1,337행 플래그).
* 미 서부(`America/Los_Angeles`) → UTC 정렬로 7~8시간 위상 편차를 해소했고, 외기온도 화씨→섭씨(`ambient_temp_degc`), 풍속 mph→m/s(`wind_speed_ms`) 변환까지 완료했습니다.

### ② 4모델 공정 비교 & 누적 학습 ([pvdaq_2107_eval.json](file:///c:/Users/이도훈/Desktop/googleAIBootCamp/test1/data/manifests/pvdaq_2107_eval.json))
* 동일 미래 미학습 테스트셋(`2025-09-01 ~ 2025-12-31`, **4,800행**)에서 시간순 분할(데이터 누수 0건)로 평가했습니다.
* **"Hybrid가 무조건 최고일 것"이라는 가정 없이** 실제 지표로 `Model 3: BQML XGBoost 단독`을 최적 모델로 채택했습니다.

| 모델 | 학습 기간 | MAE (kW) | RMSE (kW) | NRMSE (%) | 비고 |
| --- | --- | ---: | ---: | ---: | --- |
| Model 1: `pvlib` 물리 단독 | None (결정론) | 61.90 | 87.87 | 35.05 | 기준 모델 |
| Model 2: `pvlib` + 보정계수 (`k=0.8963`) | 2024 (`Train v1`) | 39.49 | 61.01 | 24.34 | 단순 스케일링 |
| **Model 3: BQML XGBoost 단독** | 2024 (`Train v1`) | **26.75** | **41.53** | **16.56** | **최적 모델 채택** |
| Model 4: `pvlib` + XGBoost 잔차 Hybrid (v1) | 2024 (`Train v1`) | 30.51 | 48.24 | 19.24 | 잔차 보정 |
| Model 5: `pvlib` + XGBoost 잔차 Hybrid (v2) | 2024~2025-06 (`Train v2`) | 30.76 | 47.20 | 18.83 | v1 대비 RMSE `-1.04 kW` 개선 |

### ③ 제주 9개 권역 기상 + 지형 음영 + BigQuery GIS
* **9개 권역**: 교래·행원·수산·제주시·애월·한림·대정·서귀포·남원의 PVGIS TMY Parquet 9종 및 방위각별 지평선 고도각([jeju_horizons.json](file:///c:/Users/이도훈/Desktop/googleAIBootCamp/test1/data/presets/jeju_horizons.json)) 적용.
* **BigQuery GIS**: 887,823필지 (`iceu-548.solartwin_jeju_agy.jeju_parcels`)에 `GEOGRAPHY`와 `SEARCH INDEX` 구축, 장애 시 [featured_parcels_cache.json](file:///c:/Users/이도훈/Desktop/googleAIBootCamp/test1/data/presets/featured_parcels_cache.json)으로 대표 3필지 무중단 대응.

---

## 3. 결정론적 계산 엔진 3종

| 엔진 | 주요 로직 |
| --- | --- |
| **물리 엔진** ([physics.py](file:///c:/Users/이도훈/Desktop/googleAIBootCamp/test1/backend/engines/physics.py)) | `pvlib` Perez 일사량 전치 + Faiman 셀 온도 + 지형 음영(태양 고도 < 지평선 고도 시 직달일사 DNI=0 차단) + 시스템 손실 14% 반영 |
| **패킹 엔진** ([parcel_packing.py](file:///c:/Users/이도훈/Desktop/googleAIBootCamp/test1/backend/engines/parcel_packing.py)) | `EPSG:4326 → EPSG:5186` 변환, 경계 이격 `buffer(-setback)`, 동지 남중고도(33.11°) 열간 거리 산출, 625W(`1.134m × 2.278m`) 모듈을 **가로 2단(2L) 수평 어레이**로 `shapely.contains` 엄격 포함 및 인버터 스트링 직병렬·표준 인버터 용량 정렬. **Strategy A(≤154장, 96.25kW DC · 14직렬×11스트링 · 100kW×1대 · 100kW 미만 안전마진)** vs **Strategy B(최대 패킹)** 생성, 2027.01 시행 20kW+ LTE 원격제어(~200만 원) 및 ≥100kW 수전·안전관리 증분 반영 |
| **재무 엔진** ([finance.py](file:///c:/Users/이도훈/Desktop/googleAIBootCamp/test1/backend/engines/finance.py)) | `numpy-financial` 기반 20년 현금흐름(연 0.5% 열화), **20년 누적 순이익과 NPV(5%) 분리**, SMP+REC vs 고정계약 이중계산 차단, 한국 RPS 용량 구간별(<100kW `1.2` / 100~3,000kW `1.0` / >3,000kW `0.8`, 임야 `0.5`) REC 가중치 및 0%/5%/10% 출력제어 시나리오 계산 |

---

## 4. Policy RAG 상세 ([jeju_solar_policies.py](file:///c:/Users/이도훈/Desktop/googleAIBootCamp/test1/backend/knowledge/jeju_solar_policies.py) · [policy_rag.py](file:///c:/Users/이도훈/Desktop/googleAIBootCamp/test1/backend/tools/policy_rag.py))

### 지식 베이스 6개 규정 문서 (2027.01 개정 시효 메타데이터 포함)
1. `jeju_curtailment_90kw` — 제주 원격감시·출력제어 설비 기준 (기존 90kW → 2027.01.01 신규 20kW 이상 확대 · LTE 상용망 허용)
2. `jeju_re_bidding_market` — 제주 재생에너지 입찰제도 시범사업(하루전·실시간 시장)
3. `rps_rec_weight_tiers` — RPS 용량 구간별·지목별(일반부지 vs 임야 0.5) REC 가중치 및 2027 계약시장 승계
4. `power_trading_smp_rec_fixed` — 현물시장(SMP+REC) 참고 모델 vs 2027.01 RPS 폐지·장기 고정가격 계약시장 전환
5. `land_category_permitting_farmland` — 지목 `전·답·과` 농지전용허가·농지보전부담금·농업진흥지역
6. `land_category_permitting_forest_and_dev` — 지목 `임·대·잡` 개발행위허가·이격거리·한전 변전소 연계

### 검색(Retrieval) & 시효 경고 규칙
`retrieve_jeju_policies(query, jimok, dc_capacity_kw, top_k=4)`는 벡터 임베딩 대신 아래 규칙 점수로 상위 4개 문서를 결정론적으로 추출하며, `evaluate_transition_warnings`가 2027-01-01 개정 시행 예정 문서를 자동 감지해 전환기 경고 및 `citations` 사전을 함께 반환합니다.
* **토큰 매칭**: `tags`(+3.0) > `title`(+2.5) > `summary`(+1.5) > `content`(+1.0)
* **지목(`jimok`) 정확 부스트**: 필지 지목이 문서의 `jimok_targets`에 포함되면 **+6.0**
* **설비용량 임계치 부스트**: `dc_capacity_kw >= 20kW`이면 2027 원격제어 문서 **+3.5**, `>= 90kW`이면 출력제어·입찰 문서 **+4.5**, `> 100kW`이면 REC 구간 문서 **+4.0** (90kW 미만이면 출력제어·REC 문서 **+3.0**)
* **기초 유용성 부스트**: 전력거래·계통/개발행위 문서 **+1.5**

> **왜 벡터 DB 대신 규칙 결합형 RAG를 썼는가?**  
> 규정 문서가 6건으로 정형화되어 있고, *지목(`전` vs `임`)과 용량(`90kW` / `100kW`)* 같은 **정확한 조건 분기**가 핵심이기 때문에, 임베딩 근사 검색보다 **100% 재현 가능하고 외부 DB 지연이 없는 결정론적 RAG**가 적합합니다.

---

## 5. Google ADK 2.16.0 멀티에이전트 & 검증 구동 흐름

```mermaid
sequenceDiagram
  participant User as "사용자 (5단계 리포트)"
  participant API as "FastAPI SSE Endpoint"
  participant Design as "design_agent (1단계 순차)"
  participant Biz as "business_agent (2단계 병렬)"
  participant Policy as "policy_rag_agent (2단계 병렬)"
  participant Reg as "regulatory_verifier_agent (3단계 현행성)"
  participant Val as "validator.py (4단계 Python 9항목 감사)"

  User->>API: "POST /api/agents/analyze/stream (scenario_a)"
  API-->>User: "status (initializing / running_agents)"
  API->>Design: "필지 중심좌표 기반 pvlib 물리 & 지형 음영 시뮬레이션 요청"
  Design-->>API: "tool_call / tool_result (design_result) / message"
  par "ParallelAgent 동시 실행"
    API->>Biz: "RPS REC & 0/5/10% 출력제어 재무 분석"
    Biz-->>API: "tool_call / tool_result (financial_result) / message"
  and
    API->>Policy: "지목·용량 기반 2027 개정 정책 RAG & citations 검색"
    Policy-->>API: "tool_call / tool_result (policy_result) / message"
  end
  API->>Reg: "google_search 2027.01 원격제어(20kW+) & 계약시장 전환 교차검증"
  Reg-->>API: "tool_result (verify_regulatory_freshness) / message"
  API->>Val: "validate_agent_execution(..., require_policy_rag=True)"
  Val-->>API: "validation (9개 체크 PASS/FAIL)"
  API-->>User: "final_report (shared_state.citations 포함) + done"
```

### 검증 노드([validator.py](file:///c:/Users/이도훈/Desktop/googleAIBootCamp/test1/backend/agents/validator.py))가 확인하는 9개 항목
1. `Design State Presence` — `annual_generation_kwh` 존재 여부
2. `Deterministic DC Capacity Match` — `모듈 수 × W / 1000 == DC kW` (오차 < 0.01kW)
3. `Financial State Presence` — 0/5/10% 시나리오 존재 여부
4. `Curtailment Monotonicity` — `NPV(0%) > NPV(5%) > NPV(10%)` 단조 감소 검증
5. `Policy RAG Grounding` — `require_policy_rag=True`일 때 출처(`source`) 있는 정책 문서 ≥1건 필수
6. `Readable Formatting Integrity` — 투자자 리포트 본문에 원시 LaTeX(`$$`, `\frac{`, `\text{`) 미포함 검증
7. `Regulatory Freshness & Transition Check` — 2027-01-01 개정 시행 전환기 경고 및 검증 메타데이터 기록 여부
8. `Report Numeric Cross-Check` — LLM 리포트 본문의 DC 용량(kW)·연간 발전량(kWh)이 `shared_state` 도구 결과와 ±2% 이내로 일치하는지 교차 대조
9. `Citation Integrity Check` — 본문의 모든 `[[cite:...]]` 마커가 검증된 `shared_state.citations` 사전에 실제 존재하는지 확인

### 현재 검증 단계의 성격 및 한계
* **장애 폴백**: Vertex AI 또는 `google_search` 호출이 실패하면 [workflow.py](file:///c:/Users/이도훈/Desktop/googleAIBootCamp/test1/backend/agents/workflow.py)가 동일한 결정론적 엔진과 시효 메타데이터 검증을 직접 실행한 뒤 `validator`까지 통과시켜 스트리밍을 완료합니다.
* **사후 감사(Audit) 방식**: 검증 실패 시 자동 재시도(Self-Correction Loop)를 돌리기보다는 `PASS/FAIL` 결과를 리포트(`4. 검증 · 근거` 탭)에 그대로 공개합니다.
