'use client';

import { Fragment } from 'react';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { Logo, cx } from '@/components/ui';
import { LOCALES } from '@/lib/i18n';
import type { Locale } from '@/lib/types';
import type { LandingCopy } from './copy';
import { ScrollReveal } from './MotionPrimitives';
import { scrollToAnchor } from './LandingSmoothScroll';

/**
 * Signature 3-tier dark enterprise footer: integrated CTA band, structured
 * navigation grid, and a legal bar crowned by an oversized masked watermark.
 * The band is always midnight navy, so colours are explicit rather than themed.
 */
export function CtaFooter({
  copy,
  locale,
  onLocaleChange,
}: {
  copy: LandingCopy;
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
}) {
  const footer = copy.footer;

  const linkColumns: Array<{ heading: string; links: Array<{ label: string; href: string; external?: boolean }> }> = [
    { heading: footer.product, links: footer.productLinks },
    { heading: footer.studio, links: footer.studioLinks },
    { heading: footer.resources, links: footer.resourcesLinks },
  ];

  return (
    <footer data-nav-theme="dark" className="relative overflow-hidden bg-[#0B1224] text-zinc-100">
      {/* Layered navy depth + fine hairline grid atmosphere; glows render above. */}
      <div aria-hidden="true" className="dark-depth pointer-events-none absolute inset-0" />
      <div aria-hidden="true" className="dark-grid pointer-events-none absolute inset-0" />
      {/* Atmospheric layering: top slate fade plus one restrained bottom-right glow. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-44 bg-[radial-gradient(ellipse_70%_100%_at_50%_0%,rgba(30,41,59,0.5),transparent_70%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-40 right-[-9rem] h-[30rem] w-[30rem] rounded-full bg-[rgba(37,99,235,0.16)] blur-[110px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-blue-400/25 to-transparent"
      />

      {/* Tier 1 — integrated CTA band. */}
      <div className="relative mx-auto max-w-6xl px-6 pb-14 pt-20">
        <ScrollReveal>
          <div className="flex flex-col items-start justify-between gap-10 lg:flex-row lg:items-end lg:gap-8">
            <h2 className="max-w-2xl text-balance text-[clamp(30px,4vw,52px)] font-semibold leading-[1.06] tracking-[-0.035em]">
              <span className="block text-white">{footer.ctaLine1}</span>
              <span className="block text-[#93C5FD]">{footer.ctaLine2}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/explore"
                className="inline-flex h-12 items-center gap-2 rounded-xl bg-white px-5 text-sm font-medium text-zinc-950 transition-colors hover:bg-zinc-100"
              >
                {footer.ctaPrimary}
                <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
              </Link>
              <Link
                href="/map"
                className="inline-flex h-12 items-center gap-2 rounded-xl border border-white/25 bg-white/[0.06] px-5 text-sm font-medium text-white backdrop-blur-sm transition-colors hover:bg-white/10"
              >
                {footer.ctaSecondary}
              </Link>
            </div>
          </div>
        </ScrollReveal>
      </div>

      {/* Tier 2 — structured navigation grid. */}
      <div className="relative border-t border-white/10">
        <div className="mx-auto max-w-6xl px-6 pb-12 pt-12">
          <ScrollReveal>
            <div className="grid grid-cols-2 gap-x-8 gap-y-10 lg:grid-cols-5">
              <div className="col-span-2 max-w-xs">
                <Link href="/" className="inline-flex items-center gap-2.5 rounded-md" aria-label="LogicLift home">
                  <Logo size={26} invert />
                  <span className="text-[15px] font-semibold tracking-tight text-white">LogicLift</span>
                </Link>
                <p className="mt-4 text-[13px] leading-6 text-white/60">{footer.description}</p>
                <p className="mt-3 whitespace-nowrap font-mono text-[11px] leading-5 text-white/40">{footer.note}</p>
              </div>

              {linkColumns.map((column) => (
                <div key={column.heading}>
                  <p className="font-mono text-[11px] font-medium uppercase tracking-[0.1em] text-white/45">
                    {column.heading}
                  </p>
                  <ul className="mt-4 space-y-2.5">
                    {column.links.map((link) => (
                      <li key={link.href}>
                        {link.external ? (
                          <a
                            href={link.href}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[13px] leading-5 text-white/60 transition-colors hover:text-white"
                          >
                            {link.label}
                            <ArrowUpRight size={12} strokeWidth={1.75} aria-hidden="true" />
                          </a>
                        ) : (
                          <Link
                            href={link.href}
                            onClick={(event) => {
                              if (link.href.startsWith('#') && scrollToAnchor(link.href)) event.preventDefault();
                            }}
                            className="text-[13px] leading-5 text-white/60 transition-colors hover:text-white"
                          >
                            {link.label}
                          </Link>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </ScrollReveal>
        </div>
      </div>

      {/* Tier 3 — legal bar + oversized masked brand watermark. */}
      <div className="relative">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 border-t border-white/10 px-6 pt-6 text-xs text-white/45 sm:flex-row sm:items-center sm:justify-between">
          <span>{footer.copyright}</span>
          <span>{footer.tagline}</span>
          <div className="flex items-center gap-1.5 font-mono text-[11px]">
            {LOCALES.map((code, index) => (
              <Fragment key={code}>
                {index > 0 && <span className="text-white/25">/</span>}
                <button
                  type="button"
                  onClick={() => onLocaleChange(code)}
                  className={cx(
                    'uppercase transition-colors',
                    locale === code ? 'text-white' : 'text-white/45 hover:text-white',
                  )}
                >
                  {code}
                </button>
              </Fragment>
            ))}
          </div>
        </div>
        <div
          aria-hidden="true"
          className="watermark-mask pointer-events-none select-none overflow-hidden whitespace-nowrap text-center font-bold leading-none tracking-[-0.05em] text-[rgba(147,197,253,0.18)]"
          style={{ fontSize: 'clamp(72px, 16vw, 220px)', transform: 'translateY(16%)' }}
        >
          LogicLift
        </div>
      </div>
    </footer>
  );
}
