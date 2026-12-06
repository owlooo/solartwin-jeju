import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  FileText,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Accordion } from './common/Accordion';
import { SSEAgentEvent } from '../types/api';
import { SPRING_SMOOTH, SPRING_SNAPPY } from '../lib/motion';

interface ScenarioADrawerProps {
  isOpen: boolean;
  onClose: () => void;
  siteName: string;
  strategyTitle: string;
  agentRunning: boolean;
  agentEvents: SSEAgentEvent[];
  agentSummary: string;
  validationPassed: boolean | null;
  onStop?: () => void;
  onRetry?: () => void;
}

type DrawerPhase = 'running' | 'completing' | 'report';
type DrawerTab = 'all' | 'design' | 'business' | 'policy' | 'validation';
type StageStatus = 'idle' | 'running' | 'done';

function unwrapToolResult(raw: any): Record<string, any> | null {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.result && typeof raw.result === 'object') return raw.result;
  return raw;
}

function formatKrwCompact(krw: number): string {
  const sign = krw < 0 ? '-' : '';
  const man = Math.round(Math.abs(krw) / 10_000);
  if (man >= 10_000) {
    const eok = Math.floor(man / 10_000);
    const rem = man % 10_000;
    return rem === 0 ? `${sign}${eok}억원` : `${sign}${eok}억 ${rem.toLocaleString()}만원`;
  }
  return `${sign}${man.toLocaleString()}만원`;
}

function sanitizeReadableText(raw: string): string {
  // Clean up accidental LaTeX math tokens if an LLM slips
  return raw
    .replace(/\$\$/g, '')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\mathbf\{([^}]*)\}/g, '$1')
    .replace(/\\left|\\right/g, '')
    .replace(/\\rightarrow/g, '→')
    .replace(/\\times/g, '×')
    .replace(/\$([^$\n]{1,60})\$/g, '$1');
}

function renderInlineSpans(text: string): React.ReactNode[] {
  const clean = sanitizeReadableText(text);
  const parts = clean.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={i} className="font-semibold text-[#111827]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={i}
          className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-mono text-slate-800"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('|') && trimmed.includes('|', 1);
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  return /^\|[\s:-]+(\|[\s:-]+)+\|?$/.test(trimmed);
}

function splitTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function renderFormattedMarkdown(text: string): React.ReactNode {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();

    if (!line) {
      i++;
      continue;
    }

    if (line === '---' || line === '***') {
      blocks.push(<hr key={`hr-${i}`} className="my-2 border-slate-200/80" />);
      i++;
      continue;
    }

    // Markdown Table block
    if (isTableRow(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableCells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(splitTableCells(lines[i]));
        i++;
      }
      blocks.push(
        <div
          key={`tbl-${i}`}
          className="my-2.5 overflow-x-auto rounded-xl border border-slate-200 bg-white"
        >
          <table className="w-full text-left text-[12px] border-collapse">
            <thead className="bg-[#F8FAFC] border-b border-slate-200 text-slate-600">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={hIdx}
                    className={`px-3 py-2 font-semibold whitespace-nowrap ${
                      hIdx > 0 ? 'text-right' : ''
                    }`}
                  >
                    {renderInlineSpans(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {rows.map((r, rIdx) => (
                <tr key={rIdx} className="hover:bg-slate-50/70">
                  {headers.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      className={`px-3 py-2 text-slate-700 ${
                        cIdx > 0 ? 'text-right whitespace-nowrap' : 'font-medium text-[#111827]'
                      }`}
                    >
                      {renderInlineSpans(r[cIdx] ?? '-')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Blockquote callout
    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <div
          key={`quote-${i}`}
          className="my-2 rounded-xl bg-amber-50/70 border-l-4 border-[#D97706] px-3.5 py-2.5 text-xs text-slate-700 leading-relaxed space-y-1"
        >
          {quoteLines.map((ql, qIdx) => (
            <p key={qIdx}>{renderInlineSpans(ql)}</p>
          ))}
        </div>
      );
      continue;
    }

    // Headings
    if (/^#{2,4}\s+/.test(line)) {
      const title = line.replace(/^#{2,4}\s+/, '').replace(/^\[|\]$/g, '');
      blocks.push(
        <h4
          key={`h-${i}`}
          className="pt-2 text-[13.5px] font-bold text-[#111827] tracking-tight"
        >
          {renderInlineSpans(title)}
        </h4>
      );
      i++;
      continue;
    }

    // Bullet item
    if (line.startsWith('- ') || line.startsWith('* ')) {
      const body = line.slice(2);
      blocks.push(
        <div key={`ul-${i}`} className="flex items-start gap-2 pl-1 text-[13px] text-slate-700 leading-relaxed">
          <span className="mt-[7px] h-1.5 w-1.5 rounded-full bg-[#D97706] shrink-0" />
          <div className="flex-1">{renderInlineSpans(body)}</div>
        </div>
      );
      i++;
      continue;
    }

    // Numbered list item
    const numMatch = line.match(/^(\d+)\.\s+(.*)$/);
    if (numMatch) {
      blocks.push(
        <div key={`ol-${i}`} className="flex items-start gap-2 pl-1 text-[13px] text-slate-700 leading-relaxed">
          <span className="font-bold text-[#111827] tabular-nums shrink-0">{numMatch[1]}.</span>
          <div className="flex-1">{renderInlineSpans(numMatch[2])}</div>
        </div>
      );
      i++;
      continue;
    }

    blocks.push(
      <p key={`p-${i}`} className="text-[13px] text-slate-700 leading-relaxed">
        {renderInlineSpans(line)}
      </p>
    );
    i++;
  }

  return <div className="space-y-1.5">{blocks}</div>;
}

export const ScenarioADrawer: React.FC<ScenarioADrawerProps> = ({
  isOpen,
  onClose,
  siteName,
  strategyTitle,
  agentRunning,
  agentEvents,
  agentSummary,
  validationPassed,
  onStop,
  onRetry,
}) => {
  const [drawerPhase, setDrawerPhase] = useState<DrawerPhase>(
    agentRunning ? 'running' : 'report'
  );
  const [activeTab, setActiveTab] = useState<DrawerTab>('all');
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});
  const [showRawTools, setShowRawTools] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  const prevRunningRef = useRef<boolean>(agentRunning);
  const completeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (completeTimerRef.current) clearTimeout(completeTimerRef.current);
    };
  }, []);

  const parsed = useMemo(() => {
    let designResult: Record<string, any> | null = null;
    let businessResult: Record<string, any> | null = null;
    let policyResult: Record<string, any> | null = null;
    let validationData: Record<string, any> | null = null;
    let finalMessages: string[] = [];

    const designTexts: string[] = [];
    const businessTexts: string[] = [];
    const policyTexts: string[] = [];
    const otherTexts: string[] = [];

    let designStarted = false;
    let businessStarted = false;
    let policyStarted = false;
    let validatorStarted = false;
    let currentActivity = '멀티에이전트 워크플로우를 준비하고 있어요…';

    for (const ev of agentEvents) {
      const toolName = String(ev.payload?.tool_name || '');

      if (ev.event_type === 'status') {
        const step = ev.payload?.step;
        if (step === 'initializing' || step === 'running_agents') {
          designStarted = true;
          currentActivity = '설계 에이전트가 제주 일사·기상 기반 발전량을 계산하고 있어요…';
        } else if (step === 'validating') {
          validatorStarted = true;
          currentActivity = '검증 노드가 수치 일치성과 정책 출처를 확인하고 있어요…';
        } else if (step === 'fallback_execution') {
          currentActivity = '결정론적 계산 엔진과 정책 RAG를 실행하고 있어요…';
        }
      }

      if (ev.event_type === 'tool_call') {
        if (ev.agent === 'design_agent' || toolName.includes('design')) {
          designStarted = true;
          currentActivity = '설계 에이전트가 pvlib 물리 발전량을 시뮬레이션하고 있어요…';
        } else if (ev.agent === 'business_agent' || toolName.includes('financial')) {
          businessStarted = true;
          currentActivity = '재무 에이전트가 0/5/10% 출력제어별 수익성을 분석하고 있어요…';
        } else if (ev.agent === 'policy_rag_agent' || toolName.includes('policy')) {
          policyStarted = true;
          currentActivity = '정책 RAG 에이전트가 제주 출력제어·지목별 인허가 규정을 찾고 있어요…';
        }
      }

      if (ev.event_type === 'tool_result') {
        const res = unwrapToolResult(ev.payload?.result);
        if (ev.agent === 'design_agent' || toolName.includes('design')) {
          designStarted = true;
          if (res) designResult = res;
          if (agentRunning && !businessStarted && !policyStarted) {
            businessStarted = true;
            policyStarted = true;
            currentActivity = '재무 에이전트와 정책 RAG 에이전트가 병렬로 검토 중이에요…';
          }
        } else if (ev.agent === 'business_agent' || toolName.includes('financial')) {
          businessStarted = true;
          if (res) businessResult = res;
        } else if (ev.agent === 'policy_rag_agent' || toolName.includes('policy')) {
          policyStarted = true;
          if (res) policyResult = res;
        }
      }

      if (ev.event_type === 'message' && ev.payload?.text) {
        const txt = String(ev.payload.text);
        if (ev.agent === 'design_agent') {
          designStarted = true;
          designTexts.push(txt);
        } else if (ev.agent === 'business_agent') {
          businessStarted = true;
          businessTexts.push(txt);
        } else if (ev.agent === 'policy_rag_agent') {
          policyStarted = true;
          policyTexts.push(txt);
        } else {
          otherTexts.push(txt);
        }
      }

      if (ev.event_type === 'validation') {
        validatorStarted = true;
        validationData = ev.payload;
        currentActivity = '최종 투자 검토 리포트를 정리하고 있어요…';
      }

      if (ev.event_type === 'final_report') {
        if (Array.isArray(ev.payload?.messages)) {
          finalMessages = ev.payload.messages;
        }
      }
    }

    const designDone = Boolean(designResult && (designTexts.length > 0 || !agentRunning));
    const businessDone = Boolean(businessResult && (businessTexts.length > 0 || !agentRunning));
    const policyDone = Boolean(policyResult && (policyTexts.length > 0 || !agentRunning));
    const validatorDone = Boolean(validationData);

    const designStatus: StageStatus = designDone
      ? 'done'
      : designStarted || agentRunning
      ? 'running'
      : 'idle';
    const businessStatus: StageStatus = businessDone
      ? 'done'
      : businessStarted || (Boolean(designResult) && agentRunning)
      ? 'running'
      : 'idle';
    const policyStatus: StageStatus = policyDone
      ? 'done'
      : policyStarted || (Boolean(designResult) && agentRunning)
      ? 'running'
      : 'idle';
    const validatorStatus: StageStatus = validatorDone
      ? 'done'
      : validatorStarted
      ? 'running'
      : 'idle';

    const matchedDocs: Array<Record<string, any>> = Array.isArray(policyResult?.matched_documents)
      ? policyResult.matched_documents
      : [];

    const combinedText =
      agentSummary ||
      [...designTexts, ...businessTexts, ...policyTexts, ...otherTexts, ...finalMessages]
        .filter(Boolean)
        .join('\n\n');

    return {
      designResult,
      businessResult,
      policyResult,
      validationData,
      designTexts,
      businessTexts,
      policyTexts,
      otherTexts,
      finalMessages,
      matchedDocs,
      combinedText,
      currentActivity,
      statuses: {
        design: designStatus,
        business: businessStatus,
        policy: policyStatus,
        validation: validatorStatus,
      },
    };
  }, [agentEvents, agentRunning, agentSummary]);

  // Orchestrate Phase 1 (running) -> Phase 2 (completing overlay) -> Phase 3 (final report)
  useEffect(() => {
    const wasRunning = prevRunningRef.current;
    prevRunningRef.current = agentRunning;

    if (agentRunning) {
      if (completeTimerRef.current) {
        clearTimeout(completeTimerRef.current);
        completeTimerRef.current = null;
      }
      setDrawerPhase('running');
      if (agentEvents.length === 0) {
        setActiveTab('all');
        setCheckedItems({});
        setShowRawTools(false);
      }
      return;
    }

    if (wasRunning && !agentRunning) {
      const hasOutput = Boolean(
        parsed.combinedText ||
          parsed.designResult ||
          parsed.businessResult ||
          parsed.policyResult
      );
      if (hasOutput) {
        setDrawerPhase('completing');
        completeTimerRef.current = setTimeout(() => {
          completeTimerRef.current = null;
          setDrawerPhase('report');
        }, 1050);
      } else {
        setDrawerPhase('report');
      }
    }
  }, [
    agentRunning,
    agentEvents.length,
    parsed.combinedText,
    parsed.designResult,
    parsed.businessResult,
    parsed.policyResult,
  ]);

  const handleSkipCompletion = () => {
    if (completeTimerRef.current) {
      clearTimeout(completeTimerRef.current);
      completeTimerRef.current = null;
    }
    setDrawerPhase('report');
  };

  const rawToolEvents = useMemo(
    () =>
      agentEvents.filter(
        (ev) => ev.event_type === 'tool_call' || ev.event_type === 'tool_result'
      ),
    [agentEvents]
  );

  const toggleChecklist = (id: string) => {
    setCheckedItems((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopyReport = async () => {
    const textToCopy = parsed.combinedText;
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const sc5 = Array.isArray(parsed.businessResult?.scenarios)
    ? parsed.businessResult.scenarios[1] ?? parsed.businessResult.scenarios[0]
    : null;
  const totalChecklistCount = parsed.matchedDocs.reduce(
    (acc, doc) => acc + (Array.isArray(doc.checklist_items) ? doc.checklist_items.length : 0),
    0
  );
  const checkedCount = Object.values(checkedItems).filter(Boolean).length;

  const doneStageCount = [
    parsed.statuses.design,
    parsed.statuses.business,
    parsed.statuses.policy,
    parsed.statuses.validation,
  ].filter((s) => s === 'done').length;
  const progressPct = Math.round((doneStageCount / 4) * 100);

  const liveTrackerStages: Array<{
    key: string;
    title: string;
    desc: string;
    status: StageStatus;
    badge?: string;
  }> = [
    {
      key: 'design',
      title: '1. 물리 · 발전 시뮬레이션',
      desc: 'pvlib 기상 데이터 및 14% 시스템 손실 반영 발전량 계산',
      status: parsed.statuses.design,
      badge: parsed.designResult
        ? `${Number(parsed.designResult.annual_generation_kwh || 0).toLocaleString()} kWh · 이용률 ${parsed.designResult.capacity_factor_pct || '-'}`
        : undefined,
    },
    {
      key: 'business',
      title: '2. 재무 · 출력제어 분석 (병렬)',
      desc: '구간별 REC 가중치 및 0% · 5% · 10% 출력제어 현금흐름 검토',
      status: parsed.statuses.business,
      badge:
        parsed.businessResult && sc5
          ? `REC ${parsed.businessResult.rec_weight ?? '-'} · 회수 약 ${sc5.payback_years}년`
          : undefined,
    },
    {
      key: 'policy',
      title: '3. 제주 정책 · 인허가 RAG (병렬)',
      desc: '지목·설비용량별 제주 출력제어·전력거래·인허가 규정 검색',
      status: parsed.statuses.policy,
      badge:
        parsed.matchedDocs.length > 0
          ? `규정 문서 ${parsed.matchedDocs.length}건 확보`
          : undefined,
    },
    {
      key: 'validation',
      title: '4. 수치 무결성 · 출처 검증',
      desc: '결정론적 계산 일치성 및 RAG 인용 출처 자동 검증',
      status: parsed.statuses.validation,
      badge: parsed.validationData
        ? `${parsed.validationData.passed_checks}/${parsed.validationData.total_checks} 검증 통과`
        : undefined,
    },
  ];

  const reportTabs: Array<{ id: DrawerTab; label: string }> = [
    { id: 'all', label: '전체 요약' },
    { id: 'design', label: '물리 · 발전' },
    { id: 'business', label: '재무 · 출력제어' },
    { id: 'policy', label: '제주 정책 · 체크리스트' },
    { id: 'validation', label: '검증 · 근거' },
  ];

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="scenario-a-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={onClose}
          className="fixed inset-0 z-[1150] flex justify-end bg-gray-900/35 backdrop-blur-[2px]"
        >
          <motion.div
            key="scenario-a-panel"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={SPRING_SMOOTH}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-2xl bg-white h-full shadow-2xl flex flex-col border-l border-slate-200 overflow-hidden"
          >
            {/* Drawer Header */}
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-white">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-xl bg-amber-50 border border-amber-200/80 flex items-center justify-center shrink-0">
                  <Sparkles className="h-4 w-4 text-[#D97706]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-bold text-[#111827] truncate">
                    내 땅 투자 전 멀티에이전트 검토
                  </h3>
                  <p className="text-xs text-slate-500 truncate">
                    {siteName} {strategyTitle ? `· ${strategyTitle}` : ''}
                  </p>
                </div>
              </div>
              <motion.button
                type="button"
                onClick={onClose}
                whileTap={{ scale: 0.94 }}
                transition={SPRING_SNAPPY}
                className="p-2 rounded-xl text-slate-400 hover:text-gray-900 hover:bg-slate-100 transition-colors shrink-0"
                aria-label="닫기"
              >
                <X className="h-5 w-5" />
              </motion.button>
            </div>

            {/* ============================================================= */}
            {/* PHASE 1: CLEAN REAL-TIME PROGRESS VIEW (WHILE RUNNING)         */}
            {/* ============================================================= */}
            {drawerPhase === 'running' && (
              <div className="flex-1 overflow-y-auto px-6 py-8 flex flex-col justify-center">
                <div className="max-w-lg mx-auto w-full space-y-6">
                  <div className="space-y-2 text-center">
                    <div className="inline-flex items-center gap-2 rounded-full bg-amber-50 border border-amber-200/80 px-3 py-1 text-[11px] font-semibold text-amber-900">
                      <span className="h-2 w-2 rounded-full bg-[#D97706] animate-ping" />
                      <span>실시간 협업 분석 진행 중 ({progressPct}%)</span>
                    </div>
                    <h4 className="text-lg font-bold tracking-tight text-[#111827]">
                      내 땅을 3개 전문 에이전트가 검토하고 있어요
                    </h4>
                    <p className="text-xs text-slate-500">{parsed.currentActivity}</p>
                  </div>

                  {/* Progress bar */}
                  <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <motion.div
                      initial={{ width: '8%' }}
                      animate={{ width: `${Math.max(10, progressPct)}%` }}
                      transition={SPRING_SMOOTH}
                      className="h-full rounded-full bg-[#111827]"
                    />
                  </div>

                  {/* 4-Stage Clean Vertical Real-Time Tracker */}
                  <div className="space-y-2.5">
                    {liveTrackerStages.map((stage) => (
                      <div
                        key={stage.key}
                        className={`rounded-2xl border px-4 py-3.5 transition-colors flex items-start justify-between gap-3 ${
                          stage.status === 'done'
                            ? 'bg-emerald-50/40 border-emerald-200/80'
                            : stage.status === 'running'
                            ? 'bg-amber-50/50 border-amber-200/90'
                            : 'bg-[#FAFAFA] border-slate-200/70'
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="mt-0.5 shrink-0">
                            {stage.status === 'done' ? (
                              <CheckCircle2 className="h-4.5 w-4.5 text-emerald-600" />
                            ) : stage.status === 'running' ? (
                              <span className="flex h-4.5 w-4.5 items-center justify-center">
                                <span className="h-2.5 w-2.5 rounded-full bg-[#D97706] animate-pulse" />
                              </span>
                            ) : (
                              <span className="flex h-4.5 w-4.5 items-center justify-center">
                                <span className="h-2 w-2 rounded-full bg-slate-300" />
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <div className="text-[13px] font-bold text-[#111827]">
                              {stage.title}
                            </div>
                            <div className="text-[11px] text-slate-500 leading-snug">
                              {stage.desc}
                            </div>
                            {stage.badge && (
                              <div className="pt-1">
                                <span className="inline-flex items-center rounded-md bg-white border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 tabular-nums">
                                  {stage.badge}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>

                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            stage.status === 'done'
                              ? 'text-emerald-700'
                              : stage.status === 'running'
                              ? 'text-[#D97706]'
                              : 'text-slate-400'
                          }`}
                        >
                          {stage.status === 'done'
                            ? '완료'
                            : stage.status === 'running'
                            ? '실행 중…'
                            : '대기'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* ============================================================= */}
            {/* PHASE 3: CLEAN EXECUTIVE FINAL REPORT VIEW                    */}
            {/* ============================================================= */}
            {drawerPhase !== 'running' && (
              <>
                {/* Report Section Filter Bar */}
                <div className="px-6 py-2.5 bg-[#F8FAFC] border-b border-slate-200/80 flex items-center gap-1.5 overflow-x-auto">
                  {reportTabs.map((tab) => {
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveTab(tab.id)}
                        className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors ${
                          active
                            ? 'bg-[#111827] text-white shadow-sm'
                            : 'bg-white text-slate-600 border border-slate-200 hover:text-[#111827]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
                  {/* Top KPI Summary Cards */}
                  {(activeTab === 'all' || activeTab === 'design' || activeTab === 'business') &&
                    (parsed.designResult || parsed.businessResult || parsed.policyResult) && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {parsed.designResult && (
                          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                            <div className="text-[10px] text-slate-400">연간 발전량</div>
                            <div className="mt-0.5 text-xs font-bold text-[#111827] tabular-nums">
                              {Number(
                                parsed.designResult.annual_generation_kwh || 0
                              ).toLocaleString()}{' '}
                              kWh
                            </div>
                            <div className="text-[10px] text-slate-500 tabular-nums">
                              이용률 {parsed.designResult.capacity_factor_pct || '-'}
                            </div>
                          </div>
                        )}
                        {parsed.businessResult && (
                          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                            <div className="text-[10px] text-slate-400">적용 REC 가중치</div>
                            <div className="mt-0.5 text-xs font-bold text-[#111827] tabular-nums">
                              {parsed.businessResult.rec_weight ??
                                parsed.policyResult?.applicable_rec_weight ??
                                '-'}
                            </div>
                            <div className="text-[10px] text-slate-500 tabular-nums">
                              {parsed.businessResult.effective_unit_price_krw_per_kwh}원/kWh
                            </div>
                          </div>
                        )}
                        {sc5 && (
                          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                            <div className="text-[10px] text-slate-400">
                              {sc5.curtailment_rate || '5%'} 제어 시 회수
                            </div>
                            <div className="mt-0.5 text-xs font-bold text-[#111827] tabular-nums">
                              약 {sc5.payback_years}년
                            </div>
                            <div className="text-[10px] text-slate-500 tabular-nums">
                              IRR {sc5.irr_pct}%
                            </div>
                          </div>
                        )}
                        {sc5?.cumulative_net_profit_krw !== undefined && (
                          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                            <div className="text-[10px] text-slate-400">20년 순이익</div>
                            <div className="mt-0.5 text-xs font-bold text-[#D97706] tabular-nums">
                              {formatKrwCompact(Number(sc5.cumulative_net_profit_krw))}
                            </div>
                            <div className="text-[10px] text-slate-500 tabular-nums">
                              NPV {formatKrwCompact(Number(sc5.npv_krw || 0))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                  {/* 1. Design Agent Report Card */}
                  {(activeTab === 'all' || activeTab === 'design') &&
                    parsed.designTexts.length > 0 && (
                      <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2.5">
                        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                          <span className="text-xs font-bold text-[#111827]">
                            1. 설계 · 물리 발전 검토
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                            design_agent
                          </span>
                        </div>
                        {renderFormattedMarkdown(parsed.designTexts.join('\n\n'))}
                      </div>
                    )}

                  {/* 2. Business Agent Report Card */}
                  {(activeTab === 'all' || activeTab === 'business') &&
                    parsed.businessTexts.length > 0 && (
                      <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2.5">
                        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                          <span className="text-xs font-bold text-[#111827]">
                            2. 사업성 · 출력제어 재무 검토
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                            business_agent
                          </span>
                        </div>
                        {renderFormattedMarkdown(parsed.businessTexts.join('\n\n'))}
                      </div>
                    )}

                  {/* 3. Policy RAG Report Card + Interactive Pre-Check Checklist */}
                  {(activeTab === 'all' || activeTab === 'policy') && (
                    <>
                      {parsed.policyTexts.length > 0 && (
                        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2.5">
                          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                            <span className="text-xs font-bold text-[#D97706]">
                              3. 제주 정책 · 전력거래 · 인허가 (RAG)
                            </span>
                            <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                              policy_rag_agent
                            </span>
                          </div>
                          {renderFormattedMarkdown(parsed.policyTexts.join('\n\n'))}
                        </div>
                      )}

                      {parsed.matchedDocs.length > 0 && (
                        <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-5 space-y-4">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <h4 className="text-xs font-bold text-[#111827]">
                                투자 전 필수 확인 체크리스트 (지목·용량 기반 RAG)
                              </h4>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                직접 확인한 항목을 체크하며 준비 상태를 점검해 보세요.
                              </p>
                            </div>
                            <span className="rounded-full bg-white border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-[#111827] tabular-nums shrink-0">
                              {checkedCount} / {totalChecklistCount} 확인
                            </span>
                          </div>

                          <div className="space-y-3">
                            {parsed.matchedDocs.map((doc) => {
                              const items: string[] = Array.isArray(doc.checklist_items)
                                ? doc.checklist_items
                                : [];
                              return (
                                <div
                                  key={doc.doc_id}
                                  className="rounded-xl border border-slate-200/90 bg-white p-3.5 space-y-2"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    <span className="text-xs font-bold text-[#111827] inline-flex items-center gap-1.5">
                                      <FileText className="h-3.5 w-3.5 text-[#D97706] shrink-0" />
                                      {doc.title}
                                    </span>
                                    <span className="text-[10px] text-slate-500 bg-slate-100 rounded px-1.5 py-0.5">
                                      출처: {doc.source}
                                    </span>
                                  </div>
                                  <div className="space-y-1.5 pt-0.5">
                                    {items.map((item, itemIdx) => {
                                      const key = `${doc.doc_id}-${itemIdx}`;
                                      const isChecked = Boolean(checkedItems[key]);
                                      return (
                                        <button
                                          key={key}
                                          type="button"
                                          onClick={() => toggleChecklist(key)}
                                          className={`w-full text-left flex items-start gap-2 rounded-lg px-2 py-1.5 text-xs transition-colors ${
                                            isChecked
                                              ? 'bg-emerald-50/70 text-slate-400 line-through'
                                              : 'hover:bg-slate-50 text-slate-700'
                                          }`}
                                        >
                                          <span
                                            className={`mt-0.5 h-4 w-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                              isChecked
                                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                                : 'border-slate-300 bg-white'
                                            }`}
                                          >
                                            {isChecked && <Check className="h-3 w-3" />}
                                          </span>
                                          <span className="leading-snug">{item}</span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {/* Fallback Combined Report if individual agent cards didn't match */}
                  {activeTab === 'all' &&
                    parsed.designTexts.length === 0 &&
                    parsed.businessTexts.length === 0 &&
                    parsed.policyTexts.length === 0 &&
                    parsed.combinedText && (
                      <div className="rounded-2xl bg-[#F8FAFC] border border-slate-200/80 p-5 space-y-3">
                        <span className="text-xs font-bold text-[#D97706] tracking-wide">
                          AI 투자 검토 요약
                        </span>
                        {renderFormattedMarkdown(parsed.combinedText)}
                      </div>
                    )}

                  {/* Empty state if user stopped early or no data */}
                  {!parsed.combinedText &&
                    !parsed.designResult &&
                    !parsed.businessResult &&
                    !parsed.policyResult && (
                      <div className="rounded-2xl bg-[#F8FAFC] border border-slate-200/80 p-6 text-center text-sm text-slate-500">
                        분석이 중단되었거나 수신된 결과가 없습니다. 아래 &lsquo;다시 검토&rsquo;를
                        눌러 실행해 보세요.
                      </div>
                    )}

                  {/* 4. Interactive Validation Check Matrix */}
                  {(activeTab === 'all' || activeTab === 'validation') && parsed.validationData && (
                    <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-4 text-xs text-emerald-950 space-y-3">
                      <div className="flex items-center justify-between font-semibold">
                        <span className="inline-flex items-center gap-1.5">
                          <ShieldCheck className="h-4 w-4 text-emerald-600" />
                          Pydantic 수치 무결성 · 정책 근거 검증 ({parsed.validationData.passed_checks}/
                          {parsed.validationData.total_checks})
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            validationPassed
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {parsed.validationData.status || (validationPassed ? 'PASSED' : 'CHECK')}
                        </span>
                      </div>

                      {Array.isArray(parsed.validationData.details) && (
                        <div className="divide-y divide-emerald-200/60 rounded-xl bg-white/90 border border-emerald-200/70 px-3">
                          {parsed.validationData.details.map((chk: any, idx: number) => (
                            <div
                              key={idx}
                              className="py-2 flex items-start justify-between gap-2 text-[11px]"
                            >
                              <div className="space-y-0.5">
                                <div className="font-semibold text-[#111827]">
                                  {chk.check_name}
                                </div>
                                <div className="text-slate-500">{chk.detail}</div>
                              </div>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${
                                  chk.passed
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-red-100 text-red-700'
                                }`}
                              >
                                {chk.passed ? 'PASS' : 'FAIL'}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Collapsible Raw Tool Evidence (Shown in 'all' or 'validation') */}
                  {(activeTab === 'all' || activeTab === 'validation') &&
                    rawToolEvents.length > 0 && (
                      <div className="space-y-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setShowRawTools((prev) => !prev)}
                          className="w-full flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-600 hover:text-[#111827] hover:bg-slate-50 transition-colors"
                        >
                          <span>도구 호출 원문 데이터 보기 ({rawToolEvents.length}건)</span>
                          <ChevronDown
                            className={`h-4 w-4 transition-transform ${
                              showRawTools ? 'rotate-180' : ''
                            }`}
                          />
                        </button>

                        {showRawTools && (
                          <div className="space-y-2 pt-1">
                            {rawToolEvents.map((ev, idx) => {
                              if (ev.event_type === 'tool_call') {
                                return (
                                  <Accordion
                                    key={`ev-call-${idx}`}
                                    title={`계산 요청 · ${ev.payload.tool_name}`}
                                    subtitle={ev.agent}
                                    badge="INPUT"
                                    badgeColor="amber"
                                    data={ev.payload.args}
                                  />
                                );
                              }
                              return (
                                <Accordion
                                  key={`ev-res-${idx}`}
                                  title={`계산 결과 · ${ev.payload.tool_name}`}
                                  subtitle={ev.agent}
                                  badge="VERIFIED"
                                  badgeColor="emerald"
                                  data={ev.payload.result}
                                />
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                </div>
              </>
            )}

            {/* ============================================================= */}
            {/* PHASE 2: TRANSLUCENT GLASS COMPLETION OVERLAY                 */}
            {/* ============================================================= */}
            <AnimatePresence>
              {drawerPhase === 'completing' && (
                <motion.div
                  key="drawer-completion-overlay"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  onClick={handleSkipCompletion}
                  className="absolute inset-0 z-30 bg-white/92 backdrop-blur-md flex items-center justify-center p-6 cursor-pointer"
                >
                  <motion.div
                    initial={{ opacity: 0, y: 10, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -8, scale: 0.96 }}
                    transition={SPRING_SMOOTH}
                    className="max-w-sm text-center space-y-4"
                  >
                    <div className="mx-auto h-12 w-12 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center">
                      <CheckCircle2 className="h-6 w-6 text-emerald-600" />
                    </div>
                    <div className="space-y-1.5">
                      <h4 className="text-[18px] font-bold tracking-tight text-[#111827]">
                        내 땅 투자 검토가 완료되었어요
                      </h4>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        설계 · 재무 · 제주 정책(RAG) 분석과 수치 검증(
                        {parsed.validationData?.passed_checks ?? 5}/
                        {parsed.validationData?.total_checks ?? 5})을 마쳤어요.
                      </p>
                    </div>
                    <p className="text-[11px] text-slate-400">화면을 누르면 바로 리포트를 열어요</p>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Footer Actions */}
            <div className="px-6 py-4 bg-[#F8FAFC] border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-slate-500">
                {drawerPhase === 'running'
                  ? '실시간 멀티에이전트 분석 중...'
                  : drawerPhase === 'completing'
                  ? '리포트 화면을 열고 있어요...'
                  : 'AI 투자 검토가 완료되었습니다'}
              </span>

              <div className="flex items-center gap-2">
                {drawerPhase === 'running' && onStop && (
                  <button
                    type="button"
                    onClick={onStop}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 px-3.5 py-2 text-xs font-semibold transition-colors"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>분석 중단</span>
                  </button>
                )}

                {drawerPhase === 'report' && parsed.combinedText && (
                  <button
                    type="button"
                    onClick={handleCopyReport}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 px-3.5 py-2 text-xs font-semibold transition-colors"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        <span>복사됨</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>리포트 복사</span>
                      </>
                    )}
                  </button>
                )}

                {drawerPhase === 'report' && onRetry && (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 px-3.5 py-2 text-xs font-semibold transition-colors"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>다시 검토</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl bg-[#111827] hover:bg-slate-800 text-white px-4 py-2 text-xs font-semibold transition-colors"
                >
                  닫기
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
