'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Plus } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { cx } from '@/components/ui';
import type { LandingCopy } from './copy';
import { ScrollReveal } from './MotionPrimitives';
import { SectionEyebrow } from './SectionEyebrow';
import { GITHUB_URL, container } from './shared';

/**
 * `06 — FAQ`: sticky editorial left column (headline, GitHub link, compact
 * Studio action card) beside a hairline-separated accordion of 7 questions.
 * The first item starts expanded; opening one closes the previous (and the
 * open one can be collapsed again). Content stays permanently mounted.
 */
export function FaqSection({ copy }: { copy: LandingCopy }) {
  const [openIndex, setOpenIndex] = useState<number>(0);
  const reduced = useReducedMotion();

  return (
    <section id="faq" data-nav-theme="light" className="scroll-mt-24 border-t border-line bg-canvas py-20 lg:py-28">
      <div className={container}>
        <ScrollReveal delay={0.05}>
          <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-[0.82fr_1.18fr] lg:gap-16">
            {/* left: sticky editorial column */}
            <div className="lg:sticky lg:top-28">
              <SectionEyebrow number="06">{copy.sections.faq}</SectionEyebrow>
              <h2 className="mt-4 text-[clamp(2.25rem,4vw,3.25rem)] font-semibold leading-[1.06] tracking-[-0.035em] text-ink">
                <span className="block">{copy.faq.title}</span>
                <span className="block text-[#2563EB] dark:text-[#60A5FA]">{copy.faq.titleAccent}</span>
              </h2>
              <a
                href={GITHUB_URL}
                target="_blank"
                rel="noreferrer"
                className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
              >
                {copy.faq.github}
                <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </a>

              {/* compact studio action card */}
              <div className="mt-8 max-w-sm rounded-2xl border border-zinc-200/90 bg-gradient-to-br from-white via-zinc-50/80 to-blue-50/70 p-5 dark:border-white/10 dark:from-white/[0.03] dark:via-white/[0.02] dark:to-blue-500/[0.08]">
                <div className="flex items-center gap-3.5">
                  <div className="flex shrink-0" aria-hidden="true">
                    {['PHP', 'JS', 'PY'].map((chip) => (
                      <span
                        key={chip}
                        className="-ml-2 flex h-8 w-8 items-center justify-center rounded-full bg-zinc-900 font-mono text-[10px] text-white ring-2 ring-white first:ml-0 dark:bg-zinc-800 dark:ring-[#09090B]"
                      >
                        {chip}
                      </span>
                    ))}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink">{copy.faq.cardTitle}</p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#2563EB] dark:bg-[#60A5FA]" aria-hidden="true" />
                      <span className="truncate">{copy.faq.cardStatus}</span>
                    </p>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <Link
                    href="/explore"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-zinc-950 px-4 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    {copy.faq.launch}
                    <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
                  </Link>
                  <Link
                    href="/map"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 text-xs font-medium text-zinc-900 transition-colors hover:bg-zinc-50 dark:border-white/15 dark:bg-white/[0.04] dark:text-zinc-100 dark:hover:bg-white/[0.08]"
                  >
                    {copy.faq.map}
                  </Link>
                </div>
              </div>
            </div>

            {/* right: hairline accordion */}
            <div>
              {copy.faq.items.map((item, index) => {
                const open = openIndex === index;
                const triggerId = `faq-trigger-${index}`;
                const panelId = `faq-panel-${index}`;
                return (
                  <div key={item.q} className="border-b border-zinc-200 dark:border-white/10">
                    <button
                      type="button"
                      id={triggerId}
                      aria-expanded={open}
                      aria-controls={panelId}
                      onClick={() => setOpenIndex(open ? -1 : index)}
                      className="group flex w-full items-center justify-between gap-4 py-5 text-left"
                    >
                      <span className="text-[15.5px] font-semibold text-zinc-950 transition-colors group-hover:text-[#2563EB] dark:text-zinc-100 dark:group-hover:text-[#60A5FA] sm:text-base">
                        {item.q}
                      </span>
                      <span
                        aria-hidden="true"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-zinc-200 text-zinc-500 transition-colors group-hover:border-zinc-300 dark:border-white/15 dark:text-zinc-400 dark:group-hover:border-white/30"
                      >
                        <Plus
                          size={14}
                          strokeWidth={2}
                          className={cx(
                            'transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
                            open && 'rotate-45',
                          )}
                        />
                      </span>
                    </button>
                    <AnimatePresence initial={false}>
                      {open && (
                        <motion.div
                          id={panelId}
                          role="region"
                          aria-labelledby={triggerId}
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: reduced ? 0 : 0.28, ease: [0.22, 1, 0.36, 1] }}
                          className="overflow-hidden"
                        >
                          <p className="pb-5 pr-10 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                            {item.a}
                          </p>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
