import React, { useEffect, useRef, useState } from 'react';
import { Check, FileText, Globe, ShieldCheck, Sun, TrendingUp } from 'lucide-react';

export type StageStatus = 'idle' | 'running' | 'done';

export interface AgentBeamTrackerProps {
  siteName: string;
  strategyTitle: string;
  progressPct: number;
  statuses: {
    design: StageStatus;
    business: StageStatus;
    policy: StageStatus;
    regulatory: StageStatus;
    validation: StageStatus;
  };
  badges: {
    design?: string;
    business?: string;
    policy?: string;
    regulatory?: string;
    validation?: string;
  };
  groundedDomains: string[];
  currentActivity: string;
}

const NODE_LIST: Array<{
  key: keyof AgentBeamTrackerProps['statuses'];
  title: string;
  xPct: number;
  y: number;
  Icon: React.FC<{ className?: string }>;
}> = [
  { key: 'design', title: '발전량 설계', xPct: 12, y: 92, Icon: Sun },
  { key: 'business', title: '수익성 분석', xPct: 37, y: 44, Icon: TrendingUp },
  { key: 'policy', title: '정책 · 인허가', xPct: 37, y: 140, Icon: FileText },
  { key: 'regulatory', title: '최신 법령 검증', xPct: 62.5, y: 92, Icon: Globe },
  { key: 'validation', title: '수치 · 출처 감사', xPct: 87.5, y: 92, Icon: ShieldCheck },
];

const EDGES: Array<{
  id: string;
  from: keyof AgentBeamTrackerProps['statuses'];
  to: keyof AgentBeamTrackerProps['statuses'];
  x1: number;
  x2: number;
  d: string;
}> = [
  { id: 'e1', from: 'design', to: 'business', x1: 89, x2: 274, d: 'M 89 92 C 182 92, 182 44, 274 44' },
  { id: 'e2', from: 'design', to: 'policy', x1: 89, x2: 274, d: 'M 89 92 C 182 92, 182 140, 274 140' },
  { id: 'e3', from: 'business', to: 'regulatory', x1: 274, x2: 463, d: 'M 274 44 C 368 44, 368 92, 463 92' },
  { id: 'e4', from: 'policy', to: 'regulatory', x1: 274, x2: 463, d: 'M 274 140 C 368 140, 368 92, 463 92' },
  { id: 'e5', from: 'regulatory', to: 'validation', x1: 463, x2: 648, d: 'M 463 92 L 648 92' },
];

export const AgentBeamTracker: React.FC<AgentBeamTrackerProps> = ({
  siteName,
  strategyTitle,
  progressPct,
  statuses,
  badges,
  groundedDomains,
  currentActivity,
}) => {
  const gradRefs = useRef<Record<string, SVGLinearGradientElement | null>>({});
  const statusesRef = useRef(statuses);
  statusesRef.current = statuses;

  const [elapsedSec, setElapsedSec] = useState<number>(0);

  const isComplete = statuses.validation === 'done';
  useEffect(() => {
    if (isComplete) return;
    const timer = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isComplete]);

  const statusKey = `${statuses.design}|${statuses.business}|${statuses.policy}|${statuses.regulatory}|${statuses.validation}`;

  const isEdgeBeamActive = (
    edge: (typeof EDGES)[number],
    st: AgentBeamTrackerProps['statuses']
  ) =>
    (st[edge.from] === 'done' && st[edge.to] === 'running') ||
    (edge.from === 'design' && st.design === 'running');

  const hasActiveBeam = EDGES.some((e) => isEdgeBeamActive(e, statuses));

  useEffect(() => {
    if (!hasActiveBeam) return;
    let rafId = 0;
    let phase = 0;

    const tick = () => {
      phase = (phase + 0.015) % 1;
      const cur = statusesRef.current;
      for (const e of EDGES) {
        if (isEdgeBeamActive(e, cur)) {
          const grad = gradRefs.current[e.id];
          if (grad) {
            const span = e.x2 - e.x1;
            const beamWidth = span * 0.55;
            const startX = e.x1 - beamWidth + (span + beamWidth * 1.4) * phase;
            grad.setAttribute('x1', startX.toFixed(1));
            grad.setAttribute('x2', (startX + beamWidth).toFixed(1));
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [hasActiveBeam, statusKey]);

  const cotSteps: Array<{ status: 'done' | 'active' | 'pending'; text: string }> = [];

  if (statuses.design === 'done') {
    cotSteps.push({
      status: 'done',
      text: badges.design ? `발전량 설계 · ${badges.design}` : '발전량 설계 · 완료',
    });
  } else {
    cotSteps.push({
      status: 'active',
      text: '일사량 · 지형 음영 계산 중',
    });
  }

  if (statuses.design === 'done') {
    if (statuses.business === 'done' && statuses.policy === 'done') {
      cotSteps.push({
        status: 'done',
        text:
          [
            badges.business ? `수익성 분석 · ${badges.business}` : '수익성 분석 · 완료',
            badges.policy ? `정책 · 인허가 · ${badges.policy}` : '정책 · 인허가 · 완료',
          ].join('  |  '),
      });
    } else {
      if (statuses.business === 'running') {
        cotSteps.push({ status: 'active', text: '수익성 · 출력제어 계산 중' });
      } else if (statuses.business === 'done') {
        cotSteps.push({
          status: 'done',
          text: badges.business ? `수익성 분석 · ${badges.business}` : '수익성 분석 · 완료',
        });
      }
      if (statuses.policy === 'running') {
        cotSteps.push({ status: 'active', text: '지목 · 인허가 규정 검토 중' });
      } else if (statuses.policy === 'done') {
        cotSteps.push({
          status: 'done',
          text: badges.policy ? `정책 · 인허가 · ${badges.policy}` : '정책 · 인허가 · 완료',
        });
      }
    }
  }

  if (statuses.regulatory === 'running') {
    cotSteps.push({ status: 'active', text: '2027 법령 · 전력거래 확인 중' });
  } else if (statuses.regulatory === 'done') {
    cotSteps.push({
      status: 'done',
      text: badges.regulatory ? `최신 법령 · ${badges.regulatory}` : '최신 법령 · 완료',
    });
  }

  if (statuses.validation === 'running') {
    cotSteps.push({ status: 'active', text: '수치 · 출처 최종 검증 중' });
  } else if (statuses.validation === 'done') {
    cotSteps.push({
      status: 'done',
      text: badges.validation ? `최종 검증 · ${badges.validation}` : '최종 검증 · 완료',
    });
  }

  const headerTitle =
    statuses.validation === 'done'
      ? '검토 완료'
      : currentActivity || '검토 진행 중';

  return (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm">
      {/* Slim 2px Top Progress Bar */}
      <div className="h-[2px] w-full bg-slate-100 overflow-hidden">
        <div
          style={{ width: `${isComplete ? 100 : Math.max(8, progressPct)}%` }}
          className={`h-full transition-all duration-500 ${
            isComplete
              ? 'bg-emerald-500'
              : progressPct === 0
              ? 'bg-[#D97706] animate-pulse'
              : 'bg-[#D97706]'
          }`}
        />
      </div>

      {/* Top Visual Zone: AnimatedBeam Diamond Flow */}
      <div className="w-full overflow-x-auto bg-white">
        <div className="relative min-w-[640px]" style={{ height: 184 }}>
          <svg
            viewBox="0 0 740 184"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none"
          >
            <defs>
              {EDGES.map((e) => {
                if (!isEdgeBeamActive(e, statuses)) return null;
                return (
                  <linearGradient
                    key={e.id}
                    ref={(el) => {
                      gradRefs.current[e.id] = el;
                    }}
                    id={`agent-beam-grad-${e.id}`}
                    gradientUnits="userSpaceOnUse"
                    x1={e.x1}
                    y1={0}
                    x2={e.x2}
                    y2={0}
                  >
                    <stop offset="0%" stopColor="#D97706" stopOpacity={0} />
                    <stop offset="45%" stopColor="#D97706" stopOpacity={0.95} />
                    <stop offset="60%" stopColor="#111827" stopOpacity={1} />
                    <stop offset="100%" stopColor="#111827" stopOpacity={0} />
                  </linearGradient>
                );
              })}
            </defs>

            {/* Static Base Paths */}
            {EDGES.map((e) => (
              <path
                key={`base-${e.id}`}
                d={e.d}
                fill="none"
                stroke="#E2E8F0"
                strokeWidth={2}
                strokeLinecap="round"
              />
            ))}

            {/* Completed & Active Animated Beam Paths */}
            {EDGES.map((e) => {
              const isDone = statuses[e.from] === 'done' && statuses[e.to] === 'done';
              const isBeam = isEdgeBeamActive(e, statuses);
              const isStage1Preview = e.from === 'design' && statuses.design === 'running';
              if (isDone) {
                return (
                  <path
                    key={`done-${e.id}`}
                    d={e.d}
                    fill="none"
                    stroke="#10B981"
                    strokeOpacity={0.75}
                    strokeWidth={2.4}
                    strokeLinecap="round"
                  />
                );
              }
              if (isBeam) {
                return (
                  <path
                    key={`beam-${e.id}`}
                    d={e.d}
                    fill="none"
                    stroke={`url(#agent-beam-grad-${e.id})`}
                    strokeOpacity={isStage1Preview ? 0.55 : 1}
                    strokeWidth={isStage1Preview ? 2.6 : 3.2}
                    strokeLinecap="round"
                  />
                );
              }
              return null;
            })}
          </svg>

          {/* Opaque Node Cards */}
          {NODE_LIST.map((node) => {
            const st = statuses[node.key];
            const badgeText = badges[node.key];
            const NodeIcon = node.Icon;

            const borderCls =
              st === 'done'
                ? 'border-emerald-300 bg-white'
                : st === 'running'
                ? 'border-[#D97706] bg-white shadow-[0_0_0_4px_rgba(217,119,6,0.14)]'
                : 'border-dashed border-slate-200 bg-white';

            const iconColor =
              st === 'done'
                ? 'text-emerald-600'
                : st === 'running'
                ? 'text-[#D97706]'
                : 'text-slate-400';

            const titleColor = st === 'idle' ? 'text-slate-400' : 'text-[#111827]';

            return (
              <div
                key={node.key}
                style={{
                  left: `${node.xPct}%`,
                  top: `${node.y}px`,
                  transform: 'translate(-50%, -50%)',
                  width: 128,
                }}
                className={`absolute rounded-xl border px-2.5 py-2 shadow-sm transition-all duration-300 ${borderCls}`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className={`${iconColor} shrink-0`}>
                    {st === 'done' ? <Check className="h-3.5 w-3.5" /> : <NodeIcon className="h-3.5 w-3.5" />}
                  </span>
                  <span className={`text-xs font-bold truncate ${titleColor}`}>{node.title}</span>
                </div>
                <div className="mt-1 pl-5 truncate text-[11px] tabular-nums">
                  {st === 'done' ? (
                    <span className="font-semibold text-emerald-700">
                      {badgeText || '완료'}
                    </span>
                  ) : st === 'running' ? (
                    <span className="font-semibold text-[#D97706]">검토 중</span>
                  ) : (
                    <span className="text-slate-400">대기</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom Visual Zone: Vercel AI Elements ChainOfThought Live Feed */}
      <div className="border-t border-slate-200/80 bg-[#F8FAFC] px-4 sm:px-5 py-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-bold text-[#111827] min-w-0">
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                statuses.validation === 'done'
                  ? 'bg-emerald-500'
                  : 'bg-[#D97706] animate-pulse'
              }`}
            />
            <span className="truncate">{headerTitle}</span>
          </div>
          <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
            {siteName} · {strategyTitle} ·{' '}
            <strong className="text-[#111827]">{progressPct}%</strong> · {elapsedSec}초
          </span>
        </div>

        <div className="space-y-2 pl-0.5">
          {cotSteps.map((item, idx) => {
            const isLast = idx === cotSteps.length - 1 && groundedDomains.length === 0;
            return (
              <div key={idx} className="relative flex items-start gap-2.5 text-xs">
                {!isLast && (
                  <span className="absolute left-[7px] top-4 bottom-[-8px] w-px bg-slate-200" />
                )}
                {item.status === 'done' ? (
                  <span className="w-4 h-4 rounded-full bg-white border border-emerald-400 text-emerald-600 flex items-center justify-center shrink-0 mt-0.5">
                    <Check className="h-2.5 w-2.5" />
                  </span>
                ) : item.status === 'active' ? (
                  <span className="w-4 h-4 rounded-full bg-white border border-[#D97706] flex items-center justify-center shrink-0 mt-0.5">
                    <span className="w-2 h-2 rounded-full bg-[#D97706] animate-pulse" />
                  </span>
                ) : (
                  <span className="w-4 h-4 rounded-full bg-white border border-slate-300 flex items-center justify-center shrink-0 mt-0.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                  </span>
                )}
                <span
                  className={`leading-snug ${
                    item.status === 'pending' ? 'text-slate-400' : 'text-slate-700'
                  }`}
                >
                  {item.text}
                </span>
              </div>
            );
          })}

          {groundedDomains.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pl-6 pt-0.5">
              {groundedDomains.map((domain) => (
                <span
                  key={domain}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700"
                >
                  <Globe className="h-3 w-3 text-blue-600 shrink-0" />
                  <span>{domain}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
