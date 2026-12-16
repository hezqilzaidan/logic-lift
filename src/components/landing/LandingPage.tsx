'use client';

import { useStudio } from '@/lib/store';
import { cx } from '@/components/ui';
import { LANDING_COPY } from './copy';
import { CtaFooter } from './CtaFooter';
import { FaqSection } from './FaqSection';
import { HeroSection } from './HeroSection';
import { LandingNavbar } from './LandingNavbar';
import { LiveDiffSection } from './LiveDiffSection';
import { CapabilityMarquee } from './Marquee';
import { MigrationFlowPreview } from './MigrationFlowPreview';
import { ScrollParallax, ScrollReveal } from './MotionPrimitives';
import { SamplesSection } from './SamplesSection';
import { SectionEyebrow } from './SectionEyebrow';
import { WorkflowSection } from './WorkflowSection';
import { LandingSmoothScroll } from './LandingSmoothScroll';
import { container } from './shared';

/** Faint architectural orbital pattern for the midnight showcase band. */
function OrbitalPattern() {
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.06]">
      <defs>
        <pattern id="orbital-arcs" width="640" height="640" patternUnits="userSpaceOnUse">
          <circle cx="320" cy="320" r="60" fill="none" stroke="white" strokeWidth="1" />
          <circle cx="320" cy="320" r="180" fill="none" stroke="white" strokeWidth="1" />
          <circle cx="320" cy="320" r="300" fill="none" stroke="white" strokeWidth="1" />
          <ellipse cx="320" cy="320" rx="240" ry="90" transform="rotate(-18 320 320)" fill="none" stroke="white" strokeWidth="1" />
          <path d="M320 20v600M20 320h600" stroke="white" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#orbital-arcs)" />
    </svg>
  );
}

export function LandingPage() {
  const { locale, setLocale, theme, toggleTheme, setProject } = useStudio();
  const copy = LANDING_COPY[locale];

  return (
    <LandingSmoothScroll>
      <div className="min-h-dvh bg-canvas text-ink">
        <LandingNavbar
          copy={copy}
          locale={locale}
          theme={theme}
          onToggleTheme={toggleTheme}
          onLocaleChange={setLocale}
        />
        <main>
          <HeroSection copy={copy} />
          <CapabilityMarquee copy={copy} />
          <section
            id="architecture"
            data-nav-theme="dark"
            className="relative scroll-mt-20 overflow-hidden border-y border-white/10 bg-[#0B1224]"
          >
            {/* specular hairline, layered navy depth, fine grid, parallaxed blueprint */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <div className="dark-depth absolute inset-0" />
              <div className="dark-grid absolute inset-0" />
              <ScrollParallax range={18} className="absolute inset-0">
                <OrbitalPattern />
              </ScrollParallax>
              <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-blue-400/25 to-transparent" />
            </div>
            <div className={cx(container, 'relative py-16 lg:py-24')}>
              <ScrollReveal>
                <SectionEyebrow number="01" onDark>
                  {copy.sections.architecture}
                </SectionEyebrow>
                <div className="mt-5">
                  <MigrationFlowPreview copy={copy} onOpenSample={setProject} />
                </div>
              </ScrollReveal>
            </div>
          </section>
          <WorkflowSection copy={copy} />
          <LiveDiffSection copy={copy} />
          <SamplesSection copy={copy} onOpenSample={setProject} />
          <FaqSection copy={copy} />
        </main>
        <CtaFooter copy={copy} locale={locale} onLocaleChange={setLocale} />
      </div>
    </LandingSmoothScroll>
  );
}
