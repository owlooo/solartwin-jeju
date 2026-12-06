import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  FlaskConical,
  MapPin,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, motion, useSpring, useTransform } from 'motion/react';
import { LabAerialMap } from './LabAerialMap';
import { fetchFeaturedParcels, packParcel } from '../api/client';
import { FeaturedParcelItem, ParcelPackResponse, PhysicalSimulationResponse } from '../types/api';
import { formatKrwKorean, sqmToPyeong } from '../data/jejuConfig';
import { SPRING_SMOOTH, SPRING_SNAPPY } from '../lib/motion';

type LabMode = 'control' | 'option_a' | 'option_b' | 'option_c';
type LabStep = 1 | 2 | 3;

const LAB_MODES: {
  id: LabMode;
  label: string;
  tag: string;
  desc: string;
  persistentMap: boolean;
  waveAnimation: boolean;
  loadingStyle: 'blur_overlay' | 'dynamic_island';
  multiStepLoader: boolean;
  tickerOnMount: boolean;
  animatedDrawerList: boolean;
}[] = [
  {
    id: 'control',
    label: '현재 버전 (Control)',
    tag: '비교 기준',
    desc: '스텝 전환 시 지도 언마운트, 즉시 0ms 점프, 1프레임 패널 교체, 정적 숫자 진입',
    persistentMap: false,
    waveAnimation: false,
    loadingStyle: 'blur_overlay',
    multiStepLoader: false,
    tickerOnMount: false,
    animatedDrawerList: false,
  },
  {
    id: 'option_a',
    label: '시안 A · 공간 연속성',
    tag: '지도+웨이브',
    desc: 'Step 1↔2 단일 지도 공유(깜빡임 0) + Canvas 패널 남→북 순차 웨이브 배치',
    persistentMap: true,
    waveAnimation: true,
    loadingStyle: 'blur_overlay',
    multiStepLoader: false,
    tickerOnMount: false,
    animatedDrawerList: false,
  },
  {
    id: 'option_b',
    label: '시안 B · 핀테크 리듬',
    tag: '아일랜드+티커',
    desc: 'Dynamic Island 상단 상태 필 + 0.75초 3단계 계산 체크 + NumberTicker + Drawer AnimatedList',
    persistentMap: false,
    waveAnimation: false,
    loadingStyle: 'dynamic_island',
    multiStepLoader: true,
    tickerOnMount: true,
    animatedDrawerList: true,
  },
  {
    id: 'option_c',
    label: '시안 C · 결합 완성안',
    tag: '추천',
    desc: 'Persistent 지도 · Canvas 웨이브 · Dynamic Island · 0.75초 계산 리듬 · NumberTicker · AnimatedList',
    persistentMap: true,
    waveAnimation: true,
    loadingStyle: 'dynamic_island',
    multiStepLoader: true,
    tickerOnMount: true,
    animatedDrawerList: true,
  },
];

const ANALYSIS_STEPS = [
  '제주 TMY 일사량 및 경사각 보정 대조',
  'SMP + REC 단가 및 구간별 CAPEX 반영',
  '제주 출력제어 0% · 5% · 10% 스트레스 테스트',
];

const DEMO_DRAWER_EVENTS = [
  {
    id: 'ev-1',
    agent: 'design_agent',
    title: '물리 발전량 계산 요청',
    detail: 'pvlib TMY 8,760시간 일사량 및 동지 음영 이격 반영',
  },
  {
    id: 'ev-2',
    agent: 'business_agent',
    title: '20년 현금흐름 · 출력제어 분석',
    detail: 'SMP 137원 + REC 가중치 1.2 · 할인율 5% NPV/IRR 산출',
  },
  {
    id: 'ev-3',
    agent: 'validator_node',
    title: 'Pydantic 결정론적 수치 무결성 검증',
    detail: 'kW/kWh 단위 일치, 이중계산 방지, 음수/할루시네이션 0건 통과',
  },
  {
    id: 'ev-4',
    agent: 'orchestrator',
    title: '최종 투자 자문 브리핑 완성',
    detail: '규제 회피(90kW 미만) vs 최대 패킹 리스크 비교 요약 생성 완료',
  },
];

interface NumberTickerProps {
  value: number;
  format: (n: number) => string;
  animateFromZero: boolean;
}

const NumberTicker: React.FC<NumberTickerProps> = ({ value, format, animateFromZero }) => {
  const startVal = animateFromZero ? value * 0.65 : value;
  const spring = useSpring(startVal, { stiffness: 190, damping: 26, mass: 0.85 });

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      spring.set(value);
    });
    return () => cancelAnimationFrame(id);
  }, [spring, value]);

  const display = useTransform(spring, (latest) => format(latest));
  return <motion.span className="tabular-nums">{display}</motion.span>;
};

function extractMetrics(sim: PhysicalSimulationResponse) {
  const sc0 = sim.curtailment_scenarios[0];
  const sc10 = sim.curtailment_scenarios[sim.curtailment_scenarios.length - 1];
  const opex = sim.financials.annual_opex_krw;
  return {
    capex: sim.financials.capex_krw,
    annualNetProfit0: sc0 ? sc0.annual_revenue_year1_krw - opex : 0,
    annualNetProfit10: sc10 ? sc10.annual_revenue_year1_krw - opex : 0,
    npv0: sc0?.npv_krw ?? 0,
    npv10: sc10?.npv_krw ?? 0,
    payback0: sc0?.payback_years ?? 0,
    irr0: sc0?.irr_pct ?? 0,
  };
}

export const MotionLabView: React.FC = () => {
  const [mode, setMode] = useState<LabMode>('option_c');
  const [step, setStep] = useState<LabStep>(1);
  const [featured, setFeatured] = useState<FeaturedParcelItem[]>([]);
  const [selectedPnu, setSelectedPnu] = useState<string>('5011025929104430000');
  const [packResult, setPackResult] = useState<ParcelPackResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [strategy, setStrategy] = useState<'strategy_a' | 'strategy_b'>('strategy_a');
  const [replayWaveKey, setReplayWaveKey] = useState<number>(0);

  // 0.75s Multi-step analysis transition state (Option B & C)
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [analysisIdx, setAnalysisIdx] = useState<number>(0);
  const analysisTimerRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  // Demo AI Drawer state (AnimatedList comparison)
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [visibleEventCount, setVisibleEventCount] = useState<number>(0);
  const drawerTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const activeCfg = LAB_MODES.find((m) => m.id === mode) ?? LAB_MODES[3];

  const loadParcel = async (pnu: string) => {
    setSelectedPnu(pnu);
    setLoading(true);
    try {
      const res = await packParcel(pnu, { tilt_deg: 25, azimuth_deg: 180, boundary_setback_m: 1.5 });
      setPackResult(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    (async () => {
      const data = await fetchFeaturedParcels();
      setFeatured(data.items);
      const first = data.items[0]?.pnu || '5011025929104430000';
      loadParcel(first);
    })();
    return () => {
      analysisTimerRef.current.forEach(clearTimeout);
      drawerTimersRef.current.forEach(clearTimeout);
    };
  }, []);

  const handleModeSwitch = (nextMode: LabMode) => {
    analysisTimerRef.current.forEach(clearTimeout);
    setAnalyzing(false);
    setMode(nextMode);
    setStep(1);
    setStrategy('strategy_a');
    setReplayWaveKey((k) => k + 1);
  };

  const handleGoStep3 = () => {
    if (!activeCfg.multiStepLoader) {
      setStep(3);
      return;
    }
    analysisTimerRef.current.forEach(clearTimeout);
    setAnalyzing(true);
    setAnalysisIdx(0);

    const t1 = setTimeout(() => setAnalysisIdx(1), 250);
    const t2 = setTimeout(() => setAnalysisIdx(2), 500);
    const t3 = setTimeout(() => {
      setAnalyzing(false);
      setStep(3);
    }, 820);
    analysisTimerRef.current = [t1, t2, t3];
  };

  const handleOpenDemoDrawer = () => {
    drawerTimersRef.current.forEach(clearTimeout);
    setDrawerOpen(true);
    setVisibleEventCount(0);

    DEMO_DRAWER_EVENTS.forEach((_, idx) => {
      const t = setTimeout(() => {
        setVisibleEventCount(idx + 1);
      }, 220 + idx * 360);
      drawerTimersRef.current.push(t);
    });
  };

  const packingA = packResult?.packing_a ?? null;
  const packingB = packResult?.packing_b ?? null;
  const activePacking = strategy === 'strategy_a' ? packingA : packingB;
  const simA = packResult?.simulation_a ? extractMetrics(packResult.simulation_a) : null;
  const simB = packResult?.simulation_b ? extractMetrics(packResult.simulation_b) : null;
  const activeMetrics = strategy === 'strategy_a' ? simA : simB;

  const currentAgentStep =
    visibleEventCount <= 1 ? 'design' : visibleEventCount === 2 ? 'business' : 'validator';

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#111827] pb-16">
      {/* Top Lab Control Bar */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-5 py-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center">
                <FlaskConical className="h-4 w-4 text-[#D97706]" />
              </div>
              <div>
                <div className="text-sm font-bold text-[#111827]">
                  SolarTwin 모션 비교 샌드박스 (?lab=motion)
                </div>
                <div className="text-[11px] text-slate-500">
                  본 화면은 건드리지 않고 실제 제주 필지 데이터로 4가지 인터랙션을 비교합니다
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setStep(1);
                  setReplayWaveKey((k) => k + 1);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Step 1 초기화</span>
              </button>
              <a
                href="/"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#111827] hover:bg-slate-800 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                <span>본 화면으로</span>
              </a>
            </div>
          </div>

          {/* 4-Variant Segmented Switcher */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {LAB_MODES.map((item) => {
              const isSelected = mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleModeSwitch(item.id)}
                  className={`relative text-left rounded-xl px-3.5 py-2.5 border transition-colors ${
                    isSelected
                      ? 'border-transparent text-[#111827]'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-600'
                  }`}
                >
                  {isSelected && (
                    <motion.div
                      layoutId="lab-mode-pill"
                      transition={SPRING_SNAPPY}
                      className="pointer-events-none absolute inset-0 rounded-xl border-2 border-[#D97706] bg-amber-50/50"
                    />
                  )}
                  <div className="relative z-10 flex items-center justify-between gap-1">
                    <span className="text-xs font-bold truncate">{item.label}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold shrink-0 ${
                        isSelected
                          ? 'bg-[#D97706] text-white'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {item.tag}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="text-xs text-slate-600 bg-[#F8FAFC] rounded-xl px-3.5 py-2 border border-slate-200/70 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong className="text-[#D97706]">{activeCfg.label}:</strong> {activeCfg.desc}
            </span>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold">
              {([1, 2, 3] as LabStep[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setAnalyzing(false);
                    setStep(s);
                  }}
                  className={`px-2.5 py-0.5 rounded-full transition-colors ${
                    step === s ? 'bg-[#111827] text-white' : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  Step {s}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* Main Lab Stage */}
      <main className="max-w-5xl mx-auto px-5 pt-8 space-y-6">
        {/* Progress Bar */}
        <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
          <motion.div
            animate={{ width: `${step === 1 ? 33.3 : step === 2 ? 66.6 : 100}%` }}
            transition={SPRING_SMOOTH}
            className="h-full rounded-full bg-[#D97706]"
          />
        </div>

        {/* =============================================================== */}
        {/* STEP 1 & STEP 2: Persistent Map Mode vs Unmount-Per-Step Mode   */}
        {/* =============================================================== */}
        {step !== 3 && !analyzing && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Panel */}
            <div className="lg:col-span-5">
              <AnimatePresence mode="wait">
                {step === 1 ? (
                  <motion.div
                    key={`lab-left-1-${mode}`}
                    initial={{ opacity: 0, x: -16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -16 }}
                    transition={SPRING_SMOOTH}
                    className="space-y-3"
                  >
                    <h2 className="text-xl font-bold text-[#111827]">
                      1. 추천 실측 필지를 클릭해보세요
                    </h2>
                    <p className="text-xs text-slate-500">
                      {activeCfg.loadingStyle === 'dynamic_island'
                        ? '지도 블러 대신 상단 Dynamic Island가 확장되며 비행 과정이 그대로 보입니다.'
                        : '기존처럼 지도 전체에 반투명 화이트 블러 오버레이가 뜹니다.'}
                    </p>

                    <div className="space-y-2.5">
                      {featured.map((item) => {
                        const isSel = selectedPnu === item.pnu;
                        return (
                          <motion.button
                            key={item.pnu}
                            type="button"
                            whileHover={{ y: -2 }}
                            whileTap={{ scale: 0.98 }}
                            transition={SPRING_SNAPPY}
                            onClick={() => loadParcel(item.pnu)}
                            className={`relative w-full text-left rounded-2xl p-4 bg-white border transition-colors ${
                              isSel ? 'border-transparent shadow-md' : 'border-slate-200 shadow-sm'
                            }`}
                          >
                            {isSel && (
                              <motion.div
                                layoutId="lab-parcel-pill"
                                transition={SPRING_SNAPPY}
                                className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-[#D97706] bg-amber-50/25"
                              />
                            )}
                            <div className="relative z-10 flex items-center justify-between">
                              <div>
                                <div className="text-[11px] font-semibold text-[#D97706] flex items-center gap-1">
                                  <MapPin className="h-3 w-3" />
                                  {item.region_label}
                                </div>
                                <div className="text-sm font-bold text-[#111827] mt-0.5">
                                  {item.label} · {item.area_sqm.toLocaleString()}㎡
                                </div>
                              </div>
                              {isSel && (
                                <span className="h-5 w-5 rounded-full bg-[#D97706] text-white flex items-center justify-center">
                                  <Check className="h-3 w-3 stroke-[3]" />
                                </span>
                              )}
                            </div>
                          </motion.button>
                        );
                      })}
                    </div>

                    <motion.button
                      type="button"
                      disabled={!packResult || loading}
                      whileHover={{ y: -2 }}
                      whileTap={{ scale: 0.98 }}
                      transition={SPRING_SNAPPY}
                      onClick={() => setStep(2)}
                      className="w-full rounded-2xl bg-[#111827] hover:bg-slate-800 disabled:opacity-50 text-white py-3.5 px-5 text-sm font-semibold flex items-center justify-center gap-2"
                    >
                      <span>다음 단계 (패널 배치 보기)</span>
                      <ArrowRight className="h-4 w-4" />
                    </motion.button>
                  </motion.div>
                ) : (
                  <motion.div
                    key={`lab-left-2-${mode}`}
                    initial={{ opacity: 0, x: 16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 16 }}
                    transition={SPRING_SMOOTH}
                    className="space-y-3"
                  >
                    <h2 className="text-xl font-bold text-[#111827]">
                      2. 전략 A ↔ 전략 B를 전환해보세요
                    </h2>
                    <p className="text-xs text-slate-500">
                      {activeCfg.waveAnimation
                        ? '남쪽부터 촤르륵 깔리는 Canvas 웨이브 배치와 Persistent 지도를 확인하세요.'
                        : '전략을 누르면 1프레임에 전체 모듈이 깜빡 교체됩니다.'}
                    </p>

                    {packingA && packingB && (
                      <div className="space-y-3">
                        {(
                          [
                            { id: 'strategy_a' as const, title: '전략 A · 90kW 미만 실속형', p: packingA },
                            { id: 'strategy_b' as const, title: '전략 B · 비정형 최대 패킹', p: packingB },
                          ] as const
                        ).map((item) => {
                          const isSel = strategy === item.id;
                          return (
                            <motion.button
                              key={item.id}
                              type="button"
                              whileHover={{ y: -2 }}
                              whileTap={{ scale: 0.98 }}
                              transition={SPRING_SNAPPY}
                              onClick={() => setStrategy(item.id)}
                              className={`relative w-full text-left rounded-2xl p-4 bg-white border transition-colors ${
                                isSel ? 'border-transparent shadow-md' : 'border-slate-200 shadow-sm'
                              }`}
                            >
                              {isSel && (
                                <motion.div
                                  layoutId="lab-strategy-pill"
                                  transition={SPRING_SNAPPY}
                                  className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-[#D97706] bg-amber-50/30"
                                />
                              )}
                              <div className="relative z-10 space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <span className="text-sm font-bold text-[#111827]">{item.title}</span>
                                  <span className="text-xs font-bold text-[#D97706] tabular-nums">
                                    {item.p.module_count}장 ({item.p.dc_capacity_kw}kW)
                                  </span>
                                </div>
                                <div className="text-xs text-slate-500 flex justify-between tabular-nums">
                                  <span>투자금 {formatKrwKorean(item.p.capex_krw)}</span>
                                  <span className="text-emerald-700 font-semibold">
                                    유휴부지 {item.p.idle_area_pct}% (약 {sqmToPyeong(item.p.idle_area_sqm)}평)
                                  </span>
                                </div>
                              </div>
                            </motion.button>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex gap-2.5 pt-1">
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.97 }}
                        onClick={() => setStep(1)}
                        className="rounded-2xl bg-white border border-slate-200 px-4 py-3.5 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        <span>이전</span>
                      </motion.button>
                      <motion.button
                        type="button"
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.98 }}
                        transition={SPRING_SNAPPY}
                        onClick={handleGoStep3}
                        className="flex-1 rounded-2xl bg-[#D97706] hover:bg-[#B45309] text-white py-3.5 px-5 text-sm font-semibold flex items-center justify-center gap-2"
                      >
                        <span>예상 수익 결과 보기</span>
                        <ArrowRight className="h-4 w-4" />
                      </motion.button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Right Map: Persistent Single Instance (Option A/C) vs Remounted Instance (Control/B) */}
            <div className="lg:col-span-7">
              <LabAerialMap
                key={activeCfg.persistentMap ? `persist-${mode}` : `remount-${mode}-${step}`}
                packResult={packResult}
                selectedStrategy={strategy}
                showPanels={step === 2}
                loading={loading}
                waveAnimation={activeCfg.waveAnimation}
                loadingStyle={activeCfg.loadingStyle}
                replayWaveKey={replayWaveKey}
                onReplayWave={() => setReplayWaveKey((k) => k + 1)}
              />
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* STEP 2 -> 3 Multi-Step Loader (Option B & C, 750ms)             */}
        {/* =============================================================== */}
        <AnimatePresence>
          {analyzing && (
            <motion.div
              key="lab-multi-step-loader"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={SPRING_SMOOTH}
              className="max-w-lg mx-auto rounded-3xl bg-white border border-slate-200 p-7 shadow-sm space-y-5"
            >
              <div className="flex items-center justify-between">
                <div className="text-base font-bold text-[#111827]">
                  수익성 및 출력제어 시뮬레이션 검증 중
                </div>
                <button
                  type="button"
                  onClick={() => {
                    analysisTimerRef.current.forEach(clearTimeout);
                    setAnalyzing(false);
                    setStep(3);
                  }}
                  className="text-xs text-slate-400 hover:text-slate-700"
                >
                  건너뛰기 →
                </button>
              </div>

              <div className="space-y-3">
                {ANALYSIS_STEPS.map((label, idx) => {
                  const done = analysisIdx > idx;
                  const active = analysisIdx === idx;
                  return (
                    <motion.div
                      key={label}
                      initial={{ opacity: 0.5, x: -6 }}
                      animate={{
                        opacity: done || active ? 1 : 0.45,
                        x: 0,
                      }}
                      transition={SPRING_SNAPPY}
                      className={`flex items-center gap-3 rounded-2xl px-4 py-3 border text-xs font-medium ${
                        done
                          ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                          : active
                          ? 'bg-amber-50/80 border-amber-200 text-[#111827]'
                          : 'bg-slate-50 border-slate-100 text-slate-400'
                      }`}
                    >
                      {done ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                      ) : active ? (
                        <span className="h-4 w-4 border-2 border-[#D97706] border-t-transparent rounded-full animate-spin shrink-0" />
                      ) : (
                        <span className="h-4 w-4 rounded-full border border-slate-300 shrink-0" />
                      )}
                      <span>{label}</span>
                    </motion.div>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* =============================================================== */}
        {/* STEP 3: NumberTicker + Strategy Toggle + Drawer AnimatedList    */}
        {/* =============================================================== */}
        {step === 3 && !analyzing && activeMetrics && activePacking && (
          <motion.div
            key={`lab-step3-${mode}`}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={SPRING_SMOOTH}
            className="space-y-6"
          >
            <div className="rounded-3xl bg-white border border-slate-200 p-7 shadow-sm space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-semibold text-[#B45309]">
                  {packResult?.parcel.full_address} · {activePacking.module_count}장 ({activePacking.dc_capacity_kw}kW)
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStrategy('strategy_a')}
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      strategy === 'strategy_a' ? 'bg-[#111827] text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    전략 A
                  </button>
                  <button
                    type="button"
                    onClick={() => setStrategy('strategy_b')}
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      strategy === 'strategy_b' ? 'bg-[#111827] text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    전략 B
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="text-xs text-slate-500 underline ml-2"
                  >
                    Step 2로 돌아가기
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  {
                    label: '초기 투자금',
                    val: activeMetrics.capex,
                    fmt: formatKrwKorean,
                    accent: 'text-[#111827]',
                  },
                  {
                    label: '매년 예상 순수익',
                    val: activeMetrics.annualNetProfit0,
                    fmt: formatKrwKorean,
                    accent: 'text-[#D97706]',
                  },
                  {
                    label: '원금 회수 기간',
                    val: activeMetrics.payback0,
                    fmt: (n: number) => `약 ${n.toFixed(2)}년`,
                    accent: 'text-[#111827]',
                  },
                  {
                    label: '출력제어 10% 시 연 수익',
                    val: activeMetrics.annualNetProfit10,
                    fmt: formatKrwKorean,
                    accent: 'text-[#111827]',
                  },
                ].map((kpi, i) => (
                  <motion.div
                    key={kpi.label}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ ...SPRING_SMOOTH, delay: i * 0.05 }}
                    className="rounded-2xl bg-[#F8FAFC] border border-slate-200/80 p-5 space-y-1.5"
                  >
                    <div className="text-xs text-slate-500">{kpi.label}</div>
                    <div className={`text-2xl font-bold ${kpi.accent}`}>
                      <NumberTicker
                        value={kpi.val}
                        format={kpi.fmt}
                        animateFromZero={activeCfg.tickerOnMount}
                      />
                    </div>
                  </motion.div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <motion.button
                  type="button"
                  whileHover={{ y: -2 }}
                  whileTap={{ scale: 0.98 }}
                  transition={SPRING_SNAPPY}
                  onClick={handleOpenDemoDrawer}
                  className="inline-flex items-center gap-2 rounded-2xl bg-[#111827] hover:bg-slate-800 text-white px-5 py-3 text-sm font-semibold"
                >
                  <Sparkles className="h-4 w-4 text-amber-400" />
                  <span>AI 드로어 AnimatedList 비교 체험</span>
                </motion.button>
                <span className="text-xs text-slate-400">
                  {activeCfg.animatedDrawerList
                    ? '시안 B/C: 활성 에이전트 layoutId 슬라이딩 + 이벤트 카드 스프링 삽입'
                    : 'Control/시안 A: 정적 이벤트 나열 방식'}
                </span>
              </div>
            </div>
          </motion.div>
        )}
      </main>

      {/* Demo AI Drawer for AnimatedList Comparison */}
      <AnimatePresence>
        {drawerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 z-50 flex justify-end bg-gray-900/35 backdrop-blur-[2px]"
          >
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={SPRING_SMOOTH}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white h-full shadow-2xl flex flex-col border-l border-slate-200"
            >
              <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-[#111827]">AI 협업 스트리밍 비교</h3>
                  <p className="text-xs text-slate-500">{activeCfg.label}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="p-2 rounded-xl text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Active Agent Strip */}
              <div className="px-6 py-3 bg-[#F8FAFC] border-b border-slate-200 flex items-center gap-2 text-xs">
                {[
                  { id: 'design', label: '1. 물리 분석' },
                  { id: 'business', label: '2. 수익 검토' },
                  { id: 'validator', label: '3. 무결성 검증' },
                ].map((ag) => {
                  const active = currentAgentStep === ag.id;
                  return (
                    <div
                      key={ag.id}
                      className={`relative px-3 py-1 rounded-full font-semibold ${
                        active ? 'text-[#B45309]' : 'text-slate-500'
                      }`}
                    >
                      {active && activeCfg.animatedDrawerList && (
                        <motion.div
                          layoutId="lab-active-agent"
                          transition={SPRING_SNAPPY}
                          className="absolute inset-0 rounded-full bg-amber-100 border border-amber-300"
                        />
                      )}
                      {active && !activeCfg.animatedDrawerList && (
                        <div className="absolute inset-0 rounded-full bg-amber-100 border border-amber-300" />
                      )}
                      <span className="relative z-10">{ag.label}</span>
                    </div>
                  );
                })}
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-3">
                {DEMO_DRAWER_EVENTS.slice(0, visibleEventCount).map((ev) =>
                  activeCfg.animatedDrawerList ? (
                    <motion.div
                      key={ev.id}
                      layout
                      initial={{ opacity: 0, y: 12, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={SPRING_SMOOTH}
                      className="rounded-2xl bg-[#F8FAFC] border border-slate-200 p-4 space-y-1"
                    >
                      <div className="text-[11px] font-semibold text-[#D97706]">{ev.agent}</div>
                      <div className="text-xs font-bold text-[#111827]">{ev.title}</div>
                      <div className="text-xs text-slate-600">{ev.detail}</div>
                    </motion.div>
                  ) : (
                    <div
                      key={ev.id}
                      className="rounded-2xl bg-[#F8FAFC] border border-slate-200 p-4 space-y-1"
                    >
                      <div className="text-[11px] font-semibold text-[#D97706]">{ev.agent}</div>
                      <div className="text-xs font-bold text-[#111827]">{ev.title}</div>
                      <div className="text-xs text-slate-600">{ev.detail}</div>
                    </div>
                  )
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
