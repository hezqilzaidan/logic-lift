import type { FileAnalysis, Finding, RiskTier, Severity } from '@/lib/types';

export const SEVERITY_WEIGHT: Record<Severity, number> = { critical: 25, high: 12, medium: 5, low: 1.5 };

const TIERS: RiskTier[] = ['low', 'medium', 'high', 'critical'];
const COMPLEXITY_WEIGHT = 0.4;
const COMPLEXITY_CAP = 20;
const COUPLING_WEIGHT = 1.5;
const UNPARSED_WEIGHT = 3;
const CYCLE_PENALTY = 3;

export function tierOf(risk: number): RiskTier {
  if (risk >= 70) return 'critical';
  if (risk >= 40) return 'high';
  if (risk >= 18) return 'medium';
  return 'low';
}

export function maxTier(a: RiskTier, b: RiskTier): RiskTier {
  return TIERS.indexOf(a) >= TIERS.indexOf(b) ? a : b;
}

export function tierRank(tier: RiskTier): number {
  return TIERS.indexOf(tier);
}

/** Severity and risk tier share their names; a finding lifts its owner to the matching tier. */
export function tierOfFindings(findings: Finding[]): RiskTier {
  return findings.reduce<RiskTier>((tier, f) => maxTier(tier, f.severity), 'low');
}

const clamp = (n: number) => Math.max(0, Math.min(100, n));

export interface FileScoreInput {
  findings: Finding[];
  complexity: number;
  fanIn: number;
  fanOut: number;
  unparsed: number;
}

export interface FileScore {
  riskScore: number;
  riskTier: RiskTier;
  healthScore: number;
}

export function scoreFile(input: FileScoreInput): FileScore {
  const severity = input.findings.reduce((sum, f) => sum + SEVERITY_WEIGHT[f.severity], 0);
  const raw =
    severity +
    Math.min(COMPLEXITY_CAP, input.complexity * COMPLEXITY_WEIGHT) +
    (input.fanIn + input.fanOut) * COUPLING_WEIGHT +
    input.unparsed * UNPARSED_WEIGHT;
  const riskScore = Math.round(clamp(raw));
  const hasCritical = input.findings.some((f) => f.severity === 'critical');
  // one exploitable hole is enough: a file with a critical finding is never below "high"
  const riskTier = hasCritical ? maxTier(tierOf(riskScore), 'high') : tierOf(riskScore);
  return { riskScore, riskTier, healthScore: 100 - riskScore };
}

export interface ProjectScore {
  healthScore: number;
  riskTier: RiskTier;
}

export function scoreProject(files: FileAnalysis[], cycles: number): ProjectScore {
  const loc = files.reduce((sum, f) => sum + Math.max(1, f.loc), 0);
  if (files.length === 0 || loc === 0) return { healthScore: 100, riskTier: 'low' };
  const weighted = files.reduce((sum, f) => sum + f.healthScore * Math.max(1, f.loc), 0) / loc;
  const healthScore = Math.round(clamp(weighted - cycles * CYCLE_PENALTY));
  const hasCritical = files.some((f) => f.findings.some((x) => x.severity === 'critical'));
  const tier = tierOf(100 - healthScore);
  return { healthScore, riskTier: hasCritical ? maxTier(tier, 'high') : tier };
}
