import JSZip from 'jszip';
import type { GeneratedFile, ProjectMigration } from '@/lib/types';

/** Every file of the migrated project: the migrated modules followed by their scaffolding. */
export function bundleFiles(migration: ProjectMigration): GeneratedFile[] {
  const files = new Map<string, string>();
  for (const result of migration.results) files.set(result.outputPath, result.code);
  for (const file of migration.support) if (!files.has(file.path)) files.set(file.path, file.content);
  return [...files].map(([path, content]) => ({ path, content }));
}

export function bundleName(migration: ProjectMigration): string {
  return `${migration.projectId}-${migration.target.id}.zip`;
}

/** Zips the migrated project. Runs entirely in memory, in the browser as well as in Node. */
export async function buildZip(migration: ProjectMigration): Promise<Uint8Array> {
  const zip = new JSZip();
  // a fixed timestamp keeps the archive identical for identical input
  const date = new Date(Date.UTC(2020, 0, 1));
  for (const file of bundleFiles(migration)) zip.file(file.path, file.content, { date });
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
