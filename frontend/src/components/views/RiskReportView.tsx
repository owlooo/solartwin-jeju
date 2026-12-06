import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  AlertTriangle,
  Play,
  Pause,
  RotateCcw,
  FastForward,
  Database,
  GitBranch,
  Layers,
  ShieldCheck,
  Sparkles,
  CheckCircle2,
  Calendar,
} from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceArea,
} from 'recharts';
import { Accordion } from '../common/Accordion';
import {
  MonitorReplayResponse,
  AnomalyWindowItem,
  SSEAgentEvent,
} from '../../types/api';
import { getMonitorReplay, streamAgentWorkflow } from '../../api/client';

interface RiskReportViewProps {
  onBack: () => void;
}

type StepStatus = 'idle' | 'running' | 'completed';

export const RiskReportView: React.FC<RiskReportViewProps> = ({ onBack }) => {
  const [targetDate, setTargetDate] = useState<string>('2025-08-16');
  const [replayData, setReplayData] = useState<MonitorReplayResponse | null>(null);
  const [loadingReplay, setLoadingReplay] = useState<boolean>(true);

  const [playbackIdx, setPlaybackIdx] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const playTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Scenario B Multi-Agent state
  const [agentRunning, setAgentRunning] = useState<boolean>(false);
  const [agentEvents, setAgentEvents] = useState<SSEAgentEvent[]>([]);
  const [finalReport, setFinalReport] = useState<string>('');
  const [sharedStateKeys, setSharedStateKeys] = useState<string[]>([]);

  const [diagStep, setDiagStep] = useState<StepStatus>('idle');
  const [stateStep, setStateStep] = useState<StepStatus>('idle');
  const [parallelStep, setParallelStep] = useState<StepStatus>('idle');
  const [validStep, setValidStep] = useState<StepStatus>('idle');
  const [reportStep, setReportStep] = useState<StepStatus>('idle');

  const abortStreamRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        setLoadingReplay(true);
        const data = await getMonitorReplay(targetDate);
        if (mounted) {
          setReplayData(data);
          setPlaybackIdx(Math.max(0, data.timeseries.length - 1));
          setIsPlaying(false);
        }
      } catch (err) {
        console.error('Failed to load replay data:', err);
      } finally {
        if (mounted) setLoadingReplay(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [targetDate]);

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
      }, 90);
    } else if (playTimerRef.current) {
      clearInterval(playTimerRef.current);
    }
    return () => {
      if (playTimerRef.current) clearInterval(playTimerRef.current);
    };
  }, [isPlaying, replayData]);

  const handleJumpToAnomaly = (win: AnomalyWindowItem) => {
    if (!replayData) return;
    const idx = replayData.timeseries.findIndex(
      (item) =>
        item.timestamp_utc.includes(win.start_time.substring(11, 16)) ||
        item.timestamp_utc >= win.start_time
    );
    if (idx !== -1) {
      setPlaybackIdx(idx);
      setIsPlaying(false);
    }
  };

  const handleRunMultiAgentScenarioB = async () => {
    setAgentRunning(true);
    setAgentEvents([]);
    setFinalReport('');
    setSharedStateKeys([]);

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
        anomaly_threshold: 0.15,
      },
      (event) => {
        setAgentEvents((prev) => [...prev, event]);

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
          setParallelStep('completed');
          setValidStep('running');
        }
        if (event.event_type === 'validation') {
          setValidStep('completed');
          setReportStep('running');
        }
        if (event.event_type === 'message' && event.payload.text) {
          setFinalReport((prev) =>
            prev ? `${prev}\n\n${event.payload.text}` : event.payload.text
          );
          setReportStep('completed');
        }
        if (event.event_type === 'done' || event.event_type === 'complete') {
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

  const visibleSeries =
    replayData?.timeseries.slice(0, playbackIdx + 1).map((item) => ({
      time: item.timestamp_utc.substring(11, 16),
      actual: item.actual_ac_power_kw,
      predicted: item.predicted_ac_power_kw,
      residual: item.residual_kw,
    })) || [];

  const currentPoint = replayData?.timeseries[playbackIdx];

  const stepperNodes: {
    key: string;
    title: string;
    desc: string;
    status: StepStatus;
    icon: React.ReactNode;
  }[] = [
    {
      key: 'diag',
      title: '1. Diagnosis',
      desc: 'BigQuery 실측 쿼리 및 이상 구간 탐지',
      status: diagStep,
      icon: <Database className="h-4 w-4" />,
    },
    {
      key: 'state',
      title: '2. 상태 공유',
      desc: '손실량·이상 구간 컨텍스트 전달',
      status: stateStep,
      icon: <GitBranch className="h-4 w-4" />,
    },
    {
      key: 'parallel',
      title: '3. Parallel 협업',
      desc: 'Business(손실) × Design(점검) 병렬 분석',
      status: parallelStep,
      icon: <Layers className="h-4 w-4" />,
    },
    {
      key: 'valid',
      title: '4. Pydantic 검증',
      desc: '단위·단가·수치 무결성 검증',
      status: validStep,
      icon: <ShieldCheck className="h-4 w-4" />,
    },
    {
      key: 'report',
      title: '5. 최종 브리핑',
      desc: '손실 비용 및 긴급 조치 권고안 작성',
      status: reportStep,
      icon: <Sparkles className="h-4 w-4" />,
    },
  ];

  const getStepCardClass = (status: StepStatus) => {
    if (status === 'completed') {
      return 'bg-emerald-50/70 border-emerald-200 text-emerald-900';
    }
    if (status === 'running') {
      return 'bg-amber-50 border-[#D97706] text-[#111827] ring-2 ring-amber-100';
    }
    return 'bg-[#F8FAFC] border-slate-200/80 text-slate-500';
  };

  return (
    <div className="space-y-8">
      {/* Top Return Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-[#111827] transition-colors shadow-sm"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>투자 결과로 돌아가기</span>
        </button>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
          <span className="rounded-full bg-white border border-slate-200 px-3 py-1 text-slate-600">
            미국 실측 검증 · PVDAQ 2107 (893kW 고정형)
          </span>
          <span className="rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-[#B45309]">
            Google ADK 2.16.0 멀티에이전트 진단
          </span>
        </div>
      </div>

      {/* Report Title Header */}
      <div className="space-y-2.5 max-w-3xl">
        <div className="text-xs font-semibold text-[#D97706] uppercase tracking-wider">
          상세 보고서 1 · AI 운영 리스크 진단
        </div>
        <h1 className="text-2xl sm:text-[30px] font-bold tracking-tight text-[#111827] leading-snug">
          설치 후 인버터 장애·출력 손실이 발생하면 AI가 어떻게 찾아내고 대응할까요?
        </h1>
        <p className="text-sm sm:text-[15px] text-slate-500 leading-relaxed">
          미국 캘리포니아 Arbuckle 실측 발전소(PVDAQ 2107 · 893kW 고정형)의 실제 장애 데이터를 재생하고,
          여러 전문 AI 에이전트가 손실 원인과 예상 피해 금액을 진단하는 전체 과정을 투명하게 공개합니다.
        </p>
      </div>

      {/* Section 1: Real Operational Incident Replay */}
      <section className="rounded-3xl bg-white border border-slate-200/90 p-6 sm:p-7 shadow-sm space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-[#111827]">
              실측 발전소 사고 사례 재생 (PVDAQ 2107)
            </h2>
            <p className="text-xs text-slate-500">
              {replayData?.site_name || '미국 캘리포니아 Arbuckle (PVDAQ 2107 · 893kW 고정형)'} · 15분 간격 실측 시계열
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center gap-2 rounded-xl bg-[#F8FAFC] border border-slate-200 px-3 py-1.5">
              <Calendar className="h-3.5 w-3.5 text-slate-400" />
              <select
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="bg-transparent text-xs font-semibold text-[#111827] focus:outline-none cursor-pointer"
              >
                <option value="2025-08-16">2025-08-16 (인버터 트립 장애 발생일)</option>
                <option value="2024-10-18">2024-10-18 (가을철 정상·변동 구간)</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPlaybackIdx(0)}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
                title="처음으로"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIsPlaying(!isPlaying)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  isPlaying
                    ? 'bg-[#D97706] hover:bg-[#B45309] text-white'
                    : 'bg-[#111827] hover:bg-slate-800 text-white'
                }`}
              >
                {isPlaying ? (
                  <>
                    <Pause className="h-3.5 w-3.5" />
                    <span>일시정지</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>사고 재생</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() =>
                  setPlaybackIdx(replayData ? Math.max(0, replayData.timeseries.length - 1) : 0)
                }
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
                title="전체 보기"
              >
                <FastForward className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Clean Summary Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          <div className="rounded-2xl bg-[#F8FAFC] border border-slate-100 p-4">
            <div className="text-xs text-slate-500">당일 실측 발전량</div>
            <div className="mt-1 text-lg font-bold text-[#111827] tabular-nums">
              {replayData ? replayData.summary.actual_daily_generation_kwh.toLocaleString() : '—'}{' '}
              <span className="text-xs font-normal text-slate-500">kWh</span>
            </div>
          </div>

          <div className="rounded-2xl bg-[#F8FAFC] border border-slate-100 p-4">
            <div className="text-xs text-slate-500">정상 기대 발전량</div>
            <div className="mt-1 text-lg font-bold text-[#111827] tabular-nums">
              {replayData ? replayData.summary.expected_daily_generation_kwh.toLocaleString() : '—'}{' '}
              <span className="text-xs font-normal text-slate-500">kWh</span>
            </div>
          </div>

          <div className="rounded-2xl bg-red-50/60 border border-red-100 p-4">
            <div className="text-xs text-red-700 font-medium">일 발전 손실량</div>
            <div className="mt-1 text-lg font-bold text-red-700 tabular-nums">
              {replayData ? replayData.summary.daily_generation_loss_kwh.toLocaleString() : '—'}{' '}
              <span className="text-xs font-normal text-red-600">
                kWh ({replayData?.summary.daily_generation_loss_pct || '-'})
              </span>
            </div>
          </div>

          <div className="rounded-2xl bg-amber-50/60 border border-amber-100 p-4">
            <div className="text-xs text-[#B45309] font-medium">이상 감지 포인트</div>
            <div className="mt-1 text-lg font-bold text-[#111827] tabular-nums">
              {replayData?.anomaly_points ?? '—'}{' '}
              <span className="text-xs font-normal text-slate-500">
                / {replayData?.total_points ?? '—'}건
              </span>
            </div>
          </div>
        </div>

        {/* Anomaly Jump Shortcuts */}
        {replayData?.anomaly_windows && replayData.anomaly_windows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-red-50/50 border border-red-100 px-4 py-3 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-red-700">
              <AlertTriangle className="h-3.5 w-3.5" />
              이상 감지 구간 바로가기:
            </span>
            {replayData.anomaly_windows.map((win, idx) => (
              <button
                key={`win-${idx}`}
                type="button"
                onClick={() => handleJumpToAnomaly(win)}
                className="rounded-full bg-white hover:bg-red-100/70 border border-red-200 px-3 py-1 text-[11px] font-semibold text-red-800 transition-colors tabular-nums"
              >
                {win.start_time.substring(11, 16)} ~ {win.end_time.substring(11, 16)} UTC (손실{' '}
                {win.estimated_loss_kwh} kWh)
              </button>
            ))}
          </div>
        )}

        {/* Chart Legend & Live Readout */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5 text-slate-600">
              <span className="h-0.5 w-3.5 bg-blue-600 inline-block" />
              실측 발전 출력 (kW)
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-600">
              <span className="h-0.5 w-3.5 bg-emerald-600 inline-block" />
              정상 기대 출력 (kW)
            </span>
            <span className="inline-flex items-center gap-1.5 text-red-700 font-medium">
              <span className="h-2.5 w-2.5 rounded-sm bg-red-100 border border-red-400 inline-block" />
              이상 탐지 구간
            </span>
          </div>

          {currentPoint && (
            <div className="text-xs text-slate-600 bg-[#F8FAFC] border border-slate-200/80 px-3 py-1 rounded-full tabular-nums">
              {currentPoint.timestamp_utc.substring(11, 16)} UTC · 실측{' '}
              <strong className="text-blue-700">{currentPoint.actual_ac_power_kw.toFixed(1)} kW</strong>{' '}
              vs 기대{' '}
              <strong className="text-emerald-700">
                {currentPoint.predicted_ac_power_kw.toFixed(1)} kW
              </strong>
            </div>
          )}
        </div>

        {/* Time-series Chart */}
        <div className="h-72 w-full">
          {loadingReplay ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-400">
              실측 시계열 데이터를 불러오는 중입니다...
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={visibleSeries} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis dataKey="time" tick={{ fontSize: 11, fill: '#64748B' }} interval={5} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} unit=" kW" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E2E8F0',
                    borderRadius: '12px',
                    color: '#111827',
                    fontSize: '12px',
                    boxShadow: '0 10px 25px rgba(15,23,42,0.08)',
                  }}
                  formatter={(val: any, name: any) => [`${Number(val).toFixed(2)} kW`, name]}
                />
                {replayData?.anomaly_windows.map((win, idx) => (
                  <ReferenceArea
                    key={`ref-${idx}`}
                    x1={win.start_time.substring(11, 16)}
                    x2={win.end_time.substring(11, 16)}
                    fill="#FEE2E2"
                    fillOpacity={0.65}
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
                  name="정상 기대 출력"
                />
                <Line
                  type="monotone"
                  dataKey="actual"
                  stroke="#2563EB"
                  strokeWidth={2.2}
                  dot={false}
                  name="실측 출력"
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* Section 2: Clean White Consulting Style Multi-Agent Collaboration Stepper */}
      <section className="rounded-3xl bg-white border border-slate-200/90 p-6 sm:p-7 shadow-sm space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-[#111827]">
              AI 멀티에이전트 자율 리스크 진단 (시나리오 B)
            </h2>
            <p className="text-xs text-slate-500">
              Diagnosis → session.state 공유 → Business & Design 병렬 협업 → Pydantic 무결성 검증 → 최종 브리핑
            </p>
          </div>

          <button
            type="button"
            onClick={handleRunMultiAgentScenarioB}
            disabled={agentRunning}
            className="inline-flex items-center gap-2 rounded-2xl bg-[#D97706] hover:bg-[#B45309] disabled:opacity-60 text-white px-5 py-3 text-xs sm:text-sm font-semibold shadow-sm transition-colors"
          >
            {agentRunning ? (
              <>
                <span className="h-3.5 w-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>AI 멀티에이전트 진단 실행 중...</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>AI 리스크 진단 실행하기</span>
              </>
            )}
          </button>
        </div>

        {/* Horizontal 5-Step Collaboration Stepper */}
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          {stepperNodes.map((node) => (
            <div
              key={node.key}
              className={`rounded-2xl border p-4 transition-all space-y-1.5 ${getStepCardClass(
                node.status
              )}`}
            >
              <div className="flex items-center justify-between">
                <div className="inline-flex items-center gap-1.5 font-bold text-xs">
                  {node.icon}
                  <span>{node.title}</span>
                </div>
                {node.status === 'completed' && (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                )}
                {node.status === 'running' && (
                  <span className="h-2 w-2 rounded-full bg-[#D97706] animate-ping shrink-0" />
                )}
              </div>
              <p className="text-[11px] leading-snug opacity-80">{node.desc}</p>
            </div>
          ))}
        </div>

        {/* Final Synthesized Consulting Briefing */}
        {finalReport && (
          <div className="rounded-2xl bg-[#F8FAFC] border border-slate-200/90 p-5 sm:p-6 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#111827]">
              <Sparkles className="h-4 w-4 text-[#D97706]" />
              <span>최종 AI 운영 리스크 진단 브리핑</span>
            </div>
            <div className="text-[14px] text-[#111827] leading-relaxed whitespace-pre-wrap">
              {finalReport}
            </div>
          </div>
        )}

        {/* Tool Call & Deterministic Result JSON Accordions */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">
              에이전트 도구 호출 및 결정론적 계산 내역 ({agentEvents.length}건)
            </span>
            {sharedStateKeys.length > 0 && (
              <span className="rounded-full bg-amber-50 border border-amber-200 px-3 py-0.5 text-[11px] font-medium text-[#B45309]">
                공유 컨텍스트: {sharedStateKeys.join(', ')}
              </span>
            )}
          </div>

          {agentEvents.length === 0 && !agentRunning ? (
            <div className="rounded-2xl bg-[#F8FAFC] border border-dashed border-slate-200 p-7 text-center text-xs text-slate-500">
              상단의 <strong>&ldquo;AI 리스크 진단 실행하기&rdquo;</strong> 버튼을 누르면 실제 BigQuery/PVDAQ
              데이터 조회와 3개 전문 에이전트의 병렬 협업 도구 호출 내역이 실시간으로 표시됩니다.
            </div>
          ) : (
            <div className="space-y-2">
              {agentEvents.map((ev, idx) => {
                if (ev.event_type === 'tool_call') {
                  return (
                    <Accordion
                      key={`ev-call-${idx}`}
                      title={`[도구 호출] ${ev.payload.tool_name}`}
                      subtitle={ev.agent}
                      badge="INPUT ARGS"
                      badgeColor="amber"
                      data={ev.payload.args}
                    />
                  );
                }
                if (ev.event_type === 'tool_result') {
                  return (
                    <Accordion
                      key={`ev-res-${idx}`}
                      title={`[도구 결과] ${ev.payload.tool_name}`}
                      subtitle={ev.agent}
                      badge="DETERMINISTIC DATA"
                      badgeColor="emerald"
                      data={ev.payload.result}
                      defaultOpen={idx === agentEvents.length - 1}
                    />
                  );
                }
                if (ev.event_type === 'validation') {
                  return (
                    <div
                      key={`ev-val-${idx}`}
                      className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-4 text-xs text-emerald-900 space-y-1.5"
                    >
                      <div className="flex items-center justify-between font-bold">
                        <span className="inline-flex items-center gap-1.5">
                          <ShieldCheck className="h-4 w-4 text-emerald-600" />
                          Pydantic Deterministic Validator 검증 통과
                        </span>
                        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] text-emerald-800">
                          PASSED
                        </span>
                      </div>
                      <p className="text-emerald-800 leading-relaxed">{ev.payload.summary}</p>
                      {ev.payload.checks && (
                        <div className="text-[11px] font-mono text-emerald-700 pt-1">
                          통과 항목: {Object.keys(ev.payload.checks).join(', ')}
                        </div>
                      )}
                    </div>
                  );
                }
                return null;
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
