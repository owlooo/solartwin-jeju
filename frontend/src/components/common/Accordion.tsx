import React, { useState } from 'react';
import { ChevronRight, Code2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { SPRING_SMOOTH, SPRING_SNAPPY } from '../../lib/motion';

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
    amber: 'bg-amber-50 text-amber-800 border-amber-200',
    coral: 'bg-red-50 text-red-700 border-red-200',
    slate: 'bg-slate-100 text-slate-700 border-slate-200',
  }[badgeColor];

  return (
    <div className="border border-slate-200/90 rounded-xl bg-white overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 bg-[#F8FAFC] hover:bg-slate-100/80 transition-colors text-left"
      >
        <div className="flex items-center gap-2 min-w-0">
          <motion.span
            animate={{ rotate: isOpen ? 90 : 0 }}
            transition={SPRING_SNAPPY}
            className="inline-flex shrink-0"
          >
            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          </motion.span>
          <Code2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="font-semibold text-[#111827] truncate">{title}</span>
          {subtitle && (
            <span className="text-slate-400 font-mono text-[11px] truncate hidden sm:inline">
              {subtitle}
            </span>
          )}
        </div>
        {badge && (
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${badgeColorClass}`}
          >
            {badge}
          </span>
        )}
      </button>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            key="accordion-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={SPRING_SMOOTH}
            className="overflow-hidden"
          >
            <div className="p-3.5 bg-slate-50 border-t border-slate-200/80 font-mono text-[11px] text-slate-800 overflow-x-auto max-h-64 leading-relaxed">
              <pre>{JSON.stringify(data, null, 2)}</pre>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
