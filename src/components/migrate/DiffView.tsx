'use client';

import { useMemo } from 'react';
import { Tokens, cx } from '@/components/ui';
import { highlight, languageOfPath, type Token } from '@/lib/highlight';
import { useStudio } from '@/lib/store';
import type { DiffLine, DiffRow, MigrationResult, SourceFile } from '@/lib/types';

export type DiffMode = 'split' | 'unified';

const NUMBER = 'w-12 select-none px-2 text-right align-top tabular-nums text-ink-3';
// long lines wrap at spaces first and split a word only when it cannot fit on a line of its own
const CODE = 'relative whitespace-pre-wrap [overflow-wrap:anywhere] py-0 pl-6 pr-3 align-top';
const HEAD = 'sticky top-0 z-[1] border-b border-line bg-panel px-3 py-2 text-left font-sans text-xs font-medium text-ink-2';

const TINT = { add: 'bg-safe-soft', remove: 'bg-critical-soft' } as const;
const SIGN = { add: '+', remove: '−' } as const;

/** One side of a line: its sign in the margin, then the highlighted code. */
function Code({ sign, tokens, text }: { sign?: 'add' | 'remove'; tokens: Token[] | undefined; text: string }) {
  return (
    <>
      {sign && <span className="absolute left-2 select-none text-ink-3">{SIGN[sign]}</span>}
      {tokens ? <Tokens tokens={tokens} /> : text}
      {text === '' && ' '}
    </>
  );
}

/** The legacy file against its migrated version, side by side or as one unified list. */
export function DiffView({ source, result, mode }: { source: SourceFile; result: MigrationResult; mode: DiffMode }) {
  const { t, migration } = useStudio();
  // the diff numbers its lines after normalising line endings, so the highlighter must see the same text
  const legacy = useMemo(() => highlight(source.content.replace(/\r\n?/g, '\n'), languageOfPath(source.path)), [source]);
  const modern = useMemo(() => highlight(result.code.replace(/\r\n?/g, '\n'), migration.target.language), [result, migration]);

  if (mode === 'unified') {
    return (
      <table className="code w-full table-fixed border-collapse">
        <colgroup>
          <col className="w-12" />
          <col className="w-12" />
          <col />
        </colgroup>
        <thead>
          <tr>
            <th colSpan={3} className={HEAD}>
              <span className="font-mono">{source.path}</span>
              <span className="mx-2 text-ink-3">→</span>
              <span className="font-mono">{result.outputPath}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {result.diff.unified.map((line: DiffLine, index) => {
            const sign = line.type === 'context' ? undefined : line.type;
            const tokens = line.oldLine !== null && line.type !== 'add' ? legacy[line.oldLine - 1] : line.newLine !== null ? modern[line.newLine - 1] : undefined;
            return (
              <tr key={index} className={sign && TINT[sign]}>
                <td className={NUMBER}>{line.oldLine ?? ''}</td>
                <td className={NUMBER}>{line.newLine ?? ''}</td>
                <td className={CODE}>
                  <Code sign={sign} tokens={tokens} text={line.text} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  }

  return (
    <table className="code w-full table-fixed border-collapse">
      <colgroup>
        <col className="w-12" />
        <col />
        <col className="w-12" />
        <col />
      </colgroup>
      <thead>
        <tr>
          <th colSpan={2} className={HEAD}>
            {t.migrate.legacy} <span className="ml-2 font-mono font-normal">{source.path}</span>
          </th>
          <th colSpan={2} className={cx(HEAD, 'border-l')}>
            {t.migrate.modern} <span className="ml-2 font-mono font-normal">{result.outputPath}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {result.diff.rows.map((row: DiffRow, index) => {
          const changed = row.type !== 'context';
          return (
            <tr key={index}>
              <td className={cx(NUMBER, changed && (row.left ? TINT.remove : 'bg-panel'))}>{row.left?.line ?? ''}</td>
              <td className={cx(CODE, changed && (row.left ? TINT.remove : 'bg-panel'))}>
                {row.left && <Code sign={changed ? 'remove' : undefined} tokens={legacy[row.left.line - 1]} text={row.left.text} />}
              </td>
              <td className={cx(NUMBER, 'border-l border-line', changed && (row.right ? TINT.add : 'bg-panel'))}>{row.right?.line ?? ''}</td>
              <td className={cx(CODE, changed && (row.right ? TINT.add : 'bg-panel'))}>
                {row.right && <Code sign={changed ? 'add' : undefined} tokens={modern[row.right.line - 1]} text={row.right.text} />}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
