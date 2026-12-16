'use client';

import { useEffect, useRef, useState, type RefObject, type ReactNode } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';

/** The single easing curve used by every landing-page motion. */
export const LANDING_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/**
 * Shared reveal engine. Content is ALWAYS visible in server-rendered HTML and
 * in the first client render: components only flip to hidden *after mount*
 * when the element is confirmed to sit below the viewport, and a single
 * requestAnimationFrame loop samples every pending element's
 * `getBoundingClientRect` each frame until it appears. No IntersectionObserver
 * and no scroll/resize listeners, so reveals can never be silently dropped by
 * a browser or extension (which is what previously left sections stuck at
 * opacity 0). Elements reveal exactly once and then stay visible.
 */
type RevealEntry = { el: Element; onReveal: () => void };
const pendingReveals: RevealEntry[] = [];
let revealFrame = 0;

function viewportHeight(): number {
  return window.innerHeight || document.documentElement.clientHeight || 768;
}

function isInViewport(el: Element): boolean {
  const rect = el.getBoundingClientRect();
  const vh = viewportHeight();
  return rect.bottom > 0 && rect.top < vh;
}

function revealTick(): void {
  revealFrame = 0;
  if (pendingReveals.length === 0) return;
  for (let index = pendingReveals.length - 1; index >= 0; index--) {
    const entry = pendingReveals[index];
    if (isInViewport(entry.el)) {
      pendingReveals.splice(index, 1);
      entry.onReveal();
    }
  }
  if (pendingReveals.length > 0) revealFrame = requestAnimationFrame(revealTick);
}

/** Registers an element for a one-shot reveal; fires immediately when it is already in view. */
function registerReveal(el: Element, onReveal: () => void): () => void {
  const entry: RevealEntry = { el, onReveal };
  if (isInViewport(el)) {
    onReveal();
    return () => {};
  }
  pendingReveals.push(entry);
  if (!revealFrame) revealFrame = requestAnimationFrame(revealTick);
  return () => {
    const index = pendingReveals.indexOf(entry);
    if (index !== -1) pendingReveals.splice(index, 1);
    if (pendingReveals.length === 0 && revealFrame) {
      cancelAnimationFrame(revealFrame);
      revealFrame = 0;
    }
  };
}

/**
 * One-shot visibility flag driven by the shared reveal engine. Used by
 * CountUpNumber; `visible` flips to true once and never back to false.
 */
export function useRectVisibility<T extends HTMLElement>(): { ref: RefObject<T | null>; visible: boolean } {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return registerReveal(el, () => setVisible(true));
  }, []);
  return { ref, visible };
}

/**
 * Smooth scroll entrance. The element starts visible (server AND client) and
 * is only hidden by JavaScript when first measured below the viewport, so it
 * can never end up permanently invisible — worst case (no JS, broken rAF) it
 * simply renders like any other element. Once revealed it stays revealed;
 * only opacity/transform ever animate and the DOM is never unmounted.
 */
export function ScrollReveal({
  children,
  className,
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement | null>(null);
  const [hidden, setHidden] = useState(false);

  // Framer's transition delay is in SECONDS. Coerce accidental millisecond
  // values (e.g. 80) and clamp, so a reveal can never stall for seconds.
  const normalizedDelay = Math.max(0, Math.min(delay > 2 ? delay / 1000 : delay, 0.25));

  useEffect(() => {
    if (reduced) return;
    const el = ref.current;
    if (!el) return;
    // Already on screen at mount: leave it visible, no hiding flash.
    if (isInViewport(el)) return;
    // Below the fold: hide instantly (offscreen, invisible to the user), then
    // reveal once when it first scrolls into view.
    setHidden(true);
    return registerReveal(el, () => setHidden(false));
  }, [reduced]);

  if (reduced) {
    return (
      <div ref={ref} className={className}>
        {children}
      </div>
    );
  }

  return (
    <motion.div
      ref={ref}
      className={className}
      initial={false}
      animate={hidden ? { opacity: 0, y: 20, scale: 0.985 } : { opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: hidden ? 0 : 0.55, ease: LANDING_EASE, delay: hidden ? 0 : normalizedDelay }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Cascading entrance for sibling cells: workflow steps, sample cards,
 * metrics, guarantees. Same always-visible-then-reveal-once contract as
 * ScrollReveal; the stagger runs through framer's `staggerChildren`.
 */
export function StaggerGroup({ children, className }: { children: ReactNode; className?: string }) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (reduced) return;
    const el = ref.current;
    if (!el) return;
    if (isInViewport(el)) return;
    setHidden(true);
    return registerReveal(el, () => setHidden(false));
  }, [reduced]);

  if (reduced) {
    return (
      <div ref={ref} className={className}>
        {children}
      </div>
    );
  }

  return (
    <motion.div
      ref={ref}
      className={className}
      initial={false}
      animate={hidden ? 'hidden' : 'show'}
      variants={{
        hidden: {},
        show: { transition: { staggerChildren: 0.07 } },
      }}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({ children, className }: { children: ReactNode; className?: string }) {
  const reduced = useReducedMotion();
  if (reduced) {
    return <div className={className}>{children}</div>;
  }
  return (
    <motion.div
      className={className}
      variants={{
        hidden: { opacity: 0, y: 20, scale: 0.985, transition: { duration: 0 } },
        show: {
          opacity: 1,
          y: 0,
          scale: 1,
          transition: { duration: 0.55, ease: LANDING_EASE },
        },
      }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Gentle scroll-linked vertical parallax (`-range…+range` px), transform-only
 * so it stays on the GPU. Renders a plain element under reduced motion.
 */
export function ScrollParallax({
  children,
  className,
  range = 18,
}: {
  children: ReactNode;
  className?: string;
  range?: number;
}) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement | null>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const y = useTransform(scrollYProgress, [0, 1], [-range, range]);
  if (reduced) {
    return (
      <div ref={ref} className={className}>
        {children}
      </div>
    );
  }
  return (
    <motion.div ref={ref} style={{ y }} className={className}>
      {children}
    </motion.div>
  );
}