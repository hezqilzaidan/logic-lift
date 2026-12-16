'use client';

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from 'recharts';
import { useStudio } from '@/lib/store';
import type { DebtRow, RiskRow } from '@/lib/report';
import type { Severity } from '@/lib/types';

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low'];

/** Severity keeps its meaning in the charts: rose, amber, then two greys. No decorative palette. */
const SEVERITY_FILL: Record<Severity, string> = {
  critical: 'var(--critical)',
  high: 'var(--warning)',
  medium: 'var(--ink-3)',
  low: 'var(--line-strong)',
};

const TICK = { fill: 'var(--ink-2)', fontSize: 12 };
const AXIS = { stroke: 'var(--line)' };
const ROW = 34;
const LABEL_WIDTH = 168;

const shorten = (text: string): string => (text.length > 24 ? `…${text.slice(-23)}` : text);

function ChartTooltip({ active, payload, label }: TooltipProps<number, string>) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-md border border-line bg-canvas px-3 py-2 text-xs shadow-pop">
      <p className="mb-1 font-medium text-ink">{label}</p>
      {payload
        .filter((entry) => Number(entry.value) > 0)
        .map((entry) => (
          <p key={String(entry.dataKey)} className="flex items-center gap-2 tabular-nums text-ink-2">
            <span className="inline-block h-2 w-2 rounded-sm" style={{ background: entry.color }} />
            {entry.name}: {entry.value}
          </p>
        ))}
    </div>
  );
}

/** Findings per file, stacked by severity. */
export function RiskChart({ rows }: { rows: RiskRow[] }) {
  const { t } = useStudio();
  return (
    <figure>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2" aria-hidden="true">
        {SEVERITIES.map((severity) => (
          <li key={severity} className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-sm" style={{ background: SEVERITY_FILL[severity] }} />
            {t.severity[severity]}
          </li>
        ))}
      </ul>
      <div aria-hidden="true" style={{ height: rows.length * ROW + 36 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 0 }} barCategoryGap={8}>
            <CartesianGrid horizontal={false} stroke="var(--line)" />
            <XAxis type="number" allowDecimals={false} tick={TICK} axisLine={AXIS} tickLine={AXIS} />
            <YAxis type="category" dataKey="file" width={LABEL_WIDTH} tick={TICK} tickFormatter={shorten} axisLine={AXIS} tickLine={false} interval={0} />
            <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--subtle)' }} />
            {SEVERITIES.map((severity) => (
              <Bar key={severity} dataKey={severity} name={t.severity[severity]} stackId="severity" fill={SEVERITY_FILL[severity]} isAnimationActive={false} maxBarSize={18} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="sr-only">
        <ul>
          {rows.map((row) => (
            <li key={row.file}>
              {row.file}: {SEVERITIES.map((severity) => `${row[severity]} ${t.severity[severity]}`).join(', ')}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

/** Technical-debt findings per category. Amber throughout: it is all debt. */
export function DebtChart({ rows }: { rows: DebtRow[] }) {
  const { t } = useStudio();
  return (
    <figure>
      <div aria-hidden="true" style={{ height: rows.length * ROW + 36 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 0 }} barCategoryGap={8}>
            <CartesianGrid horizontal={false} stroke="var(--line)" />
            <XAxis type="number" allowDecimals={false} tick={TICK} axisLine={AXIS} tickLine={AXIS} />
            <YAxis type="category" dataKey="label" width={LABEL_WIDTH} tick={TICK} axisLine={AXIS} tickLine={false} interval={0} />
            <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--subtle)' }} />
            <Bar dataKey="count" name={t.common.findings} fill="var(--warning)" isAnimationActive={false} maxBarSize={18} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="sr-only">
        <ul>
          {rows.map((row) => (
            <li key={row.category}>
              {row.label}: {row.count}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}
