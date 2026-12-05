import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  MapPin,
  ArrowRight,
  ArrowLeft,
  Check,
  Sparkles,
  SlidersHorizontal,
  ChevronDown,
  ShieldAlert,
  BarChart3,
  AlertTriangle,
  RefreshCw,
  CloudSun,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { JejuAerialMap } from './map/JejuAerialMap';
import { ScenarioADrawer } from './ScenarioADrawer';
import { ActivePage } from './Header';
import { formatKrwKorean, sqmToPyeong } from '../data/jejuConfig';
import {
  FeaturedParcelItem,
  ParcelPackResponse,
  ParcelSearchItem,
  PhysicalSimulationResponse,
  SSEAgentEvent,
} from '../types/api';
import { searchParcels, streamAgentWorkflow } from '../api/client';
import {
  AnimatedNumber,
  EASE_FLUID,
  SPRING_SMOOTH,
  SPRING_SNAPPY,
} from '../lib/motion';

export type WizardStep = 1 | 2 | 3;

interface OnboardingWizardProps {
  step: WizardStep;
  onStepChange: (step: WizardStep) => void;
  featuredParcels: FeaturedParcelItem[];
  selectedPnu: string;
  packResult: ParcelPackResponse | null;
  packLoading: boolean;
  packError: string | null;
  onSelectParcel: (pnu: string) => void;
  selectedStrategyId: 'strategy_a' | 'strategy_b';
  onSelectStrategyId: (id: 'strategy_a' | 'strategy_b') => void;
  tiltDeg: number;
  onTiltDegChange: (val: number) => void;
  azimuthDeg: number;
  onAzimuthDegChange: (val: number) => void;
  boundarySetbackM: number;
  onBoundarySetbackMChange: (val: number) => void;
  onRecalculatePacking: (tilt: number, azimuth: number, setback: number) => void;
  onNavigateReport: (page: ActivePage) => void;
}

const stepVariants = {
  enter: (direction: number) => ({
    opacity: 0,
    x: direction > 0 ? 28 : -28,
  }),
  center: {
    opacity: 1,
    x: 0,
  },
  exit: (direction: number) => ({
    opacity: 0,
    x: direction > 0 ? -24 : 24,
    transition: { duration: 0.16, ease: 'easeIn' as const },
  }),
};

const kpiGridVariants = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.06,
    },
  },
};

const kpiCardVariants = {
  hidden: { opacity: 0, y: 14 },
  visible: {
    opacity: 1,
    y: 0,
    transition: SPRING_SMOOTH,
  },
};

function extractMetrics(sim: PhysicalSimulationResponse) {
  const sc0 =
    sim.curtailment_scenarios.find((s) => s.curtailment_rate === 0.0) ??
    sim.curtailment_scenarios[0];
  const sc10 =
    sim.curtailment_scenarios.find((s) => s.curtailment_rate === 0.1) ??
    sim.curtailment_scenarios[sim.curtailment_scenarios.length - 1];

  const capex = sim.financials.capex_krw;
  const opex = sim.financials.annual_opex_krw;
  const annualNetProfit0 = sc0 ? sc0.annual_revenue_year1_krw - opex : 0;
  const annualNetProfit10 = sc10 ? sc10.annual_revenue_year1_krw - opex : 0;

  return {
    capex,
    opex,
    annualNetProfit0,
    annualNetProfit10,
    npv0: sc0?.npv_krw ?? 0,
    npv10: sc10?.npv_krw ?? 0,
    npvLoss10: sc10?.npv_loss_krw ?? 0,
    payback0: sc0?.payback_years ?? 0,
    payback10: sc10?.payback_years ?? 0,
    irr0: sc0?.irr_pct ?? null,
    irr10: sc10?.irr_pct ?? null,
    annualGenKwh: sim.annual_generation_kwh,
  };
}

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  step,
  onStepChange,
  featuredParcels,
  selectedPnu,
  packResult,
  packLoading,
  packError,
  onSelectParcel,
  selectedStrategyId,
  onSelectStrategyId,
  tiltDeg,
  onTiltDegChange,
  azimuthDeg,
  onAzimuthDegChange,
  boundarySetbackM,
  onBoundarySetbackMChange,
  onRecalculatePacking,
  onNavigateReport,
}) => {
  // Track directional slide (1 = forward, -1 = backward)
  const prevStepRef = useRef<WizardStep>(step);
  const directionRef = useRef<number>(1);
  if (step !== prevStepRef.current) {
    directionRef.current = step > prevStepRef.current ? 1 : -1;
    prevStepRef.current = step;
  }
  const direction = directionRef.current;

  // Address Search State (300ms debounced)
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<ParcelSearchItem[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [dropdownOpen, setDropdownOpen] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  // Advanced toggle (collapsed by default in Step 3)
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);

  // Scenario A AI Drawer state
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [agentRunning, setAgentRunning] = useState<boolean>(false);
  const [agentEvents, setAgentEvents] = useState<SSEAgentEvent[]>([]);
  const [agentSummary, setAgentSummary] = useState<string>('');
  const [validationPassed, setValidationPassed] = useState<boolean | null>(null);
  const abortStreamRef = useRef<(() => void) | null>(null);

  // Close search dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Debounced BigQuery GIS parcel search (300ms)
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearching(false);
      setSearchError(null);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        const res = await searchParcels(trimmed, 10, controller.signal);
        setSearchResults(res.items);
        setDropdownOpen(true);
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setSearchError('지번 검색 중 오류가 발생했습니다.');
        }
      } finally {
        setSearching(false);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const handleSelectSearchResult = (item: ParcelSearchItem) => {
    setSearchQuery(item.full_address);
    setDropdownOpen(false);
    onSelectParcel(item.pnu);
  };

  const handleOpenScenarioA = async () => {
    if (!packResult || !packResult.feasible) return;
    const activePacking =
      selectedStrategyId === 'strategy_a' ? packResult.packing_a : packResult.packing_b;
    if (!activePacking) return;

    setDrawerOpen(true);
    setAgentRunning(true);
    setAgentEvents([]);
    setAgentSummary('');
    setValidationPassed(null);

    if (abortStreamRef.current) {
      abortStreamRef.current();
    }

    const abort = await streamAgentWorkflow(
      {
        scenario: 'scenario_a',
        preset_id: packResult.nearest_weather.preset_id,
        tilt_deg: tiltDeg,
        azimuth_deg: azimuthDeg,
        module_count: activePacking.module_count,
        module_watt: activePacking.module_watt,
        inverter_ac_kw: activePacking.inverter_ac_kw,
        capex_krw: activePacking.capex_krw,
        annual_opex_krw: activePacking.annual_opex_krw,
      },
      (event) => {
        setAgentEvents((prev) => [...prev, event]);
        if (event.event_type === 'message' && event.payload.text) {
          setAgentSummary((prev) =>
            prev ? `${prev}\n\n${event.payload.text}` : event.payload.text
          );
        }
        if (event.event_type === 'validation') {
          setValidationPassed(Boolean(event.payload.validation_passed));
        }
      },
      (err) => {
        console.error('Scenario A stream error:', err);
        setAgentRunning(false);
      },
      () => {
        setAgentRunning(false);
      }
    );

    abortStreamRef.current = abort;
  };

  const progressPct = step === 1 ? 33.3 : step === 2 ? 66.6 : 100;
  const stepLabel =
    step === 1
      ? '1 / 3 · 내 땅 검색 및 선택'
      : step === 2
      ? '2 / 3 · 투자 전략 선택'
      : '3 / 3 · 예상 수익 결론';

  const packingA = packResult?.packing_a ?? null;
  const packingB = packResult?.packing_b ?? null;
  const simA = packResult?.simulation_a ?? null;
  const simB = packResult?.simulation_b ?? null;
  const metricsA = simA ? extractMetrics(simA) : null;
  const metricsB = simB ? extractMetrics(simB) : null;

  const isUnder90 = packResult?.is_under_90kw_parcel ?? false;
  const effectiveStrategyId = isUnder90 ? 'strategy_a' : selectedStrategyId;
  const activePacking = effectiveStrategyId === 'strategy_a' ? packingA : packingB;
  const activeMetrics = effectiveStrategyId === 'strategy_a' ? metricsA : metricsB;
  const activeStrategyTitle = isUnder90
    ? '소형 필지 최대 효율 배치 (90kW 미만)'
    : effectiveStrategyId === 'strategy_a'
    ? '전략 A · 90kW 미만 규제 회피 실속형'
    : '전략 B · 내 땅 비정형 최대 패킹';

  const canProceedStep1 = Boolean(packResult && packResult.feasible && !packLoading);

  return (
    <div className="space-y-8">
      {/* Sleek Spring Progress Bar */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-xs font-medium">
          <span className="text-[#D97706] font-semibold">{stepLabel}</span>
          <span className="text-slate-400">
            {step === 1 && '제주 88만 필지 실제 지번 검색 또는 추천 부지 선택'}
            {step === 2 && (packResult ? `${packResult.parcel.full_address}` : '규모 선택')}
            {step === 3 &&
              (packResult
                ? `${packResult.parcel.full_address} · 결정론적 수익 분석`
                : '수익 분석')}
          </span>
        </div>
        <div className="h-1.5 w-full rounded-full bg-slate-200/80 overflow-hidden">
          <motion.div
            initial={false}
            animate={{ width: `${progressPct}%` }}
            transition={SPRING_SMOOTH}
            className="h-full rounded-full bg-[#D97706]"
          />
        </div>
      </div>

      {/* Directional Step Slides */}
      <AnimatePresence mode="wait" custom={direction} initial={false}>
        {/* ===================================================================== */}
        {/* STEP 1: 내 땅 검색 및 선택                                            */}
        {/* ===================================================================== */}
        {step === 1 && (
          <motion.section
            key="step-1"
            custom={direction}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={SPRING_SMOOTH}
            className="space-y-7"
          >
            <div className="space-y-2 max-w-2xl">
              <h1 className="text-2xl sm:text-[32px] font-bold tracking-tight text-[#111827] leading-tight">
                태양광을 검토할 제주 지번을 검색해 주세요
              </h1>
              <p className="text-sm sm:text-[15px] text-slate-500 leading-relaxed">
                제주 실제 연속지적도(887,823필지)에서 내 땅의 정확한 경계와 설치 가능 규모를 바로 확인합니다.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left: Search Input + Featured 3 Cards */}
              <div className="lg:col-span-5 space-y-4">
                {/* Real Jeju Address Search Input with Dropdown */}
                <div className="relative" ref={searchBoxRef}>
                  <div className="relative flex items-center">
                    <Search className="h-4.5 w-4.5 text-slate-400 absolute left-4 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onFocus={() => {
                        if (searchResults.length > 0) setDropdownOpen(true);
                      }}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="예: 교래리 443, 행원리 905, 애월읍…"
                      className="w-full rounded-2xl bg-white border-2 border-slate-200 focus:border-[#D97706] focus:outline-none pl-11 pr-10 py-3.5 text-sm font-medium text-[#111827] placeholder:text-slate-400 shadow-sm transition-colors"
                    />
                    {searching ? (
                      <div className="h-4 w-4 border-2 border-[#D97706] border-t-transparent rounded-full animate-spin absolute right-4" />
                    ) : (
                      searchQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setSearchResults([]);
                            setDropdownOpen(false);
                          }}
                          className="absolute right-3.5 p-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                          aria-label="검색어 지우기"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )
                    )}
                  </div>

                  {searchError && (
                    <p className="mt-1.5 text-xs text-red-600 px-1">{searchError}</p>
                  )}

                  {/* Autocomplete Dropdown with AnimatePresence */}
                  <AnimatePresence>
                    {dropdownOpen && searchQuery.trim() && (
                      <motion.div
                        key="parcel-search-dropdown"
                        initial={{ opacity: 0, y: -6, scale: 0.985 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -4, scale: 0.985 }}
                        transition={{ duration: 0.16, ease: EASE_FLUID }}
                        className="absolute left-0 right-0 mt-2 rounded-2xl bg-white border border-slate-200 shadow-xl z-50 max-h-72 overflow-y-auto divide-y divide-slate-100 origin-top"
                      >
                        {searchResults.length === 0 && !searching ? (
                          <div className="p-4 text-xs text-slate-500 text-center">
                            일치하는 제주 지번을 찾지 못했습니다. (예: &ldquo;교래리 443&rdquo;)
                          </div>
                        ) : (
                          searchResults.map((item) => (
                            <button
                              key={item.pnu}
                              type="button"
                              onClick={() => handleSelectSearchResult(item)}
                              className={`w-full text-left px-4 py-3 hover:bg-amber-50/60 transition-colors flex items-center justify-between gap-3 ${
                                selectedPnu === item.pnu ? 'bg-amber-50/50' : ''
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-[13px] font-semibold text-[#111827] truncate">
                                  {item.full_address}
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500 flex items-center gap-2">
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                                    지목 {item.jimok || '-'}
                                  </span>
                                  <span>{item.eupmyeondong}</span>
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <div className="text-xs font-bold text-[#111827] tabular-nums">
                                  {item.area_sqm.toLocaleString()}㎡
                                </div>
                                <div className="text-[11px] text-slate-400 tabular-nums">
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

                {/* Quick Recommended Real Parcels */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-semibold text-slate-500">
                      추천 실측 필지 바로 선택
                    </span>
                    <span className="text-[11px] text-slate-400">타이핑 없이 원클릭 체험</span>
                  </div>

                  <div className="space-y-2.5">
                    {featuredParcels.map((item) => {
                      const isSelected = selectedPnu === item.pnu;
                      return (
                        <motion.button
                          key={item.pnu}
                          type="button"
                          whileHover={{ y: -2 }}
                          whileTap={{ scale: 0.98 }}
                          transition={SPRING_SNAPPY}
                          onClick={() => {
                            setSearchQuery('');
                            setDropdownOpen(false);
                            onSelectParcel(item.pnu);
                          }}
                          className={`relative w-full text-left rounded-2xl p-4 bg-white border transition-colors ${
                            isSelected
                              ? 'border-transparent shadow-md shadow-amber-900/5'
                              : 'border-slate-200/90 hover:border-slate-300 shadow-sm'
                          }`}
                        >
                          {isSelected && (
                            <motion.div
                              layoutId="active-featured-parcel"
                              transition={SPRING_SNAPPY}
                              className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-[#D97706] bg-amber-50/20 ring-4 ring-amber-50"
                            />
                          )}

                          <div className="relative z-10">
                            <div className="flex items-start justify-between gap-3">
                              <div className="space-y-1">
                                <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#D97706]">
                                  <MapPin className="h-3.5 w-3.5" />
                                  <span>{item.region_label}</span>
                                </div>
                                <div className="text-[16px] font-bold text-[#111827] flex items-center gap-2">
                                  <span>{item.label}</span>
                                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                    지목 {item.jimok}
                                  </span>
                                </div>
                              </div>

                              <div
                                className={`h-6 w-6 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                                  isSelected
                                    ? 'bg-[#D97706] text-white'
                                    : 'border border-slate-300 bg-white'
                                }`}
                              >
                                {isSelected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                              </div>
                            </div>

                            <p className="mt-2 text-xs text-slate-500 leading-relaxed">
                              {item.tagline}
                            </p>

                            <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs">
                              <span className="text-slate-400">공식 지적 면적</span>
                              <span className="font-semibold text-[#111827] tabular-nums">
                                {item.area_sqm.toLocaleString()}㎡ (약{' '}
                                {sqmToPyeong(item.area_sqm).toLocaleString()}평)
                              </span>
                            </div>
                          </div>
                        </motion.button>
                      );
                    })}
                  </div>
                </div>

                {/* Error or Infeasible Parcel Friendly Guard */}
                {packError && (
                  <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-xs text-red-700 flex items-start gap-2.5">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{packError}</span>
                  </div>
                )}

                {packResult && !packResult.feasible && !packLoading && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={SPRING_SMOOTH}
                    className="rounded-2xl bg-amber-50 border border-amber-200 p-4 space-y-1.5 text-xs text-amber-950"
                  >
                    <div className="font-bold flex items-center gap-1.5 text-[#B45309]">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>태양광 모듈을 배치할 수 없는 필지입니다</span>
                    </div>
                    <p className="text-amber-900/90 leading-relaxed">
                      {packResult.infeasible_reason ||
                        '도로·구거 등 협소하거나 비정형인 필지여서 최소 1장의 모듈도 설치할 수 없습니다.'}
                    </p>
                    <p className="text-[11px] text-[#B45309] font-medium">
                      다른 지번을 검색하거나 위 추천 필지를 선택해 주세요.
                    </p>
                  </motion.div>
                )}

                {/* Next Button */}
                <div className="pt-1">
                  <motion.button
                    type="button"
                    disabled={!canProceedStep1}
                    whileHover={canProceedStep1 ? { y: -2 } : undefined}
                    whileTap={canProceedStep1 ? { scale: 0.98 } : undefined}
                    transition={SPRING_SNAPPY}
                    onClick={() => {
                      onStepChange(2);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="w-full rounded-2xl bg-[#111827] hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white py-4 px-6 text-[15px] font-semibold flex items-center justify-center gap-2 shadow-sm transition-colors"
                  >
                    <span>{packLoading ? '필지 배치 계산 중...' : '다음 단계로'}</span>
                    <ArrowRight className="h-4.5 w-4.5" />
                  </motion.button>
                </div>
              </div>

              {/* Right: Live Jeju Aerial Map with Real Polygon */}
              <div className="lg:col-span-7 space-y-3">
                <JejuAerialMap
                  packResult={packResult}
                  selectedStrategy={effectiveStrategyId}
                  showPanels={false}
                  loading={packLoading}
                />

                {packResult && (
                  <div className="rounded-xl bg-white border border-slate-200/80 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5">
                      <CloudSun className="h-3.5 w-3.5 text-[#D97706]" />
                      최근접 기상 기준:{' '}
                      <strong className="text-[#111827]">
                        {packResult.nearest_weather.preset_name}
                      </strong>{' '}
                      (거리 {packResult.nearest_weather.distance_km} km)
                    </span>
                    <span className="tabular-nums text-slate-500">
                      유효 설치 면적 {packResult.usable_polygon_geojson.coordinates.length > 0 ? '산출 완료' : '-'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </motion.section>
        )}

        {/* ===================================================================== */}
        {/* STEP 2: 투자 전략 선택                                                 */}
        {/* ===================================================================== */}
        {step === 2 && packResult && packingA && packingB && (
          <motion.section
            key="step-2"
            custom={direction}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={SPRING_SMOOTH}
            className="space-y-8"
          >
            <div className="space-y-2.5 max-w-2xl">
              <h1 className="text-2xl sm:text-[32px] font-bold tracking-tight text-[#111827] leading-tight">
                이 땅에 어떤 규모로 설치하시겠어요?
              </h1>
              <p className="text-sm sm:text-[15px] text-slate-500 leading-relaxed">
                실제 필지 모양과 경계 이격거리({packResult.boundary_setback_m}m)를 반영해 계산한 배치 결과입니다.
                전략을 누르면 위성 지도 위 패널 배치가 즉시 바뀝니다.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Strategy Selection Column */}
              <div className="lg:col-span-5 space-y-4">
                {isUnder90 ? (
                  <div className="rounded-2xl p-6 bg-white border-2 border-[#D97706] shadow-md shadow-amber-900/5 ring-4 ring-amber-50 space-y-4">
                    <div className="space-y-1.5">
                      <span className="inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-[#B45309]">
                        90kW 미만 소형 필지 · 단일 최적안
                      </span>
                      <h2 className="text-lg font-bold text-[#111827]">
                        이 땅은 최대 배치 규모 자체가 90kW 미만입니다
                      </h2>
                    </div>
                    <p className="text-[13px] text-slate-600 leading-relaxed">
                      실제 경계 이격거리 적용 시 최대{' '}
                      <strong className="text-[#111827] tabular-nums">
                        {packingB.module_count}장 ({packingB.dc_capacity_kw}kW)
                      </strong>
                      까지 배치되어 90kW 출력제어 설비 부담 없이 최대 효율로 운영할 수 있습니다.
                    </p>
                    <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-[#F8FAFC] p-3.5 border border-slate-100">
                      <div>
                        <div className="text-[11px] text-slate-500">예상 초기 투자금</div>
                        <div className="mt-0.5 text-sm font-bold text-[#111827] tabular-nums">
                          {formatKrwKorean(packingB.capex_krw)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">남는 유휴부지</div>
                        <div className="mt-0.5 text-sm font-bold text-emerald-700 tabular-nums">
                          {packingB.idle_area_sqm.toLocaleString()}㎡ ({packingB.idle_area_pct}% · 약{' '}
                          {sqmToPyeong(packingB.idle_area_sqm)}평)
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    {(
                      [
                        {
                          id: 'strategy_a' as const,
                          code: '전략 A',
                          badge: '규제 회피 · 여유 부지 확보',
                          title: '90kW 미만 규제 회피 실속형',
                          subtitle:
                            '90kW 문턱과 출력제어 연계 설비 부담을 피하고 남는 땅을 넉넉히 활용하는 실속 전략',
                          packing: packingA,
                          highlights: [
                            `최대 140장 상한 적용 · ${packingA.module_count}장 (${packingA.dc_capacity_kw}kW) 배치`,
                            '90kW 미만 기준으로 출력제어 설비 추가 투자 부담 회피',
                            `전체 땅의 ${packingA.idle_area_pct}%(약 ${sqmToPyeong(
                              packingA.idle_area_sqm
                            )}평)를 유휴부지로 활용`,
                          ],
                        },
                        {
                          id: 'strategy_b' as const,
                          code: '전략 B',
                          badge: '비정형 최대 패킹 · 수익 극대화',
                          title: '내 땅 비정형 최대 패킹 대형화',
                          subtitle:
                            '출력제어 및 설비 추가 비용을 감안하더라도 땅을 빈틈없이 채워 20년 수익을 키우는 전략',
                          packing: packingB,
                          highlights: [
                            `실제 필지 맞춤 자동 패킹 · ${packingB.module_count}장 (${packingB.dc_capacity_kw}kW) 배치`,
                            '규모의 경제 반영 kW당 단가 절감 및 20년 누적 순수익 최대화',
                            '90kW 초과에 따른 출력제어 설비 비용 및 10% 제어 리스크 함께 비교 가능',
                          ],
                        },
                      ] as const
                    ).map((item) => {
                      const isSelected = selectedStrategyId === item.id;
                      return (
                        <motion.button
                          key={item.id}
                          type="button"
                          whileHover={{ y: -2 }}
                          whileTap={{ scale: 0.98 }}
                          transition={SPRING_SNAPPY}
                          onClick={() => onSelectStrategyId(item.id)}
                          className={`relative w-full text-left rounded-2xl p-6 bg-white border transition-colors ${
                            isSelected
                              ? 'border-transparent shadow-md shadow-amber-900/5'
                              : 'border-slate-200/90 hover:border-slate-300 shadow-sm'
                          }`}
                        >
                          {isSelected && (
                            <motion.div
                              layoutId="active-strategy-pill"
                              transition={SPRING_SNAPPY}
                              className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-[#D97706] bg-amber-50/25 ring-4 ring-amber-50"
                            />
                          )}

                          <div className="relative z-10">
                            <div className="flex items-start justify-between gap-3">
                              <div className="space-y-1.5">
                                <span
                                  className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                                    isSelected
                                      ? 'bg-amber-100 text-[#B45309]'
                                      : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {item.code} · {item.badge}
                                </span>
                                <h2 className="text-lg font-bold text-[#111827] leading-snug">
                                  {item.title}
                                </h2>
                              </div>
                              <div
                                className={`h-6 w-6 rounded-full flex items-center justify-center shrink-0 mt-1 transition-colors ${
                                  isSelected
                                    ? 'bg-[#D97706] text-white'
                                    : 'border border-slate-300 bg-white'
                                }`}
                              >
                                {isSelected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                              </div>
                            </div>

                            <p className="mt-2.5 text-[13px] text-slate-600 leading-relaxed">
                              {item.subtitle}
                            </p>

                            <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-[#F8FAFC] p-3.5 border border-slate-100">
                              <div>
                                <div className="text-[11px] text-slate-500">배치 규모</div>
                                <div className="mt-0.5 text-xs sm:text-sm font-bold text-[#111827] tabular-nums">
                                  {item.packing.module_count}장 ({item.packing.dc_capacity_kw}kW)
                                </div>
                              </div>
                              <div>
                                <div className="text-[11px] text-slate-500">예상 투자금</div>
                                <div className="mt-0.5 text-xs sm:text-sm font-bold text-[#111827] tabular-nums">
                                  {formatKrwKorean(item.packing.capex_krw)}
                                </div>
                              </div>
                              <div>
                                <div className="text-[11px] text-slate-500">남는 유휴부지</div>
                                <div className="mt-0.5 text-xs sm:text-sm font-bold text-emerald-700 tabular-nums">
                                  {item.packing.idle_area_pct}% (약 {sqmToPyeong(item.packing.idle_area_sqm)}평)
                                </div>
                              </div>
                            </div>

                            <ul className="mt-4 space-y-1.5">
                              {item.highlights.map((hl, i) => (
                                <li
                                  key={i}
                                  className="flex items-start gap-2 text-xs text-slate-600 leading-relaxed"
                                >
                                  <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[#D97706] shrink-0" />
                                  <span>{hl}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        </motion.button>
                      );
                    })}
                  </>
                )}

                <div className="pt-1 flex items-center gap-3">
                  <motion.button
                    type="button"
                    whileHover={{ y: -1 }}
                    whileTap={{ scale: 0.97 }}
                    transition={SPRING_SNAPPY}
                    onClick={() => onStepChange(1)}
                    className="rounded-2xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 py-4 px-5 text-sm font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span>이전</span>
                  </motion.button>
                  <motion.button
                    type="button"
                    whileHover={{ y: -2 }}
                    whileTap={{ scale: 0.98 }}
                    transition={SPRING_SNAPPY}
                    onClick={() => {
                      onStepChange(3);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="flex-1 rounded-2xl bg-[#D97706] hover:bg-[#B45309] text-white py-4 px-6 text-[15px] font-semibold flex items-center justify-center gap-2 shadow-sm transition-colors"
                  >
                    <span>예상 수익 결과 보기</span>
                    <ArrowRight className="h-4.5 w-4.5" />
                  </motion.button>
                </div>
              </div>

              {/* Right: Real GeoJSON Module Packing Map */}
              <div className="lg:col-span-7 space-y-3">
                <JejuAerialMap
                  packResult={packResult}
                  selectedStrategy={effectiveStrategyId}
                  showPanels={true}
                  loading={packLoading}
                />
                <div className="rounded-xl bg-white border border-slate-200/80 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                  <span>
                    625W 모듈 실측(1.134m × 2.278m) · 경사 {packResult.tilt_deg}° 동지 음영 이격(행 간격{' '}
                    {packResult.row_pitch_m}m) 적용
                  </span>
                  <span className="font-semibold text-[#111827] tabular-nums">
                    <AnimatedNumber
                      value={activePacking?.module_count ?? 0}
                      format={(n) => `${Math.round(n)}장`}
                    />{' '}
                    ·{' '}
                    <AnimatedNumber
                      value={activePacking?.dc_capacity_kw ?? 0}
                      format={(n) => `${n.toFixed(2).replace(/\.00$/, '')}kW`}
                    />
                  </span>
                </div>
              </div>
            </div>
          </motion.section>
        )}

        {/* ===================================================================== */}
        {/* STEP 3: 투자자용 핵심 결론 화면                                         */}
        {/* ===================================================================== */}
        {step === 3 && packResult && (
          <motion.section
            key="step-3"
            custom={direction}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={SPRING_SMOOTH}
            className="space-y-8"
          >
            {/* Infeasible Guard after parameter change */}
            {(!packResult.feasible || !activePacking || !activeMetrics) && (
              <div className="rounded-3xl bg-white border border-amber-200 p-7 space-y-4 shadow-sm">
                <div className="flex items-center gap-2 text-amber-800 font-bold text-base">
                  <AlertTriangle className="h-5 w-5 text-[#D97706]" />
                  <span>변경된 조건으로 모듈을 배치할 수 없습니다</span>
                </div>
                <p className="text-sm text-slate-600 leading-relaxed">
                  {packResult.infeasible_reason ||
                    '경계 이격거리나 경사각 조건이 필지 크기보다 커져 1장도 배치할 수 없습니다.'}
                </p>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  transition={SPRING_SNAPPY}
                  onClick={() => onRecalculatePacking(25, 180, 1.5)}
                  className="rounded-xl bg-[#111827] text-white px-4 py-2.5 text-xs font-semibold"
                >
                  기본 조건(경사 25° · 이격 1.5m)으로 복원
                </motion.button>
              </div>
            )}

            {packResult.feasible && activePacking && activeMetrics && (
              <>
                {/* 1. Hero One-Line Conclusion Card */}
                <div className="rounded-3xl bg-white border border-slate-200/90 p-7 sm:p-9 shadow-sm space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center gap-2 rounded-full bg-amber-50 border border-amber-200/80 px-3.5 py-1 text-xs font-semibold text-[#B45309]">
                        <span>{packResult.parcel.full_address}</span>
                        <span className="text-amber-300">|</span>
                        <span>지목 {packResult.parcel.jimok || '-'}</span>
                        <span className="text-amber-300">|</span>
                        <span className="tabular-nums">
                          {packResult.parcel.area_sqm.toLocaleString()}㎡ (약{' '}
                          {sqmToPyeong(packResult.parcel.area_sqm).toLocaleString()}평)
                        </span>
                      </div>
                      <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
                        <CloudSun className="h-3.5 w-3.5 text-[#D97706]" />
                        <span>
                          최근접 기상 기준 {packResult.nearest_weather.preset_name} · 거리{' '}
                          {packResult.nearest_weather.distance_km} km
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onStepChange(1)}
                      className="text-xs font-medium text-slate-500 hover:text-[#111827] underline underline-offset-4"
                    >
                      다른 필지 검색하기
                    </button>
                  </div>

                  <div className="space-y-3">
                    <div className="text-xs font-semibold text-[#D97706]">
                      {activeStrategyTitle} ·{' '}
                      <AnimatedNumber
                        value={activePacking.module_count}
                        format={(n) => `${Math.round(n)}장`}
                      />{' '}
                      (
                      <AnimatedNumber
                        value={activePacking.dc_capacity_kw}
                        format={(n) => `${n.toFixed(2).replace(/\.00$/, '')}kW`}
                      />
                      )
                    </div>
                    <h1 className="text-2xl sm:text-[32px] font-bold tracking-tight text-[#111827] leading-snug">
                      초기 투자금{' '}
                      <span className="text-[#D97706]">
                        <AnimatedNumber value={activeMetrics.capex} format={formatKrwKorean} />
                      </span>
                      으로
                      <br className="hidden sm:block" /> 매년 약{' '}
                      <span className="text-[#111827] underline decoration-amber-400/70 decoration-4 underline-offset-4">
                        <AnimatedNumber
                          value={activeMetrics.annualNetProfit0}
                          format={formatKrwKorean}
                        />
                      </span>
                      의 순수익이 기대됩니다
                    </h1>
                    <p className="text-sm sm:text-[15px] text-slate-500 leading-relaxed">
                      약{' '}
                      <strong className="text-[#111827]">
                        <AnimatedNumber
                          value={activeMetrics.payback0}
                          format={(n) => `${n.toFixed(2)}년`}
                        />
                      </strong>
                      이면 투자 원금을 회수하며, 20년 운영 시 현재가치 기준 누적 순수익은{' '}
                      <strong className="text-[#111827]">
                        <AnimatedNumber value={activeMetrics.npv0} format={formatKrwKorean} />
                      </strong>
                      입니다. 전체 땅의{' '}
                      <strong className="text-emerald-700">
                        <AnimatedNumber
                          value={activePacking.idle_area_pct}
                          format={(n) => `${n.toFixed(1)}%`}
                        />{' '}
                        (약{' '}
                        <AnimatedNumber
                          value={sqmToPyeong(activePacking.idle_area_sqm)}
                          format={(n) => `${Math.round(n).toLocaleString()}평`}
                        />
                        )
                      </strong>
                      는 유휴부지로 남습니다.
                    </p>
                  </div>

                  <div className="pt-2 flex flex-wrap items-center gap-3">
                    <motion.button
                      type="button"
                      whileHover={{ y: -2 }}
                      whileTap={{ scale: 0.98 }}
                      transition={SPRING_SNAPPY}
                      onClick={handleOpenScenarioA}
                      className="inline-flex items-center gap-2 rounded-2xl bg-[#111827] hover:bg-slate-800 text-white px-5 py-3.5 text-sm font-semibold shadow-sm transition-colors"
                    >
                      <Sparkles className="h-4 w-4 text-amber-400" />
                      <span>AI 투자 의견 받아보기</span>
                    </motion.button>
                    <span className="text-xs text-slate-400">
                      클릭 시 AI가 현재 필지의 배치 규모, 수익성, 출력제어 리스크를 브리핑해 드립니다
                    </span>
                  </div>
                </div>

                {/* 2. Core 4 Investor KPI Cards (Staggered Spring Entrance + AnimatedNumber) */}
                <motion.div
                  variants={kpiGridVariants}
                  initial="hidden"
                  animate="visible"
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
                >
                  <motion.div
                    variants={kpiCardVariants}
                    className="rounded-2xl bg-white border border-slate-200/80 p-6 shadow-sm space-y-2"
                  >
                    <div className="text-xs font-medium text-slate-500">초기 투자금</div>
                    <div className="text-2xl font-bold text-[#111827] tracking-tight">
                      <AnimatedNumber value={activeMetrics.capex} format={formatKrwKorean} />
                    </div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      kW당 {Math.round(activePacking.capex_per_kw_krw / 10_000).toLocaleString()}만원 ·
                      연 유지비 {formatKrwKorean(activeMetrics.opex)}
                    </div>
                  </motion.div>

                  <motion.div
                    variants={kpiCardVariants}
                    className="rounded-2xl bg-white border border-slate-200/80 p-6 shadow-sm space-y-2"
                  >
                    <div className="text-xs font-medium text-slate-500">매년 예상 순수익</div>
                    <div className="text-2xl font-bold text-[#D97706] tracking-tight">
                      <AnimatedNumber
                        value={activeMetrics.annualNetProfit0}
                        format={formatKrwKorean}
                      />
                    </div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      출력제어 없음 기준 (연평균 발전{' '}
                      {Math.round(activeMetrics.annualGenKwh).toLocaleString()} kWh)
                    </div>
                  </motion.div>

                  <motion.div
                    variants={kpiCardVariants}
                    className="rounded-2xl bg-white border border-slate-200/80 p-6 shadow-sm space-y-2"
                  >
                    <div className="text-xs font-medium text-slate-500">원금 회수 기간</div>
                    <div className="text-2xl font-bold text-[#111827] tracking-tight">
                      약{' '}
                      <AnimatedNumber
                        value={activeMetrics.payback0}
                        format={(n) => `${n.toFixed(2)}년`}
                      />
                    </div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      내부수익률(IRR) {activeMetrics.irr0 ?? '-'}% · 20년 순수익{' '}
                      {formatKrwKorean(activeMetrics.npv0)}
                    </div>
                  </motion.div>

                  <motion.div
                    variants={kpiCardVariants}
                    className="rounded-2xl bg-white border border-amber-200/90 p-6 shadow-sm space-y-2"
                  >
                    <div className="text-xs font-semibold text-[#B45309]">
                      제주 출력제어 10% 가정 시 수익
                    </div>
                    <div className="text-2xl font-bold text-[#111827] tracking-tight">
                      연{' '}
                      <AnimatedNumber
                        value={activeMetrics.annualNetProfit10}
                        format={formatKrwKorean}
                      />
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      20년 순수익 {formatKrwKorean(activeMetrics.npv10)} (회수{' '}
                      {activeMetrics.payback10}년)
                    </div>
                  </motion.div>
                </motion.div>

                {/* 3. Strategy A vs Strategy B 1:1 Comparison + Mini Aerial Preview */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  <div className="lg:col-span-7 rounded-3xl bg-white border border-slate-200/90 p-6 sm:p-7 shadow-sm space-y-5">
                    <div>
                      <h2 className="text-lg font-bold text-[#111827]">
                        {isUnder90
                          ? '소형 필지 최적 배치 요약 (90kW 미만)'
                          : '전략 A vs 전략 B 한눈에 비교하기'}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {isUnder90
                          ? '90kW 미만 필지이므로 출력제어 설비 부담 없이 최대 배치 기준이 적용됩니다.'
                          : '카드를 클릭하면 선택한 전략의 배치와 수익 수치로 즉시 전환됩니다.'}
                      </p>
                    </div>

                    {isUnder90 ? (
                      <div className="rounded-2xl p-5 border-2 border-[#D97706] bg-amber-50/30 space-y-3 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="rounded-full bg-[#D97706] text-white px-2.5 py-0.5 text-[11px] font-bold">
                            90kW 미만 최적 배치
                          </span>
                          <span className="font-semibold text-slate-600 tabular-nums">
                            {activePacking.module_count}장 · {activePacking.dc_capacity_kw}kW
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2">
                          <div>
                            <div className="text-slate-500">초기 투자금</div>
                            <div className="font-bold text-[#111827] tabular-nums mt-0.5">
                              {formatKrwKorean(activeMetrics.capex)}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500">남는 유휴부지</div>
                            <div className="font-bold text-emerald-700 tabular-nums mt-0.5">
                              {activePacking.idle_area_sqm.toLocaleString()}㎡ (
                              {activePacking.idle_area_pct}%)
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500">원금 회수 / IRR</div>
                            <div className="font-bold text-[#111827] tabular-nums mt-0.5">
                              약 {activeMetrics.payback0}년 · {activeMetrics.irr0 ?? '-'}%
                            </div>
                          </div>
                        </div>
                      </div>
                    ) : (
                      packingA &&
                      packingB &&
                      metricsA &&
                      metricsB && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          {(
                            [
                              {
                                id: 'strategy_a' as const,
                                code: '전략 A',
                                title: '90kW 미만 규제 회피 실속형',
                                packing: packingA,
                                metrics: metricsA,
                              },
                              {
                                id: 'strategy_b' as const,
                                code: '전략 B',
                                title: '내 땅 비정형 최대 패킹',
                                packing: packingB,
                                metrics: metricsB,
                              },
                            ] as const
                          ).map((item) => {
                            const isCurrent = selectedStrategyId === item.id;
                            return (
                              <motion.button
                                key={item.id}
                                type="button"
                                whileHover={{ y: -2 }}
                                whileTap={{ scale: 0.98 }}
                                transition={SPRING_SNAPPY}
                                onClick={() => onSelectStrategyId(item.id)}
                                className={`relative text-left rounded-2xl p-5 border transition-colors ${
                                  isCurrent
                                    ? 'border-transparent'
                                    : 'border-slate-200 bg-white hover:border-slate-300'
                                }`}
                              >
                                {isCurrent && (
                                  <motion.div
                                    layoutId="active-strategy-pill"
                                    transition={SPRING_SNAPPY}
                                    className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-[#D97706] bg-amber-50/35 ring-4 ring-amber-50/70"
                                  />
                                )}

                                <div className="relative z-10 space-y-4">
                                  <div className="flex items-center justify-between">
                                    <span
                                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold transition-colors ${
                                        isCurrent
                                          ? 'bg-[#D97706] text-white'
                                          : 'bg-slate-100 text-slate-600'
                                      }`}
                                    >
                                      {item.code} {isCurrent ? '· 선택됨' : ''}
                                    </span>
                                    <span className="text-xs font-semibold text-slate-500 tabular-nums">
                                      {item.packing.module_count}장 · {item.packing.dc_capacity_kw}kW
                                    </span>
                                  </div>

                                  <div className="font-bold text-[15px] text-[#111827]">
                                    {item.title}
                                  </div>

                                  <div className="space-y-2 text-xs border-t border-slate-200/70 pt-3">
                                    <div className="flex justify-between">
                                      <span className="text-slate-500">남는 유휴부지</span>
                                      <span className="font-bold text-emerald-700 tabular-nums">
                                        {item.packing.idle_area_sqm.toLocaleString()}㎡ (
                                        {item.packing.idle_area_pct}%)
                                      </span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-slate-500">초기 투자금 (kW당)</span>
                                      <span className="font-semibold text-[#111827] tabular-nums">
                                        {formatKrwKorean(item.metrics.capex)} (
                                        {Math.round(item.packing.capex_per_kw_krw / 10_000)}만)
                                      </span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-slate-500">출력제어 설비 포함</span>
                                      <span
                                        className={`font-semibold ${
                                          item.packing.includes_curtailment_equipment
                                            ? 'text-[#B45309]'
                                            : 'text-emerald-700'
                                        }`}
                                      >
                                        {item.packing.includes_curtailment_equipment
                                          ? '필요 (90kW 초과)'
                                          : '면제 (90kW 미만)'}
                                      </span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-slate-500">매년 예상 순수익</span>
                                      <span className="font-bold text-[#D97706] tabular-nums">
                                        {formatKrwKorean(item.metrics.annualNetProfit0)}
                                      </span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-slate-500">20년 누적 순수익</span>
                                      <span className="font-semibold text-[#111827] tabular-nums">
                                        {formatKrwKorean(item.metrics.npv0)}
                                      </span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-slate-500">출력제어 10% 시 20년</span>
                                      <span className="font-semibold text-slate-700 tabular-nums">
                                        {formatKrwKorean(item.metrics.npv10)}
                                      </span>
                                    </div>
                                    <div className="flex justify-between">
                                      <span className="text-slate-500">원금 회수 / IRR</span>
                                      <span className="font-semibold text-[#111827] tabular-nums">
                                        약 {item.metrics.payback0}년 · {item.metrics.irr0 ?? '-'}%
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              </motion.button>
                            );
                          })}
                        </div>
                      )
                    )}

                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      * 제주 표준 정산 단가(SMP 137원 + REC 가중치 1.2 반영 약 224.6원/kWh), 연간
                      설비 효율 저하 0.5%, 할인율 5% 및 용량 구간별 현실 단가 기준입니다.
                    </p>
                  </div>

                  {/* 2D Aerial Mini Preview */}
                  <div className="lg:col-span-5 space-y-3">
                    <JejuAerialMap
                      packResult={packResult}
                      selectedStrategy={effectiveStrategyId}
                      showPanels={true}
                      loading={packLoading}
                      compact={true}
                      heightClassName="h-[360px] w-full"
                    />
                    <p className="text-xs text-slate-500 px-1 leading-relaxed">
                      {activePacking.includes_curtailment_equipment
                        ? '90kW 초과 설비는 출력제어 설비 투자 비용이 포함되며, 10% 출력제어 시 수익 변동을 함께 확인하세요.'
                        : '90kW 미만 규격으로 출력제어 설비 부담을 피하고 넓은 유휴부지를 확보합니다.'}
                    </p>
                  </div>
                </div>
              </>
            )}

            {/* 4. Collapsible Advanced Condition Adjustment (Smooth Height & Opacity Spring) */}
            <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm overflow-hidden">
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                className="w-full px-6 py-4 flex items-center justify-between text-left hover:bg-slate-50/70 transition-colors"
              >
                <div className="flex items-center gap-2.5 flex-wrap">
                  <SlidersHorizontal className="h-4 w-4 text-slate-500" />
                  <span className="text-sm font-semibold text-[#111827]">
                    세부 조건 직접 조정
                  </span>
                  <span className="text-xs text-slate-400 tabular-nums">
                    경사각 {tiltDeg}° · 경계 이격거리 {boundarySetbackM.toFixed(1)}m · 방위각 {azimuthDeg}°
                  </span>
                </div>
                <motion.span
                  animate={{ rotate: advancedOpen ? 180 : 0 }}
                  transition={SPRING_SNAPPY}
                  className="inline-flex text-slate-400"
                >
                  <ChevronDown className="h-4 w-4" />
                </motion.span>
              </button>

              <AnimatePresence initial={false}>
                {advancedOpen && (
                  <motion.div
                    key="advanced-panel-body"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={SPRING_SMOOTH}
                    className="overflow-hidden"
                  >
                    <div className="px-6 pb-6 pt-3 border-t border-slate-100 space-y-5">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                        <div className="space-y-2">
                          <div className="flex justify-between text-xs">
                            <span className="font-medium text-slate-700">패널 기울기 (경사각)</span>
                            <span className="font-bold text-[#D97706] tabular-nums">{tiltDeg}°</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={45}
                            step={1}
                            value={tiltDeg}
                            onChange={(e) => onTiltDegChange(Number(e.target.value))}
                            className="w-full accent-[#D97706] cursor-pointer"
                          />
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>0° (수평)</span>
                            <span>25° (권장)</span>
                            <span>45°</span>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="flex justify-between text-xs">
                            <span className="font-medium text-slate-700">경계 이격거리</span>
                            <span className="font-bold text-[#111827] tabular-nums">
                              {boundarySetbackM.toFixed(1)}m
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.5}
                            max={5.0}
                            step={0.5}
                            value={boundarySetbackM}
                            onChange={(e) => onBoundarySetbackMChange(Number(e.target.value))}
                            className="w-full accent-[#D97706] cursor-pointer"
                          />
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>0.5m</span>
                            <span>1.5m (표준)</span>
                            <span>5.0m</span>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="flex justify-between text-xs">
                            <span className="font-medium text-slate-700">패널 방향 (방위각)</span>
                            <span className="font-bold text-[#111827] tabular-nums">
                              {azimuthDeg}°{' '}
                              {azimuthDeg === 180
                                ? '(정남향)'
                                : azimuthDeg < 180
                                ? '(남동향)'
                                : '(남서향)'}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={90}
                            max={270}
                            step={5}
                            value={azimuthDeg}
                            onChange={(e) => onAzimuthDegChange(Number(e.target.value))}
                            className="w-full accent-[#D97706] cursor-pointer"
                          />
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>90° (동향)</span>
                            <span>180° (정남향)</span>
                            <span>270° (서향)</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <span className="text-[11px] text-slate-400">
                          조건을 바꾸고 재계산하면 동지 음영 이격거리를 다시 반영해 배치 장수와 지도·수익이 모두 갱신됩니다.
                        </span>
                        <div className="flex items-center gap-2">
                          <motion.button
                            type="button"
                            whileTap={{ scale: 0.96 }}
                            transition={SPRING_SNAPPY}
                            onClick={() => onRecalculatePacking(25, 180, 1.5)}
                            className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 transition-colors"
                          >
                            기본값 복원
                          </motion.button>
                          <motion.button
                            type="button"
                            disabled={packLoading}
                            whileHover={{ y: -1 }}
                            whileTap={{ scale: 0.97 }}
                            transition={SPRING_SNAPPY}
                            onClick={() => onRecalculatePacking(tiltDeg, azimuthDeg, boundarySetbackM)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#111827] hover:bg-slate-800 disabled:opacity-60 text-white px-4 py-2 text-xs font-semibold transition-colors"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${packLoading ? 'animate-spin' : ''}`} />
                            <span>조건 반영해 다시 배치·계산</span>
                          </motion.button>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* 5. Bottom Expert / Judge Detailed Reports Entry Section */}
            <div className="pt-4 space-y-4">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  상세 검증 보고서
                </div>
                <h2 className="text-lg font-bold text-[#111827]">
                  더 깊은 운영 리스크와 예측 정확도가 궁금하신가요?
                </h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <motion.button
                  type="button"
                  whileHover={{ y: -2 }}
                  whileTap={{ scale: 0.98 }}
                  transition={SPRING_SNAPPY}
                  onClick={() => onNavigateReport('risk_report')}
                  className="group text-left rounded-2xl bg-white border border-slate-200/90 hover:border-amber-300 p-6 shadow-sm hover:shadow-md transition-colors flex items-start justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      <span>상세 보고서 1 · 운영 리스크</span>
                    </div>
                    <div className="text-[16px] font-bold text-[#111827] leading-snug group-hover:text-[#B45309] transition-colors">
                      설치 후 고장·손실이 나면?
                      <br />
                      AI 리스크 진단 보고서 보기
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      실제 태양광 발전소 인버터 장애 사례를 재생하고, AI 멀티에이전트가 손실액과 조치 방안을 진단하는 과정을 확인합니다.
                    </p>
                  </div>
                  <ArrowRight className="h-5 w-5 text-slate-300 group-hover:text-[#D97706] shrink-0 mt-1 transition-colors" />
                </motion.button>

                <motion.button
                  type="button"
                  whileHover={{ y: -2 }}
                  whileTap={{ scale: 0.98 }}
                  transition={SPRING_SNAPPY}
                  onClick={() => onNavigateReport('validation_report')}
                  className="group text-left rounded-2xl bg-white border border-slate-200/90 hover:border-amber-300 p-6 shadow-sm hover:shadow-md transition-colors flex items-start justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                      <BarChart3 className="h-3.5 w-3.5" />
                      <span>상세 보고서 2 · 예측 신뢰도</span>
                    </div>
                    <div className="text-[16px] font-bold text-[#111827] leading-snug group-hover:text-[#B45309] transition-colors">
                      이 계산기의 숫자를 믿어도 될까?
                      <br />
                      AI 예측 신뢰도 검증 보고서 보기
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      실측 데이터 4,800행 블라인드 테스트에서 물리 모델 대비 AI 모델이 예측 오차를 얼마나 줄였는지 근거 수치로 확인합니다.
                    </p>
                  </div>
                  <ArrowRight className="h-5 w-5 text-slate-300 group-hover:text-[#D97706] shrink-0 mt-1 transition-colors" />
                </motion.button>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Scenario A AI Investment Briefing Drawer */}
      <ScenarioADrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        siteName={packResult?.parcel.full_address ?? '제주 필지'}
        strategyTitle={activeStrategyTitle}
        agentRunning={agentRunning}
        agentEvents={agentEvents}
        agentSummary={agentSummary}
        validationPassed={validationPassed}
      />
    </div>
  );
};
