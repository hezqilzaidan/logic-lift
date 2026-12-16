'use client';

import { Fragment, useEffect, useRef, useState, type MouseEvent } from 'react';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Menu, Moon, Sun, X } from 'lucide-react';
import { Logo, cx } from '@/components/ui';
import { LOCALES } from '@/lib/i18n';
import type { Locale } from '@/lib/types';
import type { LandingCopy } from './copy';
import { GITHUB_URL } from './shared';
import { scrollToAnchor } from './LandingSmoothScroll';

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const;
const SCROLL_THRESHOLD = 36;
const EASE = 'ease-[cubic-bezier(0.22,1,0.36,1)]';
/** Outer wrapper: animate ONLY max-width + GPU transform — never width/margin/height. */
const WRAP_TRANSITION = `transition-[max-width,transform] duration-500 ${EASE}`;
/** Pill surface: animate only the glass morph properties. */
const PILL_TRANSITION = `transition-[background-color,border-color,box-shadow,border-radius] duration-500 ${EASE}`;

/**
 * Adaptive floating navbar for the Landing Page. Seamless and transparent at
 * the top of the page; past 36px of scroll it morphs into a centered glassy
 * pill with a hairline glass border and soft ambient shadow. The surface/ink
 * contrast flips automatically to match whichever band (`data-nav-theme`)
 * currently sits behind the navbar's vertical center — and also follows the
 * site's global Dark Mode — so text stays crisp both scrolling down and back.
 */
export function LandingNavbar({
  copy,
  locale,
  theme,
  onToggleTheme,
  onLocaleChange,
}: {
  copy: LandingCopy;
  locale: Locale;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onLocaleChange: (locale: Locale) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [overDarkBand, setOverDarkBand] = useState(false);
  const pillRef = useRef<HTMLDivElement | null>(null);

  const links = [
    { href: '#architecture', label: copy.nav.architecture },
    { href: '#workflow', label: copy.nav.workflow },
    { href: '#live-diff', label: copy.nav.liveDiff },
    { href: '#samples', label: copy.nav.samples },
    { href: '#guarantees', label: copy.nav.guarantees },
  ];

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      setScrolled(window.scrollY >= SCROLL_THRESHOLD);
      const nav = pillRef.current;
      if (!nav) return;
      const rect = nav.getBoundingClientRect();
      // Sample BOTH the navbar's vertical center and its bottom edge so the pill
      // never sits light-on-dark when overlapping a dark band's top edge.
      const centerY = rect.top + rect.height / 2;
      const bottomY = rect.bottom - 4;
      let darkAtCenter = false;
      let darkAtBottom = false;
      document.querySelectorAll<HTMLElement>('[data-nav-theme]').forEach((section) => {
        const bounds = section.getBoundingClientRect();
        if (bounds.top <= centerY && bounds.bottom >= centerY) {
          darkAtCenter = section.dataset.navTheme === 'dark';
        }
        if (bounds.top <= bottomY && bounds.bottom >= bottomY) {
          darkAtBottom = section.dataset.navTheme === 'dark';
        }
      });
      setOverDarkBand(darkAtCenter || darkAtBottom);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    // Re-sample the contrast the moment the global theme toggles (dark class
    // on <html>) so the floating pill never waits for the next scroll event.
    const observer = new MutationObserver(() => schedule());
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [theme]);

  const onAnchorClick = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    setMenuOpen(false);
    if (scrollToAnchor(href)) event.preventDefault();
  };

  const onDark = theme === 'dark' || overDarkBand;
  const glass = onDark
    ? 'border-white/15 bg-[#0B1224]/75 shadow-[0_12px_36px_rgba(0,0,0,0.35)]'
    : 'border-zinc-900/10 bg-white/75 shadow-[0_8px_30px_rgba(0,0,0,0.06)]';
  const inkText = onDark ? 'text-white' : 'text-zinc-950';
  const mutedLink = onDark ? 'text-white/75 hover:text-white' : 'text-zinc-600 hover:text-zinc-950';
  const ghostControl = onDark
    ? 'text-white/75 hover:bg-white/10 hover:text-white'
    : 'text-zinc-600 hover:bg-zinc-900/5 hover:text-zinc-950';
  const primaryCta = onDark ? 'bg-white text-zinc-950 hover:bg-zinc-100' : 'bg-zinc-950 text-white hover:bg-zinc-800';

  const localeControl = (visibility: string) => (
    <div className={cx('items-center gap-1 font-mono text-[11px]', visibility)}>
      {LOCALES.map((code, index) => (
        <Fragment key={code}>
          {index > 0 && <span className={onDark ? 'text-white/30' : 'text-zinc-300'}>/</span>}
          <button
            type="button"
            onClick={() => onLocaleChange(code)}
            className={cx(
              'uppercase transition-colors duration-200',
              locale === code
                ? inkText
                : onDark
                  ? 'text-white/45 hover:text-white'
                  : 'text-zinc-400 hover:text-zinc-950',
            )}
          >
            {code}
          </button>
        </Fragment>
      ))}
    </div>
  );

  return (
    <header className="fixed inset-x-0 top-0 z-40">
      {/* Constant w-full + px-4 wrapper; only max-width and translateY morph. */}
      <div className={cx(WRAP_TRANSITION, 'mx-auto w-full px-4', scrolled ? 'max-w-[1040px] translate-y-[14px]' : 'max-w-[1184px]')}>
        <div
          ref={pillRef}
          className={cx(
            PILL_TRANSITION,
            'flex h-14 items-center justify-between gap-3 border px-5',
            scrolled ? cx('rounded-2xl backdrop-blur-xl', glass) : 'rounded-none border-transparent bg-transparent shadow-none',
          )}
        >
          <Link href="/" className="flex shrink-0 items-center gap-2.5 rounded-md" aria-label="LogicLift home">
            <Logo size={26} invert={onDark} />
            <span className={cx('text-[15px] font-semibold tracking-tight transition-colors duration-200', inkText)}>
              LogicLift
            </span>
          </Link>

          <nav aria-label={copy.nav.primaryNav} className="hidden items-center gap-7 lg:flex">
            {links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={(event) => onAnchorClick(event, link.href)}
                className={cx('text-[13px] font-medium transition-colors duration-200', mutedLink)}
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-1.5">
            {localeControl('mr-1 hidden sm:flex')}
            <button
              type="button"
              aria-label={theme === 'dark' ? copy.nav.themeToLight : copy.nav.themeToDark}
              onClick={onToggleTheme}
              className={cx('inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors duration-200', ghostControl)}
            >
              {theme === 'dark' ? <Sun {...ICON} /> : <Moon {...ICON} />}
            </button>
            <Link
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className={cx('hidden h-9 items-center gap-1 rounded-md px-2.5 text-[13px] font-medium transition-colors duration-200 md:inline-flex', ghostControl)}
            >
              {copy.nav.github}
              <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
            </Link>
            <Link
              href="/explore"
              className={cx(
                'inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors duration-200 sm:px-3.5 sm:text-[13px]',
                primaryCta,
              )}
            >
              {copy.nav.launch}
              <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
            </Link>
            <button
              type="button"
              aria-label={menuOpen ? copy.nav.closeMenu : copy.nav.menu}
              aria-expanded={menuOpen}
              aria-controls="landing-mobile-menu"
              onClick={() => setMenuOpen((value) => !value)}
              className={cx('inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors duration-200 lg:hidden', ghostControl)}
            >
              {menuOpen ? <X {...ICON} /> : <Menu {...ICON} />}
            </button>
          </div>
        </div>

        {menuOpen && (
          <div id="landing-mobile-menu" className={cx('mx-0.5 mt-2 rounded-2xl border p-2 backdrop-blur-xl lg:hidden', glass)}>
            <div className="flex flex-col gap-1">
              {links.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={(event) => onAnchorClick(event, link.href)}
                  className={cx(
                    'rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                    onDark
                      ? 'text-white/80 hover:bg-white/10 hover:text-white'
                      : 'text-zinc-700 hover:bg-zinc-900/5 hover:text-zinc-950',
                  )}
                >
                  {link.label}
                </a>
              ))}
              <div
                className={cx(
                  'mt-2 flex items-center justify-between gap-3 border-t px-3 pt-3',
                  onDark ? 'border-white/10' : 'border-zinc-900/10',
                )}
              >
                {localeControl('flex sm:hidden')}
                <Link
                  href={GITHUB_URL}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setMenuOpen(false)}
                  className={cx('inline-flex h-8 items-center gap-1 text-[13px] font-medium', mutedLink)}
                >
                  {copy.nav.github}
                  <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
