export interface JejuSiteConfig {
  id: 'jeju_gyorae' | 'jeju_haengwon' | 'jeju_susan';
  shortName: string;
  name: string;
  regionLabel: string;
  tagline: string;
  description: string;
  lat: number;
  lon: number;
  parcelWidthM: number;
  parcelHeightM: number;
  parcelAreaSqm: number;
  defaultTilt: number;
  defaultAzimuth: number;
}

export interface InvestmentStrategyConfig {
  id: 'strategy_a' | 'strategy_b';
  code: string;
  title: string;
  shortTitle: string;
  badge: string;
  subtitle: string;
  moduleCount: number;
  moduleWatt: number;
  dcKw: number;
  inverterAcKw: number;
  capexKrw: number;
  annualOpexKrw: number;
  highlights: string[];
  cautionNote: string;
}

/** 625W N-type commercial module: 1.13m x 2.27m face + tilt row clearance ≈ 4.8㎡ per module */
export const MODULE_WIDTH_M = 1.13;
export const MODULE_LENGTH_M = 2.27;
export const MODULE_FOOTPRINT_SQM = 4.8;
export const SQM_PER_PYEONG = 3.305785;

export const JEJU_SITES: JejuSiteConfig[] = [
  {
    id: 'jeju_gyorae',
    shortName: '교래리',
    name: '조천읍 교래리 중산간',
    regionLabel: '제주시 조천읍 · 중산간',
    tagline: '평탄한 초지와 연중 안정적인 일사량',
    description: '주변 건물이나 음영 간섭이 적은 중산간 개활지로, 안정적인 발전량을 기대할 수 있는 대표 부지입니다.',
    lat: 33.4351,
    lon: 126.6886,
    parcelWidthM: 45,
    parcelHeightM: 40,
    parcelAreaSqm: 1800,
    defaultTilt: 25,
    defaultAzimuth: 180,
  },
  {
    id: 'jeju_haengwon',
    shortName: '행원리',
    name: '구좌읍 행원리 동북부 해안',
    regionLabel: '제주시 구좌읍 · 동북부 해안',
    tagline: '시원한 해풍 냉각으로 여름철 효율 유지',
    description: '동북부 해안의 꾸준한 바닷바람이 패널 온도를 낮춰주어 무더운 여름에도 발전 효율 저하가 적습니다.',
    lat: 33.5574,
    lon: 126.809,
    parcelWidthM: 45,
    parcelHeightM: 40,
    parcelAreaSqm: 1800,
    defaultTilt: 25,
    defaultAzimuth: 180,
  },
  {
    id: 'jeju_susan',
    shortName: '수산리',
    name: '성산읍 수산리 동부 내륙',
    regionLabel: '서귀포시 성산읍 · 동부 내륙',
    tagline: '탁 트인 동부 평지, 우수한 일조 환경',
    description: '완만한 평지와 맑은 날이 많은 제주 동부권 입지로, 20년 장기 운영 수익성이 돋보이는 부지입니다.',
    lat: 33.4467,
    lon: 126.8803,
    parcelWidthM: 45,
    parcelHeightM: 40,
    parcelAreaSqm: 1800,
    defaultTilt: 25,
    defaultAzimuth: 180,
  },
];

export const INVESTMENT_STRATEGIES: Record<'strategy_a' | 'strategy_b', InvestmentStrategyConfig> = {
  strategy_a: {
    id: 'strategy_a',
    code: '전략 A',
    title: '90kW 미만 규제 회피 실속형',
    shortTitle: '규제 회피 실속형',
    badge: '규제 회피 · 여유 부지 확보',
    subtitle: '출력제어 설비 부담과 90kW 규제 문턱을 피하고, 땅의 절반 이상을 남기는 실속 전략',
    moduleCount: 140,
    moduleWatt: 625,
    dcKw: 87.5,
    inverterAcKw: 87.5,
    capexKrw: 113_750_000,
    annualOpexKrw: 1_750_000,
    highlights: [
      '제주 90kW 미만 기준 충족으로 규제·설비 부담 최소화',
      '초기 투자금 약 1억 1,375만원으로 부담 완화',
      '전체 부지의 62.7%(약 341평)를 주차·창고·영농 등 유휴부지로 활용',
    ],
    cautionNote: '설치 규모가 작은 만큼 20년 총 누적 수익 규모는 전략 B보다 작습니다.',
  },
  strategy_b: {
    id: 'strategy_b',
    code: '전략 B',
    title: '부지 풀가동 대형화',
    shortTitle: '부지 풀가동 대형화',
    badge: '20년 누적 수익 극대화',
    subtitle: '출력제어 리스크를 감수하더라도 부지를 최대한 채워 20년 누적 수익을 키우는 전략',
    moduleCount: 240,
    moduleWatt: 625,
    dcKw: 150.0,
    inverterAcKw: 150.0,
    capexKrw: 195_000_000,
    annualOpexKrw: 3_000_000,
    highlights: [
      '가용 부지 내 240장(150kW) 배치로 연간 발전 수익 대폭 확대',
      '20년 장기 누적 순수익(NPV) 기준 가장 높은 수익 규모 기대',
      '넓은 부지의 수익 잠재력을 최대한 끌어올리는 투자자 지향 설계',
    ],
    cautionNote: '90kW 초과 설비로 제주 출력제어(5~10%) 발생 시 수익 변동 폭을 반드시 확인해야 합니다.',
  },
};

export function getLandUsageMetrics(parcelAreaSqm: number, moduleCount: number) {
  const occupiedSqm = Math.min(parcelAreaSqm, Math.round(moduleCount * MODULE_FOOTPRINT_SQM));
  const idleSqm = Math.max(0, parcelAreaSqm - occupiedSqm);
  const occupiedPct = (occupiedSqm / parcelAreaSqm) * 100;
  const idlePct = (idleSqm / parcelAreaSqm) * 100;

  return {
    parcelAreaSqm,
    parcelPyeong: Math.round(parcelAreaSqm / SQM_PER_PYEONG),
    occupiedSqm,
    occupiedPyeong: Math.round(occupiedSqm / SQM_PER_PYEONG),
    occupiedPct: Number(occupiedPct.toFixed(1)),
    idleSqm,
    idlePyeong: Math.round(idleSqm / SQM_PER_PYEONG),
    idlePct: Number(idlePct.toFixed(1)),
  };
}

/** Format KRW cleanly for investors: e.g. 113,750,000 -> "1억 1,375만원", 24,500,000 -> "2,450만원" */
export function formatKrwKorean(krw: number): string {
  const sign = krw < 0 ? '-' : '';
  const absVal = Math.abs(Math.round(krw));
  const man = Math.round(absVal / 10_000);

  if (man >= 10_000) {
    const eok = Math.floor(man / 10_000);
    const remMan = man % 10_000;
    if (remMan === 0) {
      return `${sign}${eok}억원`;
    }
    return `${sign}${eok}억 ${remMan.toLocaleString()}만원`;
  }

  return `${sign}${man.toLocaleString()}만원`;
}

/** Compact currency format: e.g. 113,750,000 -> "약 1.14억원" */
export function formatKrwShort(krw: number): string {
  const sign = krw < 0 ? '-' : '';
  const absVal = Math.abs(krw);
  if (absVal >= 100_000_000) {
    return `${sign}${(absVal / 100_000_000).toFixed(2)}억원`;
  }
  const man = Math.round(absVal / 10_000);
  return `${sign}${man.toLocaleString()}만원`;
}
