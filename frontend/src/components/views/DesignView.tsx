import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Sun,
  Sliders,
  DollarSign,
  TrendingDown,
  Clock,
  Play,
  CheckCircle,
  AlertTriangle,
  RotateCcw,
  Sparkles,
  Layers,
  ChevronRight,
  ShieldCheck,
  X
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell
} from 'recharts';
import { SolarArray3D } from '../3d/SolarArray3D';
import { Accordion } from '../common/Accordion';
import {
  PresetItem,
  PhysicalSimulationResponse,
  SSEAgentEvent
} from '../../types/api';
import {
  fetchPresets,
  simulateDesign,
  streamAgentWorkflow
} from '../../api/client';

export const DesignView: React.FC = () => {
  // Preset list & selected preset
  const [presets, setPresets] = useState<PresetItem[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('jeju_gyorae');
  const [loadingPresets, setLoadingPresets] = useState<boolean>(true);

  // Design Sliders
  const [moduleCount, setModuleCount] = useState<number>(160);
  const [moduleWatt] = useState<number>(625);
  const [inverterAcKw] = useState<number>(100);
  const [tiltDeg, setTiltDeg] = useState<number>(25);
  const [azimuthDeg, setAzimuthDeg] = useState<number>(180);
  const [sunHour, setSunHour] = useState<number>(12); // 12:00 PM noon

  // Simulation result
  const [simResult, setSimResult] = useState<PhysicalSimulationResponse | null>(null);
  const [simulating, setSimulating] = useState<boolean>(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Scenario A AI Agent Stream Drawer
  const [isAgentDrawerOpen, setIsAgentDrawerOpen] = useState<boolean>(false);
  const [agentRunning, setAgentRunning] = useState<boolean>(false);
  const [agentEvents, setAgentEvents] = useState<SSEAgentEvent[]>([]);
  const [agentSummary, setAgentSummary] = useState<string>('');
  const [validationPassed, setValidationPassed] = useState<boolean | null>(null);
  const abortStreamRef = useRef<(() => void) | null>(null);

  // Load presets on mount
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        setLoadingPresets(true);
        const data = await fetchPresets();
        if (mounted && data.presets.length > 0) {
          setPresets(data.presets);
          const first = data.presets.find(p => p.id === 'jeju_gyorae') || data.presets[0];
          setSelectedPresetId(first.id);
          setModuleCount(first.module_count || 160);
          setTiltDeg(first.tilt_deg || 25);
          setAzimuthDeg(first.azimuth_deg || 180);
        }
      } catch (err) {
        console.error('Failed to load presets:', err);
      } finally {
        if (mounted) setLoadingPresets(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  // Run deterministic simulation with 150ms debounce
  const triggerSimulation = useCallback((
    pId: string,
    mCount: number,
    tDeg: number,
    aDeg: number
  ) => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(async () => {
      try {
        setSimulating(true);
        const res = await simulateDesign({
          preset_id: pId,
          tilt_deg: tDeg,
          azimuth_deg: aDeg,
          module_count: mCount,
          module_watt: moduleWatt,
          inverter_ac_kw: inverterAcKw,
          capex_krw: 130_000_000,
          annual_opex_krw: 2_000_000,
          discount_rate: 0.05,
          project_years: 20
        });
        setSimResult(res);
      } catch (err) {
        console.error('Simulation error:', err);
      } finally {
        setSimulating(false);
      }
    }, 150);
  }, [moduleWatt, inverterAcKw]);

  // Trigger when sliders or preset change
  useEffect(() => {
    if (selectedPresetId) {
      triggerSimulation(selectedPresetId, moduleCount, tiltDeg, azimuthDeg);
    }
  }, [selectedPresetId, moduleCount, tiltDeg, azimuthDeg, triggerSimulation]);

  // Handle Preset change
  const handlePresetSelect = (p: PresetItem) => {
    setSelectedPresetId(p.id);
    setTiltDeg(p.tilt_deg);
    setAzimuthDeg(p.azimuth_deg);
    setModuleCount(p.module_count);
  };

  // Run Scenario A AI Agent Stream
  const handleRunAgentScenarioA = async () => {
    setIsAgentDrawerOpen(true);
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
        preset_id: selectedPresetId,
        tilt_deg: tiltDeg,
        azimuth_deg: azimuthDeg,
        module_count: moduleCount,
        module_watt: moduleWatt,
        inverter_ac_kw: inverterAcKw,
        capex_krw: 130_000_000,
        annual_opex_krw: 2_000_000
      },
      (event) => {
        setAgentEvents(prev => [...prev, event]);
        if (event.event_type === 'message' && event.payload.text) {
          setAgentSummary(prev => prev ? `${prev}\n\n${event.payload.text}` : event.payload.text);
        }
        if (event.event_type === 'validation') {
          setValidationPassed(Boolean(event.payload.validation_passed));
        }
      },
      (err) => {
        console.error('Scenario A Agent error:', err);
        setAgentRunning(false);
      },
      () => {
        setAgentRunning(false);
      }
    );

    abortStreamRef.current = abort;
  };

  const selectedPresetObj = presets.find(p => p.id === selectedPresetId);
  const siteName = selectedPresetObj ? selectedPresetObj.name : '제주 부지';

  // Monthly generation chart data
  const monthlyChartData = simResult?.monthly_generation_kwh
    ? Object.entries(simResult.monthly_generation_kwh).map(([month, kwh]) => ({
        month: `${month}월`,
        generation_kwh: Math.round(kwh)
      }))
    : [];

  // Curtailment scenarios comparison data
  const baseScenario = simResult?.curtailment_scenarios?.find(s => s.curtailment_rate === 0.0);
  const curtailmentBarData = simResult?.curtailment_scenarios?.map(s => ({
    scenario: s.curtailment_pct,
    npv_million: Math.round(s.npv_krw / 1_000_000),
    loss_million: Math.round(s.npv_loss_krw / 1_000_000),
    irr: s.irr_pct ?? 0,
    payback: s.payback_years,
    generation_mwh: Math.round(s.annual_generation_kwh / 1000)
  })) || [];

  return (
    <div className="space-y-6">
      {/* Top Banner / Source Badges */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-lg border border-slate-200 shadow-sm">
        <div className="flex items-center space-x-2">
          <span className="px-2.5 py-1 rounded bg-slate-900 text-white font-mono text-xs font-semibold">
            화면 1
          </span>
          <h2 className="text-base font-bold text-slate-900 tracking-tight">
            제주 태양광 발전소 물리 설계 & 재무 투자 분석 (Digital Twin)
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-amber-50 text-solar-700 border border-solar-200">
            [제주 가상 시뮬레이션 · PVGIS TMY]
          </span>
          <span className="px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-blue-50 text-blue-700 border border-blue-200">
            [가정 시나리오 · 출력제어 0/5/10%]
          </span>
          <span className="px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
            [결정론적 pvlib + numpy-financial]
          </span>
        </div>
      </div>

      {/* Main Grid: Left Controls (3 cols) | Center 3D & Results (9 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Preset & Engineering Parameter Controls (4 cols) */}
        <div className="lg:col-span-4 space-y-5">
          {/* Site Presets Picker */}
          <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 font-mono">
                1. 제주 3개 부지 프리셋 선택
              </span>
              <span className="text-[11px] font-mono text-slate-400">SMP 137 + REC 87.6</span>
            </div>

            <div className="space-y-2">
              {loadingPresets ? (
                <div className="text-xs text-slate-400 py-4 text-center">프리셋 로딩 중...</div>
              ) : (
                presets.map((p) => {
                  const isSelected = p.id === selectedPresetId;
                  return (
                    <button
                      key={p.id}
                      onClick={() => handlePresetSelect(p)}
                      className={`w-full text-left p-3 rounded-md border transition-all ${
                        isSelected
                          ? 'border-solar-500 bg-solar-50/50 shadow-sm ring-1 ring-solar-500'
                          : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50/50'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900 text-xs">{p.name}</span>
                        <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                          isSelected ? 'bg-solar-600 text-white' : 'bg-slate-100 text-slate-600'
                        }`}>
                          {p.id}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1 font-mono flex items-center justify-between">
                        <span>위도 {p.lat}°N / 경도 {p.lon}°E</span>
                        <span>DC {(p.module_count * 0.625).toFixed(1)} kW</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Sliders Control Panel */}
          <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <div className="flex items-center space-x-1.5 text-xs font-bold uppercase tracking-wider text-slate-700 font-mono">
                <Sliders className="w-3.5 h-3.5 text-slate-500" />
                <span>2. 실시간 물리 설계 파라미터</span>
              </div>
              <span className="text-[10px] font-mono text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                디바운스 150ms 즉각 연동
              </span>
            </div>

            {/* Module Count */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-slate-600 font-medium">모듈 수량 (625W 상용 N타입)</span>
                <span className="font-mono font-bold text-slate-900">
                  {moduleCount}장 <span className="text-slate-400 font-normal">({(moduleCount * 0.625).toFixed(1)} kW DC)</span>
                </span>
              </div>
              <input
                type="range"
                min="40"
                max="320"
                step="20"
                value={moduleCount}
                onChange={(e) => setModuleCount(Number(e.target.value))}
                className="w-full accent-solar-600 h-1.5 bg-slate-200 rounded-lg cursor-pointer"
              />
              <div className="flex justify-between text-[10px] font-mono text-slate-400">
                <span>40장 (25 kW)</span>
                <span>160장 기본 (100 kW)</span>
                <span>320장 (200 kW)</span>
              </div>
            </div>

            {/* Tilt Angle */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-slate-600 font-medium">패널 경사각 (Tilt)</span>
                <span className="font-mono font-bold text-solar-600">{tiltDeg.toFixed(1)}°</span>
              </div>
              <input
                type="range"
                min="0"
                max="45"
                step="1"
                value={tiltDeg}
                onChange={(e) => setTiltDeg(Number(e.target.value))}
                className="w-full accent-solar-600 h-1.5 bg-slate-200 rounded-lg cursor-pointer"
              />
              <div className="flex justify-between text-[10px] font-mono text-slate-400">
                <span>0° (수평)</span>
                <span>25° (제주 최적)</span>
                <span>45°</span>
              </div>
            </div>

            {/* Azimuth Angle */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-slate-600 font-medium">설치 방위각 (Azimuth)</span>
                <span className="font-mono font-bold text-slate-900">
                  {azimuthDeg.toFixed(0)}° {azimuthDeg === 180 ? '(정남)' : azimuthDeg < 180 ? '(남동)' : '(남서)'}
                </span>
              </div>
              <input
                type="range"
                min="90"
                max="270"
                step="5"
                value={azimuthDeg}
                onChange={(e) => setAzimuthDeg(Number(e.target.value))}
                className="w-full accent-solar-600 h-1.5 bg-slate-200 rounded-lg cursor-pointer"
              />
              <div className="flex justify-between text-[10px] font-mono text-slate-400">
                <span>90° (정동)</span>
                <span>180° (정남)</span>
                <span>270° (정서)</span>
              </div>
            </div>

            {/* Sun Time Preview Slider (Shadow visualization) */}
            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              <div className="flex justify-between text-xs">
                <span className="text-slate-600 font-medium flex items-center space-x-1">
                  <Sun className="w-3.5 h-3.5 text-solar-500" />
                  <span>3D 태양 시각 그림자 프리뷰</span>
                </span>
                <span className="font-mono font-bold text-slate-900">
                  {Math.floor(sunHour).toString().padStart(2, '0')}:{(Math.round((sunHour % 1) * 60)).toString().padStart(2, '0')}
                </span>
              </div>
              <input
                type="range"
                min="6"
                max="18"
                step="0.25"
                value={sunHour}
                onChange={(e) => setSunHour(Number(e.target.value))}
                className="w-full accent-amber-500 h-1.5 bg-slate-200 rounded-lg cursor-pointer"
              />
              <div className="flex justify-between text-[10px] font-mono text-slate-400">
                <span>06:00 (일출)</span>
                <span>12:00 (남중)</span>
                <span>18:00 (일몰)</span>
              </div>
            </div>
          </div>

          {/* Scenario A Multi-Agent Trigger Button */}
          <div className="bg-slate-900 text-white p-4 rounded-lg border border-slate-800 shadow-md space-y-3">
            <div className="flex items-center space-x-2">
              <Sparkles className="w-4 h-4 text-solar-500" />
              <span className="text-xs font-bold uppercase tracking-wider font-mono text-slate-200">
                시나리오 A: AI 투자 타당성 검토
              </span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Design Agent와 Business Agent가 순차적으로 물리 발전량 시뮬레이션 및 0/5/10% 제주 출력제어 시나리오를 연계 분석하고, Pydantic 무결성 검증을 거친 종합 투자 리포트를 작성합니다.
            </p>
            <button
              onClick={handleRunAgentScenarioA}
              disabled={agentRunning}
              className={`w-full py-2.5 px-4 rounded text-xs font-semibold flex items-center justify-center space-x-2 transition-all ${
                agentRunning
                  ? 'bg-slate-800 text-slate-400 cursor-not-allowed border border-slate-700'
                  : 'bg-solar-600 hover:bg-solar-500 text-slate-950 font-bold shadow-md'
              }`}
            >
              {agentRunning ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-slate-400 border-t-transparent rounded-full animate-spin"></div>
                  <span>에이전트 협업 분석 진행 중 (SSE)...</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>AI 투자 검토 실행 (시나리오 A)</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Right Column: 3D Digital Twin Viewport & Real-Time Financial Dashboards (8 cols) */}
        <div className="lg:col-span-8 space-y-5">
          {/* 3D Digital Twin Viewport */}
          <div className="h-[360px] w-full rounded-lg overflow-hidden shadow-sm">
            <SolarArray3D
              moduleCount={moduleCount}
              tiltDeg={tiltDeg}
              azimuthDeg={azimuthDeg}
              sunHour={sunHour}
              siteName={siteName}
            />
          </div>

          {/* Key Financial & Physical KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-sm">
              <span className="text-[11px] text-slate-500 font-medium">연간 예상 발전량</span>
              <div className="text-base font-bold text-slate-900 font-mono mt-1 tabular-nums">
                {simResult ? Math.round(simResult.annual_generation_kwh).toLocaleString() : '---'}
                <span className="text-xs font-normal text-slate-500 ml-1">kWh</span>
              </div>
              <div className="text-[10px] text-slate-400 font-mono mt-0.5">비제약 기준</div>
            </div>

            <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-sm">
              <span className="text-[11px] text-slate-500 font-medium">설비 이용률 (CF)</span>
              <div className="text-base font-bold text-slate-900 font-mono mt-1 tabular-nums">
                {simResult ? (simResult.capacity_factor * 100).toFixed(2) : '---'}
                <span className="text-xs font-normal text-slate-500 ml-1">%</span>
              </div>
              <div className="text-[10px] text-emerald-600 font-mono mt-0.5">정상 적합 범위</div>
            </div>

            <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-sm">
              <span className="text-[11px] text-slate-500 font-medium">20년 NPV (0% 제약)</span>
              <div className="text-base font-bold text-solar-600 font-mono mt-1 tabular-nums">
                {baseScenario ? `₩${Math.round(baseScenario.npv_krw / 1_000_000).toLocaleString()}` : '---'}
                <span className="text-xs font-normal text-slate-500 ml-1">백만원</span>
              </div>
              <div className="text-[10px] text-slate-400 font-mono mt-0.5">할인율 5% 기준</div>
            </div>

            <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-sm">
              <span className="text-[11px] text-slate-500 font-medium">내부수익률 (IRR)</span>
              <div className="text-base font-bold text-slate-900 font-mono mt-1 tabular-nums">
                {baseScenario?.irr_pct !== undefined ? `${baseScenario.irr_pct}%` : '---'}
              </div>
              <div className="text-[10px] text-emerald-600 font-mono mt-0.5">기준금리 상회</div>
            </div>

            <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-sm col-span-2 sm:col-span-1">
              <span className="text-[11px] text-slate-500 font-medium">투자회수기간</span>
              <div className="text-base font-bold text-slate-900 font-mono mt-1 tabular-nums">
                {baseScenario ? `${baseScenario.payback_years}` : '---'}
                <span className="text-xs font-normal text-slate-500 ml-1">년</span>
              </div>
              <div className="text-[10px] text-slate-400 font-mono mt-0.5">CAPEX 1.3억원</div>
            </div>
          </div>

          {/* Curtailment Scenarios Comparison Table & Charts */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Curtailment Scenario Chart */}
            <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 font-mono">
                  제주 출력제어 시나리오별 20년 순현재가치(NPV) 비교
                </span>
                <span className="text-[10px] font-mono text-slate-400">단위: 백만원</span>
              </div>

              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={curtailmentBarData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                    <XAxis dataKey="scenario" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#64748B' }} />
                    <Tooltip
                      formatter={(val: any) => [`₩${val}백만원`, 'NPV']}
                      contentStyle={{ backgroundColor: '#0F172A', border: 'none', borderRadius: '4px', color: '#F8FAFC', fontSize: '11px', fontFamily: 'monospace' }}
                    />
                    <Bar dataKey="npv_million" radius={[3, 3, 0, 0]}>
                      {curtailmentBarData.map((entry, index) => (
                        <Cell
                          key={`cell-${index}`}
                          fill={index === 0 ? '#059669' : index === 1 ? '#D97706' : '#DC2626'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <p className="text-[11px] text-slate-500 font-mono">
                * 10% 출력제어 시 20년간 NPV 약 ₩{curtailmentBarData[2]?.loss_million || 0}백만원 손실 발생
              </p>
            </div>

            {/* Monthly Generation Profile */}
            <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 font-mono">
                  월별 예상 발전량 프로파일 (pvlib 시뮬레이션)
                </span>
                <span className="text-[10px] font-mono text-slate-400">단위: kWh</span>
              </div>

              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthlyChartData} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                    <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#475569' }} interval={1} />
                    <YAxis tick={{ fontSize: 10, fill: '#64748B' }} />
                    <Tooltip
                      formatter={(val: any) => [`${Number(val).toLocaleString()} kWh`, '발전량']}
                      contentStyle={{ backgroundColor: '#0F172A', border: 'none', borderRadius: '4px', color: '#F8FAFC', fontSize: '11px', fontFamily: 'monospace' }}
                    />
                    <Bar dataKey="generation_kwh" fill="#1E293B" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <p className="text-[11px] text-slate-500 font-mono">
                * 봄/초여름(4~5월) 피크 및 장마철/겨울철 변동성 반영
              </p>
            </div>
          </div>

          {/* Curtailment Detailed Numerical Table */}
          <div className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 font-mono">
                3. 제주 출력제어 시나리오별 재무 손실 정량 지표 테이블
              </span>
              <span className="text-[11px] font-mono text-slate-500">
                단위 단가: ₩{simResult?.financials.effective_unit_price_krw_per_kwh.toFixed(1) || 224.6} / kWh
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-100 text-slate-700 font-mono border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">출력제어율</th>
                    <th className="py-2 px-3">연간 발전량 (kWh)</th>
                    <th className="py-2 px-3">1년차 매출액 (원)</th>
                    <th className="py-2 px-3">연간 매출 손실액</th>
                    <th className="py-2 px-3">20년 NPV (원)</th>
                    <th className="py-2 px-3">NPV 순손실</th>
                    <th className="py-2 px-3">IRR (%)</th>
                    <th className="py-2 px-3">투자회수기간</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums text-slate-800">
                  {simResult?.curtailment_scenarios.map((sc, idx) => (
                    <tr key={`sc-${idx}`} className={idx === 0 ? 'bg-emerald-50/30' : idx === 2 ? 'bg-coral-50/20' : ''}>
                      <td className="py-2 px-3 font-semibold">
                        <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] ${
                          idx === 0 ? 'bg-emerald-100 text-emerald-800' : idx === 1 ? 'bg-solar-100 text-solar-800' : 'bg-coral-100 text-coral-800'
                        }`}>
                          {sc.curtailment_pct}
                        </span>
                      </td>
                      <td className="py-2 px-3">{Math.round(sc.annual_generation_kwh).toLocaleString()}</td>
                      <td className="py-2 px-3">₩{Math.round(sc.annual_revenue_year1_krw).toLocaleString()}</td>
                      <td className="py-2 px-3 text-coral-600">
                        {sc.annual_revenue_loss_krw > 0 ? `-₩${Math.round(sc.annual_revenue_loss_krw).toLocaleString()} (${sc.revenue_loss_pct}%)` : '₩0'}
                      </td>
                      <td className="py-2 px-3 font-semibold">₩{Math.round(sc.npv_krw).toLocaleString()}</td>
                      <td className="py-2 px-3 text-coral-600">
                        {sc.npv_loss_krw > 0 ? `-₩${Math.round(sc.npv_loss_krw).toLocaleString()}` : '₩0'}
                      </td>
                      <td className="py-2 px-3 font-semibold">{sc.irr_pct !== null ? `${sc.irr_pct}%` : 'N/A'}</td>
                      <td className="py-2 px-3">{sc.payback_years}년</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Slide-over Drawer for Scenario A Agent Collaboration Log */}
      {isAgentDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-sm transition-opacity">
          <div className="w-full max-w-xl bg-white h-full shadow-2xl flex flex-col border-l border-slate-200">
            {/* Drawer Header */}
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center space-x-2">
                <Sparkles className="w-4 h-4 text-solar-500" />
                <h3 className="font-bold text-sm tracking-tight">AI 투자 검토 에이전트 스트리밍 (시나리오 A)</h3>
              </div>
              <button
                onClick={() => setIsAgentDrawerOpen(false)}
                className="p-1 text-slate-400 hover:text-white rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Workflow Progress Breadcrumb */}
            <div className="bg-slate-100 p-3 border-b border-slate-200 text-xs font-mono flex items-center justify-between">
              <div className="flex items-center space-x-1">
                <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-semibold">1. Design Agent</span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">2. Business Agent</span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                <span className="px-2 py-0.5 rounded bg-purple-100 text-purple-800 font-semibold">3. Pydantic Validator</span>
              </div>
              <div>
                {validationPassed === true && (
                  <span className="flex items-center space-x-1 text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 font-bold">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>무결성 통과</span>
                  </span>
                )}
              </div>
            </div>

            {/* Drawer Body (Logs & Report) */}
            <div className="p-4 flex-1 overflow-y-auto space-y-4">
              {/* Event Timeline */}
              <div className="space-y-2">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider font-mono">
                  실시간 도구 호출 및 에이전트 이벤트 ({agentEvents.length}건)
                </span>

                {agentEvents.map((ev, idx) => {
                  if (ev.event_type === 'tool_call') {
                    return (
                      <Accordion
                        key={`ev-${idx}`}
                        title={`[Tool Call] ${ev.payload.tool_name}`}
                        subtitle={`Agent: ${ev.agent}`}
                        badge="INPUT ARGS"
                        badgeColor="amber"
                        data={ev.payload.args}
                      />
                    );
                  }
                  if (ev.event_type === 'tool_result') {
                    return (
                      <Accordion
                        key={`ev-${idx}`}
                        title={`[Tool Return] ${ev.payload.tool_name}`}
                        subtitle={`Agent: ${ev.agent}`}
                        badge="DETERMINISTIC RESULT"
                        badgeColor="emerald"
                        data={ev.payload.result}
                        defaultOpen={idx === agentEvents.length - 1}
                      />
                    );
                  }
                  if (ev.event_type === 'validation') {
                    return (
                      <div key={`ev-${idx}`} className="p-3 bg-slate-900 text-slate-100 rounded border border-slate-800 font-mono text-xs">
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="font-bold text-emerald-400 flex items-center space-x-1">
                            <ShieldCheck className="w-4 h-4" />
                            <span>Pydantic Deterministic Validator</span>
                          </span>
                          <span className="text-[10px] bg-emerald-950 text-emerald-300 px-1.5 py-0.5 rounded border border-emerald-800">
                            통과: {ev.payload.validation_passed ? 'YES' : 'NO'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-300">{ev.payload.summary}</p>
                      </div>
                    );
                  }
                  return null;
                })}
              </div>

              {/* Final Synthesis Report */}
              {agentSummary && (
                <div className="p-4 bg-slate-50 rounded-lg border border-slate-200 text-xs text-slate-800 leading-relaxed font-sans space-y-2">
                  <div className="flex items-center space-x-2 text-slate-900 font-bold border-b border-slate-200 pb-2">
                    <Sparkles className="w-4 h-4 text-solar-600" />
                    <span>최종 AI 투자 타당성 브리핑 (LLM 의사결정)</span>
                  </div>
                  <div className="whitespace-pre-wrap font-mono text-[11px] bg-white p-3 rounded border border-slate-100 shadow-inner">
                    {agentSummary}
                  </div>
                </div>
              )}
            </div>

            {/* Drawer Footer */}
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-between items-center text-xs font-mono">
              <span className="text-slate-500">
                {agentRunning ? '스트리밍 수신 중...' : '검토 완료'}
              </span>
              <button
                onClick={() => setIsAgentDrawerOpen(false)}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded font-medium"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
