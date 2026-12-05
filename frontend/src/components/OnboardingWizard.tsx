import React, { useState, useRef } from 'react';
import {
  MapPin,
  ArrowRight,
  ArrowLeft,
  Check,
  Sparkles,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  ShieldAlert,
  BarChart3,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { JejuAerialMap } from './map/JejuAerialMap';
import { ScenarioADrawer } from './ScenarioADrawer';
import { ActivePage } from './Header';
import {
  JEJU_SITES,
  INVESTMENT_STRATEGIES,
  JejuSiteConfig,
  getLandUsageMetrics,
  formatKrwKorean,
} from '../data/jejuConfig';
import { PhysicalSimulationResponse, SSEAgentEvent } from '../types/api';
import { simulateDesign, streamAgentWorkflow } from '../api/client';

export type WizardStep = 1 | 2 | 3;

interface OnboardingWizardProps {
  step: WizardStep;
  onStepChange: (step: WizardStep) => void;
  selectedSiteId: JejuSiteConfig['id'];
  onSelectSiteId: (id: JejuSiteConfig['id']) => void;
  selectedStrategyId: 'strategy_a' | 'strategy_b';
  onSelectStrategyId: (id: 'strategy_a' | 'strategy_b') => void;
  tiltDeg: number;
  onTiltDegChange: (val: number) => void;
  azimuthDeg: number;
  onAzimuthDegChange: (val: number) => void;
  simA: PhysicalSimulationResponse | null;
  simB: PhysicalSimulationResponse | null;
  onSimResults: (a: PhysicalSimulationResponse, b: PhysicalSimulationResponse) => void;
  onNavigateReport: (page: ActivePage) => void;
}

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
    annualGenKwh: sim.annual_generation_kwh,
  };
}

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  step,
  onStepChange,
  selectedSiteId,
  onSelectSiteId,
  selectedStrategyId,
  onSelectStrategyId,
  tiltDeg,
  onTiltDegChange,
  azimuthDeg,
  onAzimuthDegChange,
  simA,
  simB,
  onSimResults,
  onNavigateReport,
}) => {
  const site = JEJU_SITES.find((s) => s.id === selectedSiteId) ?? JEJU_SITES[0];
  const activeStrategy = INVESTMENT_STRATEGIES[selectedStrategyId];
  const stratA = INVESTMENT_STRATEGIES.strategy_a;
  const stratB = INVESTMENT_STRATEGIES.strategy_b;

  // Advanced angle toggle (hidden by default in Step 3)
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);

  // Simulation loading/error state
  const [simulating, setSimulating] = useState<boolean>(false);
  const [simError, setSimError] = useState<string | null>(null);

  // Scenario A AI Drawer state
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [agentRunning, setAgentRunning] = useState<boolean>(false);
  const [agentEvents, setAgentEvents] = useState<SSEAgentEvent[]>([]);
  const [agentSummary, setAgentSummary] = useState<string>('');
  const [validationPassed, setValidationPassed] = useState<boolean | null>(null);
  const abortStreamRef = useRef<(() => void) | null>(null);

  const runDualSimulation = async (
    targetSiteId: string,
    targetTilt: number,
    targetAzimuth: number,
    goToStep3: boolean
  ) => {
    setSimulating(true);
    setSimError(null);
    try {
      const [resA, resB] = await Promise.all([
        simulateDesign({
          preset_id: targetSiteId,
          tilt_deg: targetTilt,
          azimuth_deg: targetAzimuth,
          module_count: stratA.moduleCount,
          module_watt: stratA.moduleWatt,
          inverter_ac_kw: stratA.inverterAcKw,
          capex_krw: stratA.capexKrw,
          annual_opex_krw: stratA.annualOpexKrw,
          discount_rate: 0.05,
          project_years: 20,
        }),
        simulateDesign({
          preset_id: targetSiteId,
          tilt_deg: targetTilt,
          azimuth_deg: targetAzimuth,
          module_count: stratB.moduleCount,
          module_watt: stratB.moduleWatt,
          inverter_ac_kw: stratB.inverterAcKw,
          capex_krw: stratB.capexKrw,
          annual_opex_krw: stratB.annualOpexKrw,
          discount_rate: 0.05,
          project_years: 20,
        }),
      ]);

      onSimResults(resA, resB);
      if (goToStep3) {
        onStepChange(3);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err: any) {
      setSimError(err?.message || '수익 계산 중 일시적인 오류가 발생했습니다.');
    } finally {
      setSimulating(false);
    }
  };

  const handleOpenScenarioA = async () => {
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
        preset_id: site.id,
        tilt_deg: tiltDeg,
        azimuth_deg: azimuthDeg,
        module_count: activeStrategy.moduleCount,
        module_watt: activeStrategy.moduleWatt,
        inverter_ac_kw: activeStrategy.inverterAcKw,
        capex_krw: activeStrategy.capexKrw,
        annual_opex_krw: activeStrategy.annualOpexKrw,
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
    step === 1 ? '1 / 3 · 내 땅 선택' : step === 2 ? '2 / 3 · 투자 전략 선택' : '3 / 3 · 예상 수익 결론';

  const metricsA = simA ? extractMetrics(simA) : null;
  const metricsB = simB ? extractMetrics(simB) : null;
  const activeMetrics = selectedStrategyId === 'strategy_a' ? metricsA : metricsB;
  const landA = getLandUsageMetrics(site.parcelAreaSqm, stratA.moduleCount);
  const landB = getLandUsageMetrics(site.parcelAreaSqm, stratB.moduleCount);
  const activeLand = selectedStrategyId === 'strategy_a' ? landA : landB;

  return (
    <div className="space-y-8">
      {/* Sleek Top Progress Bar */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-xs font-medium">
          <span className="text-[#D97706] font-semibold">{stepLabel}</span>
          <span className="text-slate-400">
            {step === 1 && '제주 대표 부지 중 한 곳을 골라주세요'}
            {step === 2 && `${site.name} 기준 비교`}
            {step === 3 && `${site.name} · 결정론적 수익 분석`}
          </span>
        </div>
        <div className="h-1.5 w-full rounded-full bg-slate-200/80 overflow-hidden">
          <div
            className="h-full rounded-full bg-[#D97706] transition-all duration-500 ease-out"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* ===================================================================== */}
      {/* STEP 1: 내 땅 선택                                                      */}
      {/* ===================================================================== */}
      {step === 1 && (
        <section className="space-y-8">
          <div className="space-y-2.5 max-w-2xl">
            <h1 className="text-2xl sm:text-[32px] font-bold tracking-tight text-[#111827] leading-tight">
              태양광을 검토할 제주 부지를 골라주세요
            </h1>
            <p className="text-sm sm:text-[15px] text-slate-500 leading-relaxed">
              부지를 누르면 실제 제주 위성 항공뷰에서 내 땅의 크기와 위치를 바로 확인할 수 있습니다.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Site Cards */}
            <div className="lg:col-span-5 space-y-3.5">
              {JEJU_SITES.map((item) => {
                const isSelected = item.id === site.id;
                const parcelInfo = getLandUsageMetrics(item.parcelAreaSqm, 0);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectSiteId(item.id)}
                    className={`w-full text-left rounded-2xl p-5 bg-white border-2 transition-all ${
                      isSelected
                        ? 'border-[#D97706] shadow-md shadow-amber-900/5 ring-4 ring-amber-50'
                        : 'border-slate-200/90 hover:border-slate-300 shadow-sm'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D97706]">
                          <MapPin className="h-3.5 w-3.5" />
                          <span>{item.regionLabel}</span>
                        </div>
                        <div className="text-lg font-bold text-[#111827]">
                          {item.shortName}{' '}
                          <span className="text-sm font-medium text-slate-500">
                            · {item.name.replace(item.shortName, '').trim()}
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

                    <p className="mt-2.5 text-[13px] text-slate-600 leading-relaxed">
                      {item.tagline}
                    </p>

                    <div className="mt-4 pt-3.5 border-t border-slate-100 flex items-center justify-between text-xs">
                      <span className="text-slate-500">대표 검토 부지</span>
                      <span className="font-semibold text-[#111827] tabular-nums">
                        {item.parcelAreaSqm.toLocaleString()}㎡ (약 {parcelInfo.parcelPyeong}평)
                      </span>
                    </div>
                  </button>
                );
              })}

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    onStepChange(2);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="w-full rounded-2xl bg-[#111827] hover:bg-slate-800 text-white py-4 px-6 text-[15px] font-semibold flex items-center justify-center gap-2 shadow-sm transition-colors"
                >
                  <span>다음 단계로</span>
                  <ArrowRight className="h-4.5 w-4.5" />
                </button>
              </div>
            </div>

            {/* Live Jeju Aerial Satellite View */}
            <div className="lg:col-span-7 space-y-3">
              <JejuAerialMap site={site} showPanels={false} />
              <p className="text-xs text-slate-500 px-1 leading-relaxed">
                {site.description} (위도 {site.lat.toFixed(4)}°N, 경도 {site.lon.toFixed(4)}°E)
              </p>
            </div>
          </div>
        </section>
      )}

      {/* ===================================================================== */}
      {/* STEP 2: 투자 전략 선택                                                 */}
      {/* ===================================================================== */}
      {step === 2 && (
        <section className="space-y-8">
          <div className="space-y-2.5 max-w-2xl">
            <h1 className="text-2xl sm:text-[32px] font-bold tracking-tight text-[#111827] leading-tight">
              내 땅을 어떤 방식으로 활용하시겠어요?
            </h1>
            <p className="text-sm sm:text-[15px] text-slate-500 leading-relaxed">
              전략을 선택하면 오른쪽 항공뷰에서 패널이 차지하는 면적과 남는 유휴부지가 즉시 바뀝니다.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Two Strategy Cards Only */}
            <div className="lg:col-span-5 space-y-4">
              {([stratA, stratB] as const).map((strat) => {
                const isSelected = selectedStrategyId === strat.id;
                const usage = getLandUsageMetrics(site.parcelAreaSqm, strat.moduleCount);
                return (
                  <button
                    key={strat.id}
                    type="button"
                    onClick={() => onSelectStrategyId(strat.id)}
                    className={`w-full text-left rounded-2xl p-6 bg-white border-2 transition-all ${
                      isSelected
                        ? 'border-[#D97706] shadow-md shadow-amber-900/5 ring-4 ring-amber-50'
                        : 'border-slate-200/90 hover:border-slate-300 shadow-sm'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1.5">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            isSelected
                              ? 'bg-amber-100 text-[#B45309]'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {strat.code} · {strat.badge}
                        </span>
                        <h2 className="text-lg font-bold text-[#111827] leading-snug">
                          {strat.title}
                        </h2>
                      </div>
                      <div
                        className={`h-6 w-6 rounded-full flex items-center justify-center shrink-0 mt-1 ${
                          isSelected
                            ? 'bg-[#D97706] text-white'
                            : 'border border-slate-300 bg-white'
                        }`}
                      >
                        {isSelected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                      </div>
                    </div>

                    <p className="mt-2.5 text-[13px] text-slate-600 leading-relaxed">
                      {strat.subtitle}
                    </p>

                    {/* Investor-friendly summary strip */}
                    <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-xl bg-[#F8FAFC] p-3.5 border border-slate-100">
                      <div>
                        <div className="text-[11px] text-slate-500">예상 초기 투자금</div>
                        <div className="mt-0.5 text-sm font-bold text-[#111827] tabular-nums">
                          {formatKrwKorean(strat.capexKrw)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">남는 유휴부지</div>
                        <div className="mt-0.5 text-sm font-bold text-emerald-700 tabular-nums">
                          {usage.idlePct}% (약 {usage.idlePyeong}평)
                        </div>
                      </div>
                    </div>

                    <ul className="mt-4 space-y-1.5">
                      {strat.highlights.map((hl, i) => (
                        <li
                          key={i}
                          className="flex items-start gap-2 text-xs text-slate-600 leading-relaxed"
                        >
                          <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[#D97706] shrink-0" />
                          <span>{hl}</span>
                        </li>
                      ))}
                    </ul>
                  </button>
                );
              })}

              {simError && (
                <div className="rounded-xl bg-red-50 border border-red-200 p-3.5 text-xs text-red-700 flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{simError}</span>
                </div>
              )}

              <div className="pt-1 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => onStepChange(1)}
                  className="rounded-2xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 py-4 px-5 text-sm font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>이전</span>
                </button>
                <button
                  type="button"
                  disabled={simulating}
                  onClick={() => runDualSimulation(site.id, tiltDeg, azimuthDeg, true)}
                  className="flex-1 rounded-2xl bg-[#D97706] hover:bg-[#B45309] disabled:opacity-60 text-white py-4 px-6 text-[15px] font-semibold flex items-center justify-center gap-2 shadow-sm transition-colors"
                >
                  {simulating ? (
                    <>
                      <span className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>예상 수익 계산 중...</span>
                    </>
                  ) : (
                    <>
                      <span>예상 수익 결과 보기</span>
                      <ArrowRight className="h-4.5 w-4.5" />
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Real-Time Aerial Map Reflecting Chosen Strategy */}
            <div className="lg:col-span-7 space-y-3">
              <JejuAerialMap
                site={site}
                moduleCount={activeStrategy.moduleCount}
                showPanels={true}
                strategyLabel={`${activeStrategy.code} · ${activeStrategy.shortTitle}`}
              />
              <div className="rounded-xl bg-white border border-slate-200/80 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  625W 상용 모듈(1.13m × 2.27m) + 경사 이격거리 반영(모듈당 4.8㎡ 실설치 기준)
                </span>
                <span className="font-semibold text-[#111827] tabular-nums">
                  설치 {activeStrategy.moduleCount}장 ({activeStrategy.dcKw}kW)
                </span>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ===================================================================== */}
      {/* STEP 3: 투자자용 핵심 결론 화면                                         */}
      {/* ===================================================================== */}
      {step === 3 && activeMetrics && metricsA && metricsB && (
        <section className="space-y-8">
          {/* 1. Hero One-Line Conclusion Card */}
          <div className="rounded-3xl bg-white border border-slate-200/90 p-7 sm:p-9 shadow-sm space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-2 rounded-full bg-amber-50 border border-amber-200/80 px-3.5 py-1 text-xs font-semibold text-[#B45309]">
                <span>{site.name}</span>
                <span className="text-amber-300">|</span>
                <span>
                  {activeStrategy.code} · {activeStrategy.title}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onStepChange(2)}
                className="text-xs font-medium text-slate-500 hover:text-[#111827] underline underline-offset-4"
              >
                부지·전략 다시 고르기
              </button>
            </div>

            <div className="space-y-3">
              <h1 className="text-2xl sm:text-[32px] font-bold tracking-tight text-[#111827] leading-snug">
                초기 투자금{' '}
                <span className="text-[#D97706] tabular-nums">
                  {formatKrwKorean(activeMetrics.capex)}
                </span>
                으로
                <br className="hidden sm:block" /> 매년 약{' '}
                <span className="text-[#111827] underline decoration-amber-400/70 decoration-4 underline-offset-4 tabular-nums">
                  {formatKrwKorean(activeMetrics.annualNetProfit0)}
                </span>
                의 순수익이 기대됩니다
              </h1>
              <p className="text-sm sm:text-[15px] text-slate-500 leading-relaxed">
                약 <strong className="text-[#111827]">{activeMetrics.payback0}년</strong>이면 투자
                원금을 회수하며, 20년 운영 시 현재가치 기준 누적 순수익은{' '}
                <strong className="text-[#111827] tabular-nums">
                  {formatKrwKorean(activeMetrics.npv0)}
                </strong>
                입니다. 전체 땅의{' '}
                <strong className="text-emerald-700 tabular-nums">
                  {activeLand.idlePct}% (약 {activeLand.idlePyeong}평)
                </strong>
                는 유휴부지로 남습니다.
              </p>
            </div>

            {/* Primary AI Opinion Trigger right inside Hero */}
            <div className="pt-2 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleOpenScenarioA}
                className="inline-flex items-center gap-2 rounded-2xl bg-[#111827] hover:bg-slate-800 text-white px-5 py-3.5 text-sm font-semibold shadow-sm transition-colors"
              >
                <Sparkles className="h-4 w-4 text-amber-400" />
                <span>AI 투자 의견 받아보기</span>
              </button>
              <span className="text-xs text-slate-400">
                클릭 시 AI가 현재 조건의 수익성과 출력제어 리스크를 자연어로 브리핑해 드립니다
              </span>
            </div>
          </div>

          {/* 2. Core 4 Investor KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl bg-white border border-slate-200/80 p-6 shadow-sm space-y-2">
              <div className="text-xs font-medium text-slate-500">초기 투자금</div>
              <div className="text-2xl font-bold text-[#111827] tabular-nums tracking-tight">
                {formatKrwKorean(activeMetrics.capex)}
              </div>
              <div className="text-xs text-slate-400 tabular-nums">
                연간 유지관리비 {formatKrwKorean(activeMetrics.opex)} 별도 반영
              </div>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200/80 p-6 shadow-sm space-y-2">
              <div className="text-xs font-medium text-slate-500">매년 예상 순수익</div>
              <div className="text-2xl font-bold text-[#D97706] tabular-nums tracking-tight">
                {formatKrwKorean(activeMetrics.annualNetProfit0)}
              </div>
              <div className="text-xs text-slate-400 tabular-nums">
                출력제어 없음 기준 (1년차 예상 순현금흐름)
              </div>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200/80 p-6 shadow-sm space-y-2">
              <div className="text-xs font-medium text-slate-500">원금 회수 기간</div>
              <div className="text-2xl font-bold text-[#111827] tabular-nums tracking-tight">
                약 {activeMetrics.payback0}년
              </div>
              <div className="text-xs text-slate-400 tabular-nums">
                20년 누적 순수익 {formatKrwKorean(activeMetrics.npv0)}
              </div>
            </div>

            <div className="rounded-2xl bg-white border border-amber-200/90 p-6 shadow-sm space-y-2">
              <div className="text-xs font-semibold text-[#B45309]">
                제주 출력제어 10% 가정 시 수익
              </div>
              <div className="text-2xl font-bold text-[#111827] tabular-nums tracking-tight">
                연 {formatKrwKorean(activeMetrics.annualNetProfit10)}
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                20년 순수익 {formatKrwKorean(activeMetrics.npv10)} (회수 {activeMetrics.payback10}년)
              </div>
            </div>
          </div>

          {/* 3. Strategy A vs Strategy B 1:1 Comparison + Mini Aerial Preview */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* 1:1 Strategy Comparison Card */}
            <div className="lg:col-span-7 rounded-3xl bg-white border border-slate-200/90 p-6 sm:p-7 shadow-sm space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-[#111827]">
                    전략 A vs 전략 B 한눈에 비교하기
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    카드를 클릭하면 선택한 전략으로 위 수익 결과가 바로 전환됩니다.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {(
                  [
                    { strat: stratA, metrics: metricsA, land: landA },
                    { strat: stratB, metrics: metricsB, land: landB },
                  ] as const
                ).map(({ strat, metrics, land }) => {
                  const isCurrent = selectedStrategyId === strat.id;
                  return (
                    <button
                      key={strat.id}
                      type="button"
                      onClick={() => onSelectStrategyId(strat.id)}
                      className={`text-left rounded-2xl p-5 border-2 transition-all space-y-4 ${
                        isCurrent
                          ? 'border-[#D97706] bg-amber-50/30 ring-4 ring-amber-50/70'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            isCurrent
                              ? 'bg-[#D97706] text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {strat.code} {isCurrent ? '· 선택됨' : ''}
                        </span>
                        <span className="text-xs font-semibold text-slate-500 tabular-nums">
                          {strat.moduleCount}장 · {strat.dcKw}kW
                        </span>
                      </div>

                      <div className="font-bold text-[15px] text-[#111827]">
                        {strat.title}
                      </div>

                      <div className="space-y-2.5 text-xs border-t border-slate-200/70 pt-3.5">
                        <div className="flex justify-between">
                          <span className="text-slate-500">남는 유휴부지</span>
                          <span className="font-bold text-emerald-700 tabular-nums">
                            {land.idleSqm.toLocaleString()}㎡ ({land.idlePct}%)
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">초기 투자금</span>
                          <span className="font-semibold text-[#111827] tabular-nums">
                            {formatKrwKorean(metrics.capex)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">매년 예상 순수익</span>
                          <span className="font-bold text-[#D97706] tabular-nums">
                            {formatKrwKorean(metrics.annualNetProfit0)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">20년 누적 순수익</span>
                          <span className="font-semibold text-[#111827] tabular-nums">
                            {formatKrwKorean(metrics.npv0)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">출력제어 10% 시 20년</span>
                          <span className="font-semibold text-slate-700 tabular-nums">
                            {formatKrwKorean(metrics.npv10)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">원금 회수 기간</span>
                          <span className="font-semibold text-[#111827] tabular-nums">
                            약 {metrics.payback0}년
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                * 제주 표준 정산 단가(SMP 137원 + REC 가중치 1.2 반영 약 224.6원/kWh), 연간 설비 효율 저하 0.5%, 할인율 5% 기준의 결정론적 시뮬레이션 결과입니다.
              </p>
            </div>

            {/* 2D Aerial Mini Preview */}
            <div className="lg:col-span-5 space-y-3">
              <JejuAerialMap
                site={site}
                moduleCount={activeStrategy.moduleCount}
                showPanels={true}
                strategyLabel={`${activeStrategy.code} 배치`}
                compact={true}
                heightClassName="h-[340px] w-full"
              />
              <p className="text-xs text-slate-500 px-1">
                {activeStrategy.cautionNote}
              </p>
            </div>
          </div>

          {/* 4. Collapsible Advanced Angle Adjustment (Collapsed by Default) */}
          <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              className="w-full px-6 py-4 flex items-center justify-between text-left hover:bg-slate-50/70 transition-colors"
            >
              <div className="flex items-center gap-2.5">
                <SlidersHorizontal className="h-4 w-4 text-slate-500" />
                <span className="text-sm font-semibold text-[#111827]">
                  세부 조건 직접 조정
                </span>
                <span className="text-xs text-slate-400">
                  경사각 {tiltDeg}° · 방위각 {azimuthDeg}° (정남향 기준)
                </span>
              </div>
              {advancedOpen ? (
                <ChevronUp className="h-4 w-4 text-slate-400" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-400" />
              )}
            </button>

            {advancedOpen && (
              <div className="px-6 pb-6 pt-2 border-t border-slate-100 space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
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
                      <span>25° (제주 권장)</span>
                      <span>45°</span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-slate-700">패널 방향 (방위각)</span>
                      <span className="font-bold text-[#111827] tabular-nums">
                        {azimuthDeg}°{' '}
                        {azimuthDeg === 180 ? '(정남향)' : azimuthDeg < 180 ? '(남동향)' : '(남서향)'}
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

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onTiltDegChange(25);
                      onAzimuthDegChange(180);
                      runDualSimulation(site.id, 25, 180, false);
                    }}
                    className="rounded-xl px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 transition-colors"
                  >
                    기본값 복원
                  </button>
                  <button
                    type="button"
                    disabled={simulating}
                    onClick={() => runDualSimulation(site.id, tiltDeg, azimuthDeg, false)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#111827] hover:bg-slate-800 disabled:opacity-60 text-white px-4 py-2 text-xs font-semibold transition-colors"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${simulating ? 'animate-spin' : ''}`} />
                    <span>조건 반영해 다시 계산</span>
                  </button>
                </div>
              </div>
            )}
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
              <button
                type="button"
                onClick={() => onNavigateReport('risk_report')}
                className="group text-left rounded-2xl bg-white border border-slate-200/90 hover:border-amber-300 p-6 shadow-sm hover:shadow-md transition-all flex items-start justify-between gap-4"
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
              </button>

              <button
                type="button"
                onClick={() => onNavigateReport('validation_report')}
                className="group text-left rounded-2xl bg-white border border-slate-200/90 hover:border-amber-300 p-6 shadow-sm hover:shadow-md transition-all flex items-start justify-between gap-4"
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
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Scenario A AI Investment Briefing Drawer */}
      <ScenarioADrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        siteName={site.name}
        strategyTitle={`${activeStrategy.code} · ${activeStrategy.title}`}
        agentRunning={agentRunning}
        agentEvents={agentEvents}
        agentSummary={agentSummary}
        validationPassed={validationPassed}
      />
    </div>
  );
};
