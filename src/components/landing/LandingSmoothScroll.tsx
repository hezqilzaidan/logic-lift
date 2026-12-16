'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ReactLenis, useLenis } from 'lenis/react';
import type Lenis from 'lenis';

/** Module-scoped handle so any landing component can drive anchor scrolling. */
const lenisHandle: { current: Lenis | null } = { current: null };

function LenisBridge() {
  const lenis = useLenis();
  useEffect(() => {
    lenisHandle.current = lenis ?? null;
    return () => {
      lenisHandle.current = null;
    };
  }, [lenis]);
  return null;
}

/**
 * Smooth-scrolls to an in-page anchor, offset for the floating navbar.
 * Returns false when Lenis is unavailable (e.g. reduced motion) so callers
 * can fall back to the native anchor jump with `scroll-mt`.
 */
export function scrollToAnchor(hash: string): boolean {
  const lenis = lenisHandle.current;
  if (!lenis) return false;
  lenis.scrollTo(hash, { offset: -96 });
  return true;
}

/**
 * Buttery inertial scrolling for the Landing Page only. Studio routes never
 * mount this wrapper, so React Flow pan/zoom on /map and the inner scroll
 * panels on /explore keep their native wheel behaviour. `prefers-reduced-motion`
 * bypasses Lenis entirely.
 */
export function LandingSmoothScroll({ children }: { children: ReactNode }) {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    setReduced(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }, []);

  if (reduced) return <>{children}</>;

  return (
    <ReactLenis
      root
      options={{ lerp: 0.085, duration: 1.15, smoothWheel: true, wheelMultiplier: 0.95, autoRaf: true }}
    >
      <LenisBridge />
      {children}
    </ReactLenis>
  );
}
