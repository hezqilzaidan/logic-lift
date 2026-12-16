import { contextOf } from '@/lib/analyzer';
import type { MigrationResult, ProjectAnalysis, ProjectMigration, TargetStack } from '@/lib/types';
import { bridgePass, platformPass } from './bridge';
import { buildDiff } from './diff';
import { emitPython } from './emit-py';
import { emitTypeScript } from './emit-ts';
import { FixLog, targetInfo } from './fixes';
import { inferTypes } from './infer';
import { runLocalPasses, type PassEnv, type Unit } from './passes';
import { buildPlan, type EmittedFile } from './plan';
import { asyncPass, awaitPass, declarationPass, statePass } from './restructure';
import { buildSupport } from './support';
import { cloneBody } from './util';

export { buildDiff } from './diff';
export { buildZip, bundleFiles, bundleName } from './bundle';
export { FIX_CATALOG, TARGETS, targetInfo } from './fixes';
export { inferSchema } from './support';
export { pyRuntime } from './support-py';
export { tsRuntime } from './support-ts';

const cache = new WeakMap<ProjectAnalysis, Map<TargetStack, ProjectMigration>>();

function migrate(analysis: ProjectAnalysis, targetId: TargetStack): ProjectMigration {
  const target = targetInfo(targetId);
  const ctx = contextOf(analysis);
  const units: Unit[] = ctx.parsed.map((p) => ({ path: p.path, dialect: p.dialect, body: cloneBody(p.body), log: new FixLog(p.path) }));
  const env: PassEnv = { ctx, units, target };

  // security and modernization rewrites, then structure, then the semantics both sides must share
  runLocalPasses(env);
  statePass(env);
  declarationPass(env);
  asyncPass(env);
  const asyncFns = awaitPass(env);
  bridgePass(env, inferTypes(units));
  platformPass(env);
  const plan = buildPlan(env, inferTypes(units), asyncFns);

  if (plan.python) {
    for (const cycle of analysis.graph.cycles) {
      for (const path of cycle) {
        const others = cycle.filter((p) => p !== path).join(', ');
        units.find((u) => u.path === path)?.log.unresolved('manual', 1, `This file and ${others} import each other. Python cannot load circular imports reliably: move what they share into one module.`);
      }
    }
  }

  const emitted = new Map<string, EmittedFile>();
  for (const unit of units) emitted.set(unit.path, plan.python ? emitPython(plan, unit) : emitTypeScript(plan, unit));

  const results: MigrationResult[] = units.map((unit) => {
    const outputPath = plan.modules.get(unit.path)?.outputPath ?? unit.path;
    const code = emitted.get(unit.path)?.code ?? '';
    const source = analysis.project.files.find((f) => f.path === unit.path)?.content ?? '';
    return {
      file: unit.path,
      target: target.id,
      outputPath,
      code,
      fixes: unit.log.fixes(),
      unresolved: unit.log.openItems(),
      diff: buildDiff(unit.path, outputPath, source, code),
      unit: { path: unit.path, dialect: unit.dialect, body: unit.body },
    };
  });

  return { projectId: analysis.project.id, target, results, support: buildSupport(analysis, plan, emitted, results) };
}

/**
 * Rewrites every file of an analysed project for the chosen target stack. The result is cached per
 * analysis, so asking again for the same target is free.
 */
export function migrateProject(analysis: ProjectAnalysis, targetId: TargetStack): ProjectMigration {
  let byTarget = cache.get(analysis);
  if (!byTarget) {
    byTarget = new Map();
    cache.set(analysis, byTarget);
  }
  let migration = byTarget.get(targetId);
  if (!migration) {
    migration = migrate(analysis, targetId);
    byTarget.set(targetId, migration);
  }
  return migration;
}
