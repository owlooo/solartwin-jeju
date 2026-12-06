import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ExternalLink,
  Globe,
  Info,
  Printer,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Accordion } from '../components/common/Accordion';
import { AgentBeamTracker, StageStatus } from '../components/common/AgentBeamTracker';
import { CitationPopover } from '../components/common/CitationPopover';
import {
  CitationEntry,
  ParcelStrategyPacking,
  PhysicalSimulationResponse,
  SSEAgentEvent,
} from '../types/api';
import { formatKrwKorean, sqmToPyeong } from '../data/jejuConfig';

type TransitionPhase = 'running' | 'auditing' | 'done_hold' | 'collapsed';

interface ReportPageViewProps {
  pnu?: string;
  siteName: string;
  jimok: string;
  areaSqm: number;
  nearestWeatherLabel: string;
  strategyTitle: string;
  packing?: ParcelStrategyPacking;
  simulation?: PhysicalSimulationResponse;
  tiltDeg?: number;
  boundarySetbackM?: number;
  rowPitchM?: number;
  agentRunning: boolean;
  agentEvents: SSEAgentEvent[];
  agentSummary: string;
  validationPassed: boolean | null;
  completedAt?: string;
  onBackToDetail?: () => void;
  onBackToSummary?: () => void;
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

interface NormalizedScenario {
  ratePct: number;
  label: string;
  annualGenerationKwh: number;
  annualRevenueKrw: number;
  npvKrw: number;
  cumulativeNetProfitKrw: number;
  irrPct: number | null;
  paybackYears: number;
}

function normalizeScenarios(
  businessScenarios: any[] | undefined,
  simScenarios: PhysicalSimulationResponse['curtailment_scenarios'] | undefined
): NormalizedScenario[] {
  const source =
    Array.isArray(businessScenarios) && businessScenarios.length > 0
      ? businessScenarios
      : Array.isArray(simScenarios)
      ? simScenarios
      : [];

  return source.map((sc: any) => {
    let ratePct = 0;
    if (typeof sc.curtailment_rate === 'string') {
      ratePct = Math.round(parseFloat(sc.curtailment_rate.replace('%', '')) || 0);
    } else if (typeof sc.curtailment_rate === 'number') {
      ratePct = sc.curtailment_rate <= 1 ? Math.round(sc.curtailment_rate * 100) : Math.round(sc.curtailment_rate);
    } else if (typeof sc.curtailment_pct === 'string') {
      ratePct = Math.round(parseFloat(sc.curtailment_pct.replace('%', '')) || 0);
    }

    const annualRevenueKrw = Number(sc.annual_revenue_krw ?? sc.annual_revenue_year1_krw ?? 0);
    return {
      ratePct,
      label: `출력제어 ${ratePct}%`,
      annualGenerationKwh: Number(sc.annual_generation_kwh ?? 0),
      annualRevenueKrw,
      npvKrw: Number(sc.npv_krw ?? 0),
      cumulativeNetProfitKrw: Number(sc.cumulative_net_profit_krw ?? 0),
      irrPct: sc.irr_pct !== null && sc.irr_pct !== undefined ? Number(sc.irr_pct) : null,
      paybackYears: Number(sc.payback_years ?? 0),
    };
  });
}

interface JudgmentRow {
  item: string;
  badge: '양호' | '주의' | '사전확인 필수';
  tone: 'emerald' | 'amber' | 'red';
  reason: string;
  org: string;
}

function buildJudgmentMatrix(dcKw: number, jimok: string, siteName: string): JudgmentRow[] {
  const exceeds100 = dcKw >= 100.0;
  const requiresTelemetry20 = dcKw >= 20.0;
  const jimokClean = (jimok || '').trim();
  const isForest = jimokClean.includes('임');
  const isFarmland = ['전', '답', '과'].some((k) => jimokClean.includes(k));
  const regionHint = siteName.split(' ').slice(0, 3).join(' ') || '제주시·서귀포시';

  const landRow: JudgmentRow = isForest
    ? {
        item: '지목별 전용 · REC 가중치',
        badge: '사전확인 필수',
        tone: 'red',
        reason: '지목이 임야이므로 산지전용·경사도 기준과 REC 가중치 0.5 적용으로 사업성 재점검이 필요합니다.',
        org: '관할 시청 산림부서',
      }
    : isFarmland
    ? {
        item: '농지전용 · 절대농지 여부',
        badge: '사전확인 필수',
        tone: 'red',
        reason: `지목이 ${jimokClean}이므로 농업진흥지역 여부와 농지보전부담금 부과액을 계획확인원으로 확인해야 합니다.`,
        org: '관할 시청 농정과',
      }
    : {
        item: '개발행위 · 이격거리 기준',
        badge: '주의',
        tone: 'amber',
        reason: `지목(${jimokClean || '일반'})은 전용 부담이 상대적으로 낮으나 제주 조례상 도로·주거지 이격 확인이 필요합니다.`,
        org: '관할 시청 도시계획과',
      };

  return [
    {
      item: '소규모 설비 우대 구간',
      badge: exceeds100 ? '주의' : '양호',
      tone: exceeds100 ? 'amber' : 'emerald',
      reason: exceeds100
        ? `DC ${dcKw.toFixed(1)}kW로 100kW 이상 구간에 해당해 변압기·안전관리자 비용과 복합 REC 가중치 희석이 발생합니다.`
        : `DC ${dcKw.toFixed(1)}kW로 100kW 미만 우대 구간에 들어가 REC 1.2 유지 및 수배전 설비비 절감이 가능합니다.`,
      org: '한국에너지공단 · 전기안전공사',
    },
    {
      item: '원격 출력제어 설비',
      badge: requiresTelemetry20 ? '주의' : '양호',
      tone: requiresTelemetry20 ? 'amber' : 'emerald',
      reason: requiresTelemetry20
        ? '2027.01 신규 신청분부터 사업용 20kW 이상 LTE 원격제어 단말(약 200만원) 설치가 의무화됩니다.'
        : '20kW 미만 소규모 설비로 2027년 원격제어 의무 확대 대상 기준 미만입니다.',
      org: '한전 제주본부 · 전력거래소',
    },
    {
      item: '전력거래 · 계약시장 전환',
      badge: '주의',
      tone: 'amber',
      reason: '2027.01부터 RPS 폐지 및 정부 경쟁입찰 고정가격 계약시장으로 전환되므로 입찰 상한가 확인이 필요합니다.',
      org: '기후에너지환경부 · 한국에너지공단',
    },
    landRow,
    {
      item: '변전소 계통연계 여유',
      badge: '사전확인 필수',
      tone: 'red',
      reason: `${regionHint} 인근 배전선로(D/L) 잔여 용량 포화 시 계통 접속 대기 기간이 발생할 수 있습니다.`,
      org: '한전 사이버지점',
    },
  ];
}

interface DecisionGuideStep {
  stepNo: string;
  title: string;
  description: string;
  org: string;
}

function buildDecisionGuideSteps(jimok: string, dcKw: number): DecisionGuideStep[] {
  const j = (jimok || '').trim();
  let landStepDesc =
    '토지이용계획확인원과 제주특별자치도 도시계획 조례상 도로·주거지 이격거리 및 경관·생태등급 제한 여부를 먼저 확인하세요.';
  let landStepOrg = '제주시 · 서귀포시청';

  if (j.includes('전') || j.includes('답') || j.includes('과')) {
    landStepDesc =
      '토지이용계획확인원에서 농업진흥지역(절대농지) 해당 여부를 먼저 확인하고, 일반 농지라면 농지전용허가 및 농지보전부담금 대상 여부를 점검하세요.';
    landStepOrg = '시·도 농정과 · 정부24';
  } else if (j.includes('임')) {
    landStepDesc =
      '지목이 임야이므로 평균 경사도(원칙 15° 이하)·보전산지 여부와 산지전용허가 가능성을 우선 검토하세요. 임야 REC 0.5 가중치가 수익에 반영되어 있습니다.';
    landStepOrg = '산림청 · 제주특별자치도';
  } else if (j.includes('대')) {
    landStepDesc =
      '본 가도면은 빈 나대지 기준 배치이므로 기존 건축물 유무와 제주특별자치도 조례상 도로·주거지 이격 기준을 먼저 확인하세요.';
    landStepOrg = '제주시 · 서귀포시청';
  }

  const telemetryNote =
    dcKw >= 20
      ? ' (2027.01 신규 신청분부터 20kW 이상 LTE 원격제어 단말기 포함)'
      : '';

  return [
    {
      stepNo: '01',
      title: '이 땅에 허가가 나는지 먼저 확인',
      description: landStepDesc,
      org: landStepOrg,
    },
    {
      stepNo: '02',
      title: '한전 배전선로 접속 여유 확인',
      description: `한전 분산전원 연계정보에서 해당 지번 주변 변전소·배전선로(D/L) 잔여 용량을 조회해 대기 기간 없이 연계 가능한지 확인하세요.${telemetryNote}`,
      org: '한전 사이버지점',
    },
    {
      stepNo: '03',
      title: '2027 제도 반영 후 시공사 비교 견적',
      description:
        '사업 진행 의사가 있다면 본 검토서 PDF를 기준으로 제외 비용(농지보전부담금·한전 연계비 등)과 2027 계약시장 조건을 반영해 시공사 2~3곳에 동일 조건 비교 견적을 받아보세요.',
      org: '상단 PDF 저장 활용',
    },
  ];
}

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

function normalizeCitationSyntax(raw: string): string {
  return raw
    .replace(/\[{1,2}[^\]\n]*?\bcite:([a-zA-Z0-9_-]+)[^\]\n]*?\]{1,2}/g, '[[cite:$1]]')
    .replace(/(\[\[cite:[a-zA-Z0-9_-]+\]\])\]+/g, '$1')
    .replace(/\[\s*\d+(?:\.\d+)+(?:\s*,\s*\d+(?:\.\d+)+)*\s*\]/g, '');
}

function sanitizeReadableText(raw: string): string {
  return normalizeCitationSyntax(raw)
    .replace(/\$\$/g, '')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\mathbf\{([^}]*)\}/g, '$1')
    .replace(/\\left|\\right/g, '')
    .replace(/\\rightarrow/g, '→')
    .replace(/\\times/g, '×')
    .replace(/\$([^$\n]{1,60})\$/g, '$1');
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
      const title = line.replace(/^#{2,4}\s+/, '').replace(/\[([^\]]+)\]/g, '$1');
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
  pnu,
  siteName,
  jimok,
  areaSqm,
  nearestWeatherLabel,
  strategyTitle,
  packing,
  simulation,
  tiltDeg = 25,
  boundarySetbackM = 1.5,
  rowPitchM,
  agentRunning,
  agentEvents,
  agentSummary,
  validationPassed,
  completedAt,
  onStop,
  onRetry,
  onOpenValidationModal,
}) => {
  const [selectedCurtailmentRate, setSelectedCurtailmentRate] = useState<number>(5);
  const [showValidationDetails, setShowValidationDetails] = useState<boolean>(false);
  const [showRawTools, setShowRawTools] = useState<boolean>(false);
  const [showProfitTooltip, setShowProfitTooltip] = useState<boolean>(false);
  const [transitionPhase, setTransitionPhase] = useState<TransitionPhase>(
    agentRunning ? 'running' : 'collapsed'
  );
  const [showProcessDrawer, setShowProcessDrawer] = useState<boolean>(false);
  const prevRunningRef = useRef<boolean>(agentRunning);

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
          currentActivity = '제주 일사량과 지형 음영을 계산하고 있어요…';
        } else if (step === 'validating') {
          validatorStarted = true;
          currentActivity = '수치 정확성과 출처 유효성을 최종 점검하고 있어요…';
        } else if (step === 'fallback_execution') {
          currentActivity = '발전량·수익성·최신 법령 기준을 점검하고 있어요…';
        }
      }

      if (ev.event_type === 'tool_call') {
        if (ev.agent === 'design_agent' || toolName.includes('design')) {
          designStarted = true;
          currentActivity = '일사량과 지형 음영 기반 발전량을 계산하고 있어요…';
        } else if (ev.agent === 'business_agent' || toolName.includes('financial')) {
          businessStarted = true;
          currentActivity = '출력제어별 20년 수익성을 분석하고 있어요…';
        } else if (ev.agent === 'policy_rag_agent' || toolName.includes('policy')) {
          policyStarted = true;
          currentActivity = '지목과 용량에 맞는 2027 개정 인허가 규정을 찾고 있어요…';
        } else if (ev.agent === 'regulatory_verifier_agent') {
          regulatoryStarted = true;
          currentActivity = '최신 법령과 전력거래 기준을 확인하고 있어요…';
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
            currentActivity = '수익성 분석과 제주 인허가 규정을 함께 검토하고 있어요…';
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
      regulatoryVerification ||
        regulatoryTexts.length > 0 ||
        validatorStarted ||
        (!agentRunning && Boolean(validationData))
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

    const combinedText = normalizeCitationSyntax(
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
          .join('\n\n')
    );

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

    const groundedDomains: string[] = [];
    const seenDomains = new Set<string>();
    const webSources = Array.isArray(regulatoryVerification?.grounded_sources)
      ? regulatoryVerification.grounded_sources
      : [];
    for (const src of webSources) {
      const label = String(src?.source_org || src?.title || '').trim();
      if (label && !seenDomains.has(label)) {
        seenDomains.add(label);
        groundedDomains.push(label);
      } else if (src?.official_url) {
        try {
          const host = new URL(src.official_url).hostname.replace(/^www\./, '');
          if (host && !seenDomains.has(host)) {
            seenDomains.add(host);
            groundedDomains.push(host);
          }
        } catch {
          // ignore invalid url
        }
      }
      if (groundedDomains.length >= 5) break;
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
      groundedDomains,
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

  useEffect(() => {
    if (agentRunning) {
      setTransitionPhase('running');
      setShowProcessDrawer(false);
      prevRunningRef.current = true;
      return;
    }

    if (prevRunningRef.current && Boolean(parsed.validationData)) {
      prevRunningRef.current = false;
      setTransitionPhase('auditing');
      const tDone = setTimeout(() => setTransitionPhase('done_hold'), 650);
      const tCollapse = setTimeout(() => setTransitionPhase('collapsed'), 1200);
      return () => {
        clearTimeout(tDone);
        clearTimeout(tCollapse);
      };
    }

    prevRunningRef.current = false;
    setTransitionPhase('collapsed');
  }, [agentRunning, parsed.validationData]);

  const normalizedScenarios = useMemo(
    () =>
      normalizeScenarios(
        parsed.businessResult?.scenarios,
        simulation?.curtailment_scenarios
      ),
    [parsed.businessResult?.scenarios, simulation?.curtailment_scenarios]
  );

  const selectedScenario = useMemo(() => {
    if (normalizedScenarios.length === 0) return null;
    return (
      normalizedScenarios.find((s) => s.ratePct === selectedCurtailmentRate) ??
      normalizedScenarios.find((s) => s.ratePct === 5) ??
      normalizedScenarios[0]
    );
  }, [normalizedScenarios, selectedCurtailmentRate]);

  const dcKw = Number(
    parsed.designResult?.system_dc_kw ??
      packing?.dc_capacity_kw ??
      simulation?.dc_capacity_kw ??
      0
  );
  const inverterAcKw = Number(
    parsed.designResult?.inverter_ac_kw ??
      packing?.inverter_ac_kw ??
      simulation?.inverter_ac_kw ??
      dcKw
  );
  const moduleCount = Number(
    parsed.designResult?.module_count ?? packing?.module_count ?? 0
  );
  const moduleWatt = Number(
    parsed.designResult?.module_watt ?? packing?.module_watt ?? 625
  );
  const capexKrw = Number(
    parsed.businessResult?.capex_krw ??
      packing?.capex_krw ??
      simulation?.financials?.capex_krw ??
      0
  );
  const opexKrw = Number(
    packing?.annual_opex_krw ?? simulation?.financials?.annual_opex_krw ?? 0
  );
  const annualGenKwh = Number(
    parsed.designResult?.annual_generation_kwh ?? simulation?.annual_generation_kwh ?? 0
  );
  const capacityFactorPct =
    parsed.designResult?.capacity_factor_pct ??
    (simulation ? `${(simulation.capacity_factor * 100).toFixed(2)}%` : '-');
  const horizonShadedHours = Number(parsed.designResult?.horizon_shaded_hours ?? 0);
  const recWeight =
    parsed.businessResult?.rec_weight ??
    parsed.policyResult?.applicable_rec_weight ??
    simulation?.financials?.rec_weight ??
    '-';
  const effectiveUnitPrice = Number(
    parsed.businessResult?.effective_unit_price_krw_per_kwh ??
      simulation?.financials?.effective_unit_price_krw_per_kwh ??
      0
  );

  const monthlySeries = useMemo(() => {
    const rawMonthly =
      parsed.designResult?.monthly_generation_kwh ?? simulation?.monthly_generation_kwh;
    if (!rawMonthly || typeof rawMonthly !== 'object') return [];
    const values: number[] = [];
    for (let m = 1; m <= 12; m++) {
      values.push(Number(rawMonthly[m] ?? rawMonthly[String(m)] ?? 0));
    }
    return values.some((v) => v > 0) ? values : [];
  }, [parsed.designResult?.monthly_generation_kwh, simulation?.monthly_generation_kwh]);

  const judgmentRows = useMemo(
    () => buildJudgmentMatrix(dcKw, jimok, siteName),
    [dcKw, jimok, siteName]
  );

  const decisionGuideSteps = useMemo(
    () => buildDecisionGuideSteps(jimok, dcKw),
    [jimok, dcKw]
  );

  const doneStageCount = [
    parsed.statuses.design,
    parsed.statuses.business,
    parsed.statuses.policy,
    parsed.statuses.regulatory,
    parsed.statuses.validation,
  ].filter((s) => s === 'done').length;
  const progressPct = Math.round((doneStageCount / 5) * 100);

  const trackerBadges = {
    design: parsed.designResult
      ? `${Number(parsed.designResult.annual_generation_kwh || 0).toLocaleString()} kWh`
      : undefined,
    business:
      parsed.businessResult && selectedScenario
        ? `회수 약 ${selectedScenario.paybackYears}년`
        : undefined,
    policy:
      parsed.matchedDocs.length > 0 ? `규정 ${parsed.matchedDocs.length}건` : undefined,
    regulatory: parsed.regulatoryVerification
      ? parsed.regulatoryVerification.live_grounded
        ? `출처 ${parsed.regulatoryVerification.grounded_source_count}건`
        : `경고 ${parsed.transitionWarnings.length}건`
      : undefined,
    validation: parsed.validationData
      ? `${parsed.validationData.passed_checks}/${parsed.validationData.total_checks} 통과`
      : undefined,
  };

  const docNumber = `HB-JEJU-${pnu ? pnu.slice(-6) : 'REPORT'}`;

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

  const showFullTracker =
    agentRunning || transitionPhase === 'auditing' || transitionPhase === 'done_hold';
  const trackerStatuses =
    transitionPhase === 'auditing'
      ? {
          design: 'done' as StageStatus,
          business: 'done' as StageStatus,
          policy: 'done' as StageStatus,
          regulatory: 'done' as StageStatus,
          validation: 'running' as StageStatus,
        }
      : transitionPhase === 'done_hold'
      ? {
          design: 'done' as StageStatus,
          business: 'done' as StageStatus,
          policy: 'done' as StageStatus,
          regulatory: 'done' as StageStatus,
          validation: 'done' as StageStatus,
        }
      : parsed.statuses;
  const trackerProgressPct =
    transitionPhase === 'auditing' ? 92 : transitionPhase === 'done_hold' ? 100 : progressPct;
  const trackerActivity =
    transitionPhase === 'auditing'
      ? '수치 · 출처 최종 감사 중'
      : transitionPhase === 'done_hold'
      ? '검토 완료'
      : parsed.currentActivity;

  const completedValidationLabel = parsed.validationData
    ? `${parsed.validationData.passed_checks}/${parsed.validationData.total_checks} 검증 통과`
    : validationPassed === false
    ? '검증 확인 필요'
    : '검증 완료';

  return (
    <div className="space-y-6">
      <AnimatePresence mode="wait">
        {/* ================================================================= */}
        {/* PHASE 1: ANIMATED BEAM DAG + CHAIN OF THOUGHT PROGRESS TRACKER    */}
        {/* ================================================================= */}
        {showFullTracker ? (
          <motion.div
            key="tracker"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.24 }}
            className="max-w-3xl mx-auto py-4 space-y-5"
          >
            <div className="space-y-1 text-center">
              <p className="text-xs font-medium text-slate-500">{siteName}</p>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#111827]">
                {transitionPhase === 'done_hold' ? '투자 검토 완료' : '투자 검토 중'}
              </h1>
            </div>

            <AgentBeamTracker
              siteName={siteName}
              strategyTitle={strategyTitle}
              progressPct={trackerProgressPct}
              statuses={trackerStatuses}
              badges={trackerBadges}
              groundedDomains={parsed.groundedDomains}
              currentActivity={trackerActivity}
            />

            {agentRunning && (
              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={onStop}
                  className="text-[11px] text-slate-400 hover:text-slate-600 underline underline-offset-2 transition-colors"
                >
                  분석 취소
                </button>
              </div>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="editorial-report"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.24 }}
            className="space-y-5"
          >
            {/* Unified Collapsed Summary + Action Command Bar (Hidden in PDF/Print) */}
            <div className="space-y-3 print:hidden">
              <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5 text-xs">
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      validationPassed === false ? 'bg-[#D97706]' : 'bg-emerald-500'
                    }`}
                  />
                  <span className="font-semibold text-[#111827]">5단계 검토 완료</span>
                  {parsed.validationData && (
                    <span className="text-slate-500 tabular-nums">
                      · {completedValidationLabel}
                    </span>
                  )}
                  {agentEvents.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowProcessDrawer((prev) => !prev)}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-100 hover:bg-slate-200/80 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors"
                    >
                      <span>{showProcessDrawer ? '과정 접기' : '과정 보기'}</span>
                      <ChevronDown
                        className={`h-3 w-3 transition-transform duration-200 ${
                          showProcessDrawer ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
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

              <AnimatePresence initial={false}>
                {showProcessDrawer && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.22 }}
                    className="overflow-hidden"
                  >
                    <AgentBeamTracker
                      siteName={siteName}
                      strategyTitle={strategyTitle}
                      progressPct={100}
                      statuses={parsed.statuses}
                      badges={trackerBadges}
                      groundedDomains={parsed.groundedDomains}
                      currentActivity={parsed.currentActivity}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

          {/* Mobile Horizontal Anchor Strip (Hidden on Desktop & Print) */}
          <nav
            className="lg:hidden flex items-center gap-2 overflow-x-auto whitespace-nowrap pb-3 border-b border-slate-200 text-xs print:hidden"
            aria-label="보고서 목차"
          >
            <a
              href="#rep-verdict"
              className="px-2.5 py-1 rounded border border-slate-200 bg-white text-[#111827] font-semibold"
            >
              요약 판정
            </a>
            <a
              href="#rep-01"
              className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-600 hover:text-[#111827]"
            >
              01 부지·제원
            </a>
            <a
              href="#rep-02"
              className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-600 hover:text-[#111827]"
            >
              02 수익·출력제어
            </a>
            <a
              href="#rep-03"
              className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-600 hover:text-[#111827]"
            >
              03 규제 판정
            </a>
            <a
              href="#rep-04"
              className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-600 hover:text-[#111827]"
            >
              04 확인 가이드
            </a>
            <a
              href="#rep-appendix"
              className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-600 hover:text-[#111827]"
            >
              부록 검증
            </a>
          </nav>

          {/* Editorial Two-Column Grid: Sticky Left TOC + Single Document Sheet */}
          <div className="grid grid-cols-1 lg:grid-cols-[180px_1fr] gap-8 items-start print:block">
            {/* Desktop Sticky Left TOC (Hidden on Mobile & Print) */}
            <aside className="hidden lg:block sticky top-20 space-y-5 text-xs print:hidden">
              <div className="space-y-1 pb-4 border-b border-slate-200">
                <div className="text-[11px] font-semibold text-slate-400">문서 목차</div>
                <div className="text-xs font-mono font-semibold text-[#111827] tabular-nums">
                  {docNumber}
                </div>
              </div>

              <nav className="space-y-2" aria-label="보고서 섹션">
                <a
                  href="#rep-verdict"
                  className="block py-1 font-semibold text-[#111827] hover:text-[#D97706] transition-colors"
                >
                  핵심 결론 · KPI
                </a>
                <a
                  href="#rep-01"
                  className="block py-1 text-slate-500 hover:text-[#111827] transition-colors"
                >
                  01. 부지 및 설비 제원
                </a>
                <a
                  href="#rep-02"
                  className="block py-1 text-slate-500 hover:text-[#111827] transition-colors"
                >
                  02. 수익성 · 출력제어
                </a>
                <a
                  href="#rep-03"
                  className="block py-1 text-slate-500 hover:text-[#111827] transition-colors"
                >
                  03. 규제 · 인허가 판정
                </a>
                <a
                  href="#rep-04"
                  className="block py-1 text-slate-500 hover:text-[#111827] transition-colors"
                >
                  04. 투자 결정 전 확인
                </a>
                <a
                  href="#rep-appendix"
                  className="block py-1 text-slate-500 hover:text-[#111827] transition-colors"
                >
                  부록. 검증 및 산출 근거
                </a>
              </nav>

              <div className="pt-4 border-t border-slate-200 space-y-1.5 text-[11px] text-slate-500 tabular-nums">
                <div>기상: {nearestWeatherLabel}</div>
                <div>작성: {formattedDate}</div>
              </div>
            </aside>

            {/* Single Unified White Editorial Document Sheet */}
            <article className="min-w-0 bg-white border border-slate-200 rounded-xl px-5 sm:px-9 py-7 sm:py-9 space-y-9 print:border-0 print:rounded-none print:p-0">
              {/* Empty state if stopped early */}
              {!parsed.combinedText &&
                !parsed.designResult &&
                !parsed.businessResult &&
                !parsed.policyResult &&
                !simulation && (
                  <div className="rounded-xl bg-[#F8FAFC] border border-slate-200 p-8 text-center space-y-3">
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

              {/* ============================================================= */}
              {/* MASTHEAD & EXECUTIVE VERDICT                                  */}
              {/* ============================================================= */}
              <section id="rep-verdict" className="space-y-6 print-break-avoid">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-200">
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold tracking-wider uppercase text-[#D97706]">
                      제주해봄 · 태양광 투자 사전 검토서
                    </div>
                    <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#111827]">
                      {siteName}
                    </h1>
                    <p className="text-xs text-slate-500">
                      지목 {jimok || '-'} · {areaSqm.toLocaleString()}㎡ (약 {sqmToPyeong(areaSqm)}평) ·{' '}
                      <span className="font-semibold text-[#111827]">{strategyTitle}</span>
                    </p>
                  </div>

                  <div className="text-left sm:text-right text-[11px] text-slate-500 space-y-1 tabular-nums">
                    {validationPassed !== null && (
                      <div
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded border text-[11px] font-semibold ${
                          validationPassed
                            ? 'border-emerald-200 bg-emerald-50/70 text-emerald-700'
                            : 'border-amber-200 bg-amber-50/70 text-amber-800'
                        }`}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span>
                          {validationPassed ? '수치 무결성 · 출처 검증 통과' : '검증 내역 확인 필요'}
                        </span>
                      </div>
                    )}
                    <div>문서번호 {docNumber}</div>
                    <div>기상 기준 {nearestWeatherLabel} · {formattedDate}</div>
                  </div>
                </div>

                {/* 1-Line Executive Verdict */}
                {selectedScenario && (
                  <div className="border-l-2 border-[#D97706] pl-4 py-0.5 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      검토 결론
                    </div>
                    <p className="text-sm sm:text-[15px] font-medium text-[#111827] leading-relaxed tabular-nums">
                      {strategyTitle} 기준 출력제어 {selectedScenario.ratePct}%를 가정할 때 약{' '}
                      <strong className="font-bold">{selectedScenario.paybackYears}년</strong> 만에 투자금을
                      회수하며, 20년간 누적 순이익{' '}
                      <strong className="font-bold text-[#D97706]">
                        {formatKrwKorean(selectedScenario.cumulativeNetProfitKrw)}
                      </strong>
                      (현재가치 NPV {formatKrwKorean(selectedScenario.npvKrw)})이 기대됩니다.
                    </p>
                  </div>
                )}

                {/* 4-Column Hairline KPI Strip */}
                {(capexKrw > 0 || selectedScenario) && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 border-y border-slate-200 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                    <div className="py-3.5 sm:pr-4 space-y-1">
                      <div className="text-xs text-slate-500">초기 투자금</div>
                      <div className="text-lg font-bold text-[#111827] tabular-nums">
                        {capexKrw > 0 ? formatKrwKorean(capexKrw) : '-'}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {dcKw >= 20 ? 'LTE 원격제어 설비 포함' : '소규모 기본 설비'}
                        {dcKw >= 100 ? ' · 수배전 포함' : ''}
                      </div>
                    </div>

                    <div className="py-3.5 sm:px-4 space-y-1">
                      <div className="text-xs text-slate-500">예상 회수기간</div>
                      <div className="text-lg font-bold text-[#111827] tabular-nums">
                        {selectedScenario ? `약 ${selectedScenario.paybackYears}년` : '-'}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        내부수익률 IRR{' '}
                        {selectedScenario?.irrPct !== null && selectedScenario?.irrPct !== undefined
                          ? `${selectedScenario.irrPct}%`
                          : '-'}
                      </div>
                    </div>

                    <div className="py-3.5 sm:px-4 space-y-1">
                      <div className="text-xs text-slate-500 flex items-center gap-1">
                        <span>예상 20년 순이익</span>
                        <span
                          className="relative inline-flex items-center group print:hidden"
                          onMouseLeave={() => setShowProfitTooltip(false)}
                        >
                          <button
                            type="button"
                            aria-label="예상 20년 순이익 산출 기준"
                            aria-expanded={showProfitTooltip}
                            onClick={() => setShowProfitTooltip((prev) => !prev)}
                            onBlur={() => setShowProfitTooltip(false)}
                            className="inline-flex items-center justify-center rounded-full p-0.5 text-slate-400 hover:text-slate-600 focus:outline-none focus:text-slate-600 transition-colors"
                          >
                            <Info className="h-3.5 w-3.5" />
                          </button>
                          <div
                            role="tooltip"
                            className={`absolute left-0 sm:left-1/2 sm:-translate-x-1/2 bottom-full mb-2 w-64 rounded-xl bg-[#111827] text-white p-3 text-[11px] leading-relaxed shadow-lg z-30 tabular-nums transition-opacity duration-150 ${
                              showProfitTooltip
                                ? 'opacity-100 pointer-events-auto'
                                : 'opacity-0 pointer-events-none group-hover:opacity-100 group-focus-within:opacity-100'
                            }`}
                          >
                            상업운전 개시 후 20년간 누적 순이익 · 초기 투자금·운영비 차감 (토지비·세금·인버터 교체비 제외)
                          </div>
                        </span>
                      </div>
                      <div className="text-lg font-bold text-[#D97706] tabular-nums">
                        {selectedScenario
                          ? formatKrwKorean(selectedScenario.cumulativeNetProfitKrw)
                          : '-'}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        출력제어 {selectedScenario?.ratePct ?? 5}% 반영 기준
                      </div>
                    </div>

                    <div className="py-3.5 sm:pl-4 space-y-1">
                      <div className="text-xs text-slate-500 flex items-center gap-1">
                        <span>현재가치 NPV (5%)</span>
                        {parsed.citationsMap.market_rec_spot && (
                          <CitationPopover
                            citation={parsed.citationsMap.market_rec_spot}
                            variant="info"
                          />
                        )}
                      </div>
                      <div className="text-lg font-bold text-[#111827] tabular-nums">
                        {selectedScenario ? formatKrwKorean(selectedScenario.npvKrw) : '-'}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums flex items-center gap-1">
                        <span>
                          {effectiveUnitPrice > 0 ? `${effectiveUnitPrice}원/kWh` : '-'} (REC {recWeight})
                        </span>
                        {parsed.citationsMap.market_smp_jeju && (
                          <CitationPopover
                            citation={parsed.citationsMap.market_smp_jeju}
                            variant="info"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* 2027 Regulatory Transition Alert Strip */}
                {parsed.transitionWarnings.length > 0 && (
                  <div className="border-l-2 border-[#D97706] bg-amber-50/60 px-4 py-3 text-xs text-amber-950 space-y-1">
                    <div className="font-bold flex items-center gap-1.5 text-amber-900">
                      <AlertTriangle className="h-3.5 w-3.5 text-[#D97706] shrink-0" />
                      <span>2027년 1월 1일 시행 법령·전력시장 전환 주의사항</span>
                    </div>
                    <ul className="space-y-0.5 pl-4 list-disc text-[11px] text-amber-900/90 leading-snug">
                      {parsed.transitionWarnings.map((w: any, wIdx: number) => (
                        <li key={w.doc_id || wIdx}>{w.message}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              {/* ============================================================= */}
              {/* SECTION 01: 부지 및 설비 제원 (Asymmetric 2-Column)           */}
              {/* ============================================================= */}
              <section
                id="rep-01"
                className="pt-8 border-t border-slate-200 grid grid-cols-1 md:grid-cols-[195px_1fr] gap-6 print-break-avoid"
              >
                <div className="space-y-2.5">
                  <div className="text-xs font-mono font-bold text-[#D97706]">01</div>
                  <h2 className="text-base font-bold tracking-tight text-[#111827]">
                    부지 및 설비 제원
                  </h2>
                  <p className="text-xs leading-relaxed text-slate-500">
                    제주 9권역 PVGIS 표준기상·DEM 지형 음영과 가로 2단(2L) 어레이·스트링 정합, 시스템 손실 14%를 반영한 물리 배치 결과입니다.
                  </p>
                  {(parsed.citationsMap.physics_pvgis_horizon ||
                    parsed.citationsMap.packing_winter_solstice) && (
                    <div className="pt-1 flex flex-wrap gap-1.5 print:hidden">
                      {parsed.citationsMap.physics_pvgis_horizon && (
                        <CitationPopover
                          citation={parsed.citationsMap.physics_pvgis_horizon}
                          indexNumber={parsed.citationOrderMap.physics_pvgis_horizon}
                          variant="inline"
                        />
                      )}
                      {parsed.citationsMap.packing_winter_solstice && (
                        <CitationPopover
                          citation={parsed.citationsMap.packing_winter_solstice}
                          indexNumber={parsed.citationOrderMap.packing_winter_solstice}
                          variant="inline"
                        />
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-5 min-w-0">
                  <dl className="divide-y divide-slate-200/80 border-t border-slate-200 text-xs sm:text-[13px]">
                    <div className="py-2.5 flex items-baseline justify-between gap-4">
                      <dt className="text-slate-500">설비 규모 (DC / AC)</dt>
                      <dd className="font-semibold text-[#111827] tabular-nums text-right">
                        {dcKw ? `${dcKw}kWp` : '-'} / 인버터{' '}
                        {packing?.inverter_spec_label || (inverterAcKw ? `${inverterAcKw}kW` : '-')}
                      </dd>
                    </div>
                    {moduleCount > 0 && (
                      <div className="py-2.5 flex items-baseline justify-between gap-4">
                        <dt className="text-slate-500">모듈 배치 수량</dt>
                        <dd className="font-semibold text-[#111827] tabular-nums text-right">
                          {moduleWatt}W × {moduleCount.toLocaleString()}매
                        </dd>
                      </div>
                    )}
                    {packing?.string_spec_label && (
                      <div className="py-2.5 flex items-baseline justify-between gap-4">
                        <dt className="text-slate-500">어레이 · 스트링 구성</dt>
                        <dd className="font-semibold text-[#111827] tabular-nums text-right">
                          {packing.array_layout_label || '가로 2단 (2L)'} · {packing.string_spec_label}
                        </dd>
                      </div>
                    )}
                    {packing && (
                      <div className="py-2.5 flex items-baseline justify-between gap-4">
                        <dt className="text-slate-500">부지 점유 면적</dt>
                        <dd className="font-semibold text-[#111827] tabular-nums text-right">
                          {packing.occupied_area_pct}% ({packing.occupied_area_sqm.toLocaleString()}㎡ · 약 {sqmToPyeong(packing.occupied_area_sqm)}평)
                        </dd>
                      </div>
                    )}
                    <div className="py-2.5 flex items-baseline justify-between gap-4">
                      <dt className="text-slate-500">배치 각도 · 이격 조건</dt>
                      <dd className="font-medium text-[#111827] tabular-nums text-right">
                        경사 {tiltDeg}° · 정남 180° · 경계 {boundarySetbackM.toFixed(1)}m
                        {rowPitchM ? ` · 어레이 간격 ${Number(rowPitchM).toFixed(1)}m` : ''}
                      </dd>
                    </div>
                    <div className="py-2.5 flex items-baseline justify-between gap-4">
                      <dt className="text-slate-500">예상 연간 발전량 (손실 14%)</dt>
                      <dd className="font-semibold text-[#111827] tabular-nums text-right">
                        {annualGenKwh > 0 ? `${Math.round(annualGenKwh).toLocaleString()} kWh` : '-'} ·
                        이용률 {capacityFactorPct} · 지형음영 {horizonShadedHours}시간
                      </dd>
                    </div>
                  </dl>

                  {/* Inline SVG 12-Month Generation Bar Chart */}
                  {monthlySeries.length === 12 && (() => {
                    const maxVal = Math.max(...monthlySeries, 1);
                    const minVal = Math.min(...monthlySeries);
                    const peakMonth = monthlySeries.indexOf(maxVal) + 1;
                    const minMonth = monthlySeries.indexOf(minVal) + 1;
                    const w = 540;
                    const h = 148;
                    const padL = 8;
                    const padR = 8;
                    const padT = 16;
                    const padB = 26;
                    const plotW = w - padL - padR;
                    const plotH = h - padT - padB;
                    const slot = plotW / 12;
                    const barW = slot * 0.54;

                    return (
                      <div className="space-y-2 pt-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[#111827]">
                            월별 예상 발전량 분포 (kWh)
                          </span>
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {peakMonth}월 최고 {Math.round(maxVal).toLocaleString()} kWh · {minMonth}월 최저{' '}
                            {Math.round(minVal).toLocaleString()} kWh
                          </span>
                        </div>
                        <div className="w-full overflow-x-auto">
                          <svg
                            viewBox={`0 0 ${w} ${h}`}
                            className="w-full min-w-[420px] h-auto"
                            role="img"
                            aria-label="월별 예상 발전량 그래프"
                          >
                            <line
                              x1={padL}
                              y1={padT + plotH}
                              x2={w - padR}
                              y2={padT + plotH}
                              stroke="#E2E8F0"
                              strokeWidth="1"
                            />
                            {monthlySeries.map((val, idx) => {
                              const bh = Math.max(4, (val / maxVal) * plotH);
                              const x = padL + idx * slot + (slot - barW) / 2;
                              const y = padT + (plotH - bh);
                              const isPeak = val === maxVal;
                              return (
                                <g key={idx}>
                                  <rect
                                    x={x}
                                    y={y}
                                    width={barW}
                                    height={bh}
                                    rx={3}
                                    fill={isPeak ? '#D97706' : '#CBD5E1'}
                                  />
                                  <text
                                    x={x + barW / 2}
                                    y={h - 6}
                                    textAnchor="middle"
                                    fontSize="12"
                                    fill="#64748B"
                                  >
                                    {idx + 1}월
                                  </text>
                                </g>
                              );
                            })}
                          </svg>
                        </div>
                      </div>
                    );
                  })()}

                  {parsed.designTexts.length > 0 && (
                    <div className="border-t border-slate-100 pt-4">
                      {renderFormattedMarkdown(
                        parsed.designTexts.join('\n\n'),
                        parsed.citationsMap,
                        parsed.citationOrderMap
                      )}
                    </div>
                  )}
                </div>
              </section>

              {/* ============================================================= */}
              {/* SECTION 02: 수익성 · 출력제어 민감도 (Asymmetric 2-Column)    */}
              {/* ============================================================= */}
              <section
                id="rep-02"
                className="pt-8 border-t border-slate-200 grid grid-cols-1 md:grid-cols-[195px_1fr] gap-6 print-break-avoid"
              >
                <div className="space-y-3">
                  <div className="text-xs font-mono font-bold text-[#D97706]">02</div>
                  <h2 className="text-base font-bold tracking-tight text-[#111827]">
                    수익성 · 출력제어 민감도
                  </h2>
                  <p className="text-xs leading-relaxed text-slate-500">
                    적용 단가 {effectiveUnitPrice > 0 ? `${effectiveUnitPrice}원/kWh` : '-'} 및 REC 가중치{' '}
                    {recWeight} 기준으로 0%·5%·10% 출력제어 시나리오를 비교했습니다.
                  </p>

                  {/* Curtailment Scenario Toggle Pills */}
                  {normalizedScenarios.length > 0 && (
                    <div className="space-y-1.5 print:hidden">
                      <div className="text-[11px] text-slate-400">상단 KPI 기준 출력제어율</div>
                      <div className="inline-flex rounded-lg border border-slate-200 bg-[#F8FAFC] p-0.5 text-xs">
                        {normalizedScenarios.map((sc) => {
                          const active = selectedScenario?.ratePct === sc.ratePct;
                          return (
                            <button
                              key={sc.ratePct}
                              type="button"
                              onClick={() => setSelectedCurtailmentRate(sc.ratePct)}
                              className={`px-2.5 py-1 rounded-md font-semibold tabular-nums transition-colors ${
                                active
                                  ? 'bg-[#111827] text-white'
                                  : 'text-slate-600 hover:text-[#111827]'
                              }`}
                            >
                              {sc.ratePct}%
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-4 min-w-0">
                  {normalizedScenarios.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs sm:text-[13px] border-collapse tabular-nums">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs text-slate-500">
                            <th className="py-2.5 pr-3 text-left font-semibold whitespace-nowrap">
                              출력제어 시나리오
                            </th>
                            <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                              연 매출 (1년차)
                            </th>
                            <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                              20년 순이익
                            </th>
                            <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                              NPV (5%)
                            </th>
                            <th className="py-2.5 pl-3 text-right font-semibold whitespace-nowrap">
                              IRR · 회수
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/80">
                          {normalizedScenarios.map((row) => {
                            const isSelected = selectedScenario?.ratePct === row.ratePct;
                            return (
                              <tr
                                key={row.ratePct}
                                onClick={() => setSelectedCurtailmentRate(row.ratePct)}
                                className={`cursor-pointer transition-colors ${
                                  isSelected
                                    ? 'bg-amber-50/50 font-semibold'
                                    : 'hover:bg-slate-50/70'
                                }`}
                              >
                                <td
                                  className={`py-3 pr-3 text-left whitespace-nowrap ${
                                    isSelected ? 'text-[#D97706] font-bold' : 'text-[#111827]'
                                  }`}
                                >
                                  {row.label}
                                  {row.ratePct === 5 ? ' · 보수 기준' : ''}
                                </td>
                                <td className="py-3 px-3 text-right text-[#111827] whitespace-nowrap">
                                  {formatKrwKorean(row.annualRevenueKrw)}
                                </td>
                                <td className="py-3 px-3 text-right text-[#111827] whitespace-nowrap">
                                  {formatKrwKorean(row.cumulativeNetProfitKrw)}
                                </td>
                                <td className="py-3 px-3 text-right text-[#111827] whitespace-nowrap">
                                  {formatKrwKorean(row.npvKrw)}
                                </td>
                                <td className="py-3 pl-3 text-right text-slate-600 whitespace-nowrap">
                                  {row.irrPct !== null ? `${row.irrPct}%` : '-'} · {row.paybackYears}년
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="border-t border-slate-200 pt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      연 0.5% 모듈 열화 반영
                      {opexKrw > 0 ? ` · 연간 O&M ${formatKrwKorean(opexKrw)} 차감` : ''}
                    </span>
                    <span>토지비·농지보전부담금·세금·인버터 교체비·한전 계통연계비 제외</span>
                  </div>

                  {parsed.businessTexts.length > 0 && (
                    <div className="border-t border-slate-100 pt-4">
                      {renderFormattedMarkdown(
                        parsed.businessTexts.join('\n\n'),
                        parsed.citationsMap,
                        parsed.citationOrderMap
                      )}
                    </div>
                  )}
                </div>
              </section>

              {/* ============================================================= */}
              {/* SECTION 03: 규제 · 인허가 사전 판정 (Traffic-Light Matrix)     */}
              {/* ============================================================= */}
              <section
                id="rep-03"
                className="pt-8 border-t border-slate-200 grid grid-cols-1 md:grid-cols-[195px_1fr] gap-6 print-break-avoid"
              >
                <div className="space-y-2.5">
                  <div className="text-xs font-mono font-bold text-[#D97706]">03</div>
                  <h2 className="text-base font-bold tracking-tight text-[#111827]">
                    규제 · 인허가 사전 판정
                  </h2>
                  <p className="text-xs leading-relaxed text-slate-500">
                    2027년 1월 시행 예정인 20kW 이상 원격제어 의무 확대 및 RPS 계약시장 전환 기준을 대조했습니다.
                  </p>
                  {parsed.regulatoryVerification && (
                    <div className="pt-1">
                      <span
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold border ${
                          parsed.regulatoryVerification.live_grounded
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : 'border-slate-200 bg-[#F8FAFC] text-slate-600'
                        }`}
                      >
                        <Globe className="h-3 w-3" />
                        <span>
                          {parsed.regulatoryVerification.live_grounded
                            ? `실시간 웹 검증 ${parsed.regulatoryVerification.grounded_source_count}건`
                            : '시효 메타데이터 검증'}
                        </span>
                      </span>
                    </div>
                  )}
                </div>

                <div className="space-y-5 min-w-0">
                  {/* 4-Column Traffic-Light Judgment Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2.5 pr-3 text-left font-semibold whitespace-nowrap">
                            검토 항목
                          </th>
                          <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap">
                            판정
                          </th>
                          <th className="py-2.5 px-3 text-left font-semibold">핵심 근거</th>
                          <th className="py-2.5 pl-3 text-right font-semibold whitespace-nowrap">
                            확인 기관
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80">
                        {judgmentRows.map((row) => {
                          const badgeStyle =
                            row.tone === 'emerald'
                              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-700'
                              : row.tone === 'amber'
                              ? 'border-amber-200 bg-amber-50/70 text-amber-800'
                              : 'border-red-200 bg-red-50/70 text-red-700';
                          const dotStyle =
                            row.tone === 'emerald'
                              ? 'bg-emerald-600'
                              : row.tone === 'amber'
                              ? 'bg-[#D97706]'
                              : 'bg-red-600';

                          return (
                            <tr key={row.item}>
                              <td className="py-3 pr-3 font-semibold text-[#111827] whitespace-nowrap">
                                {row.item}
                              </td>
                              <td className="py-3 px-3 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-semibold ${badgeStyle}`}
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full ${dotStyle}`} />
                                  <span>{row.badge}</span>
                                </span>
                              </td>
                              <td className="py-3 px-3 text-slate-600 leading-relaxed">
                                {row.reason}
                              </td>
                              <td className="py-3 pl-3 text-right text-slate-500 whitespace-nowrap">
                                {row.org}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Unified Policy & Freshness Narrative */}
                  {(parsed.policyTexts.length > 0 ||
                    parsed.regulatoryTexts.length > 0 ||
                    parsed.regulatoryVerification?.summary) && (
                    <div className="border-t border-slate-100 pt-4 space-y-3">
                      {parsed.policyTexts.length > 0 &&
                        renderFormattedMarkdown(
                          parsed.policyTexts.join('\n\n'),
                          parsed.citationsMap,
                          parsed.citationOrderMap
                        )}
                      {parsed.regulatoryTexts.length > 0 ? (
                        renderFormattedMarkdown(
                          parsed.regulatoryTexts.join('\n\n'),
                          parsed.citationsMap,
                          parsed.citationOrderMap
                        )
                      ) : (
                        parsed.regulatoryVerification?.summary && (
                          <p className="text-[13px] text-slate-700 leading-relaxed">
                            {parsed.regulatoryVerification.summary}
                          </p>
                        )
                      )}

                      {Array.isArray(parsed.regulatoryVerification?.grounded_sources) &&
                        parsed.regulatoryVerification.grounded_sources.length > 0 && (
                          <div className="pt-2 border-t border-slate-100 space-y-1.5">
                            <div className="text-[11px] font-semibold text-slate-500">
                              실시간 검색으로 확인된 외부 출처
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {parsed.regulatoryVerification.grounded_sources.map((src: any) => (
                                <a
                                  key={src.citation_id}
                                  href={src.official_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-[#F8FAFC] px-2.5 py-1 text-[11px] font-medium text-[#111827] hover:border-[#D97706] hover:text-[#D97706] transition-colors"
                                >
                                  <span className="max-w-[220px] truncate">{src.title}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                </a>
                              ))}
                            </div>
                          </div>
                        )}
                    </div>
                  )}
                </div>
              </section>

              {/* ============================================================= */}
              {/* SECTION 04: 투자 결정 전 확인 가이드 (Pre-Decision 3 Steps)    */}
              {/* ============================================================= */}
              <section
                id="rep-04"
                className="pt-8 border-t border-slate-200 grid grid-cols-1 md:grid-cols-[195px_1fr] gap-6 print-break-avoid"
              >
                <div className="space-y-2">
                  <div className="text-xs font-mono font-bold text-[#D97706]">04</div>
                  <h2 className="text-base font-bold tracking-tight text-[#111827]">
                    투자 결정 전 확인 가이드
                  </h2>
                  <p className="text-xs leading-relaxed text-slate-500">
                    사업 진행 여부를 최종 판단하기 전에 먼저 확인해 보셔야 할 핵심 3가지입니다.
                  </p>
                </div>

                <div className="divide-y divide-slate-200/80 border-t border-slate-200 min-w-0">
                  {decisionGuideSteps.map((step) => (
                    <div
                      key={step.stepNo}
                      className="py-3.5 flex items-start justify-between gap-4"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <span className="font-mono text-xs font-bold text-[#D97706] tabular-nums shrink-0 mt-0.5">
                          {step.stepNo}
                        </span>
                        <div className="min-w-0 space-y-1">
                          <div className="text-xs sm:text-[13px] font-semibold text-[#111827]">
                            {step.title}
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            {step.description}
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] text-slate-400 shrink-0 whitespace-nowrap">
                        {step.org}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              {/* Fallback Combined Report if individual narratives were absent */}
              {parsed.designTexts.length === 0 &&
                parsed.businessTexts.length === 0 &&
                parsed.policyTexts.length === 0 &&
                parsed.combinedText && (
                  <section className="pt-8 border-t border-slate-200 space-y-3">
                    <div className="text-xs font-bold text-[#D97706]">투자 검토 종합 의견</div>
                    {renderFormattedMarkdown(
                      parsed.combinedText,
                      parsed.citationsMap,
                      parsed.citationOrderMap
                    )}
                  </section>
                )}

              {/* ============================================================= */}
              {/* APPENDIX: 검증 및 산출 근거 (Unified 2-Column Editorial Grid)  */}
              {/* ============================================================= */}
              {(parsed.validationData || rawToolEvents.length > 0 || onOpenValidationModal) && (
                <section
                  id="rep-appendix"
                  className="pt-8 border-t border-slate-200 grid grid-cols-1 md:grid-cols-[195px_1fr] gap-6 print:hidden"
                >
                  <div className="space-y-2">
                    <div className="text-xs font-mono font-bold text-slate-400 tracking-wider">
                      APPENDIX
                    </div>
                    <h2 className="text-base font-bold tracking-tight text-[#111827]">
                      검증 및 산출 근거
                    </h2>
                    <p className="text-xs leading-relaxed text-slate-500">
                      리포트 수치 자동 감사와 실측 모델 검증, 계산 도구 원문입니다.
                    </p>
                  </div>

                  <div className="divide-y divide-slate-200/80 border-t border-slate-200 min-w-0">
                    {parsed.validationData && (() => {
                      const isValidationExpanded =
                        showValidationDetails || validationPassed === false;
                      return (
                        <div className="py-3">
                          <button
                            type="button"
                            onClick={() => setShowValidationDetails((prev) => !prev)}
                            className="w-full flex items-center justify-between gap-4 text-left group"
                          >
                            <div className="min-w-0">
                              <div className="text-xs sm:text-[13px] font-semibold text-[#111827] group-hover:text-[#D97706] transition-colors">
                                수치 · 출처 자동 감사
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                물리 용량·수익성 단조성·출처 표기 규칙 8종 결정론적 검증
                              </div>
                            </div>
                            <span className="inline-flex items-center gap-2 shrink-0">
                              <span
                                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold border tabular-nums ${
                                  validationPassed
                                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-700'
                                    : 'border-amber-200 bg-amber-50/70 text-amber-800'
                                }`}
                              >
                                <ShieldCheck className="h-3 w-3" />
                                <span>
                                  {parsed.validationData.passed_checks}/
                                  {parsed.validationData.total_checks} 통과
                                </span>
                              </span>
                              <ChevronDown
                                className={`h-4 w-4 text-slate-400 transition-transform ${
                                  isValidationExpanded ? 'rotate-180' : ''
                                }`}
                              />
                            </span>
                          </button>

                          {isValidationExpanded && Array.isArray(parsed.validationData.details) && (
                            <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                              {parsed.validationData.details.map((chk: any, idx: number) => (
                                <div
                                  key={idx}
                                  className="flex items-start justify-between gap-2 py-1.5 border-b border-slate-100 text-[11px]"
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold text-[#111827] truncate">
                                      {CHECK_NAME_KO[chk.check_name] || chk.check_name}
                                    </div>
                                    <div className="text-slate-500 text-[10px] leading-snug">
                                      {chk.detail}
                                    </div>
                                  </div>
                                  <span
                                    className={`font-mono font-bold text-[10px] shrink-0 ${
                                      chk.passed ? 'text-emerald-700' : 'text-red-700'
                                    }`}
                                  >
                                    {chk.passed ? 'PASS' : 'CHECK'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {onOpenValidationModal && (
                      <div className="py-3">
                        <button
                          type="button"
                          onClick={onOpenValidationModal}
                          className="w-full flex items-center justify-between gap-4 text-left group"
                        >
                          <div className="min-w-0">
                            <div className="text-xs sm:text-[13px] font-semibold text-[#111827] group-hover:text-[#D97706] transition-colors">
                              예측 모델 실측 검증
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              PVDAQ 2107 블라인드 테스트 기반 물리·ML 오차 비교
                            </div>
                          </div>
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 group-hover:text-[#D97706] shrink-0 transition-colors">
                            <span>검증 리포트 열기</span>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </span>
                        </button>
                      </div>
                    )}

                    {rawToolEvents.length > 0 && (
                      <div className="py-3">
                        <button
                          type="button"
                          onClick={() => setShowRawTools((prev) => !prev)}
                          className="w-full flex items-center justify-between gap-4 text-left group"
                        >
                          <div className="min-w-0">
                            <div className="text-xs sm:text-[13px] font-semibold text-[#111827] group-hover:text-[#D97706] transition-colors">
                              계산 도구 호출 원문
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              물리·재무·정책 결정론적 도구 입출력 원문
                            </div>
                          </div>
                          <span className="inline-flex items-center gap-2 shrink-0 text-xs font-medium text-slate-500 tabular-nums">
                            <span>{rawToolEvents.length}건</span>
                            <ChevronDown
                              className={`h-4 w-4 text-slate-400 transition-transform ${
                                showRawTools ? 'rotate-180' : ''
                              }`}
                            />
                          </span>
                        </button>

                        {showRawTools && (
                          <div className="mt-3 pt-2 space-y-2">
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
                </section>
              )}

              {/* Print-only A4 Citation Footnotes */}
              {parsed.orderedCitations.length > 0 && (
                <div className="hidden print:block border-t border-slate-200 pt-4 space-y-2 print-break-avoid">
                  <h4 className="text-xs font-bold text-[#111827]">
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
            </article>
          </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
