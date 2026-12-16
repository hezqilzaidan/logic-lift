'use client';

import { useEffect, useMemo, type ReactNode } from 'react';
import { Download, Printer } from 'lucide-react';
import { Badge, Button, EmptyState, ICON, PageHeader, TIER_TONE, cx } from '@/components/ui';
import { saveBlob } from '@/lib/download';
import { buildBlueprint, buildKpis, buildMigrationPlan, debtByCategory, riskByFile, type PlanPhase } from '@/lib/report';
import { useStudio } from '@/lib/store';
import { DebtChart, RiskChart } from './Charts';

function Kpi({ label, value, sub, tone, children }: { label: string; value: string; sub: string; tone?: string; children?: ReactNode }) {
  return (
    <div className="print-keep rounded-md border border-line p-6">
      <p className="text-[13px] text-ink-2">{label}</p>
      <p className="mt-2 flex items-center gap-3">
        <span className={cx('text-3xl font-semibold tabular-nums tracking-tight', tone)}>{value}</span>
        {children}
      </p>
      <p className="mt-2 text-xs leading-4 text-ink-3">{sub}</p>
    </div>
  );
}

function Card({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <section className="print-keep min-w-0 rounded-md border border-line p-6">
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="mb-4 mt-1 text-[13px] text-ink-2">{sub}</p>
      {children}
    </section>
  );
}

function PhaseTable({ phase }: { phase: PlanPhase }) {
  const { t, tx } = useStudio();
  return (
    <div className="print-keep border-t border-line">
      <div className="bg-panel px-6 py-4">
        <h3 className="text-sm font-semibold">{tx(phase.title)}</h3>
        <p className="mt-1 max-w-4xl text-[13px] leading-5 text-ink-2">{tx(phase.goal)}</p>
      </div>
      {phase.items.length === 0 ? (
        <p className="border-t border-line px-6 py-4 text-[13px] text-ink-3">{t.report.emptyPhase}</p>
      ) : (
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full min-w-[60rem] table-fixed border-collapse text-left text-[13px]">
            <colgroup>
              <col className="w-[18%]" />
              <col className="w-[10%]" />
              <col className="w-[10%]" />
              <col className="w-[6%]" />
              <col className="w-[7%]" />
              <col className="w-[8%]" />
              <col className="w-[15%]" />
              <col />
            </colgroup>
            <thead>
              <tr className="text-xs text-ink-3">
                {[t.report.colFile, t.report.colRisk, t.report.colFindings, t.report.colRules, t.report.colParity, t.report.colEffort, t.report.colDepends, t.report.colWhy].map((heading, index) => (
                  <th key={heading} scope="col" className={cx('py-2 pr-4 font-medium', index === 0 && 'pl-6')}>
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {phase.items.map((item) => (
                <tr key={item.file} className="border-t border-line align-top">
                  <th scope="row" className="break-all py-3 pl-6 pr-4 font-mono text-xs font-medium leading-5">
                    {item.file}
                  </th>
                  <td className="py-3 pr-4">
                    <Badge tone={TIER_TONE[item.riskTier]}>{t.tier[item.riskTier]}</Badge>
                  </td>
                  <td className="py-3 pr-4 tabular-nums leading-5">
                    {item.findings}
                    {item.critical > 0 && <span className="block text-xs text-critical-ink">{t.report.criticalOf(item.critical)}</span>}
                  </td>
                  <td className="py-3 pr-4 tabular-nums leading-5">{item.rules}</td>
                  <td className="py-3 pr-4 tabular-nums leading-5">{item.parityTotal > 0 ? `${item.parityPassed}/${item.parityTotal}` : '—'}</td>
                  <td className="py-3 pr-4 leading-5">{t.report.effort[item.effort]}</td>
                  <td className="break-all py-3 pr-4 font-mono text-xs leading-5 text-ink-2">
                    {item.dependsOn.length === 0 ? <span className="font-sans text-ink-3">{t.common.none}</span> : item.dependsOn.map((path) => <span key={path} className="block">{path}</span>)}
                  </td>
                  <td className="py-3 pr-6 leading-5 text-ink-2">{tx(item.reason)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function ReportView() {
  const { t, locale, project, analysis, migration, parity, computeParity } = useStudio();

  // the report needs the parity figures even when the suite was never run in the studio
  useEffect(() => {
    if (!parity) computeParity();
  }, [parity, computeParity]);

  const kpis = useMemo(() => buildKpis(analysis, parity), [analysis, parity]);
  const risk = useMemo(() => riskByFile(analysis), [analysis]);
  const debt = useMemo(() => debtByCategory(analysis, locale), [analysis, locale]);
  const plan = useMemo(() => buildMigrationPlan(analysis, migration, parity), [analysis, migration, parity]);

  const downloadBlueprint = () => {
    const markdown = buildBlueprint(analysis, migration, parity, locale);
    saveBlob(`${project.id}-migration-blueprint.md`, new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
  };

  const meta = [project.name, project.stack, `${t.report.generatedFor}: ${migration.target.label}`].filter(Boolean).join(' · ');

  return (
    <div className="print-flow h-full overflow-auto">
      <PageHeader title={t.report.title} meta={meta}>
        <div className="no-print flex flex-wrap items-center gap-2">
          <Button onClick={() => window.print()}>
            <Printer {...ICON} />
            {t.report.print}
          </Button>
          <Button variant="primary" onClick={downloadBlueprint}>
            <Download {...ICON} />
            {t.report.downloadBlueprint}
          </Button>
        </div>
      </PageHeader>

      {analysis.files.length === 0 ? (
        <EmptyState>{t.explore.emptyProject}</EmptyState>
      ) : (
        <div className="space-y-6 p-6">
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi label={t.report.kpiHealth} value={String(kpis.health)} sub={t.report.kpiHealthSub}>
              <Badge tone={TIER_TONE[kpis.tier]}>{t.tier[kpis.tier]}</Badge>
            </Kpi>
            <Kpi label={t.report.kpiCritical} value={String(kpis.critical)} sub={t.report.kpiCriticalSub(kpis.high)} tone={kpis.critical > 0 ? 'text-critical-ink' : undefined} />
            <Kpi label={t.report.kpiRules} value={parity ? String(kpis.rulesVerified) : '—'} sub={parity ? t.report.kpiRulesSub(kpis.rulesTotal) : t.report.computing} />
            <Kpi
              label={t.report.kpiParity}
              value={kpis.parityScore === null ? '—' : `${kpis.parityScore}%`}
              sub={!parity ? t.report.computing : kpis.parityScore === null ? t.report.kpiParityNone : t.report.kpiParitySub(kpis.parityPassed, kpis.parityTotal, kpis.skipped)}
              tone={kpis.parityScore === 100 ? 'text-safe-ink' : undefined}
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card title={t.report.chartRisk} sub={t.report.chartRiskSub}>
              {analysis.findings.length === 0 ? <p className="text-[13px] text-ink-3">{t.report.noFindings}</p> : <RiskChart rows={risk} />}
            </Card>
            <Card title={t.report.chartDebt} sub={t.report.chartDebtSub}>
              {debt.length === 0 ? <p className="text-[13px] text-ink-3">{t.report.noDebt}</p> : <DebtChart rows={debt} />}
            </Card>
          </div>

          <section className="rounded-md border border-line">
            <div className="p-6">
              <h2 className="text-base font-semibold">{t.report.planTitle}</h2>
              <p className="mt-1 max-w-4xl text-[13px] leading-5 text-ink-2">{t.report.planSub}</p>
            </div>
            {plan.map((phase) => (
              <PhaseTable key={phase.id} phase={phase} />
            ))}
          </section>

          <p className="text-xs leading-5 text-ink-3">{t.report.method}</p>
        </div>
      )}
    </div>
  );
}
