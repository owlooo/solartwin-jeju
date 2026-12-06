import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Info,
  Printer,
  Search,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { AnimatePresence, motion, useSpring, useTransform } from 'motion/react';
import { FramedParcelSnapshot } from './FramedParcelSnapshot';
import { ReportPageView } from './ReportPageView';
import {
  CurtailmentScenarioItem,
  FeaturedParcelItem,
  ParcelPackResponse,
  ParcelSearchItem,
  PhysicalSimulationResponse,
  SSEAgentEvent,
} from '../types/api';
import {
  fetchFeaturedParcels,
  packParcel,
  searchParcels,
  streamAgentWorkflow,
} from '../api/client';
import { formatKrwKorean, sqmToPyeong } from '../data/jejuConfig';
import { EASE_FLUID, SPRING_SMOOTH, SPRING_SNAPPY } from '../lib/motion';
import { ValidationReportView } from '../components/views/ValidationReportView';

type ChatStep = 'welcome' | 'choose' | 'summary' | 'detail' | 'report';

const stepMotion = {
  enter: (dir: number) => ({
    opacity: 0,
    x: dir > 0 ? 22 : -22,
  }),
  center: {
    opacity: 1,
    x: 0,
  },
  exit: (dir: number) => ({
    opacity: 0,
    x: dir > 0 ? -18 : 18,
    transition: { duration: 0.14 },
  }),
};

interface TickerProps {
  value: number;
  format: (n: number) => string;
}

const SmoothTicker: React.FC<TickerProps> = ({ value, format }) => {
  const spring = useSpring(value * 0.72, { stiffness: 190, damping: 26, mass: 0.85 });

  useEffect(() => {
    const id = requestAnimationFrame(() => spring.set(value));
    return () => cancelAnimationFrame(id);
  }, [spring, value]);

  const display = useTransform(spring, (latest) => format(latest));
  return <motion.span className="tabular-nums">{display}</motion.span>;
};

function compute20YrCumProfit(
  sc: CurtailmentScenarioItem | undefined,
  capex: number,
  opex: number,
  projectYears: number
): number {
  if (!sc) return 0;
  if (typeof sc.cumulative_net_profit_krw === 'number') {
    return sc.cumulative_net_profit_krw;
  }
  let cum = -capex;
  for (let y = 1; y <= projectYears; y++) {
    const rev = sc.annual_revenue_year1_krw * Math.pow(0.995, y - 1);
    cum += rev - opex;
  }
  return Math.round(cum);
}

function extractMetrics(sim: PhysicalSimulationResponse) {
  const sc0 =
    sim.curtailment_scenarios.find((s) => s.curtailment_rate === 0.0) ??
    sim.curtailment_scenarios[0];
  const sc5 =
    sim.curtailment_scenarios.find((s) => s.curtailment_rate === 0.05) ?? sc0;
  const sc10 =
    sim.curtailment_scenarios.find((s) => s.curtailment_rate === 0.1) ??
    sim.curtailment_scenarios[sim.curtailment_scenarios.length - 1];

  const capex = sim.financials.capex_krw;
  const opex = sim.financials.annual_opex_krw;
  const projectYears = sim.financials.project_years || 20;

  return {
    capex,
    opex,
    annualNetProfit0: sc0 ? sc0.annual_revenue_year1_krw - opex : 0,
    annualNetProfit5: sc5 ? sc5.annual_revenue_year1_krw - opex : 0,
    annualNetProfit10: sc10 ? sc10.annual_revenue_year1_krw - opex : 0,
    cumNetProfit0: compute20YrCumProfit(sc0, capex, opex, projectYears),
    cumNetProfit5: compute20YrCumProfit(sc5, capex, opex, projectYears),
    cumNetProfit10: compute20YrCumProfit(sc10, capex, opex, projectYears),
    npv0: sc0?.npv_krw ?? 0,
    npv5: sc5?.npv_krw ?? 0,
    npv10: sc10?.npv_krw ?? 0,
    payback0: sc0?.payback_years ?? 0,
    payback5: sc5?.payback_years ?? 0,
    payback10: sc10?.payback_years ?? 0,
    irr0: sc0?.irr_pct ?? null,
    irr5: sc5?.irr_pct ?? null,
    annualGenKwh: sim.annual_generation_kwh,
    recWeight: sim.financials.rec_weight,
  };
}

export const ConversationalFlowView: React.FC = () => {
  const [viewStep, setViewStep] = useState<ChatStep>('welcome');
  const prevStepRef = useRef<ChatStep>('welcome');
  const dirRef = useRef<number>(1);
  const stepOrder: Record<ChatStep, number> = {
    welcome: 1,
    choose: 2,
    summary: 3,
    detail: 4,
    report: 5,
  };
  if (viewStep !== prevStepRef.current) {
    dirRef.current = stepOrder[viewStep] >= stepOrder[prevStepRef.current] ? 1 : -1;
    prevStepRef.current = viewStep;
  }

  // Featured & search state
  const [featured, setFeatured] = useState<FeaturedParcelItem[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<ParcelSearchItem[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [dropdownOpen, setDropdownOpen] = useState<boolean>(false);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  // Selected parcel & packing state
  const [isLoadingParcel, setIsLoadingParcel] = useState<boolean>(false);
  const [pendingParcelLabel, setPendingParcelLabel] = useState<string>('');
  const [packResult, setPackResult] = useState<ParcelPackResponse | null>(null);
  const [packError, setPackError] = useState<string | null>(null);
  const [strategy, setStrategy] = useState<'strategy_a' | 'strategy_b' | null>(null);
  const tiltDeg = 25;
  const boundarySetbackM = 1.5;
  const packAbortRef = useRef<AbortController | null>(null);

  // Step 5 Dedicated AI Report Cache (keyed by pnu|strategy|tilt|setback) & Expert validation modal
  interface CachedReport {
    events: SSEAgentEvent[];
    summary: string;
    validationPassed: boolean | null;
    running: boolean;
    completedAt?: string;
  }
  const [reportCache, setReportCache] = useState<Record<string, CachedReport>>({});
  const runningAbortMapRef = useRef<Record<string, () => void>>({});
  const [activeReport, setActiveReport] = useState<'validation' | null>(null);
  const [showProfitTooltip, setShowProfitTooltip] = useState<boolean>(false);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await fetchFeaturedParcels();
        if (mounted) setFeatured(res.items);
      } catch {
        // ignore
      }
    })();

    return () => {
      mounted = false;
      packAbortRef.current?.abort();
      Object.values(runningAbortMapRef.current).forEach((abortFn) => abortFn?.());
      runningAbortMapRef.current = {};
    };
  }, []);

  // Close search dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Debounced search
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await searchParcels(trimmed, 8, controller.signal);
        setSearchResults(res.items);
        setDropdownOpen(true);
      } catch (err: any) {
        if (err?.name !== 'AbortError') setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const handleChooseParcel = async (pnu: string, displayLabel: string) => {
    packAbortRef.current?.abort();
    const controller = new AbortController();
    packAbortRef.current = controller;

    setDropdownOpen(false);
    setPackError(null);
    setPackResult(null);
    setStrategy(null);
    setPendingParcelLabel(displayLabel);
    setIsLoadingParcel(true);
    setViewStep('choose');
    window.scrollTo({ top: 0, behavior: 'smooth' });

    let nextRes: ParcelPackResponse | null = null;
    let nextErr: string | null = null;

    try {
      const res = await packParcel(
        pnu,
        { tilt_deg: 25, azimuth_deg: 180, boundary_setback_m: 1.5 },
        controller.signal
      );
      nextRes = res;
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        nextErr = '땅 정보를 불러오는 중 잠시 문제가 생겼어요. 다시 시도해 주세요.';
      }
    }

    if (packAbortRef.current !== controller) return;

    setIsLoadingParcel(false);

    if (nextErr) {
      setPackError(nextErr);
      setViewStep('welcome');
      return;
    }
    if (nextRes) {
      if (nextRes.feasible) {
        setPackResult(nextRes);
        if (nextRes.is_under_100kw_parcel) {
          setStrategy('strategy_a');
        }
      } else {
        setPackError(
          nextRes.infeasible_reason ||
            '아쉽지만 이 땅은 폭이 너무 좁아 태양광 패널을 놓을 수 없어요. 다른 주소를 찾아볼까요?'
        );
        setViewStep('welcome');
      }
    }
  };

  const handleConfirmStrategy = () => {
    const under100 = packResult?.is_under_100kw_parcel ?? false;
    if (!under100 && !strategy) return;
    setViewStep('summary');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const isUnder100 = packResult?.is_under_100kw_parcel ?? false;
  const selectedStrategyForChoose: 'strategy_a' | 'strategy_b' | null = isUnder100
    ? 'strategy_a'
    : strategy;
  const effectiveStrategy: 'strategy_a' | 'strategy_b' = isUnder100
    ? 'strategy_a'
    : strategy ?? 'strategy_a';
  const packingA = packResult?.packing_a ?? null;
  const packingB = packResult?.packing_b ?? null;
  const activePacking = effectiveStrategy === 'strategy_a' ? packingA : packingB;
  const simA = packResult?.simulation_a ? extractMetrics(packResult.simulation_a) : null;
  const simB = packResult?.simulation_b ? extractMetrics(packResult.simulation_b) : null;
  const activeMetrics = effectiveStrategy === 'strategy_a' ? simA : simB;

  const currentReportKey = packResult
    ? `${packResult.parcel.pnu}|${effectiveStrategy}|${tiltDeg}|${boundarySetbackM}`
    : '';
  const currentCachedReport = currentReportKey ? reportCache[currentReportKey] : undefined;

  const handleOpenReport = async (forceRerun = false, triggerPrint = false) => {
    if (!packResult || !packResult.feasible || !activePacking || !currentReportKey) return;

    const existing = reportCache[currentReportKey];
    if (
      !forceRerun &&
      existing &&
      (existing.running || existing.summary || existing.events.length > 0)
    ) {
      setViewStep('report');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      if (triggerPrint && !existing.running) {
        setTimeout(() => window.print(), 280);
      }
      return;
    }

    const runKey = currentReportKey;
    runningAbortMapRef.current[runKey]?.();

    setReportCache((prev) => ({
      ...prev,
      [runKey]: {
        events: [],
        summary: '',
        validationPassed: null,
        running: true,
      },
    }));
    setViewStep('report');
    window.scrollTo({ top: 0, behavior: 'smooth' });

    let finishedHandled = false;

    const finishRun = () => {
      if (finishedHandled) return;
      finishedHandled = true;
      delete runningAbortMapRef.current[runKey];
      setReportCache((prev) => {
        const cur = prev[runKey];
        if (!cur) return prev;
        return {
          ...prev,
          [runKey]: {
            ...cur,
            running: false,
            completedAt: cur.completedAt || new Date().toISOString(),
          },
        };
      });
    };

    const abort = await streamAgentWorkflow(
      {
        scenario: 'scenario_a',
        preset_id: packResult.nearest_weather.preset_id,
        tilt_deg: tiltDeg,
        azimuth_deg: 180,
        module_count: activePacking.module_count,
        module_watt: activePacking.module_watt,
        inverter_ac_kw: activePacking.inverter_ac_kw,
        capex_krw: activePacking.capex_krw,
        annual_opex_krw: activePacking.annual_opex_krw,
        parcel_address: packResult.parcel.full_address,
        jimok: packResult.parcel.jimok,
        parcel_area_sqm: packResult.parcel.area_sqm,
        idle_area_pct: activePacking.idle_area_pct,
        custom_lat: packResult.parcel.centroid_lat,
        custom_lon: packResult.parcel.centroid_lon,
        strategy_label: isUnder100
          ? '소형 필지 최적 구성'
          : effectiveStrategy === 'strategy_a'
          ? '소규모 효율형 (100kW 이하 우대)'
          : '최대 수익형 (필지 전체 활용)',
      },
      (event) => {
        setReportCache((prev) => {
          const cur = prev[runKey] ?? {
            events: [],
            summary: '',
            validationPassed: null,
            running: true,
          };
          const nextSummary =
            event.event_type === 'message' && event.payload.text
              ? cur.summary
                ? `${cur.summary}\n\n${event.payload.text}`
                : event.payload.text
              : cur.summary;
          const nextVal =
            event.event_type === 'validation'
              ? event.payload.status === 'PASSED' || Boolean(event.payload.validation_passed)
              : cur.validationPassed;
          return {
            ...prev,
            [runKey]: {
              ...cur,
              events: [...cur.events, event],
              summary: nextSummary,
              validationPassed: nextVal,
            },
          };
        });
        if (event.event_type === 'done' || event.event_type === 'complete') {
          finishRun();
        }
      },
      () => finishRun(),
      () => finishRun()
    );
    runningAbortMapRef.current[runKey] = abort;
  };

  const handleStopReport = (targetKey = currentReportKey) => {
    if (!targetKey) return;
    runningAbortMapRef.current[targetKey]?.();
    delete runningAbortMapRef.current[targetKey];
    setReportCache((prev) => {
      if (!(targetKey in prev)) return prev;
      const next = { ...prev };
      delete next[targetKey];
      return next;
    });
    setViewStep('detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleReset = () => {
    packAbortRef.current?.abort();
    packAbortRef.current = null;
    setIsLoadingParcel(false);
    setPendingParcelLabel('');
    Object.values(runningAbortMapRef.current).forEach((abortFn) => abortFn?.());
    runningAbortMapRef.current = {};
    setReportCache({});
    setViewStep('welcome');
    setSearchQuery('');
    setPackResult(null);
    setPackError(null);
    setStrategy(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const isCurtailmentTarget = Boolean(activePacking?.includes_curtailment_equipment);
  const headlinePayback = activeMetrics
    ? isCurtailmentTarget
      ? activeMetrics.payback5
      : activeMetrics.payback0
    : 0;
  const headlineCumProfit = activeMetrics
    ? isCurtailmentTarget
      ? activeMetrics.cumNetProfit5
      : activeMetrics.cumNetProfit0
    : 0;
  const headlineNpv = activeMetrics
    ? isCurtailmentTarget
      ? activeMetrics.npv5
      : activeMetrics.npv0
    : 0;
  const headlineAnnualNet = activeMetrics
    ? isCurtailmentTarget
      ? activeMetrics.annualNetProfit5
      : activeMetrics.annualNetProfit0
    : 0;

  const isSplitActive = viewStep === 'choose' || viewStep === 'summary';
  const containerMaxWidth = isSplitActive || viewStep === 'report'
    ? 'max-w-5xl'
    : viewStep === 'detail'
    ? 'max-w-3xl'
    : 'max-w-2xl';
  const mainPadding = isSplitActive
    ? 'py-6 sm:py-8'
    : viewStep === 'detail' || viewStep === 'report'
    ? 'py-8 sm:py-10'
    : 'py-10 sm:py-16';

  const navSteps: Array<{ id: ChatStep; label: string; enabled: boolean; pulsing?: boolean }> = [
    { id: 'welcome', label: '주소', enabled: true },
    { id: 'choose', label: '배치', enabled: Boolean(packResult || isLoadingParcel) },
    { id: 'summary', label: '요약', enabled: Boolean(packResult && (isUnder100 || strategy)) },
    { id: 'detail', label: '상세', enabled: Boolean(packResult && (isUnder100 || strategy)) },
    {
      id: 'report',
      label: '리포트',
      enabled: Boolean(currentCachedReport),
      pulsing: Boolean(currentCachedReport?.running),
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#111827] font-sans">
      {/* Ultra-Clean Minimal Header (Hidden on Print) */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-100 print:hidden">
        <div
          className={`${containerMaxWidth} transition-[max-width] duration-300 mx-auto px-5 h-14 flex items-center justify-between gap-3`}
        >
          <button
            type="button"
            onClick={handleReset}
            className="flex items-center gap-2 text-left shrink-0"
          >
            <Sun className="h-4 w-4 text-[#D97706]" />
            <span className="text-[15px] font-bold tracking-tight text-[#111827]">
              제주<span className="text-[#D97706]">해봄</span>
            </span>
          </button>

          {viewStep !== 'welcome' && (
            <nav
              aria-label="진행 단계"
              className="inline-flex items-center gap-0.5 rounded-full bg-slate-100/90 border border-slate-200/80 p-0.5 sm:p-1 max-w-full overflow-x-auto"
            >
              {navSteps.map((s) => {
                const isActive = viewStep === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={!s.enabled || isActive}
                    aria-current={isActive ? 'step' : undefined}
                    onClick={() => {
                      if (s.id === 'welcome' && isLoadingParcel) {
                        packAbortRef.current?.abort();
                        packAbortRef.current = null;
                        setIsLoadingParcel(false);
                      }
                      setViewStep(s.id);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs whitespace-nowrap transition-colors ${
                      isActive
                        ? 'bg-white text-[#111827] font-semibold shadow-sm'
                        : s.enabled
                        ? 'text-slate-600 hover:text-[#111827] hover:bg-white/60 font-medium cursor-pointer'
                        : 'text-slate-300 font-medium cursor-default'
                    }`}
                  >
                    <span>{s.label}</span>
                    {s.pulsing && (
                      <span className="h-1.5 w-1.5 rounded-full bg-[#D97706] animate-pulse" />
                    )}
                  </button>
                );
              })}
            </nav>
          )}
        </div>
        {isLoadingParcel && (
          <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-amber-100 overflow-hidden">
            <motion.div
              initial={{ x: '-45%' }}
              animate={{ x: '220%' }}
              transition={{ duration: 0.95, repeat: Infinity, ease: 'easeInOut' }}
              className="h-full w-1/3 bg-[#D97706] rounded-full"
            />
          </div>
        )}
      </header>

      {/* Main Conversational Stage */}
      <main
        className={`flex-1 w-full ${containerMaxWidth} mx-auto px-5 ${mainPadding} transition-[max-width] duration-300 print:max-w-none print:px-0 print:py-0`}
      >
        <AnimatePresence mode="wait" custom={dirRef.current} initial={false}>
          {/* ================================================================= */}
          {/* VIEW 1: 따뜻한 인사 & 주소 검색                                    */}
          {/* ================================================================= */}
          {viewStep === 'welcome' && (
            <motion.section
              key="chat-welcome"
              custom={dirRef.current}
              variants={stepMotion}
              initial="enter"
              animate="center"
              exit="exit"
              transition={SPRING_SMOOTH}
              className="space-y-10 pt-4 sm:pt-10"
            >
              <div className="space-y-4">
                <p className="text-xs font-semibold text-[#D97706]">제주 태양광 투자 도우미</p>
                <h1 className="text-[28px] sm:text-[36px] font-bold tracking-tight text-[#111827] leading-[1.3]">
                  어떤 땅에 태양광을 놓아볼지
                  <br />
                  함께 알아봐 드릴게요.
                </h1>
                <p className="text-[15px] text-slate-500 leading-relaxed">
                  설치하고 싶은 제주 땅의 주소를 알려주시면, 실제 지적도를 바탕으로 배치와 예상 수익을
                  쉽고 간단하게 정리해 드립니다.
                </p>
              </div>

              {/* Clean Single Search Box */}
              <div className="space-y-4">
                <div className="relative" ref={searchBoxRef}>
                  <div className="relative flex items-center">
                    <Search className="h-5 w-5 text-slate-400 absolute left-4 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onFocus={() => {
                        if (searchResults.length > 0) setDropdownOpen(true);
                      }}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="예: 교래리 443, 행원리 905, 성산읍 수산리…"
                      className="w-full rounded-2xl bg-[#F6F7F9] focus:bg-white border-2 border-transparent focus:border-[#111827] focus:outline-none pl-12 pr-11 py-4 text-[15px] font-medium text-[#111827] placeholder:text-slate-400 transition-colors"
                    />
                    {searching ? (
                      <span className="h-4 w-4 border-2 border-slate-400 border-t-transparent rounded-full animate-spin absolute right-4" />
                    ) : (
                      searchQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setSearchResults([]);
                            setDropdownOpen(false);
                          }}
                          className="absolute right-3.5 p-1 rounded-full text-slate-400 hover:text-slate-700"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )
                    )}
                  </div>

                  {/* Autocomplete Dropdown */}
                  <AnimatePresence>
                    {dropdownOpen && searchQuery.trim() && (
                      <motion.div
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.15, ease: EASE_FLUID }}
                        className="absolute left-0 right-0 mt-2 rounded-2xl bg-white border border-slate-200 shadow-xl z-40 max-h-68 overflow-y-auto divide-y divide-slate-100"
                      >
                        {searchResults.length === 0 && !searching ? (
                          <div className="p-4 text-xs text-slate-500 text-center">
                            일치하는 제주 주소를 찾지 못했어요.
                          </div>
                        ) : (
                          searchResults.map((item) => (
                            <button
                              key={item.pnu}
                              type="button"
                              onClick={() => handleChooseParcel(item.pnu, item.full_address)}
                              className="w-full text-left px-4 py-3.5 hover:bg-slate-50 flex items-center justify-between gap-3 transition-colors"
                            >
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-[#111827] truncate">
                                  {item.full_address}
                                </div>
                                <div className="text-xs text-slate-400 mt-0.5">
                                  지목 {item.jimok || '-'}
                                </div>
                              </div>
                              <div className="text-right shrink-0 tabular-nums">
                                <div className="text-xs font-semibold text-[#111827]">
                                  {item.area_sqm.toLocaleString()}㎡
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  약 {sqmToPyeong(item.area_sqm).toLocaleString()}평
                                </div>
                              </div>
                            </button>
                          ))
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Gentle Quick Examples */}
                {featured.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-xs text-slate-400 mr-1">바로 체험해보기</span>
                    {featured.map((item) => (
                      <motion.button
                        key={item.pnu}
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        transition={SPRING_SNAPPY}
                        onClick={() => handleChooseParcel(item.pnu, item.label)}
                        className="rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 px-3.5 py-1.5 text-xs font-medium text-slate-700 transition-colors"
                      >
                        {item.label}
                      </motion.button>
                    ))}
                  </div>
                )}
              </div>

                {/* Polite Infeasible Notice */}
              {packError && !isLoadingParcel && (
                <div className="flex items-start gap-2.5 rounded-2xl bg-amber-50/70 border border-amber-200/80 px-4 py-3.5 text-xs text-amber-950 leading-relaxed">
                  <AlertTriangle className="h-4 w-4 text-[#D97706] shrink-0 mt-0.5" />
                  <span>{packError}</span>
                </div>
              )}
            </motion.section>
          )}

          {/* ================================================================= */}
          {/* VIEW 2: 지적도 이미지 + 가성비 vs 꽉 채우기 선택 + 이유 설명       */}
          {/* ================================================================= */}
          {viewStep === 'choose' && (isLoadingParcel || (packResult && packingA && packingB)) && (
            <motion.section
              key="chat-choose"
              custom={dirRef.current}
              variants={stepMotion}
              initial="enter"
              animate="center"
              exit="exit"
              transition={SPRING_SMOOTH}
            >
              {isLoadingParcel || !packResult || !packingA || !packingB ? (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
                  {/* Left Skeleton: Drafting Blueprint Frame with Subtle Vertical Scan Beam */}
                  <div className="lg:col-span-7">
                    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                      <div
                        className="relative h-[320px] sm:h-[400px] lg:h-[490px] bg-[#F8FAFC] overflow-hidden flex items-center justify-center"
                        style={{
                          backgroundImage:
                            'linear-gradient(to right, rgba(148,163,184,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.12) 1px, transparent 1px)',
                          backgroundSize: '24px 24px',
                        }}
                      >
                        {/* Smooth Amber Cadastral Scan Sweep */}
                        <motion.div
                          aria-hidden="true"
                          initial={{ y: '-20%' }}
                          animate={{ y: '520px' }}
                          transition={{ duration: 1.9, repeat: Infinity, ease: 'easeInOut' }}
                          className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-transparent via-amber-500/10 to-transparent border-b border-amber-500/35"
                        />

                        <div className="relative z-10 mx-4 rounded-2xl border border-slate-200/90 bg-white/95 backdrop-blur-sm shadow-sm px-5 py-4 text-center space-y-2 max-w-xs">
                          <div className="mx-auto h-5 w-5 border-2 border-[#D97706] border-t-transparent rounded-full animate-spin" />
                          <div className="text-sm font-bold text-[#111827] truncate">
                            {pendingParcelLabel || '선택한 필지'}
                          </div>
                          <p className="text-xs text-slate-500">
                            지적도 경계 조회 · 모듈 자동 배치 중
                          </p>
                        </div>
                      </div>

                      <div className="px-4 py-2.5 bg-[#FAFAFA] border-t border-slate-200/70 flex items-center justify-between gap-2 text-xs text-slate-600">
                        <span className="font-medium text-[#111827] truncate">
                          {pendingParcelLabel || '필지 정보 불러오는 중'}
                        </span>
                        <span className="h-3.5 w-24 rounded-full bg-slate-200 animate-pulse shrink-0" />
                      </div>
                    </div>
                  </div>

                  {/* Right Skeleton: Strategy Cards Placeholder (Zero Layout Shift) */}
                  <div className="lg:col-span-5 flex flex-col justify-between gap-5">
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <p className="text-xs font-semibold text-slate-400">STEP 1 · 배치 방식 선택</p>
                        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#111827] leading-snug">
                          이 땅에 패널을
                          <br />
                          어떻게 채워볼까요?
                        </h1>
                      </div>

                      <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
                          {[0, 1].map((idx) => (
                            <div
                              key={idx}
                              className="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-2.5 animate-pulse"
                            >
                              <div className="h-4 w-24 rounded bg-slate-200" />
                              <div className="h-3.5 w-44 rounded bg-slate-100" />
                            </div>
                          ))}
                        </div>

                        <div className="rounded-2xl bg-[#F6F7F9] px-4 py-4 space-y-2 animate-pulse">
                          <div className="h-3.5 w-3/4 rounded bg-slate-200/80" />
                          <div className="h-3 w-full rounded bg-slate-200/60" />
                          <div className="h-3 w-2/3 rounded bg-slate-200/60" />
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          packAbortRef.current?.abort();
                          packAbortRef.current = null;
                          setIsLoadingParcel(false);
                          setViewStep('welcome');
                        }}
                        className="rounded-2xl border border-slate-200 px-4 py-3.5 text-sm font-medium text-slate-600 hover:bg-slate-50 transition-colors"
                      >
                        이전
                      </button>
                      <button
                        type="button"
                        disabled
                        className="flex-1 rounded-2xl py-3.5 px-5 text-[15px] font-semibold flex items-center justify-center gap-2 bg-slate-200 text-slate-500 cursor-not-allowed"
                      >
                        <span className="h-4 w-4 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" />
                        <span>배치안을 계산하고 있어요…</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
                  {/* Left: Clean Cadastral Parcel -> Animates Panels Once Strategy Is Clicked */}
                  <div className="lg:col-span-7">
                    <FramedParcelSnapshot
                      key={`choose-map-${packResult.parcel.pnu}`}
                      packResult={packResult}
                      mode={selectedStrategyForChoose ? 'blueprint' : 'cadastral'}
                      selectedStrategy={selectedStrategyForChoose ?? 'strategy_a'}
                      heightClassName="h-[320px] sm:h-[400px] lg:h-[490px]"
                    />
                  </div>

                  {/* Right: Question, 2 Choices, Plain Explanation, CTA */}
                  <div className="lg:col-span-5 flex flex-col justify-between gap-5">
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <p className="text-xs font-semibold text-slate-400">STEP 1 · 배치 방식 선택</p>
                        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#111827] leading-snug">
                          이 땅에 패널을
                          <br />
                          어떻게 채워볼까요?
                        </h1>
                      </div>

                      {/* 특수 설치 제한 지목만 선제 경고 (일반 농지/임야 안내는 Step 5 리포트에 위임) */}
                      {(() => {
                        const jm = (packResult.parcel.jimok || '').trim();
                        const restricted = ['도로', '하천', '구거', '유지', '제방', '묘지', '공원', '철도', '사적지'];
                        const isRestricted = restricted.some((k) => jm.includes(k));
                        if (!isRestricted) return null;
                        return (
                          <div className="rounded-xl border border-red-200 bg-red-50/80 px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-red-800 leading-snug">
                            <AlertTriangle className="h-3.5 w-3.5 text-red-600 shrink-0 mt-0.5" />
                            <span>
                              <strong>지목 &lsquo;{jm}&rsquo; 주의:</strong> 공공·특수 용지 성격으로 일반 태양광 설치 제한 가능성이 매우 높은 지목입니다.
                            </span>
                          </div>
                        );
                      })()}

                      {isUnder100 ? (
                        <div className="rounded-2xl bg-[#F8FAFC] border border-slate-200 p-4 space-y-1.5">
                          <div className="text-sm font-bold text-[#111827]">
                            100kW 이하 소규모 우대 구간으로 깔끔하게 설치할 수 있어요
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            최대 배치 규모가 {packingB.dc_capacity_kw}kW({packingB.module_count}장)로
                            100kW 이하 우대 가중치(1.2) 구간 안에 들어가며, 2027.01 시행 LTE 원격제어(20kW 이상·약 200만 원)가 초기 투자비에 현실 반영되었습니다.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
                            {(
                              [
                                {
                                  id: 'strategy_a' as const,
                                  title: '소규모 효율형',
                                  sub: `100kW 이하 우대 · ${packingA.module_count}장 (${packingA.dc_capacity_kw}kW)`,
                                },
                                {
                                  id: 'strategy_b' as const,
                                  title: '최대 수익형',
                                  sub: `필지 전체 활용 · ${packingB.module_count}장 (${packingB.dc_capacity_kw}kW)`,
                                },
                              ] as const
                            ).map((opt) => {
                              const active = strategy === opt.id;
                              return (
                                <motion.button
                                  key={opt.id}
                                  type="button"
                                  whileTap={{ scale: 0.98 }}
                                  transition={SPRING_SNAPPY}
                                  onClick={() => setStrategy(opt.id)}
                                  className={`relative text-left rounded-2xl p-4 border transition-colors ${
                                    active
                                      ? 'border-[#111827] bg-[#111827] text-white shadow-sm'
                                      : 'border-slate-200 bg-white hover:border-slate-300 text-[#111827]'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[15px] font-bold">{opt.title}</span>
                                    {active && (
                                      <Check className="h-4 w-4 text-amber-400 shrink-0" />
                                    )}
                                  </div>
                                  <div
                                    className={`mt-1 text-xs tabular-nums ${
                                      active ? 'text-slate-300' : 'text-slate-500'
                                    }`}
                                  >
                                    {opt.sub}
                                  </div>
                                </motion.button>
                              );
                            })}
                          </div>

                          <AnimatePresence mode="wait">
                            <motion.div
                              key={strategy ?? 'none'}
                              initial={{ opacity: 0, y: 4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.16 }}
                              className="rounded-2xl bg-[#F6F7F9] px-4 py-3.5 text-[13px] text-slate-700 leading-relaxed"
                            >
                              {strategy === null ? (
                                <span className="text-slate-500">
                                  위 두 가지 중 하나를 눌러보시면 왼쪽 땅 위에 태양광 패널이 바로
                                  배치돼요.
                                </span>
                              ) : strategy === 'strategy_a' ? (
                                <>
                                  <strong className="text-[#111827]">
                                    소규모 효율형을 고르셨어요.
                                  </strong>{' '}
                                  100kW 이하 소규모 우대 구간({packingA.dc_capacity_kw}kW)을 유지해 100kW 초과 시 발생하는 수전설비·안전관리 초기 증분과 자부담을 줄이고, 전체 부지의{' '}
                                  <strong className="text-[#111827] tabular-nums">
                                    {packingA.occupied_area_pct}% (약 {sqmToPyeong(packingA.occupied_area_sqm)}평)
                                  </strong>
                                  만 설치 면적으로 사용해 나머지 구역을 넉넉히 비워 둘 수 있어요.
                                </>
                              ) : (
                                <>
                                  <strong className="text-[#111827]">
                                    최대 수익형을 고르셨어요.
                                  </strong>{' '}
                                  100kW를 넘으면 수전설비·안전관리 증분과 2027년 계약시장 입찰·출력제어 리스크가 커지지만,
                                  땅 모양에 맞춰{' '}
                                  <strong className="text-[#111827] tabular-nums">
                                    {packingB.module_count}장
                                  </strong>
                                  을 빈틈없이 채워 20년 동안 벌 수 있는 총 수익 규모를 가장 크게 키울
                                  수 있어요.
                                </>
                              )}
                            </motion.div>
                          </AnimatePresence>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setViewStep('welcome')}
                        className="rounded-2xl border border-slate-200 px-4 py-3.5 text-sm font-medium text-slate-600 hover:bg-slate-50 transition-colors"
                      >
                        이전
                      </button>
                      <motion.button
                        type="button"
                        disabled={!selectedStrategyForChoose}
                        whileTap={selectedStrategyForChoose ? { scale: 0.98 } : undefined}
                        transition={SPRING_SNAPPY}
                        onClick={handleConfirmStrategy}
                        className={`flex-1 rounded-2xl py-3.5 px-5 text-[15px] font-semibold flex items-center justify-center gap-2 transition-colors ${
                          selectedStrategyForChoose
                            ? 'bg-[#E27D34] hover:bg-[#CF6D26] text-white shadow-sm shadow-orange-500/10'
                            : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                        }`}
                      >
                        <span>
                          {selectedStrategyForChoose
                            ? '이 배치로 예상 수익 보기'
                            : '배치 방식을 먼저 선택해 주세요'}
                        </span>
                        {selectedStrategyForChoose && <ArrowRight className="h-4 w-4" />}
                      </motion.button>
                    </div>
                  </div>
                </div>
              )}
            </motion.section>
          )}

          {/* ================================================================= */}
          {/* VIEW 3: 패널 배치 가도면 + 딱 3가지 핵심 숫자                     */}
          {/* ================================================================= */}
          {viewStep === 'summary' && packResult && activePacking && activeMetrics && (
            <motion.section
              key="chat-summary"
              custom={dirRef.current}
              variants={stepMotion}
              initial="enter"
              animate="center"
              exit="exit"
              transition={SPRING_SMOOTH}
            >
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
                {/* Left: CAD Blueprint Drawing Sheet */}
                <div className="lg:col-span-7">
                  <FramedParcelSnapshot
                    key={`summary-blueprint-${packResult.parcel.pnu}`}
                    packResult={packResult}
                    mode="blueprint"
                    selectedStrategy={effectiveStrategy}
                    heightClassName="h-[380px] sm:h-[460px] lg:h-[520px]"
                    showTitleBlock={true}
                    defaultSurfaceStyle="drafting"
                  />
                </div>

                {/* Right: Strategy Heading, 3 Key Numbers, Actions */}
                <div className="lg:col-span-5 flex flex-col justify-between gap-5">
                  <div className="space-y-5">
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold text-[#D97706]">
                        {isUnder100
                          ? '소형 필지 최적 구성'
                          : effectiveStrategy === 'strategy_a'
                          ? '소규모 효율형 배치안'
                          : '최대 수익형 배치안'}
                      </p>
                      <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#111827] leading-snug">
                        패널을 이렇게 놓으면
                        <br />
                        대략 이런 수익이 나와요.
                      </h1>
                    </div>

                    {/* Clean 4-number vertical breakdown */}
                    <div className="divide-y divide-slate-200 border-y border-slate-200">
                      <div className="py-3 flex items-baseline justify-between gap-3">
                        <span className="text-xs text-slate-500">초기 투자금</span>
                        <span className="text-xl font-bold text-[#111827]">
                          <SmoothTicker value={activeMetrics.capex} format={formatKrwKorean} />
                        </span>
                      </div>

                      <div className="py-3 space-y-0.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-xs text-slate-500">연간 순수익</span>
                          <span className="text-xl font-bold text-[#111827]">
                            <SmoothTicker value={headlineAnnualNet} format={formatKrwKorean} />
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 text-right tabular-nums">
                          월 평균 약 {formatKrwKorean(Math.round(headlineAnnualNet / 12))}
                        </div>
                      </div>

                      <div className="py-3 flex items-baseline justify-between gap-3">
                        <span className="text-xs text-slate-500">손익분기</span>
                        <span className="text-xl font-bold text-[#111827]">
                          약{' '}
                          <SmoothTicker
                            value={headlinePayback}
                            format={(n) => `${n.toFixed(1)}년`}
                          />
                        </span>
                      </div>

                      <div className="py-3 flex items-baseline justify-between gap-3">
                        <div
                          className="relative inline-flex items-center gap-1 group"
                          onMouseLeave={() => setShowProfitTooltip(false)}
                        >
                          <span className="text-xs text-slate-500">20년 순이익</span>
                          <button
                            type="button"
                            aria-label="20년 순이익 산출 기준"
                            aria-expanded={showProfitTooltip}
                            onClick={() => setShowProfitTooltip((prev) => !prev)}
                            onBlur={() => setShowProfitTooltip(false)}
                            className="inline-flex items-center justify-center rounded-full p-0.5 text-slate-400 hover:text-slate-600 focus:outline-none focus:text-slate-600 transition-colors"
                          >
                            <Info className="h-3.5 w-3.5" />
                          </button>
                          <div
                            role="tooltip"
                            className={`absolute left-0 bottom-full mb-2 w-64 rounded-xl bg-[#111827] text-white p-3 text-[11px] leading-relaxed shadow-lg z-30 tabular-nums transition-opacity duration-150 ${
                              showProfitTooltip
                                ? 'opacity-100 pointer-events-auto'
                                : 'opacity-0 pointer-events-none group-hover:opacity-100 group-focus-within:opacity-100'
                            }`}
                          >
                            <div className="font-medium text-white">
                              상업운전 개시 후 20년간 누적 순이익
                            </div>
                            <div className="text-slate-300 mt-1">
                              초기 투자금·운영비 차감 · 현재가치 NPV {formatKrwKorean(headlineNpv)} (연 5% 할인)
                            </div>
                            <div className="text-slate-400 mt-0.5">
                              토지비·세금·인버터 교체비 제외
                            </div>
                          </div>
                        </div>
                        <span className="text-xl font-bold text-[#D97706]">
                          <SmoothTicker value={headlineCumProfit} format={formatKrwKorean} />
                        </span>
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      위 수치는 기상·설비 기준 시뮬레이션 예상치이며, 실제 시공·운영 조건에 따라 달라질 수 있습니다.
                    </p>
                  </div>

                  <div className="space-y-2.5 pt-1">
                    {!isUnder100 && (
                      <button
                        type="button"
                        onClick={() =>
                          setStrategy((prev) =>
                            prev === 'strategy_a' ? 'strategy_b' : 'strategy_a'
                          )
                        }
                        className="w-full rounded-2xl border border-slate-200 hover:bg-slate-50 px-4 py-3 text-sm font-medium text-slate-700 transition-colors"
                      >
                        {effectiveStrategy === 'strategy_a'
                          ? '최대 수익형으로 바꿔보기'
                          : '소규모 효율형으로 바꿔보기'}
                      </button>
                    )}

                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.98 }}
                      transition={SPRING_SNAPPY}
                      onClick={() => {
                        setViewStep('detail');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="w-full rounded-2xl bg-[#E27D34] hover:bg-[#CF6D26] text-white shadow-sm shadow-orange-500/10 py-3.5 px-5 text-[15px] font-semibold flex items-center justify-center gap-2 transition-colors"
                    >
                      <span>상세 내역 및 분석 보기</span>
                      <ArrowRight className="h-4 w-4" />
                    </motion.button>
                  </div>
                </div>
              </div>
            </motion.section>
          )}

          {/* ================================================================= */}
          {/* VIEW 4: 상세 내역 페이지 (원할 때만 진입)                          */}
          {/* ================================================================= */}
          {viewStep === 'detail' && packResult && activePacking && activeMetrics && (
            <motion.section
              key="chat-detail"
              custom={dirRef.current}
              variants={stepMotion}
              initial="enter"
              animate="center"
              exit="exit"
              transition={SPRING_SMOOTH}
              className="space-y-8"
            >
              <div className="space-y-1">
                <h1 className="text-2xl font-bold text-[#111827]">상세 내역 및 비교 분석</h1>
                <p className="text-sm text-slate-500">
                  {packResult.parcel.full_address} · {packResult.parcel.area_sqm.toLocaleString()}㎡ · 기상 기준:{' '}
                  {packResult.nearest_weather.preset_name}
                </p>
              </div>

              {/* 1. 소규모 효율형 vs 최대 수익형 1:1 상세 비교 */}
              {!isUnder100 && packingA && packingB && simA && simB && (
                <div className="rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-5 py-3.5 bg-[#FAFAFA] border-b border-slate-200 text-xs font-bold text-[#111827]">
                    소규모 효율형 vs 최대 수익형 비교
                  </div>
                  <div className="divide-y divide-slate-100 text-xs px-5">
                    <div className="grid grid-cols-3 py-3 text-slate-400">
                      <span>비교 항목</span>
                      <span className="text-right font-semibold text-[#111827]">소규모 효율형</span>
                      <span className="text-right font-semibold text-[#111827]">최대 수익형</span>
                    </div>
                    {[
                      ['설치 규모', `${packingA.module_count}장 (${packingA.dc_capacity_kw}kW)`, `${packingB.module_count}장 (${packingB.dc_capacity_kw}kW)`],
                      ['초기 투자금', formatKrwKorean(simA.capex), formatKrwKorean(simB.capex)],
                      ['연간 순수익 (0% 제어)', formatKrwKorean(simA.annualNetProfit0), formatKrwKorean(simB.annualNetProfit0)],
                      ['연간 순수익 (5% / 10% 제어)', `${formatKrwKorean(simA.annualNetProfit5)} / ${formatKrwKorean(simA.annualNetProfit10)}`, `${formatKrwKorean(simB.annualNetProfit5)} / ${formatKrwKorean(simB.annualNetProfit10)}`],
                      ['20년 순이익', formatKrwKorean(simA.cumNetProfit0), `${formatKrwKorean(simB.cumNetProfit5)} (5% 제어)`],
                      ['20년 순현재가치 (NPV 5%)', formatKrwKorean(simA.npv0), `${formatKrwKorean(simB.npv5)} (5% 제어)`],
                      ['손익분기 / IRR', `${simA.payback0}년 · ${simA.irr0}%`, `${simB.payback5}년 · ${simB.irr5}%`],
                      ['부지 점유율', `${packingA.occupied_area_pct}% (${sqmToPyeong(packingA.occupied_area_sqm)}평)`, `${packingB.occupied_area_pct}% (${sqmToPyeong(packingB.occupied_area_sqm)}평)`],
                    ].map(([label, a, b]) => (
                      <div key={label} className="grid grid-cols-3 py-3 tabular-nums">
                        <span className="text-slate-500">{label}</span>
                        <span className="text-right font-medium text-[#111827]">{a}</span>
                        <span className="text-right font-medium text-[#111827]">{b}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 2. 내 땅 투자 전 필수 검토 (5단계 전용 페이지 연결 + 조건별 결과 보관) */}
              <div className="space-y-2">
                {currentCachedReport?.running ? (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="text-xs font-bold text-amber-950 flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-[#D97706] animate-ping" />
                        <span>투자 검토 리포트를 작성하고 있어요</span>
                      </div>
                      <p className="text-[11px] text-amber-800">
                        실시간 진행 화면에서 각 단계별 완료 상태를 확인하실 수 있습니다.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenReport(false)}
                      className="rounded-xl bg-[#E27D34] hover:bg-[#CF6D26] text-white px-4 py-2.5 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <span>진행 화면 보기</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : currentCachedReport &&
                  (currentCachedReport.summary || currentCachedReport.events.length > 0) ? (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        <span>
                          투자 검토 완료 · 수치 검증{' '}
                          {currentCachedReport.validationPassed ? '통과' : '완료'}
                        </span>
                      </div>
                      <p className="text-[11px] text-emerald-800">
                        현재 조건의 리포트가 보관되어 있어 재실행 없이 바로 다시 보실 수 있어요.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleOpenReport(false)}
                        className="rounded-xl bg-[#E27D34] hover:bg-[#CF6D26] text-white px-4 py-2.5 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                      >
                        <span>검토 리포트 다시 보기</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenReport(false, true)}
                        className="rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 px-3 py-2.5 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        <span>PDF 저장</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenReport(true)}
                        className="rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 px-3 py-2.5 text-xs font-medium transition-colors"
                      >
                        새로 분석
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleOpenReport(false)}
                    className="w-full rounded-2xl bg-[#E27D34] hover:bg-[#CF6D26] text-white shadow-sm shadow-orange-500/10 py-4 px-5 flex flex-col items-center justify-center gap-1 transition-colors"
                  >
                    <span className="text-sm font-semibold flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-white/95" />
                      <span>내 땅 투자 전 필수 검토</span>
                    </span>
                    <span className="text-[11px] text-orange-50/90 font-normal">
                      발전량 · 수익성 · 제주 인허가 체크리스트를 정리해요
                    </span>
                  </button>
                )}
              </div>
            </motion.section>
          )}

          {/* ================================================================= */}
          {/* VIEW 5: 전용 AI 심층 검토 리포트 페이지 + PDF 저장 / 인쇄          */}
          {/* ================================================================= */}
          {viewStep === 'report' && packResult && activePacking && (
            <motion.section
              key="chat-report"
              custom={dirRef.current}
              variants={stepMotion}
              initial="enter"
              animate="center"
              exit="exit"
              transition={SPRING_SMOOTH}
            >
              <ReportPageView
                pnu={packResult.parcel.pnu}
                siteName={packResult.parcel.full_address}
                jimok={packResult.parcel.jimok}
                areaSqm={packResult.parcel.area_sqm}
                nearestWeatherLabel={`${packResult.nearest_weather.preset_name} (${packResult.nearest_weather.distance_km}km)`}
                strategyTitle={
                  isUnder100
                    ? `소형 필지 최적 구성 · ${activePacking.module_count}장 (${activePacking.dc_capacity_kw}kW)`
                    : `${effectiveStrategy === 'strategy_a' ? '소규모 효율형' : '최대 수익형'} · ${activePacking.module_count}장 (${activePacking.dc_capacity_kw}kW)`
                }
                packing={activePacking}
                simulation={(effectiveStrategy === 'strategy_a' ? packResult.simulation_a : packResult.simulation_b) ?? undefined}
                tiltDeg={tiltDeg}
                boundarySetbackM={boundarySetbackM}
                rowPitchM={packResult.row_pitch_m}
                agentRunning={Boolean(currentCachedReport?.running)}
                agentEvents={currentCachedReport?.events ?? []}
                agentSummary={currentCachedReport?.summary ?? ''}
                validationPassed={currentCachedReport?.validationPassed ?? null}
                completedAt={currentCachedReport?.completedAt}
                onBackToDetail={() => {
                  setViewStep('detail');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                onBackToSummary={() => {
                  setViewStep('summary');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                onStop={() => handleStopReport(currentReportKey)}
                onRetry={() => handleOpenReport(true)}
                onOpenValidationModal={() => setActiveReport('validation')}
              />
            </motion.section>
          )}
        </AnimatePresence>
      </main>

      {/* Expert Report Overlay */}
      <AnimatePresence>
        {activeReport && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-[1150] bg-[#F8FAFC] overflow-y-auto print:hidden"
          >
            <div className="max-w-5xl mx-auto px-5 sm:px-6 py-8">
              <ValidationReportView onBack={() => setActiveReport(null)} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
