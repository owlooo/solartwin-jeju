import React from 'react';
import { Sparkles, X, ShieldCheck, ChevronRight, CheckCircle2 } from 'lucide-react';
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
}) => {
  const hasDesign = agentEvents.some(
    (e) => e.agent === 'design_agent' || e.payload?.tool_name?.includes('jeju')
  );
  const hasBusiness = agentEvents.some(
    (e) => e.agent === 'business_agent' || e.payload?.tool_name?.includes('business')
  );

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
          className="fixed inset-0 z-50 flex justify-end bg-gray-900/35 backdrop-blur-[2px]"
        >
          <motion.div
            key="scenario-a-panel"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={SPRING_SMOOTH}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-white h-full shadow-2xl flex flex-col border-l border-slate-200"
          >
            {/* Drawer Header */}
            <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between bg-white">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl bg-amber-50 border border-amber-200/80 flex items-center justify-center">
                  <Sparkles className="h-4.5 w-4.5 text-[#D97706]" />
                </div>
                <div>
                  <h3 className="text-[15px] font-bold text-[#111827]">
                    AI 투자 자문 브리핑
                  </h3>
                  <p className="text-xs text-slate-500">
                    {siteName} · {strategyTitle}
                  </p>
                </div>
              </div>
              <motion.button
                type="button"
                onClick={onClose}
                whileTap={{ scale: 0.94 }}
                transition={SPRING_SNAPPY}
                className="p-2 rounded-xl text-slate-400 hover:text-gray-900 hover:bg-slate-100 transition-colors"
                aria-label="닫기"
              >
                <X className="h-5 w-5" />
              </motion.button>
            </div>

            {/* Agent Progression Strip */}
            <div className="px-6 py-3.5 bg-[#F8FAFC] border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium transition-colors ${
                    hasDesign
                      ? 'bg-amber-100/80 text-amber-900'
                      : 'bg-slate-200/70 text-slate-600'
                  }`}
                >
                  {hasDesign && <CheckCircle2 className="h-3 w-3 text-[#D97706]" />}
                  1. 물리 발전 분석
                </span>
                <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium transition-colors ${
                    hasBusiness
                      ? 'bg-amber-100/80 text-amber-900'
                      : 'bg-slate-200/70 text-slate-600'
                  }`}
                >
                  {hasBusiness && <CheckCircle2 className="h-3 w-3 text-[#D97706]" />}
                  2. 수익·제어 검토
                </span>
                <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium transition-colors ${
                    validationPassed
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-slate-200/70 text-slate-600'
                  }`}
                >
                  {validationPassed && <ShieldCheck className="h-3 w-3 text-emerald-600" />}
                  3. 수치 무결성 검증
                </span>
              </div>

              {agentRunning && (
                <span className="inline-flex items-center gap-1.5 text-[#D97706] font-medium">
                  <span className="h-2 w-2 rounded-full bg-[#D97706] animate-pulse" />
                  분석 중
                </span>
              )}
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
              {agentSummary ? (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={SPRING_SMOOTH}
                  className="rounded-2xl bg-[#F8FAFC] border border-slate-200/80 p-5 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#D97706] tracking-wide">
                      AI 투자 의견 요약
                    </span>
                    {validationPassed && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                        <ShieldCheck className="h-3 w-3" />
                        수치 검증 완료
                      </span>
                    )}
                  </div>
                  <div className="text-[14px] text-[#111827] leading-relaxed whitespace-pre-wrap">
                    {agentSummary}
                  </div>
                </motion.div>
              ) : (
                <div className="rounded-2xl bg-[#F8FAFC] border border-slate-200/80 p-6 text-center space-y-3">
                  <div className="h-7 w-7 border-2 border-[#D97706] border-t-transparent rounded-full animate-spin mx-auto" />
                  <div className="text-sm font-semibold text-[#111827]">
                    제주 기상 데이터와 수익 구조를 검토하고 있습니다
                  </div>
                  <p className="text-xs text-slate-500">
                    결정론적 계산 엔진의 결과를 확인한 뒤 투자 의견을 정리해 드립니다.
                  </p>
                </div>
              )}

              {/* Collapsible Calculation Evidence */}
              {agentEvents.length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-500">
                    근거 데이터 및 검증 내역 ({agentEvents.length}건)
                  </div>

                  <div className="space-y-2">
                    {agentEvents.map((ev, idx) => {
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
                      if (ev.event_type === 'tool_result') {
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
                      }
                      if (ev.event_type === 'validation') {
                        return (
                          <motion.div
                            key={`ev-val-${idx}`}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={SPRING_SMOOTH}
                            className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3.5 text-xs text-emerald-900 space-y-1"
                          >
                            <div className="flex items-center justify-between font-semibold">
                              <span className="inline-flex items-center gap-1.5">
                                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                                Pydantic 결정론적 수치 무결성 검증 통과
                              </span>
                              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                PASSED
                              </span>
                            </div>
                            <p className="text-emerald-800/90 leading-relaxed">
                              {ev.payload.summary}
                            </p>
                          </motion.div>
                        );
                      }
                      return null;
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 bg-[#F8FAFC] border-t border-slate-200 flex items-center justify-between">
              <span className="text-xs text-slate-500">
                {agentRunning ? '실시간 분석 스트리밍 수신 중...' : 'AI 투자 검토가 완료되었습니다'}
              </span>
              <motion.button
                type="button"
                onClick={onClose}
                whileTap={{ scale: 0.97 }}
                transition={SPRING_SNAPPY}
                className="rounded-xl bg-[#111827] hover:bg-slate-800 px-4 py-2 text-xs font-semibold text-white transition-colors"
              >
                확인
              </motion.button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
