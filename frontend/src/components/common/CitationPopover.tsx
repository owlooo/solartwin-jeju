import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, Info, ShieldAlert, ShieldCheck, Globe } from 'lucide-react';
import { CitationEntry } from '../../types/api';

interface CitationPopoverProps {
  citation: CitationEntry;
  indexNumber?: number;
  variant?: 'inline' | 'info';
}

export const CitationPopover: React.FC<CitationPopoverProps> = ({
  citation,
  indexNumber,
  variant = 'inline',
}) => {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [align, setAlign] = useState<'center' | 'left' | 'right'>('center');
  const wrapperRef = useRef<HTMLSpanElement | null>(null);
  const hoverCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updateAlignment = () => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect || typeof window === 'undefined') return;
    if (rect.left < 180) {
      setAlign('left');
    } else if (window.innerWidth - rect.right < 180) {
      setAlign('right');
    } else {
      setAlign('center');
    }
  };

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
        setPinned(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setPinned(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onKeyDown);
      if (hoverCloseTimer.current) clearTimeout(hoverCloseTimer.current);
    };
  }, []);

  const handleMouseEnter = () => {
    if (hoverCloseTimer.current) {
      clearTimeout(hoverCloseTimer.current);
      hoverCloseTimer.current = null;
    }
    updateAlignment();
    setOpen(true);
  };

  const handleMouseLeave = () => {
    if (pinned) return;
    hoverCloseTimer.current = setTimeout(() => {
      setOpen(false);
    }, 180);
  };

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (pinned && open) {
      setPinned(false);
      setOpen(false);
    } else {
      updateAlignment();
      setPinned(true);
      setOpen(true);
    }
  };

  const status = citation.regulatory_status || 'ACTIVE';
  const statusBadge =
    status === 'TRANSITION_2027'
      ? {
          label: '2027.01 개정 시행 예정',
          cls: 'bg-amber-50 text-amber-800 border-amber-200',
          Icon: ShieldAlert,
        }
      : status === 'WEB_GROUNDED'
      ? {
          label: '실시간 웹 교차검증',
          cls: 'bg-blue-50 text-blue-800 border-blue-200',
          Icon: Globe,
        }
      : {
          label: '현행 기준',
          cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
          Icon: ShieldCheck,
        };

  const StatusIcon = statusBadge.Icon;
  const labelText = indexNumber ? `[${indexNumber}]` : '출처';

  return (
    <span
      ref={wrapperRef}
      className="relative inline-flex items-center align-baseline mx-0.5"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {variant === 'inline' ? (
        <button
          type="button"
          onClick={handleClick}
          aria-label={`출처 상세 보기: ${citation.title}`}
          className={`inline-flex items-center justify-center rounded px-1 py-0.2 text-[10px] font-bold leading-none transition-colors align-super border ${
            open
              ? 'bg-[#111827] text-white border-[#111827]'
              : status === 'TRANSITION_2027'
              ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
              : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
          }`}
        >
          {labelText}
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          aria-label={`가정 출처 보기: ${citation.title}`}
          className={`inline-flex items-center justify-center rounded-full p-0.5 transition-colors print:hidden ${
            open
              ? 'text-[#111827] bg-slate-200'
              : 'text-slate-400 hover:text-[#111827] hover:bg-slate-100'
          }`}
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      )}

      {open && (
        <span
          role="dialog"
          aria-label="출처 정보"
          onClick={(e) => e.stopPropagation()}
          className={`absolute bottom-full mb-2 z-[1200] w-72 sm:w-80 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xl text-left font-sans font-normal normal-case tracking-normal print:hidden ${
            align === 'left'
              ? 'left-0'
              : align === 'right'
              ? 'right-0'
              : 'left-1/2 -translate-x-1/2'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusBadge.cls}`}
            >
              <StatusIcon className="h-3 w-3 shrink-0" />
              <span>{statusBadge.label}</span>
            </span>
            {citation.last_verified_at && (
              <span className="text-[10px] text-slate-400 tabular-nums">
                확인 {citation.last_verified_at}
              </span>
            )}
          </div>

          <div className="text-xs font-bold text-[#111827] leading-snug mb-1">
            {citation.title}
          </div>
          <div className="text-[11px] text-slate-600 font-medium mb-1">
            기관: {citation.source_org}
          </div>
          {citation.law_title && (
            <div className="text-[10px] text-slate-500 mb-1.5 leading-snug">
              근거: {citation.law_title}
            </div>
          )}
          {citation.summary && (
            <p className="text-[11px] text-slate-600 leading-relaxed border-t border-slate-100 pt-1.5 mb-2">
              {citation.summary}
            </p>
          )}

          {citation.official_url && (
            <a
              href={citation.official_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D97706] hover:text-amber-700 hover:underline"
            >
              <span>공식 기관 원문 열기</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </span>
      )}
    </span>
  );
};
