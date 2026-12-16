'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CUSTOM_PROJECT_ID, builtinProjects } from '@/data/fixtures';
import { analyzeProject } from '@/lib/analyzer';
import { dictionaries, type Dict } from '@/lib/i18n';
import { migrateProject } from '@/lib/migrator';
import { buildCases, runParity, type CasePlan } from '@/lib/tester';
import type { Locale, LocalizedText, ParityReport, Project, ProjectAnalysis, ProjectMigration, SourceFile, TargetStack } from '@/lib/types';
import { DEFAULTS, STORAGE_KEY, customProject, normalizePath, renameFile, restore, upsertFiles, type Persisted, type Theme } from './persist';

export type { Theme };

/**
 * The studio's state: which project, file, target, language and theme are active, the custom
 * workspace, and everything the engines derive from them. Preferences and custom files are kept in
 * localStorage; engine results are recomputed, which takes milliseconds.
 */

export interface Studio {
  /** False until stored preferences have been read; the shell waits for it to avoid a flash of defaults. */
  ready: boolean;
  locale: Locale;
  t: Dict;
  /** Picks the active language of a text the engines produced. */
  tx: (text: LocalizedText) => string;
  theme: Theme;
  target: TargetStack;
  projects: Project[];
  project: Project;
  analysis: ProjectAnalysis;
  migration: ProjectMigration;
  plan: CasePlan;
  /** Set when the engines could not process the project; the views then show it without analysis. */
  engineError: string | null;
  selectedFile: string | null;
  /** Parity results for the active project and target, once they have been run. */
  parity: ParityReport | null;
  aiKey: string;
  tourStep: number | null;
  setLocale: (locale: Locale) => void;
  toggleTheme: () => void;
  setTarget: (target: TargetStack) => void;
  setProject: (projectId: string) => void;
  selectFile: (path: string) => void;
  setAiKey: (key: string) => void;
  saveParity: (migration: ProjectMigration, report: ParityReport) => void;
  computeParity: () => ParityReport;
  /** Adds or replaces files in the custom workspace and switches to it. */
  saveFiles: (files: Array<{ path: string; content: string }>) => void;
  /** False when the new name is empty or taken. */
  renameFile: (from: string, to: string) => boolean;
  removeFile: (path: string) => void;
  resetCustom: () => void;
  setTourStep: (step: number | null) => void;
}

const analyses = new WeakMap<Project, ProjectAnalysis>();
const plans = new WeakMap<ProjectAnalysis, CasePlan>();
const MAX_REPORTS = 12;

function analysisOf(project: Project): ProjectAnalysis {
  let analysis = analyses.get(project);
  if (!analysis) {
    analysis = analyzeProject(project);
    analyses.set(project, analysis);
  }
  return analysis;
}

function planOf(analysis: ProjectAnalysis): CasePlan {
  let plan = plans.get(analysis);
  if (!plan) {
    plan = buildCases(analysis);
    plans.set(analysis, plan);
  }
  return plan;
}

interface Derived {
  analysis: ProjectAnalysis;
  migration: ProjectMigration;
  plan: CasePlan;
  error: string | null;
}

function derive(project: Project, target: TargetStack): Derived {
  const build = (source: Project) => {
    const analysis = analysisOf(source);
    return { analysis, migration: migrateProject(analysis, target), plan: planOf(analysis) };
  };
  try {
    return { ...build(project), error: null };
  } catch (cause) {
    // pasted code can be anything: keep the studio usable and say what happened
    return { ...build({ ...project, files: [], scenarios: [] }), error: cause instanceof Error ? cause.message : String(cause) };
  }
}

function readStorage(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

const StudioContext = createContext<Studio | null>(null);

export function StudioProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Persisted>(DEFAULTS);
  const [ready, setReady] = useState(false);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [reports, setReports] = useState<Map<ProjectMigration, ParityReport>>(() => new Map());

  useEffect(() => {
    const restored = restore(readStorage());
    const requested = new URLSearchParams(window.location.search).get('project');
    const validIds = [...builtinProjects.map((item) => item.id), CUSTOM_PROJECT_ID];
    if (requested && validIds.includes(requested)) restored.projectId = requested;
    setState(restored);
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // storage full or blocked: the session still works, it just is not remembered
    }
  }, [ready, state]);

  useEffect(() => {
    if (!ready) return;
    document.documentElement.classList.toggle('dark', state.theme === 'dark');
    document.documentElement.lang = state.locale;
  }, [ready, state.theme, state.locale]);

  const custom = useMemo(() => customProject(state.customFiles), [state.customFiles]);
  const projects = useMemo(() => [...builtinProjects, custom], [custom]);
  const project = projects.find((candidate) => candidate.id === state.projectId) ?? projects[0];
  const derived = useMemo(() => derive(project, state.target), [project, state.target]);

  const stored = state.selected[project.id];
  const selectedFile = project.files.some((file) => file.path === stored) ? stored : (project.files[0]?.path ?? null);
  const parity = reports.get(derived.migration) ?? null;

  const patch = useCallback((change: Partial<Persisted>) => setState((prev) => ({ ...prev, ...change })), []);
  const setLocale = useCallback((locale: Locale) => patch({ locale }), [patch]);
  const setTarget = useCallback((target: TargetStack) => patch({ target }), [patch]);
  const setProject = useCallback((projectId: string) => patch({ projectId }), [patch]);
  const setAiKey = useCallback((aiKey: string) => patch({ aiKey }), [patch]);
  const resetCustom = useCallback(() => patch({ customFiles: null }), [patch]);
  const toggleTheme = useCallback(() => setState((prev) => ({ ...prev, theme: prev.theme === 'dark' ? 'light' : 'dark' })), []);
  const selectFile = useCallback((path: string) => setState((prev) => ({ ...prev, selected: { ...prev.selected, [prev.projectId]: path } })), []);

  const saveFiles = useCallback((incoming: Array<{ path: string; content: string }>) => {
    setState((prev) => {
      const last = normalizePath(incoming[incoming.length - 1]?.path ?? '');
      return {
        ...prev,
        projectId: CUSTOM_PROJECT_ID,
        customFiles: upsertFiles(prev.customFiles ?? customProject(null).files, incoming),
        selected: last ? { ...prev.selected, [CUSTOM_PROJECT_ID]: last } : prev.selected,
      };
    });
  }, []);

  const rename = useCallback(
    (from: string, to: string): boolean => {
      const files = renameFile(custom.files, from, to);
      if (!files) return false;
      setState((prev) => ({ ...prev, customFiles: files, selected: { ...prev.selected, [CUSTOM_PROJECT_ID]: normalizePath(to) } }));
      return true;
    },
    [custom],
  );

  const removeFile = useCallback((path: string) => {
    setState((prev) => ({ ...prev, customFiles: (prev.customFiles ?? customProject(null).files).filter((file: SourceFile) => file.path !== path) }));
  }, []);

  const saveParity = useCallback((migration: ProjectMigration, report: ParityReport) => {
    setReports((prev) => {
      const next = new Map(prev);
      next.delete(migration);
      next.set(migration, report);
      while (next.size > MAX_REPORTS) {
        const oldest = next.keys().next();
        if (oldest.done) break;
        next.delete(oldest.value);
      }
      return next;
    });
  }, []);

  const computeParity = useCallback((): ParityReport => {
    const report = runParity(derived.analysis, derived.migration, derived.plan);
    saveParity(derived.migration, report);
    return report;
  }, [derived, saveParity]);

  const studio = useMemo<Studio>(
    () => ({
      ready,
      locale: state.locale,
      t: dictionaries[state.locale],
      tx: (text) => text[state.locale],
      theme: state.theme,
      target: state.target,
      projects,
      project,
      analysis: derived.analysis,
      migration: derived.migration,
      plan: derived.plan,
      engineError: derived.error,
      selectedFile,
      parity,
      aiKey: state.aiKey,
      tourStep,
      setLocale,
      toggleTheme,
      setTarget,
      setProject,
      selectFile,
      setAiKey,
      saveParity,
      computeParity,
      saveFiles,
      renameFile: rename,
      removeFile,
      resetCustom,
      setTourStep,
    }),
    [
      ready,
      state.locale,
      state.theme,
      state.target,
      state.aiKey,
      projects,
      project,
      derived,
      selectedFile,
      parity,
      tourStep,
      setLocale,
      toggleTheme,
      setTarget,
      setProject,
      selectFile,
      setAiKey,
      saveParity,
      computeParity,
      saveFiles,
      rename,
      removeFile,
      resetCustom,
    ],
  );

  return <StudioContext.Provider value={studio}>{children}</StudioContext.Provider>;
}

export function useStudio(): Studio {
  const studio = useContext(StudioContext);
  if (!studio) throw new Error('useStudio must be used inside StudioProvider');
  return studio;
}
