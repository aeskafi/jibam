import React from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';

interface ProgressBarProps {
  percent: number; // 0 to 100
  message: string;
  current?: number;
  total?: number;
  indeterminate?: boolean;
}

export const ProgressBar: React.FC<ProgressBarProps> = ({
  percent,
  message,
  current,
  total,
  indeterminate = false,
}) => {
  const { t } = useTranslation();
  const clamped = Math.min(100, Math.max(0, Math.round(percent)));

  return (
    <div className="rounded-2xl border border-brand-200 bg-brand-50/70 p-4 shadow-sm dark:border-brand-800/50 dark:bg-brand-900/20">
      <div className="mb-2 flex items-center justify-between gap-3 text-xs font-medium text-slate-700 dark:text-slate-200">
        <span className="flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
          <span>{message}</span>
        </span>
        <span className="shrink-0 font-semibold tabular-nums text-brand-700 dark:text-brand-300">
          {indeterminate
            ? t('common.working')
            : total && total > 0 && current !== undefined
            ? `${current.toLocaleString()} / ${total.toLocaleString()} (${clamped}%)`
            : `${clamped}%`}
        </span>
      </div>
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
        <div
          className={`h-full rounded-full bg-brand-600 transition-all duration-200 ${
            indeterminate ? 'w-1/2 animate-pulse' : ''
          }`}
          style={indeterminate ? undefined : { width: `${clamped}%` }}
        />
      </div>
    </div>
  );
};
