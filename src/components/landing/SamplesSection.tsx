'use client';

import Link from 'next/link';
import { ArrowRight, FileSearch, Layers, ShieldCheck } from 'lucide-react';
import { cx } from '@/components/ui';
import type { LandingCopy } from './copy';
import { ScrollReveal, StaggerGroup, StaggerItem } from './MotionPrimitives';
import { CountUpNumber } from './CountUpNumber';
import { SAMPLE_IDS, container } from './shared';
import { SectionEyebrow } from './SectionEyebrow';

const TRUST_ICONS = [FileSearch, ShieldCheck, Layers];

export function SamplesSection({
  copy,
  onOpenSample,
}: {
  copy: LandingCopy;
  onOpenSample: (projectId: string) => void;
}) {
  return (
    <section id="samples" data-nav-theme="light" className="band-dots scroll-mt-20 border-b border-line bg-canvas py-14 lg:py-20">
      <div className={container}>
        <ScrollReveal>
          <div className="max-w-2xl">
            <SectionEyebrow number="04">{copy.sections.samples}</SectionEyebrow>
            <h2 className="mt-4 text-balance text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-4xl">
              {copy.samples.title}
            </h2>
            <p className="mt-4 text-base leading-7 text-ink-2">{copy.samples.subtitle}</p>
          </div>
        </ScrollReveal>

        <StaggerGroup className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3">
          {copy.samples.cards.map((card, cardIndex) => {
            const projectId = SAMPLE_IDS[cardIndex] ?? card.id;
            return (
              <StaggerItem key={card.id}>
                <article className="group flex h-full min-w-0 flex-col rounded-xl border border-line bg-canvas p-6 transition-colors hover:border-[#D4D4D8] dark:hover:border-line-strong">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-3">
                      {card.stack}
                    </span>
                    <span className="shrink-0 rounded border border-line bg-band px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
                      {copy.samples.filesLabel(card.files)}
                    </span>
                  </div>
                  <h3 className="mt-4 text-base font-semibold tracking-tight text-ink">{card.title}</h3>
                  <ul className="mt-4 space-y-2">
                    {card.risks.map((risk, riskIndex) => (
                      <li key={risk} className="flex items-start gap-2 text-[13px] leading-5 text-ink-2">
                        <span
                          className={cx(
                            'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full',
                            riskIndex === 0 ? 'bg-critical' : 'bg-warning',
                          )}
                          aria-hidden="true"
                        />
                        {risk}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-auto pt-6">
                    <Link
                      href={`/explore?project=${projectId}`}
                      onClick={() => onOpenSample(projectId)}
                      className="inline-flex w-full items-center justify-between gap-2 border-t border-line pt-4 text-[13px] font-medium text-ink transition-colors hover:text-ink-2"
                    >
                      {copy.samples.open}
                      <ArrowRight
                        size={14}
                        strokeWidth={1.75}
                        aria-hidden="true"
                        className="transition-transform group-hover:translate-x-0.5"
                      />
                    </Link>
                  </div>
                </article>
              </StaggerItem>
            );
          })}
        </StaggerGroup>

        <ScrollReveal>
          <div id="guarantees" className="mt-16 scroll-mt-24 border-t border-line pt-14">
            <SectionEyebrow number="05">{copy.sections.guarantees}</SectionEyebrow>
            <h2 className="mt-4 max-w-2xl text-balance text-2xl font-semibold tracking-[-0.02em] text-ink sm:text-3xl">
              {copy.samples.trustTitle}
            </h2>
            <StaggerGroup className="mt-8 grid grid-cols-1 overflow-hidden rounded-xl border border-line sm:grid-cols-3">
              {copy.samples.metrics.map((metric, index) => (
                <StaggerItem
                  key={metric.value}
                  className={cx(index > 0 && 'border-t border-line sm:border-l sm:border-t-0')}
                >
                  <div
                    data-nav-theme={index === 1 ? 'dark' : undefined}
                    className={cx(
                      'flex h-full min-w-0 flex-col gap-2 px-6 py-5',
                      index === 1 ? 'metric-dots bg-[#2563EB] text-white' : 'bg-canvas',
                    )}
                  >
                    <span className="font-mono text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">
                      <CountUpNumber value={metric.value} from={index === 1 ? 1 : 0} />
                    </span>
                    <span className={cx('text-xs leading-5', index === 1 ? 'text-white/80' : 'text-ink-2')}>{metric.label}</span>
                  </div>
                </StaggerItem>
              ))}
            </StaggerGroup>
            <StaggerGroup className="mt-10 grid grid-cols-1 border-y border-line md:grid-cols-3 md:divide-x md:divide-line">
              {copy.samples.trust.map((item, index) => {
                const Icon = TRUST_ICONS[index] ?? ShieldCheck;
                return (
                  <StaggerItem
                    key={item.title}
                    className={cx(
                      'min-w-0 py-7',
                      index > 0 && 'border-t border-line md:border-t-0',
                      'md:px-7',
                      index === 0 && 'md:pl-0',
                      index === copy.samples.trust.length - 1 && 'md:pr-0',
                    )}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-band text-ink">
                        <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                      </span>
                      <h3 className="text-sm font-semibold tracking-tight text-ink">{item.title}</h3>
                    </div>
                    <p className="mt-3 text-[13px] leading-6 text-ink-2">{item.body}</p>
                  </StaggerItem>
                );
              })}
            </StaggerGroup>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
