import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Terminal } from 'lucide-react';

interface AccordionProps {
  title: string;
  subtitle?: string;
  badge?: string;
  badgeColor?: 'blue' | 'emerald' | 'amber' | 'coral' | 'slate';
  data: any;
  defaultOpen?: boolean;
}

export const Accordion: React.FC<AccordionProps> = ({
  title,
  subtitle,
  badge,
  badgeColor = 'slate',
  data,
  defaultOpen = false,
}) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  const badgeColorClass = {
    blue: 'bg-blue-50 text-blue-700 border-blue-200',
    emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    amber: 'bg-solar-50 text-solar-700 border-solar-200',
    coral: 'bg-coral-50 text-coral-700 border-coral-200',
    slate: 'bg-slate-100 text-slate-700 border-slate-200',
  }[badgeColor];

  return (
    <div className="border border-slate-200 rounded bg-white shadow-sm overflow-hidden text-xs">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center justify-between p-2.5 bg-slate-50/70 hover:bg-slate-100/70 transition-colors text-left"
      >
        <div className="flex items-center space-x-2">
          {isOpen ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          )}
          <Terminal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="font-semibold text-slate-800 font-mono">{title}</span>
          {subtitle && <span className="text-slate-500 truncate max-w-xs">{subtitle}</span>}
        </div>
        {badge && (
          <span className={`px-2 py-0.5 rounded text-[10px] font-mono border ${badgeColorClass}`}>
            {badge}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="p-3 bg-slate-950 border-t border-slate-200 font-mono text-[11px] text-slate-200 overflow-x-auto max-h-60 leading-relaxed">
          <pre>{JSON.stringify(data, null, 2)}</pre>
        </div>
      )}
    </div>
  );
};
