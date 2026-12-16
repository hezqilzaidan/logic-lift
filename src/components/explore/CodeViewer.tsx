'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Trash2, TriangleAlert } from 'lucide-react';
import { Badge, Button, ICON, SEVERITY_TONE, TIER_TONE, Tokens, cx, type Tone } from '@/components/ui';
import { highlight } from '@/lib/highlight';
import { useStudio } from '@/lib/store';
import { MAX_FILE_BYTES, isSupportedFile, normalizePath } from '@/lib/store/persist';
import type { BusinessRule, FileAnalysis, Finding, Severity, SourceFile } from '@/lib/types';
import type { Focus, InspectorTab } from './Inspector';

const LANGUAGE_LABEL: Record<SourceFile['language'], string> = { php: 'PHP', javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python' };

const FOCUS_BG: Record<Tone, string> = {
  critical: 'bg-critical-soft',
  warning: 'bg-warning-soft',
  safe: 'bg-subtle',
  neutral: 'bg-subtle',
};

const MARKER: Record<Tone, string> = {
  critical: 'bg-critical',
  warning: 'bg-warning',
  safe: 'bg-ink-3',
  neutral: 'bg-ink-3',
};

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low'];

function byLine<T extends { line: number }>(items: T[]): Map<number, T[]> {
  const map = new Map<number, T[]>();
  for (const item of items) map.set(item.line, [...(map.get(item.line) ?? []), item]);
  return map;
}

/** Name and content of a custom-workspace file, edited in place. */
function FileEditor({ file, onDone }: { file: SourceFile; onDone: () => void }) {
  const { t, saveFiles, renameFile, removeFile } = useStudio();
  const [name, setName] = useState(file.path);
  const [content, setContent] = useState(file.content);
  const [error, setError] = useState('');

  const save = () => {
    const path = normalizePath(name);
    if (!isSupportedFile(path)) {
      setError(t.explore.badName);
    } else if (new Blob([content]).size > MAX_FILE_BYTES) {
      setError(t.explore.tooLarge(path));
    } else if (path !== file.path && !renameFile(file.path, path)) {
      setError(t.explore.nameTaken(path));
    } else {
      saveFiles([{ path, content }]);
      onDone();
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <input
          aria-label={t.explore.rename}
          value={name}
          spellCheck={false}
          onChange={(event) => setName(event.target.value)}
          className="h-8 min-w-0 flex-1 rounded-md border border-line bg-canvas px-2.5 font-mono text-[13px]"
        />
        <Button size="sm" onClick={save}>
          {t.explore.doneEditing}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          {t.explore.cancel}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => removeFile(file.path)} className="text-critical-ink hover:text-critical-ink">
          <Trash2 {...ICON} />
          {t.explore.remove}
        </Button>
      </div>
      {error && (
        <p role="alert" className="border-b border-line bg-critical-soft px-4 py-2 text-[13px] text-critical-ink">
          {error}
        </p>
      )}
      <textarea
        aria-label={t.explore.editorLabel}
        value={content}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onChange={(event) => setContent(event.target.value)}
        className="code min-h-0 flex-1 resize-none bg-canvas p-4 text-ink outline-none"
      />
    </div>
  );
}

export function CodeViewer({
  file,
  info,
  findings,
  rules,
  focus,
  onMarker,
  editable,
}: {
  file: SourceFile;
  info: FileAnalysis | undefined;
  findings: Finding[];
  rules: BusinessRule[];
  focus: Focus | null;
  onMarker: (tab: InspectorTab, line: number) => void;
  editable: boolean;
}) {
  const { t } = useStudio();
  const [editing, setEditing] = useState(editable && file.content === '');
  const scroller = useRef<HTMLDivElement>(null);

  const lines = useMemo(() => {
    const all = highlight(file.content, file.language);
    return all.length > 1 && all[all.length - 1].length === 0 ? all.slice(0, -1) : all;
  }, [file]);
  const findingsAt = useMemo(() => byLine(findings), [findings]);
  const rulesAt = useMemo(() => byLine(rules), [rules]);

  // a card in the inspector was clicked: bring its lines into view
  useEffect(() => {
    if (focus?.origin !== 'inspector') return;
    scroller.current?.querySelector(`[data-line="${focus.from}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [focus]);

  return (
    <section className="flex h-[70vh] min-h-0 flex-col border-t border-line lg:h-auto lg:border-l lg:border-t-0">
      {editing ? (
        <FileEditor file={file} onDone={() => setEditing(false)} />
      ) : (
        <>
          <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
            <h2 className="min-w-0 flex-1 truncate font-mono text-[13px] font-medium">{file.path}</h2>
            <span className="shrink-0 text-xs text-ink-3">
              {LANGUAGE_LABEL[file.language]} · {info?.loc ?? lines.length} {t.common.loc}
            </span>
            {info && <Badge tone={TIER_TONE[info.riskTier]}>{t.tier[info.riskTier]}</Badge>}
            {editable && (
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                <Pencil {...ICON} />
                {t.explore.edit}
              </Button>
            )}
          </div>
          {info && info.unparsed > 0 && (
            <p className="flex items-start gap-2 border-b border-line bg-warning-soft px-4 py-2 text-[13px] leading-5 text-warning-ink">
              <TriangleAlert {...ICON} className="mt-0.5 shrink-0" />
              {t.explore.unparsed(info.unparsed)}
            </p>
          )}
          <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
            <div className="code min-w-max py-3">
              {lines.map((tokens, index) => {
                const line = index + 1;
                const here = findingsAt.get(line);
                const worst = here && SEVERITY_ORDER.find((severity) => here.some((finding) => finding.severity === severity));
                const focused = focus !== null && line >= focus.from && line <= focus.to;
                return (
                  <div key={line} data-line={line} className={cx('flex', focused && FOCUS_BG[focus.tone])}>
                    <span className="flex w-9 shrink-0 items-center justify-end gap-0.5">
                      {rulesAt.has(line) && (
                        <button type="button" title={t.explore.ruleMarkerHint} aria-label={`${t.common.line} ${line}: ${t.explore.ruleMarkerHint}`} onClick={() => onMarker('rules', line)} className="flex h-4 w-4 items-center justify-center rounded-sm hover:bg-line">
                          <span className="h-[7px] w-[7px] rotate-45 border border-ink-2" />
                        </button>
                      )}
                      {here && worst && (
                        <button type="button" title={t.explore.markerHint(here.length)} aria-label={`${t.common.line} ${line}: ${t.explore.markerHint(here.length)}`} onClick={() => onMarker('findings', line)} className="flex h-4 w-4 items-center justify-center rounded-sm hover:bg-line">
                          <span className={cx('h-2 w-2 rounded-full', MARKER[SEVERITY_TONE[worst]])} />
                        </button>
                      )}
                    </span>
                    <span className="w-11 shrink-0 select-none pr-4 text-right tabular-nums text-ink-3">{line}</span>
                    <span className="whitespace-pre pr-8">
                      <Tokens tokens={tokens} />
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
