import React, { useState, useRef, useEffect } from 'react';
import { Sun, RotateCcw, ChevronDown, ShieldAlert, BarChart3 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { SPRING_SNAPPY } from '../lib/motion';

export type ActivePage = 'wizard' | 'risk_report' | 'validation_report';

interface HeaderProps {
  activePage: ActivePage;
  onNavigate: (page: ActivePage) => void;
  onResetWizard: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activePage,
  onNavigate,
  onResetWizard,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200/80">
      <div className="max-w-5xl mx-auto px-5 sm:px-6 h-16 flex items-center justify-between">
        {/* Left: Minimal Service Logo */}
        <motion.button
          type="button"
          onClick={() => onNavigate('wizard')}
          whileTap={{ scale: 0.97 }}
          transition={SPRING_SNAPPY}
          className="flex items-center gap-2.5 group text-left"
        >
          <div className="h-8 w-8 rounded-xl bg-amber-50 border border-amber-200/70 flex items-center justify-center group-hover:bg-amber-100/70 transition-colors">
            <Sun className="h-4.5 w-4.5 text-[#D97706]" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-[17px] font-bold tracking-tight text-[#111827]">
              SolarTwin
            </span>
            <span className="text-[13px] font-bold tracking-wider text-[#D97706]">
              JEJU
            </span>
          </div>
        </motion.button>

        {/* Right: Reset & Expert Reports Dropdown */}
        <div className="flex items-center gap-2 sm:gap-3">
          <motion.button
            type="button"
            onClick={onResetWizard}
            whileTap={{ scale: 0.97 }}
            transition={SPRING_SNAPPY}
            className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs sm:text-[13px] font-medium text-slate-600 hover:text-[#111827] hover:bg-slate-100 transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>처음부터 다시 계산</span>
          </motion.button>

          <div className="relative" ref={dropdownRef}>
            <motion.button
              type="button"
              onClick={() => setDropdownOpen((v) => !v)}
              whileTap={{ scale: 0.97 }}
              transition={SPRING_SNAPPY}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs sm:text-[13px] font-semibold border transition-colors ${
                activePage !== 'wizard' || dropdownOpen
                  ? 'bg-amber-50/80 border-amber-200 text-[#B45309]'
                  : 'bg-white border-slate-200 text-[#111827] hover:bg-slate-50'
              }`}
            >
              <span>전문가 보고서</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform duration-200 ${dropdownOpen ? 'rotate-180' : ''}`}
              />
            </motion.button>

            <AnimatePresence>
              {dropdownOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.97 }}
                  transition={SPRING_SNAPPY}
                  className="absolute right-0 mt-2 w-72 rounded-2xl bg-white p-2 shadow-xl border border-slate-200/90 z-50 origin-top-right"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onNavigate('risk_report');
                      setDropdownOpen(false);
                    }}
                    className={`w-full flex items-start gap-3 rounded-xl p-3 text-left transition-colors ${
                      activePage === 'risk_report'
                        ? 'bg-amber-50/70'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="mt-0.5 rounded-lg bg-red-50 p-1.5 text-red-600">
                      <ShieldAlert className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="text-[13px] font-semibold text-[#111827]">
                        AI 운영 리스크 진단 보고서
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 leading-snug">
                        실측 인버터 장애 사례 & 멀티에이전트 협업 진단
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onNavigate('validation_report');
                      setDropdownOpen(false);
                    }}
                    className={`w-full flex items-start gap-3 rounded-xl p-3 text-left transition-colors ${
                      activePage === 'validation_report'
                        ? 'bg-amber-50/70'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="mt-0.5 rounded-lg bg-emerald-50 p-1.5 text-emerald-600">
                      <BarChart3 className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="text-[13px] font-semibold text-[#111827]">
                        AI 예측 신뢰도 검증 보고서
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 leading-snug">
                        PVDAQ 2107 실측 4종 모델 비교 & 누적 학습 성과
                      </div>
                    </div>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </header>
  );
};
