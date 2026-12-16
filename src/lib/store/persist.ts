import { CUSTOM_PROJECT_ID, builtinProjects, emptyCustomProject } from '@/data/fixtures';
import { detectLanguage } from '@/lib/lang';
import { TARGETS } from '@/lib/migrator';
import type { Locale, Project, SourceFile, TargetStack } from '@/lib/types';

/**
 * What the studio remembers between visits, and the rules for the custom workspace. Kept free of
 * React so it can be tested on its own.
 */

/** Also read by the inline script in the root layout that applies the theme before first paint. */
export const STORAGE_KEY = 'logiclift:v1';

export type Theme = 'light' | 'dark';

export interface Persisted {
  projectId: string;
  locale: Locale;
  theme: Theme;
  target: TargetStack;
  /** Files of the custom workspace; null while it still holds the untouched sample. */
  customFiles: SourceFile[] | null;
  /** Last opened file per project. */
  selected: Record<string, string>;
  aiKey: string;
}

export const DEFAULTS: Persisted = {
  projectId: builtinProjects[0].id,
  locale: 'en',
  theme: 'light',
  target: 'nextjs-prisma',
  customFiles: null,
  selected: {},
  aiKey: '',
};

export const MAX_FILE_BYTES = 200_000;
export const ACCEPTED_EXTENSIONS = ['.php', '.js', '.py', '.ts'];

export const isSupportedFile = (name: string): boolean => ACCEPTED_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));

/** A file name as the workspace stores it: forward slashes, no leading slash, no surrounding space. */
export const normalizePath = (name: string): string => name.trim().replace(/\\/g, '/').replace(/^\/+/, '');

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function readFiles(value: unknown): SourceFile[] | null {
  if (!Array.isArray(value)) return null;
  const files: SourceFile[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.path !== 'string' || typeof entry.content !== 'string') continue;
    const path = normalizePath(entry.path);
    if (!path || files.some((file) => file.path === path)) continue;
    files.push({ path, language: detectLanguage(path, entry.content), content: entry.content });
  }
  return files;
}

/** Reads stored state, keeping only what is still valid; anything else falls back to the default. */
export function restore(raw: string | null): Persisted {
  if (!raw) return DEFAULTS;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return DEFAULTS;
  }
  if (!isRecord(data)) return DEFAULTS;

  const projectIds = [...builtinProjects.map((project) => project.id), CUSTOM_PROJECT_ID];
  const selected: Record<string, string> = {};
  if (isRecord(data.selected)) {
    for (const [projectId, path] of Object.entries(data.selected)) {
      if (typeof path === 'string') selected[projectId] = path;
    }
  }
  return {
    projectId: projectIds.find((id) => id === data.projectId) ?? DEFAULTS.projectId,
    locale: data.locale === 'id' ? 'id' : 'en',
    theme: data.theme === 'dark' ? 'dark' : 'light',
    target: TARGETS.find((target) => target.id === data.target)?.id ?? DEFAULTS.target,
    customFiles: readFiles(data.customFiles),
    selected,
    aiKey: typeof data.aiKey === 'string' ? data.aiKey : '',
  };
}

export function customProject(files: SourceFile[] | null): Project {
  const project = emptyCustomProject();
  return files ? { ...project, files } : project;
}

/** Adds files to the workspace; a file with the same name is replaced in place. */
export function upsertFiles(files: SourceFile[], incoming: Array<{ path: string; content: string }>): SourceFile[] {
  const next = [...files];
  for (const entry of incoming) {
    const path = normalizePath(entry.path);
    if (!path) continue;
    const file: SourceFile = { path, language: detectLanguage(path, entry.content), content: entry.content };
    const index = next.findIndex((existing) => existing.path === path);
    if (index >= 0) next[index] = file;
    else next.push(file);
  }
  return next;
}

/** Null when the new name is empty or already taken. */
export function renameFile(files: SourceFile[], from: string, to: string): SourceFile[] | null {
  const path = normalizePath(to);
  if (!path || (path !== from && files.some((file) => file.path === path))) return null;
  return files.map((file) => (file.path === from ? { path, language: detectLanguage(path, file.content), content: file.content } : file));
}
