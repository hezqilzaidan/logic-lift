import { createTwoFilesPatch, diffLines } from 'diff';
import type { DiffLine, DiffModel, DiffRow } from '@/lib/types';

function linesOf(value: string): string[] {
  const lines = value.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

const normalise = (text: string) => text.replace(/\r\n?/g, '\n');

/**
 * Line diff between the legacy source and the migrated code, in the two shapes the UI shows:
 * a unified list and side-by-side rows where a removed block is paired with the block replacing it.
 */
export function buildDiff(oldPath: string, newPath: string, before: string, after: string): DiffModel {
  const a = normalise(before);
  const b = normalise(after);
  const changes = diffLines(a, b);
  const unified: DiffLine[] = [];
  const rows: DiffRow[] = [];
  let oldLine = 1;
  let newLine = 1;
  let added = 0;
  let removed = 0;

  for (let i = 0; i < changes.length; i++) {
    const change = changes[i];
    const lines = linesOf(change.value);
    if (!change.added && !change.removed) {
      for (const text of lines) {
        unified.push({ type: 'context', text, oldLine, newLine });
        rows.push({ left: { line: oldLine, text }, right: { line: newLine, text }, type: 'context' });
        oldLine++;
        newLine++;
      }
      continue;
    }
    const outgoing = change.removed ? lines : [];
    const next = changes[i + 1];
    const incoming = change.added ? lines : next?.added ? linesOf(next.value) : [];
    if (change.removed && next?.added) i++;
    outgoing.forEach((text, k) => unified.push({ type: 'remove', text, oldLine: oldLine + k, newLine: null }));
    incoming.forEach((text, k) => unified.push({ type: 'add', text, oldLine: null, newLine: newLine + k }));
    for (let k = 0; k < Math.max(outgoing.length, incoming.length); k++) {
      const left = k < outgoing.length ? { line: oldLine + k, text: outgoing[k] } : null;
      const right = k < incoming.length ? { line: newLine + k, text: incoming[k] } : null;
      rows.push({ left, right, type: left && right ? 'change' : left ? 'remove' : 'add' });
    }
    oldLine += outgoing.length;
    newLine += incoming.length;
    removed += outgoing.length;
    added += incoming.length;
  }

  return { unified, rows, added, removed, patch: createTwoFilesPatch(oldPath, newPath, a, b, 'legacy', 'migrated') };
}
