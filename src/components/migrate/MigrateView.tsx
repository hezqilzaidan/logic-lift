'use client';

import { useState } from 'react';
import { Check, Copy, Download, ShieldCheck, Wrench } from 'lucide-react';
import { Badge, Button, EmptyState, ICON, PageHeader, Segmented, Select } from '@/components/ui';
import { saveBlob } from '@/lib/download';
import { TARGETS, buildZip, bundleName } from '@/lib/migrator';
import { useStudio } from '@/lib/store';
import type { MigrationResult } from '@/lib/types';
import { DiffView, type DiffMode } from './DiffView';
import { ParitySuite } from './ParitySuite';

/** What the engine changed in this file, and what it deliberately left to a person. */
function Fixes({ result }: { result: MigrationResult }) {
  const { t, tx } = useStudio();
  const fixes = [...result.fixes].sort((a, b) => Number(b.security) - Number(a.security));
  return (
    <section aria-labelledby="fixes-title" className="flex min-h-0 flex-col rounded-md border border-line">
      <h2 id="fixes-title" className="border-b border-line bg-panel px-4 py-3 text-[13px] font-semibold">
        {t.migrate.fixesTitle} <span className="font-normal tabular-nums text-ink-3">{fixes.length}</span>
      </h2>
      <div className="min-h-0 flex-1 overflow-auto">
        {fixes.length === 0 && <p className="px-4 py-6 text-[13px] text-ink-3">{t.migrate.noFixes}</p>}
        <ul className="divide-y divide-line">
          {fixes.map((fix) => (
            <li key={fix.id} className="space-y-1.5 px-4 py-3">
              <div className="flex items-center gap-2">
                {fix.security ? <ShieldCheck {...ICON} className="shrink-0 text-safe" /> : <Wrench {...ICON} className="shrink-0 text-ink-3" />}
                <Badge tone={fix.security ? 'safe' : 'neutral'}>{fix.security ? t.migrate.securityFix : t.migrate.modernizationFix}</Badge>
                {fix.lines.length > 0 && (
                  <span className="truncate text-xs tabular-nums text-ink-3">
                    {fix.lines.length === 1 ? t.common.line : t.common.lines} {fix.lines.join(', ')}
                  </span>
                )}
              </div>
              <p className="text-[13px] font-medium leading-5">{tx(fix.title)}</p>
              <p className="text-[13px] leading-5 text-ink-2">{tx(fix.detail)}</p>
            </li>
          ))}
        </ul>
        {result.unresolved.length > 0 && (
          <div className="border-t border-line bg-warning-soft px-4 py-3">
            <h3 className="text-[13px] font-semibold text-warning-ink">
              {t.migrate.manualTitle} <span className="font-normal tabular-nums">{result.unresolved.length}</span>
            </h3>
            <p className="mt-1 text-[13px] leading-5 text-ink-2">{t.migrate.manualWhy}</p>
            <ul className="mt-2 space-y-1.5">
              {result.unresolved.map((item, index) => (
                <li key={index} className="flex gap-3 text-xs leading-5">
                  <span className="shrink-0 tabular-nums text-ink-3">
                    {t.common.line} {item.line}
                  </span>
                  <span className="min-w-0 break-words text-ink">{item.detail}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

export function MigrateView() {
  const { t, tx, project, migration, target, setTarget, selectedFile, selectFile } = useStudio();
  const [mode, setMode] = useState<DiffMode>('split');
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const source = project.files.find((file) => file.path === selectedFile);
  const result = migration.results.find((entry) => entry.file === selectedFile);

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.code);
      setNotice(null);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice(t.migrate.copyFailed);
    }
  };

  const download = async () => {
    try {
      const bytes = await buildZip(migration);
      // a fresh array, so the blob owns plain memory whatever the zip library handed back
      const data = new Uint8Array(bytes.length);
      data.set(bytes);
      saveBlob(bundleName(migration), new Blob([data], { type: 'application/zip' }));
      setNotice(null);
    } catch {
      setNotice(t.migrate.zipFailed);
    }
  };

  return (
    <div className="h-full overflow-auto">
      <PageHeader title={t.migrate.title} meta={tx(migration.target.description)}>
        <Button onClick={copy} disabled={!result}>
          {copied ? <Check {...ICON} /> : <Copy {...ICON} />}
          {copied ? t.common.copied : t.migrate.copy}
        </Button>
        <Button onClick={download} disabled={migration.results.length === 0}>
          <Download {...ICON} />
          {t.migrate.download}
        </Button>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line px-6 py-3">
        {source && <Select label={t.common.file} value={source.path} onChange={selectFile} options={project.files.map((file) => ({ value: file.path, label: file.path }))} mono />}
        <Select label={t.common.target} value={target} onChange={setTarget} options={TARGETS.map((entry) => ({ value: entry.id, label: entry.label }))} />
        <Segmented
          label={t.migrate.diffLabel}
          value={mode}
          onChange={setMode}
          options={[
            { value: 'split', label: t.migrate.split },
            { value: 'unified', label: t.migrate.unified },
          ]}
        />
        {result && (
          <p className="text-[13px] tabular-nums text-ink-2">
            <span className="text-safe-ink">+{result.diff.added}</span> {t.migrate.added} · <span className="text-critical-ink">−{result.diff.removed}</span> {t.migrate.removed}
          </p>
        )}
        <p role="status" className="text-[13px] text-warning-ink">
          {notice}
        </p>
      </div>

      {source && result ? (
        <div className="space-y-6 p-6">
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="max-h-[60vh] min-h-[20rem] overflow-auto rounded-md border border-line">
              <DiffView source={source} result={result} mode={mode} />
            </div>
            <div className="flex max-h-[60vh] min-h-0 flex-col">
              <Fixes result={result} />
            </div>
          </div>
          <ParitySuite file={source.path} />
        </div>
      ) : (
        <EmptyState>{project.files.length === 0 ? t.explore.emptyProject : t.migrate.noResult}</EmptyState>
      )}
    </div>
  );
}
