'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { LandingCopy } from './copy';
import { ScrollParallax } from './MotionPrimitives';
import { scrollToAnchor } from './LandingSmoothScroll';
import { TerminalReplay } from './TerminalReplay';

export function HeroSection({ copy }: { copy: LandingCopy }) {
  return (
    <section data-nav-theme="light" className="relative overflow-hidden border-b border-line bg-canvas">
      {/* architectural background: 40px hairline grid under an elliptical fade mask,
          restrained cool-blue radial glow behind the bezel stage, container guide rails */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <ScrollParallax range={18} className="absolute -inset-10">
          <div className="hero-mask absolute inset-0">
            <div className="hero-grid absolute inset-0" />
          </div>
          <div className="absolute left-1/2 top-[62%] h-[380px] w-[820px] -translate-x-1/2 -translate-y-1/2 bg-[radial-gradient(ellipse_at_center,rgba(37,99,235,0.09),transparent_65%)] dark:bg-[radial-gradient(ellipse_at_center,rgba(96,165,250,0.08),transparent_65%)]" />
          <div className="absolute left-1/2 top-0 h-full w-full max-w-6xl -translate-x-1/2 border-x border-zinc-900/[0.05] dark:border-white/[0.05]" />
        </ScrollParallax>
      </div>

      <div className="relative mx-auto w-full max-w-5xl px-6 pb-14 pt-28 text-center">
        <h1 className="text-balance text-[clamp(2.5rem,5.2vw,4.15rem)] font-semibold leading-[1.06] tracking-[-0.04em] text-ink">
          <span className="block">{copy.hero.headlineLine1}</span>
          <span className="block">
            {copy.hero.headlineLead}
            <span className="text-[#2563EB] dark:text-[#60A5FA]">{copy.hero.headlineAccent}</span>
          </span>
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-zinc-600 dark:text-zinc-400 sm:text-lg">
          {copy.hero.subtitle}
        </p>
        <div className="mt-7 flex items-center justify-center gap-5">
          <Link
            href="/explore"
            className="inline-flex h-11 items-center gap-2 rounded-full bg-zinc-950 px-6 text-sm font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            {copy.hero.ctaPrimary}
            <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
          </Link>
          <a
            href="#architecture"
            onClick={(event) => {
              if (scrollToAnchor('#architecture')) event.preventDefault();
            }}
            className="text-sm font-medium text-zinc-600 transition-colors hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white"
          >
            {copy.hero.seeHow}
            {' '}
            <span aria-hidden="true">↓</span>
          </a>
        </div>

        {/* hardware-bezel terminal + synchronized telemetry stage */}
        <div className="mx-auto mt-10 max-w-4xl text-left">
          <div className="rounded-[22px] border border-zinc-300/70 bg-zinc-200/60 p-1.5 shadow-[0_24px_70px_-20px_rgba(15,23,42,0.16)] dark:border-white/10 dark:bg-white/[0.06] sm:p-2">
            <TerminalReplay copy={copy} />
          </div>
        </div>
      </div>
    </section>
  );
}
