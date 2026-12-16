'use client';

import { Check } from 'lucide-react';
import type { LandingCopy } from './copy';
import { ScrollReveal, StaggerGroup, StaggerItem } from './MotionPrimitives';
import { SectionEyebrow } from './SectionEyebrow';
import { container } from './shared';

type DiagramCopy = LandingCopy['workflow']['diagram'];

function StepDiagram({ index, d }: { index: number; d: DiagramCopy }) {
  if (index === 0) {
    return (
      <div className="space-y-1.5 rounded-lg border border-line bg-band p-3 font-mono text-[11px] leading-5">
        <div className="flex items-center justify-between text-ink-3">
          <span>discount_rules.php</span>
          <span>L191</span>
        </div>
        <div className="flex items-center gap-2 rounded border border-line bg-canvas px-2 py-1.5">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words text-ink-2">{'if (tier == \'gold\' && subtotal > 500)'}</span>
          <span className="shrink-0 rounded bg-warning-soft px-1 text-[9px] font-medium text-warning-ink">{d.ruleBadge}</span>
        </div>
        <div className="flex items-center gap-2 rounded border border-line bg-critical-soft px-2 py-1.5">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-critical" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-critical-ink">{'db_query("... $card_no")'}</span>
          <span className="shrink-0 rounded bg-canvas/70 px-1 text-[9px] font-medium text-critical-ink">{d.sqliBadge}</span>
        </div>
      </div>
    );
  }

  if (index === 1) {
    return (
      <div className="rounded-lg border border-line bg-band p-3 font-mono text-[11px] leading-5">
        <div className="flex items-center justify-between gap-2 text-ink-3">
          <span>dependency-graph</span>
          <span className="inline-flex items-center gap-1.5 text-critical-ink">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-critical" aria-hidden="true" />
            {d.highRisk}
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-1.5">
          <span className="rounded-md border border-line bg-canvas px-2 py-1 text-ink">checkout.php</span>
          <span className="h-px min-w-2 flex-1 bg-line-strong" aria-hidden="true" />
          <span className="rounded-md border border-line bg-canvas px-2 py-1 text-ink-2">find_member()</span>
          <span className="h-px min-w-2 flex-1 bg-critical" aria-hidden="true" />
          <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-critical-soft px-2 py-1 text-critical-ink">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-critical" aria-hidden="true" />
            members
          </span>
        </div>
        <div className="truncate pt-1.5 text-[10px] text-ink-3">db.php ↔ $conn · {d.sharedState}</div>
      </div>
    );
  }

  if (index === 2) {
    return (
      <div className="space-y-1.5 rounded-lg border border-line bg-band p-3 font-mono text-[11px] leading-5">
        <div className="flex items-center justify-between text-ink-3">
          <span>index.php → auth.ts</span>
          <span>L17–19</span>
        </div>
        <div className="truncate rounded border border-line bg-critical-soft px-2 py-1.5 text-critical-ink">
          <span aria-hidden="true">- </span>
          {"md5($_POST['password']);"}
        </div>
        <div className="truncate rounded border border-line bg-safe-soft px-2 py-1.5 text-safe-ink">
          <span aria-hidden="true">+ </span>
          {'await hashPassword(input.password);'}
        </div>
        <div className="flex items-center gap-1.5 pt-0.5 text-safe-ink">
          <Check size={12} strokeWidth={1.75} aria-hidden="true" />
          <span>12/12 {d.casesMatch}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1.5 rounded-lg border border-line bg-band p-3 font-mono text-[11px] leading-5">
      <div className="flex items-center justify-between text-ink-3">
        <span>{d.blueprint}</span>
        <span>3 phases</span>
      </div>
      <div className="flex items-center justify-between gap-2 rounded border border-line bg-canvas px-2 py-1.5">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-ink-2">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-safe" aria-hidden="true" />
          <span className="truncate">{d.phaseOne}</span>
        </span>
        <span className="shrink-0 text-ink-3">3</span>
      </div>
      <div className="flex items-center justify-between gap-2 rounded border border-line bg-canvas px-2 py-1.5">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-ink-2">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
          <span className="truncate">{d.phaseTwo}</span>
        </span>
        <span className="shrink-0 text-ink-3">2</span>
      </div>
      <div className="flex items-center justify-between gap-2 rounded border border-line bg-canvas px-2 py-1.5">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-ink-2">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-critical" aria-hidden="true" />
          <span className="truncate">{d.phaseThree}</span>
        </span>
        <span className="shrink-0 text-ink-3">1</span>
      </div>
    </div>
  );
}

export function WorkflowSection({ copy }: { copy: LandingCopy }) {
  return (
    <section id="workflow" data-nav-theme="light" className="band-dots scroll-mt-20 border-b border-line bg-canvas py-14 lg:py-20">
      <div className={container}>
        <ScrollReveal>
          <div className="max-w-2xl">
            <SectionEyebrow number="02">{copy.sections.workflow}</SectionEyebrow>
            <h2 className="mt-4 text-balance text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-4xl">
              {copy.workflow.title}
            </h2>
            <p className="mt-4 text-base leading-7 text-ink-2">{copy.workflow.subtitle}</p>
          </div>
        </ScrollReveal>

        <StaggerGroup className="mt-10 grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2">
          {copy.workflow.steps.map((step, index) => (
            <StaggerItem key={step.number} className="bg-canvas">
              <article className="flex h-full min-w-0 flex-col p-6 transition-colors hover:bg-subtle/50 lg:p-7">
                <div>
                  <span className="inline-flex h-7 items-center rounded-md border border-line bg-band px-2 font-mono text-[11px] font-medium text-ink-2">
                    {step.number}
                  </span>
                </div>
                <h3 className="mt-4 text-lg font-semibold tracking-tight text-ink">{step.title}</h3>
                <p className="mt-2 text-sm leading-6 text-ink-2">{step.body}</p>
                <div className="mt-auto pt-5">
                  <StepDiagram index={index} d={copy.workflow.diagram} />
                </div>
              </article>
            </StaggerItem>
          ))}
        </StaggerGroup>
      </div>
    </section>
  );
}
