"""
SolarTwin JEJU - Structured Jeju Solar Policy & Power-Market Knowledge Base
Ground-truth regulatory, RPS REC weighting, curtailment, and Jeju land-use references
for the policy_rag_agent in Scenario A (investment pre-check).
Updated for 2027-01-01 regulatory transitions (20kW+ curtailment telemetry, RPS -> contract market).
"""

from typing import List, Dict, Any


ASSUMPTION_CITATIONS: Dict[str, Dict[str, Any]] = {
    "market_smp_jeju": {
        "citation_id": "market_smp_jeju",
        "title": "제주 계통한계가격(SMP) 기준 단가 (137원/kWh)",
        "source_org": "전력거래소 (KPX) · 전력통계정보시스템 EPSIS",
        "law_title": "전력시장운영규칙 · 제주 지역 SMP 정산 기준",
        "official_url": "https://epsis.kpx.or.kr/epsisnew/selectEkmaSmpSmpChart.do?menuId=040201",
        "summary": "제주 전력계통의 육지-해저연계선(HVDC) 및 발전원가 구조를 반영한 제주 기준 SMP 참고 단가(137원/kWh)입니다.",
        "effective_from": "2025-01-01",
        "revision_date": None,
        "regulatory_status": "ACTIVE",
        "last_verified_at": "2026-12-06",
    },
    "market_rec_spot": {
        "citation_id": "market_rec_spot",
        "title": "신재생에너지 공급인증서(REC) 현물 기준 단가 (73,000원/REC)",
        "source_org": "한국에너지공단 · 전력거래소 (KPX)",
        "law_title": "신에너지 및 재생에너지 개발·이용·보급 촉진법 (2026.09 개정, 2027.01.01 시행)",
        "official_url": "https://www.kpx.or.kr/menu.es?mid=a10401020000",
        "summary": "현행 현물시장 참고 단가(73,000원/REC) 기준이며, 2027년 1월 1일부터 RPS 폐지 및 정부 경쟁입찰 기반 장기 고정가격 계약시장으로 전환됩니다.",
        "effective_from": "2025-01-01",
        "revision_date": "2027-01-01",
        "regulatory_status": "TRANSITION_2027",
        "last_verified_at": "2026-12-06",
    },
    "physics_pvgis_horizon": {
        "citation_id": "physics_pvgis_horizon",
        "title": "제주 9개 권역 PVGIS TMY 기상 · DEM 지평선 음영 · 시스템 손실 14%",
        "source_org": "유럽연합 공동연구센터(JRC) PVGIS · pvlib-python",
        "law_title": "PVGIS 5.2 TMY + Perez 전치 모델 + Faiman 셀 온도 + PVWatts 14% 손실",
        "official_url": "https://re.jrc.ec.europa.eu/pvg_tools/en/",
        "summary": "착공 전 신규 부지 1차 사업성 산출을 위해 제주 9개 권역 표준기상년(TMY)과 방위각별 지형 음영, 인버터·배선·오염 손실 14%를 결정론적으로 반영합니다.",
        "effective_from": "2024-01-01",
        "revision_date": None,
        "regulatory_status": "ACTIVE",
        "last_verified_at": "2026-12-06",
    },
    "packing_winter_solstice": {
        "citation_id": "packing_winter_solstice",
        "title": "제주 동지 남중고도(33.11°) 2L 가로배치 이격 및 스트링 정합 설계",
        "source_org": "국토교통부 · 제주특별자치도 연속지적도 (EPSG:5186)",
        "law_title": "공간정보의 구축 및 관리 등에 관한 법률 · 연속지적도(AL_D002_50) · 동지 남중고도 이격 산정",
        "official_url": "https://www.law.go.kr/법령/공간정보의구축및관리등에관한법률",
        "summary": "제주 태풍 풍압을 고려한 저고도 가로 2단(2L) 어레이와 동지 남중고도(33.11°) 음영·점검 이격, 625W 모듈 14~18직렬 스트링 정수 맞춤 및 상용 인버터 규격을 반영합니다.",
        "effective_from": "2024-01-01",
        "revision_date": None,
        "regulatory_status": "ACTIVE",
        "last_verified_at": "2026-12-06",
    },
}


POLICY_DOCUMENTS: List[Dict[str, Any]] = [
    {
        "doc_id": "jeju_curtailment_90kw",
        "citation_id": "jeju_curtailment_90kw",
        "category": "curtailment",
        "title": "제주 원격감시·출력제어 설비 기준 (기존 90kW → 2027.01.01 신규 20kW 이상 확대)",
        "source": "기후에너지환경부 · 한국전력공사 · 전력거래소",
        "source_org": "기후에너지환경부 · 한국전력공사 · 전력거래소",
        "law_title": "전기사업법 제15조 · 송·배전용 전기설비 이용규정 (2026.09 개정, 2027.01.01 시행)",
        "official_url": "https://www.law.go.kr/법령/전기사업법/제15조",
        "effective_reference": "2026.09 개정 · 2027.01.01부터 사업용·전력거래용 20kW 이상 원격제어 의무 확대",
        "effective_from": "2020-10-01",
        "revision_date": "2027-01-01",
        "regulatory_status": "TRANSITION_2027",
        "last_verified_at": "2026-12-06",
        "tags": ["출력제어", "90kW", "20kW", "원격제어", "LTE", "가성비", "꽉채우기", "제주계통", "송배전"],
        "jimok_targets": [],
        "min_kw": 0.0,
        "max_kw": 9999.0,
        "summary": (
            "기존에는 90kW 이상 설비에만 원격감시·출력제어 장치가 의무였으나, 2026년 9월 개정된 "
            "송·배전용 전기설비 이용규정에 따라 2027년 1월 1일 신규 계통신청분부터 사업용·전력거래용 "
            "20kW 이상으로 의무 대상이 확대됩니다. 동시에 LTE 상용망 활용이 허용되어 단말 구축비는 "
            "기존 약 460만 원에서 약 200만 원 내외(개통 약 10일)로 절감됩니다."
        ),
        "checklist_items": [
            "2027.01.01 이후 신규 계통·PPA 신청 시 20kW 이상도 LTE 원격제어 단말기(약 200만 원) 필수 반영 확인",
            "100kW 미만 소규모 우대 구간 유지(최대 96.25kW · 154장) vs 100kW 이상(보호·수전설비 증분) 비용 차이 비교",
            "제주시·서귀포시 변전소 및 배전선로(D/L)별 연간 출력제어 빈도(5~10% 보수 기준) 사전 점검",
        ],
        "content": (
            "제주 전력계통은 HVDC 연계 독립계통 특성상 봄·가을 경부하 시간대 출력제어가 빈번합니다. "
            "과거에는 90kW 미만 설계(87.5kW)로 원격제어 설비 자체를 회피할 수 있었으나, 2027년 1월 1일 시행 "
            "개정 규정에 따라 20kW 이상 신규 사업용 설비는 모두 LTE 또는 e-WSN 기반 원격제어 단말기 설치 대상이 됩니다. "
            "따라서 2027년 기준 Strategy A(96.25kW · 154장 · +3% 모듈 허용오차 포함 100kW 미만)의 핵심 실익은 원격제어 회피가 아니라 100kW 미만 소규모 우대 유지, "
            "초기 자부담·안전관리비 절감, 유휴부지 확보에 있습니다."
        ),
    },
    {
        "doc_id": "jeju_re_bidding_market",
        "citation_id": "jeju_re_bidding_market",
        "category": "power_market",
        "title": "제주 재생에너지 입찰제도 시범사업 (하루전·실시간 시장)",
        "source": "산업통상자원부 · 전력거래소 제주 전력시장 시범운영 지침",
        "source_org": "산업통상자원부 · 전력거래소 (KPX)",
        "law_title": "전력시장운영규칙 · 제주 재생에너지 입찰제도 운영기준",
        "official_url": "https://www.kpx.or.kr/menu.es?mid=a10406010000",
        "effective_reference": "2024년 6월 시행 제주 재생에너지 입찰제도",
        "effective_from": "2024-06-01",
        "revision_date": None,
        "regulatory_status": "ACTIVE",
        "last_verified_at": "2026-12-06",
        "tags": ["전력거래", "입찰제도", "하루전시장", "실시간시장", "발전량예측", "인센티브", "제주"],
        "jimok_targets": [],
        "min_kw": 0.0,
        "max_kw": 9999.0,
        "summary": (
            "제주는 전국 최초로 재생에너지도 화력발전처럼 하루전·실시간 전력시장에 가격·물량을 입찰하는 "
            "제도를 운영 중입니다. 정확한 발전량 예측과 출력제어 대응 능력이 정산 수익과 직결됩니다."
        ),
        "checklist_items": [
            "1MW 초과 단독 또는 VPP(소규모 전력중개) 집합자원을 통한 입찰 참여 구조 확인",
            "예측 오차율에 따른 임밸런스 페널티 및 급전가능자원 정산금 구조 검토",
            "원격 제어(AGC/SCADA·LTE 단말) 대응이 가능한 인버터·통신 사양 사전 반영",
        ],
        "content": (
            "제주 재생에너지 입찰제도에서는 출력제어가 필요한 상황에서 자발적 감발 입찰 또는 급전지시 "
            "이행 여부가 수익성에 영향을 줍니다. 소규모 발전소(20~300kW급)도 전력중개사업자(VPP)와 "
            "연계할 경우 예측제고 인센티브 및 입찰시장 참여 경로를 검토할 수 있습니다."
        ),
    },
    {
        "doc_id": "rps_rec_weight_tiers",
        "citation_id": "rps_rec_weight_tiers",
        "category": "rps_rec",
        "title": "신재생에너지 공급인증서(REC) 용량 구간별·지목별 가중치 및 2027 계약시장 전환",
        "source": "산업통상자원부 고시 · 신재생에너지 공급의무화제도 관리 및 운영지침",
        "source_org": "산업통상자원부 · 한국에너지공단",
        "law_title": "신재생에너지 공급의무화제도 관리 및 운영지침 · 2027 계약시장 개편",
        "official_url": "https://www.knrec.or.kr/biz/introduce/new_rps/intro_rps.do?gubun=A",
        "effective_reference": "현행 일반부지 구간별 가중치(<100kW 1.2) 및 임야 0.5 · 2027.01 계약시장 승계",
        "effective_from": "2021-07-01",
        "revision_date": "2027-01-01",
        "regulatory_status": "TRANSITION_2027",
        "last_verified_at": "2026-12-06",
        "tags": ["REC", "가중치", "100kW", "구간별", "임야", "일반부지", "전", "답", "대"],
        "jimok_targets": ["전", "답", "과", "대", "잡", "임"],
        "min_kw": 0.0,
        "max_kw": 9999.0,
        "summary": (
            "현행 일반부지 태양광은 법령상 100kW 미만 1.2, 100kW 이상~3,000kW 이하 1.0이 구간별 가중평균으로 적용되며, "
            "임야(임)는 일괄 0.5가 적용됩니다. 2027년 1월 1일 RPS 폐지 이후에도 입지·용량별 차등 우대는 "
            "장기 고정가격 계약시장 입찰 우대가격 체계로 승계·반영됩니다."
        ),
        "checklist_items": [
            "100kW 이상 시 초과분 가중치 1.0 하락(복합 가중치 1.0~1.2) 및 수전·보호설비 증분 확인",
            "지목이 '임야'인 경우 REC 0.5 적용으로 자부담·회수기간 급증 여부 반드시 검증",
            "2027년 계약시장 개편 후 소규모(100kW 미만 · 500kW 이하) 별도 입찰군 공고 세부조건 확인",
        ],
        "content": (
            "현행 REC 가중치는 용량 구간별 누진(가중평균) 방식입니다. 예를 들어 일반부지 222.5kW 설비는 "
            "처음 100kW에 1.2, 나머지 122.5kW에 1.0이 적용되어 평균 약 1.09가 됩니다. "
            "따라서 100kW 미만(가중치 1.2 유지) 대비 kW당 단가 메리트가 일부 희석됩니다. "
            "2027년 1월부터는 RPS가 폐지되어 계약시장 우대가격 체계로 전환되므로 최신 공고 기준을 확인해야 합니다."
        ),
    },
    {
        "doc_id": "power_trading_smp_rec_fixed",
        "citation_id": "power_trading_smp_rec_fixed",
        "category": "power_market",
        "title": "전력 판매 경로 개편: 현물(SMP+REC) 참고 모델 vs 2027년 장기 고정가격 계약시장 전환",
        "source": "산업통상자원부 · 한국에너지공단 · 전력거래소",
        "source_org": "산업통상자원부 · 한국에너지공단 · 전력거래소",
        "law_title": "신에너지 및 재생에너지 개발·이용·보급 촉진법 개정 (2026.09 공포, 2027.01.01 시행)",
        "official_url": "https://www.law.go.kr/LSW/lsInfoP.do?lsNm=%EC%8B%A0%EC%97%90%EB%84%88%EC%A7%80%20%EB%B0%8F%20%EC%9E%AC%EC%83%9D%EC%97%90%EB%84%88%EC%A7%80%20%EA%B0%9C%EB%B0%9C%E3%86%8D%EC%9D%B4%EC%9A%A9%E3%86%8D%EB%B3%B4%EA%B8%89%20%EC%B4%89%EC%A7%84%EB%B2%95",
        "effective_reference": "2027.01.01 RPS 제도 폐지 및 정부 주도 경쟁입찰 장기 고정가격 계약시장 전환",
        "effective_from": "2024-01-01",
        "revision_date": "2027-01-01",
        "regulatory_status": "TRANSITION_2027",
        "last_verified_at": "2026-12-06",
        "tags": ["SMP", "REC", "현물시장", "고정가격계약", "경쟁입찰", "RPS폐지", "계약시장", "판매방식"],
        "jimok_targets": [],
        "min_kw": 0.0,
        "max_kw": 9999.0,
        "summary": (
            "2026년 9월 공포된 재생에너지법 개정에 따라 15년간 유지되던 RPS 제도가 2027년 1월 1일부터 폐지되고 "
            "정부 경쟁입찰 기반의 '장기 고정가격 계약시장'으로 전면 전환됩니다. 현물(SMP+REC)과 고정계약 단가는 "
            "상호 배타적이며 절대 중복 수취할 수 없습니다."
        ),
        "checklist_items": [
            "2027.01.01 시행 RPS 폐지에 따라 신규 발전소는 장기 고정가격 계약시장 경쟁입찰 참여 전략 수립",
            "본 시뮬레이터의 현물(SMP+REC) 단가는 현행 시장 참고치이며 고정계약과 이중 합산되지 않음 확인",
            "금융권 시설자금 대출 이용 시 장기 고정가격 계약 낙찰·상한가격 조건 사전 점검",
        ],
        "content": (
            "본 시뮬레이터의 기본 수익 모델은 현행 제주 현물 기준 단가(SMP + REC 현물×가중치)를 사용해 "
            "비교 기준을 제시합니다. 다만 2027년 1월 1일부터 신규 진입 사업은 기존 RPS 현물 판매가 아니라 "
            "정부 주도의 경쟁입찰 장기 고정가격 계약시장으로 전환되므로, 실제 투자 결정 전 최신 입찰 상한가격 및 "
            "우대가격 공고를 반드시 교차 확인해야 합니다."
        ),
    },
    {
        "doc_id": "land_category_permitting_farmland",
        "citation_id": "land_category_permitting_farmland",
        "category": "permitting",
        "title": "지목 '전·답·과수원(농지)' 태양광 인허가 및 농지전용 절차",
        "source": "농지법 · 제주특별자치도 농지전용 및 개발행위허가 안내",
        "source_org": "농림축산식품부 · 제주특별자치도",
        "law_title": "농지법 제34조(농지전용허가) · 제주특별자치도 개발행위허가 지침",
        "official_url": "https://www.law.go.kr/법령/농지법/제34조",
        "effective_reference": "농지 타용도 일시사용 / 농지전용허가 및 농지보전부담금 기준",
        "effective_from": "2024-01-01",
        "revision_date": None,
        "regulatory_status": "ACTIVE",
        "last_verified_at": "2026-12-06",
        "tags": ["전", "답", "과", "농지", "농지전용허가", "농지보전부담금", "농업진흥지역", "영농형"],
        "jimok_targets": ["전", "답", "과"],
        "min_kw": 0.0,
        "max_kw": 9999.0,
        "summary": (
            "지목이 전·답·과수원인 농지에 일반 지상형 태양광을 설치하려면 농지전용허가(또는 신고)와 "
            "공시지가 기반 농지보전부담금 납부, 개발행위허가가 필요합니다. 농업진흥지역(절대농지) 여부에 따라 "
            "일반 태양광 설치 자체가 제한될 수 있습니다."
        ),
        "checklist_items": [
            "토지이용계획확인원에서 '농업진흥지역(절대농지)' 해당 여부 최우선 확인",
            "농지전용허가 시 공시지가의 일정 비율로 부과되는 농지보전부담금을 초기 투자비에 별도 반영",
            "가성비 실속형 선택 시 남는 유휴부지(예: 50~70%)의 농지 잔여 활용 또는 분할/전용 범위 확인",
        ],
        "content": (
            "제주의 전·답 필지는 돌담·방풍림·진입도로 폭에 따라 실제 시공 면적이 달라지며, 농지전용 시 "
            "농지보전부담금이 초기 자금에 추가됩니다. 또한 농업진흥지역 안에서는 일반 발전사업용 지상 "
            "태양광 허가가 원칙적으로 제한되므로, 지번 확정 후 시·도 농정과/토지이용계획 열람이 필수입니다."
        ),
    },
    {
        "doc_id": "land_category_permitting_forest_and_dev",
        "citation_id": "land_category_permitting_forest_and_dev",
        "category": "permitting",
        "title": "지목 '임야·대·잡종지' 개발행위허가 및 제주 계통연계·이격 사전 점검",
        "source": "산지관리법 · 제주특별자치도 개발행위허가 운영지침 · 한전 분산전원 계통연계 업무기준",
        "source_org": "산림청 · 제주특별자치도 · 한국전력공사",
        "law_title": "산지관리법 · 제주특별자치도 도시계획 조례 · 한전 분산전원 연계기준",
        "official_url": "https://www.law.go.kr/자치법규/제주특별자치도도시계획조례",
        "effective_reference": "제주도 지목별 허가·도로/주거 이격 및 변전소 잔여용량 확인 기준",
        "effective_from": "2024-01-01",
        "revision_date": None,
        "regulatory_status": "ACTIVE",
        "last_verified_at": "2026-12-06",
        "tags": ["임야", "임", "대", "잡종지", "산지전용", "개발행위허가", "계통연계", "한전", "변전소", "이격거리"],
        "jimok_targets": ["임", "대", "잡"],
        "min_kw": 0.0,
        "max_kw": 9999.0,
        "summary": (
            "지목 '임야(임)'는 산지전용허가·경사도 기준(원칙 15도 등)·재해영향 검토 및 REC 0.5 제한이 "
            "적용됩니다. '대지·잡종지'는 상대적으로 전용 부담이 적지만 모든 지목 공통으로 제주도 "
            "개발행위허가(도로·주거지 이격, 경관심의)와 한전 배전선로 잔여용량 확인이 필수입니다."
        ),
        "checklist_items": [
            "임야(임)인 경우 평균 경사도·임상·보전산지 여부 및 REC 0.5 가중치 하락 확인",
            "제주특별자치도 도시계획 조례상 도로·주거 밀집지역 이격거리 및 경관/생태등급(지하수·곶자왈 등) 확인",
            "한전 사이버지점 '분산전원 연계정보'에서 해당 지번 변전소·선로(D/L) 접속 가능 용량 조회",
        ],
        "content": (
            "도면상 패널 배치가 가능하더라도 실제 발전사업 허가와 준공을 위해서는 ① 전기사업허가(제주도), "
            "② 개발행위허가(제주시/서귀포시, 생태·경관보전지구 및 이격기준), ③ 한전 계통연계 용량 확보 "
            "세 가지가 모두 통과되어야 합니다. 특히 제주 일부 읍·면 지역은 변전소 연계 용량 포화로 "
            "접속 대기 기간이 발생할 수 있으므로 계약 전 한전 연계 가능 용량 확인이 최우선입니다."
        ),
    },
]

