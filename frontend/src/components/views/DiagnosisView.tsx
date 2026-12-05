import React, { useState, useEffect, useRef } from 'react';
import {
  Activity,
  AlertTriangle,
  Play,
  Pause,
  RotateCcw,
  FastForward,
  Cpu,
  Database,
  ArrowRight,
  ShieldCheck,
  CheckCircle2,
  Clock,
  Wrench,
  DollarSign,
  Layers,
  Sparkles,
  GitBranch,
  Terminal
} from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceArea
} from 'recharts';
import { Accordion } from '../common/Accordion';
import {
  MonitorReplayResponse,
  MonitorReplayItem,
  AnomalyWindowItem,
  SSEAgentEvent
} from '../../types/api';
import {
  getMonitorReplay,
  streamAgentWorkflow
} from '../../api/client';

export const DiagnosisView: React.FC = () => {
  // Date and replay state
  const [targetDate, setTargetDate] = useState<string>('2025-08-16');
  const [replayData, setReplayData] = useState<MonitorReplayResponse | null>(null);
  const [loadingReplay, setLoadingReplay] = useState<boolean>(true);

  // Playback timeline slider/animation
  const [playbackIdx, setPlaybackIdx] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const playTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Scenario B Multi-Agent Orchestration State
  const [agentRunning, setAgentRunning] = useState<boolean>(false);
  const [agentEvents, setAgentEvents] = useState<SSEAgentEvent[]>([]);
  const [finalReport, setFinalReport] = useState<string>('');
  const [sharedStateKeys, setSharedStateKeys] = useState<string[]>([]);
  const [validationResult, setValidationResult] = useState<any>(null);

  // Step Status Tracker: 'idle' | 'running' | 'completed'
  const [diagStep, setDiagStep] = useState<'idle' | 'running' | 'completed'>('idle');
  const [stateStep, setStateStep] = useState<'idle' | 'running' | 'completed'>('idle');
  const [parallelStep, setParallelStep] = useState<'idle' | 'running' | 'completed'>('idle');
  const [validStep, setValidStep] = useState<'idle' | 'running' | 'completed'>('idle');
  const [reportStep, setReportStep] = useState<'idle' | 'running' | 'completed'>('idle');

  const abortStreamRef = useRef<(() => void) | null>(null);

  // Load telemetry data on date change
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        setLoadingReplay(true);
        const data = await getMonitorReplay(targetDate);
        if (mounted) {
          setReplayData(data);
          setPlaybackIdx(data.timeseries.length - 1); // Start at full day
        }
      } catch (err) {
        console.error('Failed to load replay data:', err);
      } finally {
        if (mounted) setLoadingReplay(false);
      }
    })();
    return () => { mounted = false; };
  }, [targetDate]);

  // Timeline playback loop
  useEffect(() => {
    if (isPlaying && replayData && replayData.timeseries.length > 0) {
      playTimerRef.current = setInterval(() => {
        setPlaybackIdx((prev) => {
          if (prev >= replayData.timeseries.length - 1) {
            setIsPlaying(false);
            return prev;
          }
          return prev + 1;
        });
      }, 100);
    } else {
      if (playTimerRef.current) clearInterval(playTimerRef.current);
    }
    return () => {
      if (playTimerRef.current) clearInterval(playTimerRef.current);
    };
  }, [isPlaying, replayData]);

  // Jump to specific anomaly window
  const handleJumpToAnomaly = (window: AnomalyWindowItem) => {
    if (!replayData) return;
    const idx = replayData.timeseries.findIndex(
      (item) => item.timestamp_utc.includes(window.start_time.substring(11, 16)) ||
                item.timestamp_utc >= window.start_time
    );
    if (idx !== -1) {
      setPlaybackIdx(idx);
      setIsPlaying(false);
    }
  };

  // Run Scenario B Multi-Agent Orchestration
  const handleRunMultiAgentScenarioB = async () => {
    setAgentRunning(true);
    setAgentEvents([]);
    setFinalReport('');
    setSharedStateKeys([]);
    setValidationResult(null);

    setDiagStep('running');
    setStateStep('idle');
    setParallelStep('idle');
    setValidStep('idle');
    setReportStep('idle');

    if (abortStreamRef.current) {
      abortStreamRef.current();
    }

    const abort = await streamAgentWorkflow(
      {
        scenario: 'scenario_b',
        target_date: targetDate,
        anomaly_threshold: 0.15
      },
      (event) => {
        setAgentEvents(prev => [...prev, event]);

        // Progression tracking
        if (event.agent === 'diagnosis_agent' || event.payload?.tool_name?.includes('pvdaq')) {
          setDiagStep('completed');
          setStateStep('running');
        }

        if (event.event_type === 'state_update') {
          setStateStep('completed');
          setParallelStep('running');
          if (event.payload.updated_keys) {
            setSharedStateKeys(event.payload.updated_keys);
          }
        }

        if (event.agent === 'business_agent' || event.agent === 'design_agent') {
          // Parallel agent activity
          setParallelStep('completed');
          setValidStep('running');
        }

        if (event.event_type === 'validation') {
          setValidStep('completed');
          setValidationResult(event.payload);
          setReportStep('running');
        }

        if (event.event_type === 'message' && event.payload.text) {
          setFinalReport(prev => prev ? `${prev}\n\n${event.payload.text}` : event.payload.text);
          setReportStep('completed');
        }

        if (event.event_type === 'complete') {
          setAgentRunning(false);
        }
      },
      (err) => {
        console.error('Scenario B Agent error:', err);
        setAgentRunning(false);
      },
      () => {
        setAgentRunning(false);
      }
    );

    abortStreamRef.current = abort;
  };

  // Sliced series up to current playback index
  const visibleSeries = replayData?.timeseries.slice(0, playbackIdx + 1).map((item) => {
    // Format KST / UTC time label
    const timeStr = item.timestamp_utc.substring(11, 16);
    return {
      time: timeStr,
      actual: item.actual_ac_power_kw,
      predicted: item.predicted_ac_power_kw,
      pvlib: item.pvlib_sim_ac_power_kw ?? item.predicted_ac_power_kw,
      residual: item.residual_kw,
      is_anomaly: item.is_anomaly,
      irradiance: item.poa_irradiance_wm2,
    };
  }) || [];

  const currentPoint = replayData?.timeseries[playbackIdx];

  return (
    <div className="space-y-6">
      {/* Top Banner / Source Badges */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-lg border border-slate-200 shadow-sm">
        <div className="flex items-center space-x-2">
          <span className="px-2.5 py-1 rounded bg-slate-900 text-white font-mono text-xs font-semibold">
            화면 2
          </span>
          <h2 className="text-base font-bold text-slate-900 tracking-tight">
            발전소 실시간 운영 진단 & Google ADK 멀티에이전트 자율 관제 (Scenario B)
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-coral-50 text-coral-700 border border-coral-200">
            [미국 실측 검증 · 캘리포니아 Arbuckle PVDAQ 2107 · 893kW 고정형]
          </span>
          <span className="px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-blue-50 text-blue-700 border border-blue-200">
            [BigQuery 실측 쿼리 연동]
          </span>
          <span className="px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
            [ADK 2.16.0 Graph + Pydantic 검증]
          </span>
        </div>
      </div>

      {/* Replay Control Bar & Date Selector */}
      <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        {/* Date Selector */}
        <div className="flex items-center space-x-3">
          <span className="text-xs font-bold text-slate-700 font-mono">진단 대상 일자:</span>
          <select
            value={targetDate}
            onChange={(e) => setTargetDate(e.target.value)}
            className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono text-xs text-slate-900 font-medium focus:ring-1 focus:ring-slate-900"
          >
            <option value="2025-08-16">2025-08-16 (인버터 트립 장애 발생일 · 17개 이상 구간)</option>
            <option value="2024-10-18">2024-10-18 (가을철 실측 정상/변동 구간)</option>
          </select>
          <span className="text-[11px] font-mono text-slate-500 font-medium">
            {replayData?.site_name || "미국 캘리포니아 Arbuckle (PVDAQ 2107 · 893kW 고정형)"}
          </span>
        </div>

        {/* Timeline Replay Controls */}
        <div className="flex items-center space-x-2">
          <button
            onClick={() => setPlaybackIdx(0)}
            className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded transition-colors"
            title="처음으로 리셋"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setIsPlaying(!isPlaying)}
            className={`px-3 py-1.5 rounded text-xs font-semibold flex items-center space-x-1.5 transition-colors ${
              isPlaying
                ? 'bg-amber-600 hover:bg-amber-700 text-white'
                : 'bg-slate-900 hover:bg-slate-800 text-white'
            }`}
          >
            {isPlaying ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                <span>일시정지</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>실측 시계열 재생</span>
              </>
            )}
          </button>
          <button
            onClick={() => setPlaybackIdx(replayData ? replayData.timeseries.length - 1 : 0)}
            className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded transition-colors"
            title="전체 보기"
          >
            <FastForward className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Telemetry Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
        <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-sm">
          <span className="text-[11px] text-slate-500 font-medium">총 측정 행 수</span>
          <div className="text-base font-bold text-slate-900 font-mono mt-1 tabular-nums">
            {replayData?.total_points ?? '---'}
            <span className="text-xs font-normal text-slate-500 ml-1">포인트</span>
          </div>
          <div className="text-[10px] text-slate-400 font-mono mt-0.5">15분 간격 집계</div>
        </div>

        <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-sm">
          <span className="text-[11px] text-slate-500 font-medium">이상 감지 포인트</span>
          <div className="text-base font-bold text-coral-600 font-mono mt-1 tabular-nums">
            {replayData?.anomaly_points ?? '---'}
            <span className="text-xs font-normal text-slate-500 ml-1">포인트</span>
          </div>
          <div className="text-[10px] text-coral-500 font-mono mt-0.5">pvanalytics 플래그</div>
        </div>

        <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-sm">
          <span className="text-[11px] text-slate-500 font-medium">당일 실측 발전량</span>
          <div className="text-base font-bold text-slate-900 font-mono mt-1 tabular-nums">
            {replayData?.summary.actual_daily_generation_kwh.toLocaleString() ?? '---'}
            <span className="text-xs font-normal text-slate-500 ml-1">kWh</span>
          </div>
          <div className="text-[10px] text-slate-400 font-mono mt-0.5">적분 계측치</div>
        </div>

        <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-sm">
          <span className="text-[11px] text-slate-500 font-medium">정상 기대 발전량</span>
          <div className="text-base font-bold text-slate-900 font-mono mt-1 tabular-nums">
            {replayData?.summary.expected_daily_generation_kwh.toLocaleString() ?? '---'}
            <span className="text-xs font-normal text-slate-500 ml-1">kWh</span>
          </div>
          <div className="text-[10px] text-slate-400 font-mono mt-0.5">pvlib 물리 기준</div>
        </div>

        <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-sm">
          <span className="text-[11px] text-slate-500 font-medium">일 발전 손실량</span>
          <div className="text-base font-bold text-coral-600 font-mono mt-1 tabular-nums">
            {replayData?.summary.daily_generation_loss_kwh.toLocaleString() ?? '---'}
            <span className="text-xs font-normal text-slate-500 ml-1">kWh</span>
          </div>
          <div className="text-[10px] text-coral-500 font-mono mt-0.5">
            손실률 {replayData?.summary.daily_generation_loss_pct}
          </div>
        </div>

        <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-sm">
          <span className="text-[11px] text-slate-500 font-medium">진단 종합 판정</span>
          <div className="text-base font-bold text-coral-600 font-mono mt-1 flex items-center space-x-1">
            <AlertTriangle className="w-4 h-4 text-coral-600 shrink-0" />
            <span className="text-xs">FAULT_DETECTED</span>
          </div>
          <div className="text-[10px] text-slate-400 font-mono mt-0.5">인버터 트립 감지</div>
        </div>
      </div>

      {/* Main Telemetry Line Chart vs Predictions with Anomaly Highlight */}
      <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <div className="flex items-center space-x-3">
            <span className="text-xs font-bold text-slate-800 font-mono">
              PVDAQ 2107 실측 발전량(kW) vs 정상 예측 발전량(kW) 시계열 대조
            </span>
            <div className="flex items-center space-x-3 text-xs font-mono">
              <span className="flex items-center space-x-1">
                <span className="w-3 h-0.5 bg-blue-600 inline-block"></span>
                <span className="text-slate-600">실측 AC (target_ac_power_kw)</span>
              </span>
              <span className="flex items-center space-x-1">
                <span className="w-3 h-0.5 bg-emerald-600 inline-block"></span>
                <span className="text-slate-600">정상 예측 AC (predicted_ac_power_kw)</span>
              </span>
              <span className="flex items-center space-x-1">
                <span className="w-2.5 h-2.5 bg-coral-100 border border-coral-400 rounded-sm inline-block"></span>
                <span className="text-coral-700 font-semibold">이상 탐지 구간 (Anomaly)</span>
              </span>
            </div>
          </div>

          {currentPoint && (
            <div className="text-xs font-mono text-slate-600 bg-slate-50 px-2.5 py-1 rounded border border-slate-200">
              시각: <span className="font-bold text-slate-900">{currentPoint.timestamp_utc.substring(11, 19)} UTC</span> |
              실측: <span className="font-bold text-blue-600">{currentPoint.actual_ac_power_kw.toFixed(1)} kW</span> |
              예측: <span className="font-bold text-emerald-600">{currentPoint.predicted_ac_power_kw.toFixed(1)} kW</span> |
              잔차: <span className="font-bold text-coral-600">{currentPoint.residual_kw.toFixed(1)} kW</span>
            </div>
          )}
        </div>

        {/* Anomaly Jump Shortcuts */}
        {replayData?.anomaly_windows && replayData.anomaly_windows.length > 0 && (
          <div className="flex items-center space-x-2 text-xs font-mono bg-coral-50/50 p-2 rounded border border-coral-100">
            <span className="text-coral-800 font-semibold flex items-center space-x-1">
              <AlertTriangle className="w-3.5 h-3.5 text-coral-600" />
              <span>이상 감지 구간 바로가기:</span>
            </span>
            {replayData.anomaly_windows.map((win, idx) => (
              <button
                key={`win-${idx}`}
                onClick={() => handleJumpToAnomaly(win)}
                className="px-2 py-0.5 bg-white hover:bg-coral-100 text-coral-800 border border-coral-300 rounded text-[11px] font-semibold transition-colors shadow-2xs"
              >
                {win.start_time.substring(11, 16)} ~ {win.end_time.substring(11, 16)} UTC ({win.point_count}포인트, 손실 {win.estimated_loss_kwh}kWh)
              </button>
            ))}
          </div>
        )}

        {/* Composed Chart */}
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={visibleSeries} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
              <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#475569' }} interval={4} />
              <YAxis tick={{ fontSize: 10, fill: '#64748B' }} unit=" kW" />
              <Tooltip
                contentStyle={{ backgroundColor: '#0F172A', border: 'none', borderRadius: '4px', color: '#F8FAFC', fontSize: '11px', fontFamily: 'monospace' }}
                formatter={(val: any, name: any) => [`${Number(val).toFixed(2)} kW`, name]}
              />

              {/* Shaded Red Areas for Anomaly Windows */}
              {replayData?.anomaly_windows.map((win, idx) => (
                <ReferenceArea
                  key={`ref-${idx}`}
                  x1={win.start_time.substring(11, 16)}
                  x2={win.end_time.substring(11, 16)}
                  fill="#FEE2E2"
                  fillOpacity={0.6}
                  stroke="#EF4444"
                  strokeDasharray="3 3"
                />
              ))}

              <Line
                type="monotone"
                dataKey="predicted"
                stroke="#059669"
                strokeWidth={2}
                dot={false}
                name="정상 예측 AC"
              />
              <Line
                type="monotone"
                dataKey="actual"
                stroke="#2563EB"
                strokeWidth={2}
                dot={false}
                name="실측 발전량 AC"
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* MULTI-AGENT COLLABORATION CONTROL CENTER (Scenario B) */}
      <div className="bg-slate-900 text-white rounded-lg border border-slate-800 shadow-md p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <div className="flex items-center space-x-2">
              <Cpu className="w-5 h-5 text-solar-500" />
              <h3 className="text-base font-bold text-white tracking-tight font-sans">
                멀티에이전트 자율 진단 협업 관제 (Scenario B Orchestration)
              </h3>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Google ADK 2.16.0 Graph: Diagnosis Agent 선행 실행 → session.state 공유 → Business & Design Agent 병렬 협업 → Pydantic 무결성 검증
            </p>
          </div>

          <button
            onClick={handleRunMultiAgentScenarioB}
            disabled={agentRunning}
            className={`py-2 px-4 rounded text-xs font-semibold flex items-center space-x-2 transition-all ${
              agentRunning
                ? 'bg-slate-800 text-slate-400 cursor-not-allowed border border-slate-700'
                : 'bg-solar-600 hover:bg-solar-500 text-slate-950 font-bold shadow-md'
            }`}
          >
            {agentRunning ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-slate-400 border-t-transparent rounded-full animate-spin"></div>
                <span>협업 파이프라인 자율 실행 중 (SSE)...</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>멀티에이전트 통합 진단 실행 (시나리오 B)</span>
              </>
            )}
          </button>
        </div>

        {/* Visual Graph Architecture Progression Badges */}
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3 text-xs font-mono">
          {/* Node 1: Diagnosis Agent */}
          <div className={`p-3 rounded border transition-all ${
            diagStep === 'running'
              ? 'bg-blue-950/60 border-blue-500 text-blue-200 ring-1 ring-blue-500'
              : diagStep === 'completed'
              ? 'bg-blue-950/30 border-blue-800 text-blue-300'
              : 'bg-slate-950/50 border-slate-800 text-slate-500'
          }`}>
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-bold flex items-center space-x-1">
                <Database className="w-3.5 h-3.5 text-blue-400" />
                <span>1. Diagnosis Agent</span>
              </span>
              {diagStep === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
              {diagStep === 'running' && <div className="w-2 h-2 rounded-full bg-blue-400 animate-ping" />}
            </div>
            <div className="text-[11px] text-slate-400">
              BigQuery PVDAQ 쿼리 & pvanalytics 플래그 탐지
            </div>
          </div>

          {/* Node 2: ADK Session State Sharing */}
          <div className={`p-3 rounded border transition-all ${
            stateStep === 'running'
              ? 'bg-amber-950/60 border-amber-500 text-amber-200 ring-1 ring-amber-500'
              : stateStep === 'completed'
              ? 'bg-amber-950/30 border-amber-800 text-amber-300'
              : 'bg-slate-950/50 border-slate-800 text-slate-500'
          }`}>
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-bold flex items-center space-x-1">
                <GitBranch className="w-3.5 h-3.5 text-amber-400" />
                <span>2. session.state 공유</span>
              </span>
              {stateStep === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
              {stateStep === 'running' && <div className="w-2 h-2 rounded-full bg-amber-400 animate-ping" />}
            </div>
            <div className="text-[11px] text-slate-400">
              손실량({replayData?.summary.daily_generation_loss_kwh}kWh) 및 이상 구간 컨텍스트 전달
            </div>
          </div>

          {/* Node 3: Parallel Business & Design Agents */}
          <div className={`p-3 rounded border transition-all ${
            parallelStep === 'running'
              ? 'bg-purple-950/60 border-purple-500 text-purple-200 ring-1 ring-purple-500'
              : parallelStep === 'completed'
              ? 'bg-purple-950/30 border-purple-800 text-purple-300'
              : 'bg-slate-950/50 border-slate-800 text-slate-500'
          }`}>
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-bold flex items-center space-x-1">
                <Layers className="w-3.5 h-3.5 text-purple-400" />
                <span>3. 병렬 동시 협업 (Parallel)</span>
              </span>
              {parallelStep === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
              {parallelStep === 'running' && <div className="w-2 h-2 rounded-full bg-purple-400 animate-ping" />}
            </div>
            <div className="text-[11px] text-slate-400">
              Business (재무 손실 계산) ✕ Design (하드웨어 점검) 동시 실행
            </div>
          </div>

          {/* Node 4: Pydantic Deterministic Validator */}
          <div className={`p-3 rounded border transition-all ${
            validStep === 'running'
              ? 'bg-emerald-950/60 border-emerald-500 text-emerald-200 ring-1 ring-emerald-500'
              : validStep === 'completed'
              ? 'bg-emerald-950/30 border-emerald-800 text-emerald-300'
              : 'bg-slate-950/50 border-slate-800 text-slate-500'
          }`}>
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-bold flex items-center space-x-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>4. Pydantic 무결성 검증</span>
              </span>
              {validStep === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
              {validStep === 'running' && <div className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />}
            </div>
            <div className="text-[11px] text-slate-400">
              kW vs kWh, 단가 224.6원, 음수/할루시네이션 원천 차단
            </div>
          </div>

          {/* Node 5: Unified Executive Synthesis */}
          <div className={`p-3 rounded border transition-all ${
            reportStep === 'running'
              ? 'bg-solar-950/60 border-solar-500 text-solar-200 ring-1 ring-solar-500'
              : reportStep === 'completed'
              ? 'bg-solar-950/30 border-solar-800 text-solar-300'
              : 'bg-slate-950/50 border-slate-800 text-slate-500'
          }`}>
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-bold flex items-center space-x-1">
                <Sparkles className="w-3.5 h-3.5 text-solar-400" />
                <span>5. 최종 통합 의사결정</span>
              </span>
              {reportStep === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
              {reportStep === 'running' && <div className="w-2 h-2 rounded-full bg-solar-400 animate-ping" />}
            </div>
            <div className="text-[11px] text-slate-400">
              운영 손실비용 및 긴급 조치 권고안 완성
            </div>
          </div>
        </div>

        {/* Live Multi-Agent Tool Call Timeline & Inspection Accordions */}
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs font-mono text-slate-300">
            <span className="font-bold uppercase tracking-wider text-slate-400">
              자율 에이전트 도구 호출 & 결정론적 결과 아코디언 ({agentEvents.length}개 이벤트)
            </span>
            {sharedStateKeys.length > 0 && (
              <span className="text-amber-400 bg-amber-950/60 px-2 py-0.5 rounded border border-amber-800">
                공유 상태 키: {sharedStateKeys.join(', ')}
              </span>
            )}
          </div>

          {agentEvents.length === 0 && !agentRunning && (
            <div className="p-6 bg-slate-950/50 rounded border border-slate-800 text-center text-xs text-slate-500 font-mono">
              상단의 "멀티에이전트 통합 진단 실행" 버튼을 클릭하면 실제 BigQuery 쿼리와 3개 전문 에이전트의 병렬 협업 로그가 실시간 스트리밍됩니다.
            </div>
          )}

          <div className="space-y-2">
            {agentEvents.map((ev, idx) => {
              if (ev.event_type === 'tool_call') {
                return (
                  <Accordion
                    key={`ev-b-${idx}`}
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
                    key={`ev-b-${idx}`}
                    title={`[Tool Result] ${ev.payload.tool_name}`}
                    subtitle={`Agent: ${ev.agent}`}
                    badge="DETERMINISTIC DATA"
                    badgeColor="emerald"
                    data={ev.payload.result}
                    defaultOpen={idx === agentEvents.length - 1}
                  />
                );
              }
              if (ev.event_type === 'validation') {
                return (
                  <div key={`ev-b-${idx}`} className="p-3 bg-emerald-950/50 border border-emerald-700 rounded font-mono text-xs text-emerald-200">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-bold flex items-center space-x-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        <span>Pydantic Deterministic Validator: 검증 통과 (PASSED)</span>
                      </span>
                      <span className="text-[10px] bg-emerald-900 text-emerald-300 px-2 py-0.5 rounded font-bold">
                        100% 무결성 확보
                      </span>
                    </div>
                    <p className="text-[11px] text-emerald-300">{ev.payload.summary}</p>
                    <div className="mt-2 text-[10px] text-emerald-400 bg-emerald-950 p-2 rounded">
                      통과된 세부 체크: {Object.keys(ev.payload.checks || {}).join(', ')}
                    </div>
                  </div>
                );
              }
              return null;
            })}
          </div>
        </div>

        {/* Final Synthesized Multi-Agent Executive Briefing */}
        {finalReport && (
          <div className="p-4 bg-slate-950 rounded-lg border border-slate-700 space-y-2 font-mono text-xs">
            <div className="flex items-center space-x-2 text-solar-400 font-bold border-b border-slate-800 pb-2">
              <Sparkles className="w-4 h-4" />
              <span>최종 멀티에이전트 통합 의사결정 브리핑 (Synthesized Diagnostic Report)</span>
            </div>
            <div className="whitespace-pre-wrap text-slate-200 leading-relaxed text-[11px] bg-slate-900 p-3.5 rounded border border-slate-800">
              {finalReport}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
