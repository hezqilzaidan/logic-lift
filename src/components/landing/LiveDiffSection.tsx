'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { cx } from '@/components/ui';
import type { LandingCopy } from './copy';
import { ScrollReveal } from './MotionPrimitives';
import { container } from './shared';
import { SectionEyebrow } from './SectionEyebrow';

type LiveTabId = 'security' | 'rules' | 'parity';

function CodeLine({
  number,
  highlight,
  children,
}: {
  number: number;
  highlight?: 'danger' | 'warning' | 'safe';
  children: ReactNode;
}) {
  return (
    <div
      className={cx(
        '-mx-2 flex gap-3 rounded-sm px-2',
        highlight === 'danger' && 'bg-critical-soft text-critical-ink',
        highlight === 'warning' && 'bg-warning-soft text-warning-ink',
        highlight === 'safe' && 'bg-safe-soft text-safe-ink',
      )}
    >
      <span className="w-6 shrink-0 select-none text-right text-[10px] leading-5 text-ink-3">{number}</span>
      <span className={cx('whitespace-pre', !highlight && 'text-ink-2')}>{children}</span>
    </div>
  );
}

function CodePane({
  file,
  badge,
  children,
}: {
  file: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 border-b border-line last:border-b-0 md:border-b-0 md:border-r md:last:border-r-0">
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <span className="truncate font-mono text-[10px] font-medium text-ink-3">{file}</span>
        {badge}
      </div>
      <div className="overflow-x-auto py-3.5 pl-4 pr-6 font-mono text-[11px] leading-5 sm:text-xs">
        <div className="min-w-[26rem]">{children}</div>
      </div>
    </div>
  );
}

function Badge({ tone, children }: { tone: 'danger' | 'safe' | 'warning'; children: ReactNode }) {
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium',
        tone === 'danger' && 'bg-critical-soft text-critical-ink',
        tone === 'safe' && 'bg-safe-soft text-safe-ink',
        tone === 'warning' && 'bg-warning-soft text-warning-ink',
      )}
    >
      <span
        className={cx(
          'h-1 w-1 shrink-0 rounded-full',
          tone === 'danger' && 'bg-critical',
          tone === 'safe' && 'bg-safe',
          tone === 'warning' && 'bg-warning',
        )}
        aria-hidden="true"
      />
      {children}
    </span>
  );
}

function SecurityDiff({ copy }: { copy: LandingCopy }) {
  const preview = copy.hero.preview;
  return (
    <div className="grid grid-cols-1 md:grid-cols-2">
      <CodePane file="index.php" badge={<Badge tone="danger">{preview.sqlBadge}</Badge>}>
        <CodeLine number={15}>{'$username = $_POST[\'username\'];'}</CodeLine>
        <CodeLine number={16}>{'$password = md5($_POST[\'password\']);'}</CodeLine>
        <CodeLine number={17} highlight="danger">
          {'$rows = db_fetch_all("SELECT id, name, role FROM cashiers"'}
        </CodeLine>
        <CodeLine number={18} highlight="danger">
          {'  . " WHERE username = \'$username\' AND password = \'$password\'");'}
        </CodeLine>
        <CodeLine number={19}>{'if (count($rows) == 1) { $_SESSION[\'cashier_id\'] = $rows[0][\'id\']; }'}</CodeLine>
      </CodePane>
      <CodePane file="src/server/auth.ts" badge={<Badge tone="safe">{preview.safeBadge}</Badge>}>
        <CodeLine number={1}>{"import { dbFetchAll, sql } from '@/server/db';"}</CodeLine>
        <CodeLine number={2}>{"import { hashPassword } from '@/server/crypto';"}</CodeLine>
        <CodeLine number={3}> </CodeLine>
        <CodeLine number={4}>{"const username = input.username;"}</CodeLine>
        <CodeLine number={5}>{"const password = await hashPassword(input.password);"}</CodeLine>
        <CodeLine number={6} highlight="safe">{'const rows = await dbFetchAll(sql`'}</CodeLine>
        <CodeLine number={7} highlight="safe">{'  SELECT id, name, role FROM cashiers'}</CodeLine>
        <CodeLine number={8} highlight="safe">{'  WHERE username = ${username} AND password = ${password}`);'}</CodeLine>
      </CodePane>
    </div>
  );
}

function RulesDiff({ copy }: { copy: LandingCopy }) {
  const rules = [
    { kind: 'condition', when: "tier == 'gold' && subtotal > 500", then: 'subtotal * 0.15' },
    { kind: 'condition', when: "tier == 'gold'", then: 'subtotal * 0.05' },
    { kind: 'condition', when: "tier == 'silver' && subtotal >= 200", then: 'subtotal * 0.05' },
    { kind: 'threshold', when: 'discount > 250', then: 'cap at 250' },
  ];

  return (
    <div className="grid grid-cols-1 md:grid-cols-2">
      <CodePane file="discount_rules.php · L191–205" badge={<Badge tone="warning">4 rules</Badge>}>
        <CodeLine number={191}>{'function member_discount($tier, $subtotal) {'}</CodeLine>
        <CodeLine number={192}>{'  $discount = 0;'}</CodeLine>
        <CodeLine number={193} highlight="warning">
          {"  if ($tier == 'gold' && $subtotal > GOLD_MIN_SPEND) {"}
        </CodeLine>
        <CodeLine number={194} highlight="warning">
          {'    $discount = $subtotal * GOLD_DISCOUNT;'}
        </CodeLine>
        <CodeLine number={195}>{'  } elseif ($tier == \'gold\') {'}</CodeLine>
        <CodeLine number={196} highlight="warning">
          {'    $discount = $subtotal * SILVER_DISCOUNT;'}
        </CodeLine>
        <CodeLine number={197}>{'  } elseif ($tier == \'silver\' && $subtotal >= 200) {'}</CodeLine>
        <CodeLine number={198} highlight="warning">
          {'    $discount = $subtotal * SILVER_DISCOUNT;'}
        </CodeLine>
        <CodeLine number={199}>{'  }'}</CodeLine>
        <CodeLine number={201}>{'  if ($discount > 250) { $discount = 250; }'}</CodeLine>
        <CodeLine number={205}>{'  return round($discount, 2);'}</CodeLine>
      </CodePane>
      <div className="min-w-0">
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <span className="truncate font-mono text-[10px] font-medium text-ink-3">src/domain/discounts.ts</span>
          <Badge tone="safe">{copy.live.extractedLabel}</Badge>
        </div>
        <div className="space-y-2 px-4 pb-4 pt-3.5">
          {rules.map((rule, index) => (
            <div key={rule.when} className="rounded-md border border-line bg-band px-3 py-2">
              <p className="font-mono text-[10px] uppercase tracking-wider text-ink-3">
                rule_{String(index + 1).padStart(2, '0')} · {rule.kind}
              </p>
              <p className="mt-1 break-words font-mono text-[11px] leading-5 text-ink">{rule.when}</p>
              <p className="break-words font-mono text-[11px] leading-5 text-safe-ink">→ {rule.then}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ParityDiff({ copy }: { copy: LandingCopy }) {
  const rows = [
    {
      testCase: "member_discount('gold', 600)",
      legacy: '90',
      modern: '90',
    },
    {
      testCase: "calculate_totals(BASKET, 'gold')",
      legacy: '{ subtotal: 602.18, discount: 90.33, tax: 51.19, total: 563.04, points: 56 }',
      modern: '{ subtotal: 602.18, discount: 90.33, tax: 51.19, total: 563.04, points: 56 }',
    },
    {
      testCase: 'format_money(1234567.891)',
      legacy: "'$1,234,567.89'",
      modern: "'$1,234,567.89'",
    },
  ];

  return (
    <div>
      <div className="overflow-x-auto">
        <div className="min-w-[46rem]">
          <div className="grid grid-cols-[1.15fr_1.25fr_1.25fr_auto] gap-px border-b border-line bg-line text-[10px] font-medium uppercase tracking-wider text-ink-3">
            <span className="bg-band px-4 py-2.5">{copy.live.parityColCase}</span>
            <span className="bg-band px-4 py-2.5">{copy.live.parityColLegacy}</span>
            <span className="bg-band px-4 py-2.5">{copy.live.parityColModern}</span>
            <span className="bg-band px-4 py-2.5 text-right">{copy.live.parityColStatus}</span>
          </div>
          {rows.map((row) => (
            <div
              key={row.testCase}
              className="grid grid-cols-[1.15fr_1.25fr_1.25fr_auto] gap-px border-b border-line bg-line text-[11px] leading-5"
            >
              <span className="break-words bg-canvas px-4 py-3 font-mono text-ink">{row.testCase}</span>
              <span className="break-words bg-canvas px-4 py-3 font-mono text-ink-2">{row.legacy}</span>
              <span className="break-words bg-canvas px-4 py-3 font-mono text-ink-2">{row.modern}</span>
              <span className="flex items-start justify-end bg-canvas px-4 py-3">
                <Badge tone="safe">{copy.live.match}</Badge>
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-line bg-band px-4 py-2.5 text-xs font-medium text-safe-ink">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-safe" aria-hidden="true" />
        {copy.live.verified}
      </div>
    </div>
  );
}

export function LiveDiffSection({ copy }: { copy: LandingCopy }) {
  const [active, setActive] = useState<LiveTabId>('security');
  const [manual, setManual] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [runId, setRunId] = useState(0);

  useEffect(() => {
    if (manual || hovering) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setTimeout(() => {
      setActive((current) => {
        const index = copy.live.tabs.findIndex((tab) => tab.id === current);
        return copy.live.tabs[(index + 1) % copy.live.tabs.length]?.id ?? current;
      });
    }, 7000);
    return () => window.clearTimeout(timer);
  }, [active, hovering, manual, copy.live.tabs]);

  const selectTab = (id: LiveTabId) => {
    setManual(true);
    setActive(id);
  };

  return (
    <section id="live-diff" data-nav-theme="light" className="band-dots scroll-mt-20 border-b border-line bg-band py-14 lg:py-20">
      <div className={container}>
        <ScrollReveal>
          <div className="max-w-2xl">
            <SectionEyebrow number="03">{copy.sections.liveDiff}</SectionEyebrow>
            <h2 className="mt-4 text-balance text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-4xl">
              {copy.live.title}
            </h2>
            <p className="mt-4 text-base leading-7 text-ink-2">{copy.live.subtitle}</p>
          </div>
        </ScrollReveal>

        <ScrollReveal delay={0.08}>
          <div
            role="tablist"
            aria-label={copy.live.tablistLabel}
            onMouseEnter={() => setHovering(true)}
            onMouseLeave={() => {
              setHovering(false);
              setRunId((value) => value + 1);
            }}
            className="group mt-8 inline-flex max-w-full flex-wrap gap-1 rounded-lg border border-line bg-canvas p-1"
          >
            {copy.live.tabs.map((tab) => {
              const selected = tab.id === active;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  id={`live-tab-${tab.id}`}
                  aria-selected={selected}
                  aria-controls="live-diff-panel"
                  onClick={() => selectTab(tab.id)}
                  className={cx(
                    'relative h-8 overflow-hidden rounded-md px-3 text-left text-xs font-medium transition-colors sm:h-9 sm:px-3.5 sm:text-[13px]',
                    selected
                      ? 'bg-[#18181B] text-white dark:bg-[#FAFAFA] dark:text-[#18181B]'
                      : 'text-ink-2 hover:bg-subtle hover:text-ink',
                  )}
                >
                  {tab.label}
                  {selected && !manual && (
                    <span
                      key={`${tab.id}-${runId}`}
                      aria-hidden="true"
                      className="tab-progress absolute inset-x-2.5 bottom-0.5 h-[2px] rounded-full bg-[#2563EB] dark:bg-[#60A5FA]"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-6 overflow-hidden rounded-xl border border-line bg-canvas">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-band px-4 py-2.5">
            <div className="flex items-center gap-2 font-mono text-[11px] text-ink-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-critical" aria-hidden="true" />
                {copy.live.legacyLabel}
              </span>
              <ArrowRight size={12} strokeWidth={1.75} aria-hidden="true" />
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-safe" aria-hidden="true" />
                {copy.live.modernLabel}
              </span>
            </div>
            <Link
              href="/explore"
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink underline-offset-4 transition-colors hover:text-ink-2 hover:underline"
            >
              {copy.live.tryInStudio}
              <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
            </Link>
          </div>

          <div
            key={active}
            role="tabpanel"
            id="live-diff-panel"
            aria-labelledby={`live-tab-${active}`}
            className="landing-fade"
          >
            {active === 'security' && <SecurityDiff copy={copy} />}
            {active === 'rules' && <RulesDiff copy={copy} />}
            {active === 'parity' && <ParityDiff copy={copy} />}
          </div>
        </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
