import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Printer,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Accordion } from '../components/common/Accordion';
import { CitationPopover } from '../components/common/CitationPopover';
import { CitationEntry, SSEAgentEvent } from '../types/api';
import { sqmToPyeong } from '../data/jejuConfig';
import { SPRING_SMOOTH } from '../lib/motion';

interface ReportPageViewProps {
  siteName: string;
  jimok: string;
  areaSqm: number;
  nearestWeatherLabel: string;
  strategyTitle: string;
  agentRunning: boolean;
  agentEvents: SSEAgentEvent[];
  agentSummary: string;
  validationPassed: boolean | null;
  completedAt?: string;
  showCompletionOverlay: boolean;
  onDismissCompletion: () => void;
  onBackToDetail: () => void;
  onBackToSummary: () => void;
  onStop: () => void;
  onRetry: () => void;
  onOpenValidationModal?: () => void;
}

const CHECK_NAME_KO: Record<string, string> = {
  'Design State Presence': '물리 발전량 계산 완료',
  'Deterministic DC Capacity Match': '모듈 수량 · 설비용량 일치',
  'Financial State Presence': '출력제어별 수익 시나리오 생성',
  'Curtailment Monotonicity': '출력제어율별 수익 감소 일관성',
  'Policy RAG Grounding': '제주 정책 · 인허가 근거 확보',
  'Readable Formatting Integrity': '보고서 가독성 형식 점검',
  'Regulatory Freshness & Transition Check': '2027 법령 · 전력시장 시효 반영',
  'Report Numeric Cross-Check': '본문 핵심 수치 · 엔진 결과 일치',
  'Citation Integrity Check': '본문 인용 출처 무결성',
};

type ReportTab = 'all' | 'design' | 'business' | 'policy' | 'validation';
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
  return raw
    .replace(/\$\$/g, '')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\mathbf\{([^}]*)\}/g, '$1')
    .replace(/\\left|\\right/g, '')
    .replace(/\\rightarrow/g, '→')
    .replace(/\\times/g, '×')
    .replace(/\$([^$\n]{1,60})\$/g, '$1');
}

function stripInlineCitationsForCopy(raw: string, citationOrderMap: Record<string, number>): string {
  return raw.replace(/\[\[cite:([a-zA-Z0-9_-]+)\]\]/g, (_m, cid) => {
    const num = citationOrderMap[cid];
    return num ? `[${num}]` : '';
  });
}

function renderInlineSpans(
  text: string,
  citationsMap: Record<string, CitationEntry> = {},
  citationOrderMap: Record<string, number> = {}
): React.ReactNode[] {
  const clean = sanitizeReadableText(text);
  const parts = clean.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\[cite:[a-zA-Z0-9_-]+\]\])/g);
  return parts.map((part, i) => {
    if (part.startsWith('[[cite:') && part.endsWith(']]')) {
      const cid = part.slice(7, -2);
      const cite = citationsMap[cid];
      if (!cite) return null;
      return (
        <CitationPopover
          key={i}
          citation={cite}
          indexNumber={citationOrderMap[cid]}
          variant="inline"
        />
      );
    }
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

function renderFormattedMarkdown(
  text: string,
  citationsMap: Record<string, CitationEntry> = {},
  citationOrderMap: Record<string, number> = {}
): React.ReactNode {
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
          className="my-2.5 overflow-x-auto rounded-xl border border-slate-200 bg-white print-break-avoid"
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
                    {renderInlineSpans(h, citationsMap, citationOrderMap)}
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
                      {renderInlineSpans(r[cIdx] ?? '-', citationsMap, citationOrderMap)}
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

    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <div
          key={`quote-${i}`}
          className="my-2 rounded-xl bg-amber-50/70 border-l-4 border-[#D97706] px-3.5 py-2.5 text-xs text-slate-700 leading-relaxed space-y-1 print-break-avoid"
        >
          {quoteLines.map((ql, qIdx) => (
            <p key={qIdx}>{renderInlineSpans(ql, citationsMap, citationOrderMap)}</p>
          ))}
        </div>
      );
      continue;
    }

    if (/^#{2,4}\s+/.test(line)) {
      const title = line.replace(/^#{2,4}\s+/, '').replace(/^\[|\]$/g, '');
      blocks.push(
        <h4
          key={`h-${i}`}
          className="pt-2 text-[13.5px] font-bold text-[#111827] tracking-tight"
        >
          {renderInlineSpans(title, citationsMap, citationOrderMap)}
        </h4>
      );
      i++;
      continue;
    }

    if (line.startsWith('- ') || line.startsWith('* ')) {
      const body = line.slice(2);
      blocks.push(
        <div
          key={`ul-${i}`}
          className="flex items-start gap-2 pl-1 text-[13px] text-slate-700 leading-relaxed"
        >
          <span className="mt-[7px] h-1.5 w-1.5 rounded-full bg-[#D97706] shrink-0" />
          <div className="flex-1">{renderInlineSpans(body, citationsMap, citationOrderMap)}</div>
        </div>
      );
      i++;
      continue;
    }

    const numMatch = line.match(/^(\d+)\.\s+(.*)$/);
    if (numMatch) {
      blocks.push(
        <div
          key={`ol-${i}`}
          className="flex items-start gap-2 pl-1 text-[13px] text-slate-700 leading-relaxed"
        >
          <span className="font-bold text-[#111827] tabular-nums shrink-0">{numMatch[1]}.</span>
          <div className="flex-1">{renderInlineSpans(numMatch[2], citationsMap, citationOrderMap)}</div>
        </div>
      );
      i++;
      continue;
    }

    blocks.push(
      <p key={`p-${i}`} className="text-[13px] text-slate-700 leading-relaxed">
        {renderInlineSpans(line, citationsMap, citationOrderMap)}
      </p>
    );
    i++;
  }

  return <div className="space-y-1.5">{blocks}</div>;
}

export const ReportPageView: React.FC<ReportPageViewProps> = ({
  siteName,
  jimok,
  areaSqm,
  nearestWeatherLabel,
  strategyTitle,
  agentRunning,
  agentEvents,
  agentSummary,
  validationPassed,
  completedAt,
  showCompletionOverlay,
  onDismissCompletion,
  onBackToDetail,
  onBackToSummary,
  onStop,
  onRetry,
  onOpenValidationModal,
}) => {
  const [activeTab, setActiveTab] = useState<ReportTab>('all');
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});
  const [showValidationDetails, setShowValidationDetails] = useState<boolean>(false);
  const [showRawTools, setShowRawTools] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  const parsed = useMemo(() => {
    let designResult: Record<string, any> | null = null;
    let businessResult: Record<string, any> | null = null;
    let policyResult: Record<string, any> | null = null;
    let regulatoryVerification: Record<string, any> | null = null;
    let validationData: Record<string, any> | null = null;
    let finalMessages: string[] = [];
    const citationsMap: Record<string, CitationEntry> = {};

    const designTexts: string[] = [];
    const businessTexts: string[] = [];
    const policyTexts: string[] = [];
    const regulatoryTexts: string[] = [];
    const otherTexts: string[] = [];

    let designStarted = false;
    let businessStarted = false;
    let policyStarted = false;
    let regulatoryStarted = false;
    let validatorStarted = false;
    let currentActivity = '멀티에이전트 워크플로우를 준비하고 있어요…';

    for (const ev of agentEvents) {
      const toolName = String(ev.payload?.tool_name || '');

      if (ev.event_type === 'status') {
        const step = ev.payload?.step;
        if (step === 'initializing' || step === 'running_agents') {
          designStarted = true;
          currentActivity = '설계 에이전트가 제주 권역 일사·지형 음영을 계산하고 있어요…';
        } else if (step === 'validating') {
          validatorStarted = true;
          currentActivity = '감사 노드가 수치 일치성·2027 시효·출처 무결성을 검증하고 있어요…';
        } else if (step === 'fallback_execution') {
          currentActivity = '결정론적 계산 엔진과 정책 RAG·시효 검증을 실행하고 있어요…';
        }
      }

      if (ev.event_type === 'tool_call') {
        if (ev.agent === 'design_agent' || toolName.includes('design')) {
          designStarted = true;
          currentActivity = '설계 에이전트가 pvlib 발전량·지형 음영을 시뮬레이션하고 있어요…';
        } else if (ev.agent === 'business_agent' || toolName.includes('financial')) {
          businessStarted = true;
          currentActivity = '재무 에이전트가 0/5/10% 출력제어별 수익성을 분석하고 있어요…';
        } else if (ev.agent === 'policy_rag_agent' || toolName.includes('policy')) {
          policyStarted = true;
          currentActivity = '정책 RAG 에이전트가 2027 개정 출력제어·계약시장·인허가 규정을 찾고 있어요…';
        } else if (ev.agent === 'regulatory_verifier_agent') {
          regulatoryStarted = true;
          currentActivity = '현행성 검증 에이전트가 최신 법령·전력거래 기준을 교차검증하고 있어요…';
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
          if (res) {
            policyResult = res;
            if (res.citations && typeof res.citations === 'object') {
              Object.assign(citationsMap, res.citations);
            }
          }
        } else if (
          ev.agent === 'regulatory_verifier_agent' ||
          toolName === 'verify_regulatory_freshness'
        ) {
          regulatoryStarted = true;
          if (res) {
            regulatoryVerification = res;
            if (Array.isArray(res.grounded_sources)) {
              for (const src of res.grounded_sources) {
                if (src?.citation_id) {
                  citationsMap[src.citation_id] = src;
                }
              }
            }
          }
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
        } else if (ev.agent === 'regulatory_verifier_agent') {
          regulatoryStarted = true;
          regulatoryTexts.push(txt);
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
        const ss = ev.payload?.shared_state;
        if (ss && typeof ss === 'object') {
          if (ss.citations && typeof ss.citations === 'object') {
            Object.assign(citationsMap, ss.citations);
          }
          if (ss.regulatory_verification && !regulatoryVerification) {
            regulatoryVerification = ss.regulatory_verification;
          }
          if (ss.policy_result && !policyResult) {
            policyResult = ss.policy_result;
          }
        }
      }
    }

    const designDone = Boolean(designResult && (designTexts.length > 0 || !agentRunning));
    const businessDone = Boolean(businessResult && (businessTexts.length > 0 || !agentRunning));
    const policyDone = Boolean(policyResult && (policyTexts.length > 0 || !agentRunning));
    const regulatoryDone = Boolean(
      regulatoryVerification || (regulatoryTexts.length > 0 && !agentRunning) || (!agentRunning && Boolean(validationData))
    );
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
    const regulatoryStatus: StageStatus = regulatoryDone
      ? 'done'
      : regulatoryStarted || (businessDone && policyDone && agentRunning)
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

    for (const doc of matchedDocs) {
      const cid = doc.citation_id || doc.doc_id;
      if (cid && !citationsMap[cid]) {
        citationsMap[cid] = {
          citation_id: cid,
          title: doc.title,
          source_org: doc.source_org || doc.source,
          law_title: doc.law_title || doc.effective_reference,
          official_url: doc.official_url,
          summary: doc.summary,
          effective_from: doc.effective_from,
          revision_date: doc.revision_date,
          regulatory_status: doc.regulatory_status || 'ACTIVE',
          last_verified_at: doc.last_verified_at,
        };
      }
    }

    const combinedText =
      agentSummary ||
      [
        ...designTexts,
        ...businessTexts,
        ...policyTexts,
        ...regulatoryTexts,
        ...otherTexts,
        ...finalMessages,
      ]
        .filter(Boolean)
        .join('\n\n');

    // Build deterministic citation numbering in order of appearance + grounded web sources
    const citationOrderMap: Record<string, number> = {};
    const orderedCitations: Array<{ index: number; entry: CitationEntry }> = [];
    const registerCite = (cid: string) => {
      if (!cid || !citationsMap[cid] || citationOrderMap[cid]) return;
      const idx = orderedCitations.length + 1;
      citationOrderMap[cid] = idx;
      orderedCitations.push({ index: idx, entry: citationsMap[cid] });
    };

    const inlineMatches = combinedText.matchAll(/\[\[cite:([a-zA-Z0-9_-]+)\]\]/g);
    for (const m of inlineMatches) {
      registerCite(m[1]);
    }
    for (const doc of matchedDocs) {
      registerCite(doc.citation_id || doc.doc_id);
    }
    for (const cid of Object.keys(citationsMap)) {
      if (cid.startsWith('web_grounding_')) {
        registerCite(cid);
      }
    }

    const transitionWarnings: Array<Record<string, any>> = Array.isArray(
      regulatoryVerification?.transition_warnings
    )
      ? regulatoryVerification.transition_warnings
      : Array.isArray(policyResult?.transition_warnings)
      ? policyResult.transition_warnings
      : [];

    return {
      designResult,
      businessResult,
      policyResult,
      regulatoryVerification,
      validationData,
      designTexts,
      businessTexts,
      policyTexts,
      regulatoryTexts,
      otherTexts,
      finalMessages,
      matchedDocs,
      citationsMap,
      citationOrderMap,
      orderedCitations,
      transitionWarnings,
      combinedText,
      currentActivity,
      statuses: {
        design: designStatus,
        business: businessStatus,
        policy: policyStatus,
        regulatory: regulatoryStatus,
        validation: validatorStatus,
      },
    };
  }, [agentEvents, agentRunning, agentSummary]);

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
    if (!parsed.combinedText) return;
    try {
      const cleanText = stripInlineCitationsForCopy(
        parsed.combinedText,
        parsed.citationOrderMap
      );
      await navigator.clipboard.writeText(cleanText);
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
    parsed.statuses.regulatory,
    parsed.statuses.validation,
  ].filter((s) => s === 'done').length;
  const progressPct = Math.round((doneStageCount / 5) * 100);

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
      desc: 'pvlib 권역 기상, 지형 음영(Horizon) 및 14% 시스템 손실 반영 발전량 계산',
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
      desc: '지목·설비용량별 2027 출력제어·계약시장·인허가 규정 검색',
      status: parsed.statuses.policy,
      badge:
        parsed.matchedDocs.length > 0
          ? `규정 문서 ${parsed.matchedDocs.length}건 확보`
          : undefined,
    },
    {
      key: 'regulatory',
      title: '4. 현행 법령 · 전력거래 교차검증',
      desc: '2027.01 시행 20kW 원격제어 확대 및 RPS 계약시장 전환 여부 실시간 검증',
      status: parsed.statuses.regulatory,
      badge: parsed.regulatoryVerification
        ? parsed.regulatoryVerification.live_grounded
          ? `실시간 웹 출처 ${parsed.regulatoryVerification.grounded_source_count}건 확인`
          : `전환기 경고 ${parsed.transitionWarnings.length}건 확인`
        : undefined,
    },
    {
      key: 'validation',
      title: '5. 수치 무결성 · 출처 감사',
      desc: '결정론적 계산 일치성, 본문 수치 대조, 2027 시효 및 인용 키 자동 검증',
      status: parsed.statuses.validation,
      badge: parsed.validationData
        ? `${parsed.validationData.passed_checks}/${parsed.validationData.total_checks} 검증 통과`
        : undefined,
    },
  ];

  const reportTabs: Array<{ id: ReportTab; label: string }> = [
    { id: 'all', label: '전체 보기' },
    { id: 'design', label: '1. 물리 · 발전' },
    { id: 'business', label: '2. 재무 · 출력제어' },
    { id: 'policy', label: '3. 제주 정책 · 체크리스트' },
    { id: 'validation', label: '4. 검증 · 근거' },
  ];

  const formattedDate = useMemo(() => {
    const d = completedAt ? new Date(completedAt) : new Date();
    return d.toLocaleString('ko-KR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [completedAt]);

  return (
    <div className="space-y-6">
      {/* ================================================================= */}
      {/* PHASE 1: CLEAN REAL-TIME PROGRESS TRACKER (WHILE AGENT RUNS)       */}
      {/* ================================================================= */}
      {agentRunning && (
        <div className="max-w-xl mx-auto py-8 space-y-6">
          <div className="flex items-center justify-start">
            <button
              type="button"
              onClick={onBackToDetail}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#111827]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>상세 내역으로 (백그라운드에서 계속 진행)</span>
            </button>
          </div>

          <div className="space-y-2 text-center pt-2">
            <div className="inline-flex items-center gap-2 rounded-full bg-amber-50 border border-amber-200/80 px-3 py-1 text-[11px] font-semibold text-amber-900">
              <span className="h-2 w-2 rounded-full bg-[#D97706] animate-ping" />
              <span>실시간 멀티에이전트 검토 중 ({progressPct}%)</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#111827]">
              {siteName} 투자 검토 리포트를 작성하고 있어요
            </h1>
            <p className="text-xs text-slate-500">{parsed.currentActivity}</p>
          </div>

          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <motion.div
              initial={{ width: '8%' }}
              animate={{ width: `${Math.max(10, progressPct)}%` }}
              transition={SPRING_SMOOTH}
              className="h-full rounded-full bg-[#111827]"
            />
          </div>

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
                    <div className="text-[13px] font-bold text-[#111827]">{stage.title}</div>
                    <div className="text-[11px] text-slate-500 leading-snug">{stage.desc}</div>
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

          <div className="pt-2 text-center">
            <button
              type="button"
              onClick={onStop}
              className="text-[11px] text-slate-400 hover:text-slate-600 underline underline-offset-2 transition-colors"
            >
              분석 취소하고 돌아가기
            </button>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* PHASE 3: DEDICATED EXECUTIVE REPORT PAGE (SCREEN + A4 PRINT)      */}
      {/* ================================================================= */}
      {!agentRunning && (
        <>
          {/* Top Action Toolbar (Hidden in PDF/Print) */}
          <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onBackToDetail}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>상세 내역으로</span>
              </button>
              <button
                type="button"
                onClick={onBackToSummary}
                className="text-xs font-medium text-slate-500 hover:text-[#111827] transition-colors"
              >
                3단계 요약으로
              </button>
            </div>

            <div className="flex items-center gap-2">
              {parsed.combinedText && (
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
                      <span>텍스트 복사</span>
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#111827] hover:bg-slate-800 text-white px-4 py-2 text-xs font-semibold transition-colors"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>PDF 저장 / 인쇄</span>
              </button>
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 px-3 py-2 text-xs font-medium transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>새로 분석</span>
              </button>
            </div>
          </div>

          {/* Formal Executive Document Header (Screen + Print) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4 print-break-avoid">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#D97706]">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>SolarTwin JEJU · 태양광 투자 사전 검토 보고서</span>
                </div>
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#111827]">
                  {siteName}
                </h1>
                <p className="text-xs text-slate-500">
                  지목 {jimok || '-'} · {areaSqm.toLocaleString()}㎡ (약 {sqmToPyeong(areaSqm)}평) ·{' '}
                  {strategyTitle}
                </p>
              </div>
              <div className="text-left sm:text-right text-[11px] text-slate-500 space-y-0.5 tabular-nums">
                <div>기상 기준: {nearestWeatherLabel} (지형 음영 반영)</div>
                <div>작성 일시: {formattedDate}</div>
                {validationPassed && (
                  <div className="inline-flex items-center gap-1 text-emerald-700 font-semibold pt-0.5">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>수치 무결성 · 출처 검증 통과</span>
                  </div>
                )}
              </div>
            </div>

            {/* Top 4 KPI Cards */}
            {(parsed.designResult || parsed.businessResult || parsed.policyResult) && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {parsed.designResult && (
                  <div className="rounded-xl border border-slate-200 bg-[#FAFAFA] px-3.5 py-2.5">
                    <div className="text-[10px] text-slate-500 flex items-center gap-1">
                      <span>예상 연간 발전량</span>
                      {parsed.citationsMap.physics_pvgis_horizon && (
                        <CitationPopover
                          citation={parsed.citationsMap.physics_pvgis_horizon}
                          variant="info"
                        />
                      )}
                    </div>
                    <div className="mt-0.5 text-sm font-bold text-[#111827] tabular-nums">
                      {Number(parsed.designResult.annual_generation_kwh || 0).toLocaleString()} kWh
                    </div>
                    <div className="text-[10px] text-slate-500 tabular-nums">
                      이용률 {parsed.designResult.capacity_factor_pct || '-'} · 지형음영{' '}
                      {parsed.designResult.horizon_shaded_hours ?? 0}시간
                    </div>
                  </div>
                )}
                {parsed.businessResult && (
                  <div className="rounded-xl border border-slate-200 bg-[#FAFAFA] px-3.5 py-2.5">
                    <div className="text-[10px] text-slate-500 flex items-center gap-1">
                      <span>적용 REC 가중치</span>
                      {parsed.citationsMap.market_rec_spot && (
                        <CitationPopover
                          citation={parsed.citationsMap.market_rec_spot}
                          variant="info"
                        />
                      )}
                    </div>
                    <div className="mt-0.5 text-sm font-bold text-[#111827] tabular-nums">
                      {parsed.businessResult.rec_weight ??
                        parsed.policyResult?.applicable_rec_weight ??
                        '-'}
                    </div>
                    <div className="text-[10px] text-slate-500 tabular-nums flex items-center gap-1">
                      <span>{parsed.businessResult.effective_unit_price_krw_per_kwh}원/kWh</span>
                      {parsed.citationsMap.market_smp_jeju && (
                        <CitationPopover
                          citation={parsed.citationsMap.market_smp_jeju}
                          variant="info"
                        />
                      )}
                    </div>
                  </div>
                )}
                {sc5 && (
                  <div className="rounded-xl border border-slate-200 bg-[#FAFAFA] px-3.5 py-2.5">
                    <div className="text-[10px] text-slate-500">
                      {sc5.curtailment_rate || '5%'} 제어 시 회수
                    </div>
                    <div className="mt-0.5 text-sm font-bold text-[#111827] tabular-nums">
                      약 {sc5.payback_years}년
                    </div>
                    <div className="text-[10px] text-slate-500 tabular-nums">
                      IRR {sc5.irr_pct}%
                    </div>
                  </div>
                )}
                {sc5?.cumulative_net_profit_krw !== undefined && (
                  <div className="rounded-xl border border-slate-200 bg-[#FAFAFA] px-3.5 py-2.5">
                    <div className="text-[10px] text-slate-500">20년 예상 순이익</div>
                    <div className="mt-0.5 text-sm font-bold text-[#D97706] tabular-nums">
                      {formatKrwCompact(Number(sc5.cumulative_net_profit_krw))}
                    </div>
                    <div className="text-[10px] text-slate-500 tabular-nums">
                      NPV {formatKrwCompact(Number(sc5.npv_krw || 0))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 2027 Regulatory Transition Alert Banner */}
            {parsed.transitionWarnings.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/75 px-4 py-3 text-xs text-amber-950 space-y-1">
                <div className="font-bold flex items-center gap-1.5 text-amber-900">
                  <AlertTriangle className="h-3.5 w-3.5 text-[#D97706] shrink-0" />
                  <span>2027년 1월 1일 시행 법령·전력시장 전환 주의사항</span>
                </div>
                <ul className="space-y-0.5 pl-5 list-disc text-[11px] text-amber-900/90 leading-snug">
                  {parsed.transitionWarnings.map((w: any, wIdx: number) => (
                    <li key={w.doc_id || wIdx}>{w.message}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Section Filter Tabs (Hidden in Print so ALL sections print cleanly) */}
          <div className="flex items-center gap-1.5 overflow-x-auto print:hidden">
            {reportTabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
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

          {/* Empty state if stopped early */}
          {!parsed.combinedText &&
            !parsed.designResult &&
            !parsed.businessResult &&
            !parsed.policyResult && (
              <div className="rounded-2xl bg-[#F8FAFC] border border-slate-200 p-8 text-center space-y-3">
                <p className="text-sm text-slate-600">
                  분석이 중단되었거나 아직 완료된 리포트가 없습니다.
                </p>
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#111827] text-white px-4 py-2.5 text-xs font-semibold"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>지금 분석 시작하기</span>
                </button>
              </div>
            )}

          {/* 1. Design Agent Report Card */}
          {parsed.designTexts.length > 0 && (
            <div
              className={`rounded-2xl border border-slate-200 bg-white p-6 space-y-3 print-break-avoid ${
                activeTab === 'all' || activeTab === 'design' ? '' : 'hidden print:block'
              }`}
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <span className="text-sm font-bold text-[#111827]">
                  1. 설계 · 물리 발전량 검토
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-semibold text-slate-600">
                  물리 설계
                </span>
              </div>
              {renderFormattedMarkdown(
                parsed.designTexts.join('\n\n'),
                parsed.citationsMap,
                parsed.citationOrderMap
              )}
            </div>
          )}

          {/* 2. Business Agent Report Card */}
          {parsed.businessTexts.length > 0 && (
            <div
              className={`rounded-2xl border border-slate-200 bg-white p-6 space-y-3 print-break-avoid ${
                activeTab === 'all' || activeTab === 'business' ? '' : 'hidden print:block'
              }`}
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <span className="text-sm font-bold text-[#111827]">
                  2. 사업성 · 출력제어 재무 검토
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-semibold text-slate-600">
                  재무 분석
                </span>
              </div>
              {renderFormattedMarkdown(
                parsed.businessTexts.join('\n\n'),
                parsed.citationsMap,
                parsed.citationOrderMap
              )}
            </div>
          )}

          {/* 3. Policy RAG Report Card & Interactive Pre-Check Checklist */}
          {(parsed.policyTexts.length > 0 || parsed.matchedDocs.length > 0) && (
            <div
              className={`space-y-4 ${
                activeTab === 'all' || activeTab === 'policy' ? '' : 'hidden print:block'
              }`}
            >
              {parsed.policyTexts.length > 0 && (
                <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-3 print-break-avoid">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <span className="text-sm font-bold text-[#D97706]">
                      3. 제주 정책 · 전력거래 · 인허가 (RAG)
                    </span>
                    <span className="rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-[10px] font-semibold text-amber-800">
                      정책 · 인허가
                    </span>
                  </div>
                  {renderFormattedMarkdown(
                    parsed.policyTexts.join('\n\n'),
                    parsed.citationsMap,
                    parsed.citationOrderMap
                  )}
                </div>
              )}

              {parsed.matchedDocs.length > 0 && (
                <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-6 space-y-4 print-break-avoid">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-[#111827]">
                        투자 전 필수 확인 체크리스트 (지목·용량 기반 RAG)
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5 print:hidden">
                        직접 확인한 항목을 체크하며 인허가·계통연계 준비 상태를 점검해 보세요.
                      </p>
                    </div>
                    <span className="rounded-full bg-white border border-slate-200 px-3 py-1 text-xs font-semibold text-[#111827] tabular-nums shrink-0">
                      {checkedCount} / {totalChecklistCount} 확인
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {parsed.matchedDocs.map((doc) => {
                      const items: string[] = Array.isArray(doc.checklist_items)
                        ? doc.checklist_items
                        : [];
                      return (
                        <div
                          key={doc.doc_id}
                          className="rounded-xl border border-slate-200/90 bg-white p-4 space-y-2.5 print-break-avoid"
                        >
                          <div className="space-y-1">
                            <div className="text-xs font-bold text-[#111827] flex items-start gap-1.5">
                              <FileText className="h-3.5 w-3.5 text-[#D97706] shrink-0 mt-0.5" />
                              <span>{doc.title}</span>
                            </div>
                            <div className="text-[10px] text-slate-500">출처: {doc.source}</div>
                          </div>
                          <div className="space-y-1.5">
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
            </div>
          )}

          {/* Fallback Combined Report if individual cards weren't separated */}
          {parsed.designTexts.length === 0 &&
            parsed.businessTexts.length === 0 &&
            parsed.policyTexts.length === 0 &&
            parsed.combinedText && (
              <div className="rounded-2xl bg-[#F8FAFC] border border-slate-200 p-6 space-y-3">
                <span className="text-xs font-bold text-[#D97706]">AI 투자 검토 요약</span>
                {renderFormattedMarkdown(
                  parsed.combinedText,
                  parsed.citationsMap,
                  parsed.citationOrderMap
                )}
              </div>
            )}

          {/* 3-B. Regulatory Freshness Cross-Check Card */}
          {(parsed.regulatoryTexts.length > 0 || parsed.regulatoryVerification) && (
            <div
              className={`rounded-2xl border border-blue-200/80 bg-blue-50/40 p-6 space-y-3 print-break-avoid ${
                activeTab === 'all' || activeTab === 'policy' || activeTab === 'validation'
                  ? ''
                  : 'hidden print:block'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200/60 pb-3">
                <span className="text-sm font-bold text-[#111827] inline-flex items-center gap-1.5">
                  <Globe className="h-4 w-4 text-blue-600" />
                  현행 법령 · 전력거래 시효 교차검증
                </span>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                      parsed.regulatoryVerification?.live_grounded
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {parsed.regulatoryVerification?.live_grounded
                      ? `실시간 웹 그라운딩 (${parsed.regulatoryVerification.grounded_source_count}건)`
                      : '메타데이터 결정론적 검증'}
                  </span>
                  {parsed.regulatoryVerification?.verified_at && (
                    <span className="text-[10px] text-slate-500 tabular-nums">
                      기준일 {parsed.regulatoryVerification.verified_at}
                    </span>
                  )}
                </div>
              </div>

              {parsed.regulatoryTexts.length > 0 ? (
                renderFormattedMarkdown(
                  parsed.regulatoryTexts.join('\n\n'),
                  parsed.citationsMap,
                  parsed.citationOrderMap
                )
              ) : (
                <p className="text-[13px] text-slate-700 leading-relaxed">
                  {parsed.regulatoryVerification?.summary}
                </p>
              )}

              {Array.isArray(parsed.regulatoryVerification?.grounded_sources) &&
                parsed.regulatoryVerification.grounded_sources.length > 0 && (
                  <div className="pt-2 border-t border-blue-200/50 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-600">
                      실시간 검색으로 확인된 외부 출처
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {parsed.regulatoryVerification.grounded_sources.map((src: any) => (
                        <a
                          key={src.citation_id}
                          href={src.official_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-800 hover:bg-blue-50"
                        >
                          <span className="max-w-[200px] truncate">{src.title}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
            </div>
          )}

          {/* 4. Collapsible Validation Audit Summary (Auto-expanded in Validation tab or on failure) */}
          {parsed.validationData && (() => {
            const isValidationExpanded =
              showValidationDetails || activeTab === 'validation' || validationPassed === false;
            return (
              <div
                className={`space-y-2 print:hidden ${
                  activeTab === 'all' || activeTab === 'validation' ? '' : 'hidden'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setShowValidationDetails((prev) => !prev)}
                  className="w-full flex items-center justify-between rounded-xl border border-emerald-200/80 bg-emerald-50/50 hover:bg-emerald-50/80 px-4 py-3 text-xs font-semibold text-emerald-950 transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                    <span>수치 일치성 · 법령 출처 자동 검증</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                        validationPassed
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {parsed.validationData.passed_checks}/{parsed.validationData.total_checks} 통과
                    </span>
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 text-emerald-700 transition-transform ${
                      isValidationExpanded ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {isValidationExpanded && Array.isArray(parsed.validationData.details) && (
                  <div className="divide-y divide-slate-100 rounded-xl bg-white border border-slate-200 px-4">
                    {parsed.validationData.details.map((chk: any, idx: number) => (
                      <div
                        key={idx}
                        className="py-2.5 flex items-start justify-between gap-2 text-[11px]"
                      >
                        <div className="space-y-0.5">
                          <div className="font-semibold text-[#111827]">
                            {CHECK_NAME_KO[chk.check_name] || chk.check_name}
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
                          {chk.passed ? '통과' : '확인'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Validation Tab Only: Link to Empirical PVDAQ Model Benchmark Modal */}
          {onOpenValidationModal && activeTab === 'validation' && (
            <div className="rounded-xl border border-slate-200 bg-[#FAFAFA] px-4 py-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
              <span className="text-xs text-slate-600">
                시뮬레이터 물리 모델과 운영 단계 AI 예측 모델의 실측 검증 내역을 확인할 수 있어요.
              </span>
              <button
                type="button"
                onClick={onOpenValidationModal}
                className="text-xs font-semibold text-[#111827] hover:text-[#D97706] underline underline-offset-2 transition-colors"
              >
                예측 모델 검증 근거 (PVDAQ 2107 · 4개 모델 비교)
              </button>
            </div>
          )}

          {/* Collapsible Raw Tool Evidence (Hidden in PDF/Print) */}
          {rawToolEvents.length > 0 && (
            <div
              className={`space-y-2 print:hidden ${
                activeTab === 'all' || activeTab === 'validation' ? '' : 'hidden'
              }`}
            >
              <button
                type="button"
                onClick={() => setShowRawTools((prev) => !prev)}
                className="w-full flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-semibold text-slate-600 hover:text-[#111827] hover:bg-slate-50 transition-colors"
              >
                <span>도구 호출 원문 데이터 보기 ({rawToolEvents.length}건)</span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${showRawTools ? 'rotate-180' : ''}`}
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

          {/* Print-only A4 Citation Footnotes */}
          {parsed.orderedCitations.length > 0 && (
            <div className="hidden print:block rounded-2xl border border-slate-200 bg-white p-5 space-y-2 print-break-avoid">
              <h4 className="text-xs font-bold text-[#111827] border-b border-slate-200 pb-1.5">
                참고 출처 및 법령 기준 (A4 인쇄용 각주)
              </h4>
              <ol className="space-y-1 text-[10px] text-slate-600 leading-snug">
                {parsed.orderedCitations.map(({ index, entry }) => (
                  <li key={entry.citation_id}>
                    <span className="font-bold text-[#111827]">[{index}]</span>{' '}
                    <span className="font-semibold text-[#111827]">{entry.title}</span> ·{' '}
                    {entry.source_org}
                    {entry.law_title ? ` (${entry.law_title})` : ''}
                    {entry.last_verified_at ? ` · 확인일 ${entry.last_verified_at}` : ''}
                    {entry.official_url ? ` · ${entry.official_url}` : ''}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </>
      )}

      {/* ================================================================= */}
      {/* PHASE 2: TRANSLUCENT GLASS COMPLETION OVERLAY                     */}
      {/* ================================================================= */}
      <AnimatePresence>
        {showCompletionOverlay && (
          <motion.div
            key="report-completion-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onDismissCompletion}
            className="fixed inset-0 z-[1100] bg-white/88 backdrop-blur-md flex items-center justify-center px-5 cursor-pointer print:hidden"
          >
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.96 }}
              transition={SPRING_SMOOTH}
              className="w-full max-w-sm text-center space-y-4"
            >
              <div className="mx-auto h-12 w-12 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center">
                <CheckCircle2 className="h-6 w-6 text-emerald-600" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-[19px] font-bold tracking-tight text-[#111827]">
                  내 땅 투자 검토가 완료되었어요
                </h2>
                <p className="text-xs text-slate-500 leading-relaxed">
                  설계 · 재무 · 제주 정책(RAG) 분석과 수치 검증을 마쳤습니다.
                </p>
              </div>
              <p className="text-[11px] text-slate-400">화면을 누르면 바로 리포트를 열어요</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
