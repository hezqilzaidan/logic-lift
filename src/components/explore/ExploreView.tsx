'use client';

import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { ArrowRight, FileCode2, FilePlus2, RotateCcw, Upload } from 'lucide-react';
import { Button, Dot, EmptyState, ICON, LinkButton, PageHeader, TIER_TONE, cx } from '@/components/ui';
import { useStudio } from '@/lib/store';
import { ACCEPTED_EXTENSIONS, MAX_FILE_BYTES, isSupportedFile } from '@/lib/store/persist';
import type { SourceFile } from '@/lib/types';
import { CodeViewer } from './CodeViewer';
import { Inspector, focusOnFinding, focusOnRule, type Focus, type InspectorTab } from './Inspector';

/** Upload, create and reset controls of the custom workspace. */
function WorkspaceTools() {
  const { t, project, saveFiles, resetCustom } = useStudio();
  const input = useRef<HTMLInputElement>(null);
  const [notes, setNotes] = useState<string[]>([]);

  const onUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    const accepted: Array<{ path: string; content: string }> = [];
    const skipped: string[] = [];
    for (const file of picked) {
      if (!isSupportedFile(file.name)) skipped.push(t.explore.unsupported(file.name));
      else if (file.size > MAX_FILE_BYTES) skipped.push(t.explore.tooLarge(file.name));
      else accepted.push({ path: file.name, content: await file.text() });
    }
    if (accepted.length > 0) saveFiles(accepted);
    setNotes(skipped);
  };

  const addFile = () => {
    const taken = new Set(project.files.map((file) => file.path));
    let name = 'untitled.php';
    for (let n = 2; taken.has(name); n += 1) name = `untitled-${n}.php`;
    saveFiles([{ path: name, content: '' }]);
  };

  return (
    <div className="space-y-2 border-t border-line p-3">
      <input ref={input} type="file" multiple accept={ACCEPTED_EXTENSIONS.join(',')} onChange={onUpload} className="hidden" />
      <Button size="sm" className="w-full" onClick={() => input.current?.click()}>
        <Upload {...ICON} />
        {t.explore.upload}
      </Button>
      <div className="flex flex-wrap gap-x-2 gap-y-1">
        <Button size="sm" variant="ghost" className="flex-1" onClick={addFile}>
          <FilePlus2 {...ICON} />
          {t.explore.paste}
        </Button>
        <Button size="sm" variant="ghost" className="flex-1" onClick={resetCustom}>
          <RotateCcw {...ICON} />
          {t.explore.resetStarter}
        </Button>
      </div>
      <p className="text-xs leading-4 text-ink-3">{t.explore.uploadHint}</p>
      <div role="status" className="space-y-1">
        {notes.map((note) => (
          <p key={note} className="text-xs leading-4 text-warning-ink">
            {note}
          </p>
        ))}
      </div>
    </div>
  );
}

function FileTree() {
  const { t, project, analysis, selectedFile, selectFile } = useStudio();
  const files = useMemo(() => [...project.files].sort((a, b) => a.path.localeCompare(b.path)), [project]);

  return (
    <nav aria-label={t.explore.filesHeading} className="flex max-h-80 min-h-0 flex-col bg-panel lg:max-h-none">
      <p className="flex items-center justify-between px-4 pb-2 pt-4 text-[11px] font-medium uppercase tracking-wide text-ink-3">
        {t.explore.filesHeading}
        <span className="tabular-nums">{files.length}</span>
      </p>
      <ul className="min-h-0 flex-1 overflow-auto px-2 pb-3">
        {files.map((file) => {
          const info = analysis.files.find((entry) => entry.path === file.path);
          const slash = file.path.lastIndexOf('/') + 1;
          const active = file.path === selectedFile;
          return (
            <li key={file.path}>
              <button
                type="button"
                aria-current={active ? 'true' : undefined}
                onClick={() => selectFile(file.path)}
                className={cx('flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] transition-colors', active ? 'bg-subtle font-medium text-ink' : 'text-ink-2 hover:bg-subtle hover:text-ink')}
              >
                <FileCode2 {...ICON} className="shrink-0 text-ink-3" />
                <span className="min-w-0 flex-1 truncate font-mono text-xs">
                  {slash > 0 && <span className="text-ink-3">{file.path.slice(0, slash)}</span>}
                  {file.path.slice(slash)}
                </span>
                {info && <Dot tone={TIER_TONE[info.riskTier]} label={t.tier[info.riskTier]} />}
              </button>
            </li>
          );
        })}
      </ul>
      {!project.builtin && <WorkspaceTools />}
    </nav>
  );
}

/** Code viewer and inspector of one file. Mounted per file, so focus and tab start fresh. */
function Workbench({ file }: { file: SourceFile }) {
  const { project, analysis } = useStudio();
  const info = analysis.files.find((entry) => entry.path === file.path);
  const findings = useMemo(() => [...(info?.findings ?? [])].sort((a, b) => a.line - b.line), [info]);
  const rules = useMemo(() => [...(info?.rules ?? [])].sort((a, b) => a.line - b.line), [info]);
  const [tab, setTab] = useState<InspectorTab>(rules.length === 0 && findings.length > 0 ? 'findings' : 'rules');
  const [focus, setFocus] = useState<Focus | null>(null);

  const onMarker = (kind: InspectorTab, line: number) => {
    setTab(kind);
    const finding = kind === 'findings' ? findings.find((entry) => entry.line === line) : undefined;
    const rule = kind === 'rules' ? rules.find((entry) => entry.line === line) : undefined;
    if (finding) setFocus(focusOnFinding(finding, 'code'));
    if (rule) setFocus(focusOnRule(rule, 'code'));
  };

  return (
    <>
      <CodeViewer file={file} info={info} findings={findings} rules={rules} focus={focus} onMarker={onMarker} editable={!project.builtin} />
      <Inspector rules={rules} findings={findings} tab={tab} onTab={setTab} focus={focus} onFocus={setFocus} />
    </>
  );
}

export function ExploreView() {
  const { t, tx, project, analysis, selectedFile } = useStudio();
  const file = project.files.find((entry) => entry.path === selectedFile);
  const { totals } = analysis;
  const meta = [
    project.builtin ? project.stack : tx(project.description),
    `${project.files.length} ${t.common.files}`,
    `${totals.loc} ${t.common.loc}`,
    `${totals.findings} ${t.common.findings}`,
    `${totals.rules} ${t.common.rules}`,
  ].join(' · ');

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t.explore.title} meta={meta}>
        <LinkButton href="/map" variant="primary">
          {t.explore.next}
          <ArrowRight {...ICON} />
        </LinkButton>
      </PageHeader>
      {/* stacked in normal flow on narrow screens: a fixed-height grid would squeeze the tree to nothing */}
      <div className="min-h-0 flex-1 overflow-auto lg:grid lg:grid-cols-[15rem_minmax(0,1fr)_24rem] lg:grid-rows-1 lg:overflow-hidden">
        <FileTree />
        {file ? (
          <Workbench key={`${project.id}:${file.path}`} file={file} />
        ) : (
          <div className="border-t border-line lg:col-span-2 lg:border-l lg:border-t-0">
            <EmptyState>{t.explore.emptyProject}</EmptyState>
          </div>
        )}
      </div>
    </div>
  );
}
