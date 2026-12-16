'use client';

import { useEffect, useRef } from 'react';
import { CircleCheck, Wrench } from 'lucide-react';
import { Badge, EmptyState, Explain, ICON, SEVERITY_TONE, Segmented, cx, type Tone } from '@/components/ui';
import { useStudio } from '@/lib/store';
import type { BusinessRule, Finding } from '@/lib/types';

export type InspectorTab = 'rules' | 'findings';

/** The finding or rule the user is looking at, and the lines of code it points to. */
export interface Focus {
  /** Which side was clicked; the other side scrolls to follow. */
  origin: 'code' | 'inspector';
  tab: InspectorTab;
  id: string;
  from: number;
  to: number;
  tone: Tone;
}

export const focusOnFinding = (finding: Finding, origin: Focus['origin']): Focus => ({
  origin,
  tab: 'findings',
  id: finding.id,
  from: finding.line,
  to: Math.max(finding.line, finding.endLine),
  tone: SEVERITY_TONE[finding.severity],
});

export const focusOnRule = (rule: BusinessRule, origin: Focus['origin']): Focus => ({
  origin,
  tab: 'rules',
  id: rule.id,
  from: rule.line,
  to: rule.line,
  tone: 'neutral',
});

const cardClass = (active: boolean): string => cx('rounded-md border transition-colors', active ? 'border-line-strong bg-panel' : 'border-line bg-canvas');
const headClass = 'flex w-full items-start gap-2 rounded-md px-3 pt-3 text-left';

function FindingCard({ finding, active, onSelect }: { finding: Finding; active: boolean; onSelect: () => void }) {
  const { t, tx } = useStudio();
  return (
    <li data-item={finding.id} className={cardClass(active)}>
      <button type="button" aria-pressed={active} onClick={onSelect} className={headClass}>
        <Badge tone={SEVERITY_TONE[finding.severity]}>{t.severity[finding.severity]}</Badge>
        <span className="min-w-0 flex-1 text-[13px] font-medium leading-5 text-ink">{tx(finding.title)}</span>
        <span className="shrink-0 font-mono text-xs leading-5 text-ink-3">
          {t.common.line} {finding.line}
        </span>
      </button>
      <div className="space-y-2 px-3 pb-3 pt-2">
        <code className="block truncate rounded bg-subtle px-2 py-1 font-mono text-xs text-ink-2">{finding.snippet}</code>
        <Explain label={t.common.whyItMatters}>{tx(finding.why)}</Explain>
        <Explain label={t.common.whatMigrationDoes}>{tx(finding.fix)}</Explain>
        <p className="flex items-center gap-1.5 text-xs text-ink-3">
          {finding.autoFixable ? <CircleCheck {...ICON} size={14} className="text-safe" /> : <Wrench {...ICON} size={14} />}
          {finding.autoFixable ? t.explore.autoFixed : t.explore.manualFix}
          <span aria-hidden="true">·</span>
          {finding.kind === 'security' ? t.explore.security : t.explore.debt}
        </p>
      </div>
    </li>
  );
}

function RuleCard({ rule, active, onSelect }: { rule: BusinessRule; active: boolean; onSelect: () => void }) {
  const { t, tx } = useStudio();
  const conditional = rule.kind === 'condition' || rule.kind === 'threshold';
  return (
    <li data-item={rule.id} className={cardClass(active)}>
      <button type="button" aria-pressed={active} onClick={onSelect} className={headClass}>
        <Badge>{t.explore.ruleKind[rule.kind]}</Badge>
        <span className="min-w-0 flex-1 text-[13px] font-medium leading-5 text-ink">{tx(rule.summary)}</span>
        <span className="shrink-0 font-mono text-xs leading-5 text-ink-3">
          {t.common.line} {rule.line}
        </span>
      </button>
      <div className="space-y-2 px-3 pb-3 pt-2">
        {conditional ? (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded bg-subtle px-2 py-1.5 text-xs">
            <dt className="text-ink-3">{t.explore.when}</dt>
            <dd className="break-words font-mono text-ink-2">{rule.expression}</dd>
            {rule.outcome && (
              <>
                <dt className="text-ink-3">{t.explore.then}</dt>
                <dd className="break-words font-mono text-ink-2">{rule.outcome}</dd>
              </>
            )}
          </dl>
        ) : (
          <code className="block break-words rounded bg-subtle px-2 py-1.5 font-mono text-xs text-ink-2">
            {rule.expression}
            {rule.outcome && ` = ${rule.outcome}`}
          </code>
        )}
        <p className="text-xs text-ink-3">{rule.functionName ? t.explore.inFunction(rule.functionName) : t.explore.topLevel}</p>
      </div>
    </li>
  );
}

export function Inspector({
  rules,
  findings,
  tab,
  onTab,
  focus,
  onFocus,
}: {
  rules: BusinessRule[];
  findings: Finding[];
  tab: InspectorTab;
  onTab: (tab: InspectorTab) => void;
  focus: Focus | null;
  onFocus: (focus: Focus) => void;
}) {
  const { t } = useStudio();
  const list = useRef<HTMLDivElement>(null);

  // a gutter marker was clicked: bring the matching card into view
  useEffect(() => {
    if (focus?.origin !== 'code') return;
    list.current?.querySelector(`[data-item="${CSS.escape(focus.id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [focus]);

  return (
    <aside className="flex min-h-0 flex-col border-t border-line bg-panel lg:border-l lg:border-t-0">
      <div className="border-b border-line px-4 py-3">
        <Segmented
          label={t.explore.title}
          value={tab}
          onChange={onTab}
          options={[
            { value: 'rules', label: t.explore.tabRules, count: rules.length },
            { value: 'findings', label: t.explore.tabFindings, count: findings.length },
          ]}
        />
      </div>
      <div ref={list} className="min-h-0 flex-1 overflow-auto p-4">
        {tab === 'rules' &&
          (rules.length === 0 ? (
            <EmptyState>{t.explore.noRules}</EmptyState>
          ) : (
            <ul className="space-y-3">
              {rules.map((rule) => (
                <RuleCard key={rule.id} rule={rule} active={focus?.tab === 'rules' && focus.id === rule.id} onSelect={() => onFocus(focusOnRule(rule, 'inspector'))} />
              ))}
            </ul>
          ))}
        {tab === 'findings' &&
          (findings.length === 0 ? (
            <EmptyState>{t.explore.noFindings}</EmptyState>
          ) : (
            <ul className="space-y-3">
              {findings.map((finding) => (
                <FindingCard key={finding.id} finding={finding} active={focus?.tab === 'findings' && focus.id === finding.id} onSelect={() => onFocus(focusOnFinding(finding, 'inspector'))} />
              ))}
            </ul>
          ))}
      </div>
    </aside>
  );
}
