'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, CircleAlert, CircleCheck, X } from 'lucide-react';
import { Badge, Button, Dot, Explain, ICON, IconButton, SEVERITY_TONE, TIER_TONE } from '@/components/ui';
import { useStudio } from '@/lib/store';
import type { GraphEdgeKind, GraphNode, Severity } from '@/lib/types';

const SEVERITY_RANK: Record<Severity, number> = { critical: 3, high: 2, medium: 1, low: 0 };
const FINDINGS_SHOWN = 3;

interface Link {
  node: GraphNode;
  kind: GraphEdgeKind;
  circular: boolean;
}

function LinkList({ title, links, onSelect }: { title: string; links: Link[]; onSelect: (id: string) => void }) {
  const { t } = useStudio();
  if (links.length === 0) return null;
  return (
    <div>
      <p className="mb-1 text-xs text-ink-3">{title}</p>
      <ul>
        {links.map((link) => (
          <li key={`${link.kind}:${link.node.id}`}>
            <button
              type="button"
              onClick={() => onSelect(link.node.id)}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-ink-2 transition-colors hover:bg-subtle hover:text-ink"
            >
              <Dot tone={TIER_TONE[link.node.riskTier]} label={t.tier[link.node.riskTier]} />
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{link.node.label}</span>
              <span className={link.circular ? 'shrink-0 text-xs text-critical-ink' : 'shrink-0 text-xs text-ink-3'}>
                {link.circular ? t.map.legendCircular : t.map.edge[link.kind]}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Slide-over with the metrics, findings and connections of one node of the map. */
export function NodePanel({ node, onClose, onSelect }: { node: GraphNode; onClose: () => void; onSelect: (id: string) => void }) {
  const { t, tx, analysis, selectFile } = useStudio();
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);

  const file = node.file ? analysis.files.find((entry) => entry.path === node.file) : undefined;
  const fn = node.kind === 'function' ? file?.functions.find((entry) => `${entry.name}()` === node.label) : undefined;

  const findings = useMemo(() => {
    if (!file || (node.kind !== 'file' && !fn)) return [];
    const own = fn ? file.findings.filter((finding) => finding.line >= fn.line && finding.line <= fn.endLine) : file.findings;
    return [...own].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.line - b.line);
  }, [file, fn, node.kind]);

  // what crosses the boundary of this node; a file speaks for the functions it contains
  const { uses, usedBy } = useMemo(() => {
    const byId = new Map(analysis.graph.nodes.map((entry) => [entry.id, entry]));
    const inside = (id: string) => id === node.id || (node.kind === 'file' && byId.get(id)?.file === node.file);
    const out = new Map<string, Link>();
    const into = new Map<string, Link>();
    for (const edge of analysis.graph.edges) {
      const from = inside(edge.source);
      const to = inside(edge.target);
      if (from === to) continue;
      const other = byId.get(from ? edge.target : edge.source);
      if (!other) continue;
      const list = from ? out : into;
      const key = `${edge.kind}:${other.id}`;
      const known = list.get(key);
      if (known) known.circular = known.circular || edge.circular;
      else list.set(key, { node: other, kind: edge.kind, circular: edge.circular });
    }
    return { uses: [...out.values()], usedBy: [...into.values()] };
  }, [analysis, node]);

  const code = node.kind === 'file' || node.kind === 'function';
  const metrics: Array<[string, number | undefined]> = code
    ? [
        [t.common.loc, node.metrics.loc],
        [t.map.complexity, node.metrics.complexity],
        [t.map.fanIn, node.metrics.fanIn],
        [t.map.fanOut, node.metrics.fanOut],
        [t.map.topFindings, node.metrics.findings],
        [t.map.criticalFindings, node.metrics.critical],
      ]
    : [[t.map.fanIn, node.metrics.fanIn]];
  const shown = expanded ? findings : findings.slice(0, FINDINGS_SHOWN);

  const open = (href: string) => {
    if (node.file) selectFile(node.file);
    router.push(href);
  };

  return (
    <aside
      aria-label={t.map.details}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
      className="absolute inset-y-0 right-0 z-10 flex w-full flex-col border-l border-line bg-canvas shadow-pop sm:w-[23rem]"
    >
      <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-ink-3">{t.map.kind[node.kind]}</p>
          <h2 className="mt-1 break-all font-mono text-sm font-semibold">{node.label}</h2>
          {node.kind === 'function' && node.file && <p className="mt-0.5 break-all font-mono text-xs text-ink-3">{node.file}</p>}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone={TIER_TONE[node.riskTier]}>{t.tier[node.riskTier]}</Badge>
            {node.sink && <Badge tone={TIER_TONE[node.riskTier]}>{t.map.sink}</Badge>}
          </div>
        </div>
        <IconButton label={t.shell.close} onClick={onClose}>
          <X {...ICON} />
        </IconButton>
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-auto p-6">
        {(node.sink || node.kind === 'table') && (
          <div className="space-y-2">
            {node.sink && <Explain label={t.common.whyItMatters}>{t.map.sinkWhy}</Explain>}
            {node.kind === 'table' && <p className="text-[13px] leading-5 text-ink-2">{t.map.tableWhy}</p>}
          </div>
        )}

        <section>
          <h3 className="mb-2 text-[13px] font-semibold">{t.map.metrics}</h3>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
            {metrics.map(
              ([label, value]) =>
                value !== undefined && (
                  <div key={label}>
                    <dt className="text-xs text-ink-3">{label}</dt>
                    <dd className="text-sm font-medium tabular-nums">{value}</dd>
                  </div>
                ),
            )}
          </dl>
          {fn && (
            <p className="mt-3 flex items-start gap-2 text-[13px] leading-5 text-ink-2">
              {fn.pure ? <CircleCheck {...ICON} className="mt-0.5 shrink-0 text-safe" /> : <CircleAlert {...ICON} className="mt-0.5 shrink-0 text-warning" />}
              <span>
                {fn.pure ? t.map.pure : t.map.impure}
                {fn.impureReason && <span className="block font-mono text-xs text-ink-3">{fn.impureReason}</span>}
              </span>
            </p>
          )}
        </section>

        {code && (
          <section>
            <h3 className="mb-2 text-[13px] font-semibold">
              {t.map.topFindings} <span className="font-normal tabular-nums text-ink-3">{findings.length}</span>
            </h3>
            {findings.length === 0 && <p className="text-[13px] text-ink-3">{t.common.none}</p>}
            <ul className="space-y-3">
              {shown.map((finding) => (
                <li key={finding.id} className="rounded-md border border-line p-3">
                  <div className="flex items-center gap-2">
                    <Badge tone={SEVERITY_TONE[finding.severity]}>{t.severity[finding.severity]}</Badge>
                    <span className="text-xs tabular-nums text-ink-3">
                      {t.common.line} {finding.line}
                    </span>
                  </div>
                  <p className="mb-1 mt-2 text-[13px] font-medium leading-5">{tx(finding.title)}</p>
                  <Explain label={t.common.whyItMatters}>{tx(finding.why)}</Explain>
                </li>
              ))}
            </ul>
            {findings.length > FINDINGS_SHOWN && (
              <Button variant="ghost" size="sm" className="mt-2" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                {expanded ? t.common.showFewer : t.common.showAll(findings.length)}
              </Button>
            )}
          </section>
        )}

        {uses.length + usedBy.length > 0 && (
          <section>
            <h3 className="mb-2 text-[13px] font-semibold">{t.map.connections}</h3>
            <div className="space-y-3">
              <LinkList title={t.map.fanOut} links={uses} onSelect={onSelect} />
              <LinkList title={t.map.fanIn} links={usedBy} onSelect={onSelect} />
            </div>
          </section>
        )}
      </div>

      {code && node.file && (
        <div className="flex flex-wrap gap-2 border-t border-line px-6 py-4">
          <Button variant="primary" onClick={() => open('/migrate')}>
            {t.map.migrate}
            <ArrowRight {...ICON} />
          </Button>
          <Button onClick={() => open('/explore')}>{t.map.openInExplorer}</Button>
        </div>
      )}
    </aside>
  );
}
