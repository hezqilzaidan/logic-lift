'use client';

import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowRight,
  Database,
  Pause,
  Percent,
  Play,
  RotateCcw,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import { cx } from '@/components/ui';
import type { LandingCopy } from './copy';
import { useRectVisibility } from './MotionPrimitives';

type RelayId = 'index' | 'db' | 'discount' | 'auth';

interface RelayNode {
  id: RelayId;
  title: string;
  path: string;
  icon: LucideIcon;
  accent: string;
  /** Active card surface + accent border. */
  tileActive: string;
  /** Vivid solid icon tile (card + inspector) when selected. */
  iconTileActive: string;
  /** Glowing active dot. */
  dot: string;
  /** Hub icon tint when this node is selected. */
  hubTint: string;
  /** Hub tile border + ambient glow when this node is selected. */
  hubBorder: string;
}

/**
 * The 4 LogicLift relay nodes, grounded in the real POS Cashier System
 * analysis: the SQLi entry point, the shared query layer, the extracted
 * pricing rules, and the migrated auth module.
 */
const RELAY: RelayNode[] = [
  {
    id: 'index',
    title: 'index.php',
    path: 'index.php · L15–19',
    icon: AlertTriangle,
    accent: '#FB7185',
    tileActive: 'border-[#FB7185]/30 bg-[#241218]',
    iconTileActive: 'bg-[#FB7185] text-[#241218] shadow-[0_0_18px_rgba(251,113,133,0.35)]',
    dot: 'bg-[#FB7185] shadow-[0_0_10px_rgba(251,113,133,0.8)]',
    hubTint: 'text-[#FB7185]',
    hubBorder: 'border-[#FB7185]/40 shadow-[0_0_26px_rgba(251,113,133,0.16)]',
  },
  {
    id: 'db',
    title: 'db.php · find_member()',
    path: 'db.php · find_member()',
    icon: Database,
    accent: '#34D399',
    tileActive: 'border-[#34D399]/30 bg-[#0F2421]',
    iconTileActive: 'bg-[#34D399] text-[#0B1B17] shadow-[0_0_18px_rgba(52,211,153,0.35)]',
    dot: 'bg-[#34D399] shadow-[0_0_10px_rgba(52,211,153,0.8)]',
    hubTint: 'text-[#34D399]',
    hubBorder: 'border-[#34D399]/40 shadow-[0_0_26px_rgba(52,211,153,0.16)]',
  },
  {
    id: 'discount',
    title: 'discount_rules.php',
    path: 'discount_rules.php · L191–205',
    icon: Percent,
    accent: '#F59E0B',
    tileActive: 'border-[#F59E0B]/30 bg-[#241B10]',
    iconTileActive: 'bg-[#F59E0B] text-[#241B10] shadow-[0_0_18px_rgba(245,158,11,0.35)]',
    dot: 'bg-[#F59E0B] shadow-[0_0_10px_rgba(245,158,11,0.8)]',
    hubTint: 'text-[#F59E0B]',
    hubBorder: 'border-[#F59E0B]/40 shadow-[0_0_26px_rgba(245,158,11,0.16)]',
  },
  {
    id: 'auth',
    title: 'src/server/auth.ts',
    path: 'src/server/auth.ts',
    icon: ShieldCheck,
    accent: '#60A5FA',
    tileActive: 'border-[#60A5FA]/30 bg-[#101B2E]',
    iconTileActive: 'bg-[#60A5FA] text-[#0E1626] shadow-[0_0_18px_rgba(96,165,250,0.35)]',
    dot: 'bg-[#60A5FA] shadow-[0_0_10px_rgba(96,165,250,0.8)]',
    hubTint: 'text-[#60A5FA]',
    hubBorder: 'border-[#60A5FA]/40 shadow-[0_0_26px_rgba(96,165,250,0.16)]',
  },
];

const GHOST_BUTTON =
  'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border border-white/10 bg-white/[0.04] px-2.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-white/10 hover:text-white';
const MAP_BUTTON =
  'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md bg-white px-3 text-xs font-medium text-[#0B0E14] transition-colors hover:bg-zinc-200';

interface RelayPath {
  id: RelayId;
  d: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

/** Minimal geometric relay mark that assumes whatever color the hub tile carries. */
function HubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="3" fill="currentColor" />
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1" opacity="0.45" />
      <circle cx="12" cy="3.2" r="1.2" fill="currentColor" />
      <circle cx="12" cy="20.8" r="1.2" fill="currentColor" opacity="0.6" />
      <circle cx="3.2" cy="12" r="1.2" fill="currentColor" opacity="0.6" />
      <circle cx="20.8" cy="12" r="1.2" fill="currentColor" opacity="0.6" />
    </svg>
  );
}

/**
 * Ultra-clean "Agent Relay" routing diagram: one dark obsidian card holding a
 * hub-and-relay canvas (POS Cashier hub + 4 module relay cards connected by
 * measured cubic Beziers with a glowing pulse packet) and a crossfading
 * inspector. The SVG overlay lives in the exact same box as the hub and
 * cards, so every Bezier endpoint is measured 1:1 in CSS pixels relative to
 * that shared box — curves glue to the hub's right-center edge and each
 * card's left-center edge at every breakpoint.
 */
export function MigrationFlowPreview({
  copy,
  onOpenSample,
}: {
  copy: LandingCopy;
  onOpenSample: (id: string) => void;
}) {
  const flow = copy.flow;
  const reduced = useReducedMotion();
  const [selected, setSelected] = useState<RelayId>('index');
  const [paused, setPaused] = useState(false);
  const [pulse, setPulse] = useState(0);
  const [paths, setPaths] = useState<RelayPath[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });

  // One-shot viewport visibility: fires a fresh pulse the moment the relay
  // enters view, and only auto-cycles while it is actually on screen.
  const { ref: viewRef, visible } = useRectVisibility<HTMLDivElement>();

  const diagramRef = useRef<HTMLDivElement | null>(null);
  const hubBoxRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Partial<Record<RelayId, HTMLButtonElement | null>>>({});
  const pulseRefs = useRef<Partial<Record<RelayId, SVGAnimationElement | null>>>({});

  const activeNode = RELAY.find((node) => node.id === selected) ?? RELAY[0];
  const activePath = paths.find((path) => path.id === selected);

  const measure = useCallback(() => {
    const container = diagramRef.current;
    const hub = hubBoxRef.current;
    if (!container || !hub) return;
    const containerRect = container.getBoundingClientRect();
    const hubRect = hub.getBoundingClientRect();
    const startX = hubRect.right - containerRect.left;
    const startY = hubRect.top - containerRect.top + hubRect.height / 2;
    const next: RelayPath[] = [];
    for (const node of RELAY) {
      const card = cardRefs.current[node.id];
      if (!card) continue;
      const cardRect = card.getBoundingClientRect();
      const endX = cardRect.left - containerRect.left;
      const endY = cardRect.top - containerRect.top + cardRect.height / 2;
      const dx = Math.max(48, (endX - startX) * 0.55);
      const d = `M ${startX} ${startY} C ${startX + dx} ${startY}, ${endX - dx} ${endY}, ${endX} ${endY}`;
      next.push({ id: node.id, d, startX, startY, endX, endY });
    }
    setPaths(next);
    setSize({ width: containerRect.width, height: containerRect.height });
  }, []);

  useLayoutEffect(() => {
    measure();
    const container = diagramRef.current;
    if (!container) return;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    window.addEventListener('resize', measure);
    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled) measure();
    });
    const settle = window.setTimeout(measure, 250);
    return () => {
      cancelled = true;
      observer.disconnect();
      window.removeEventListener('resize', measure);
      window.clearTimeout(settle);
    };
  }, [measure]);

  // Snappy 1.5s auto-cycle through the 4 modules while the relay is on
  // screen; pauses the moment the user clicks a card and resumes via the
  // Auto-cycle button.
  useEffect(() => {
    if (reduced || paused || !visible) return;
    const timer = window.setTimeout(() => {
      setSelected((current) => {
        const index = RELAY.findIndex((node) => node.id === current);
        return RELAY[(index + 1) % RELAY.length].id;
      });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [selected, paused, reduced, visible]);

  // Fire the pulse packet whenever the active node changes, the section
  // enters view, or Replay is hit.
  useEffect(() => {
    if (reduced || paths.length === 0 || !visible) return;
    pulseRefs.current[selected]?.beginElement();
  }, [selected, pulse, paths, reduced, visible]);

  const selectNode = (id: RelayId) => {
    setPaused(true);
    setSelected(id);
  };

  return (
    <div ref={viewRef} className="overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0B0E14]">
      {/* compact single-row top bar */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-b border-white/[0.07] px-5 py-3.5 md:px-6">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold tracking-tight text-white">{flow.title}</h3>
          <p className="mt-0.5 text-xs text-zinc-400">{flow.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setPaused((value) => !value)} className={GHOST_BUTTON}>
            {paused ? <Play size={12} strokeWidth={2} aria-hidden="true" /> : <Pause size={12} strokeWidth={2} aria-hidden="true" />}
            {paused ? flow.autoCycle : flow.pauseCycle}
          </button>
          <button type="button" onClick={() => setPulse((value) => value + 1)} className={GHOST_BUTTON}>
            <RotateCcw size={12} strokeWidth={2} aria-hidden="true" />
            {flow.replay}
          </button>
          <Link href="/map" className={MAP_BUTTON}>
            {flow.openMap}
            <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* hub-and-relay canvas + contextual inspector */}
      <div className="grid lg:grid-cols-[1.35fr_0.65fr]">
        <div className="px-6 py-12 md:px-12">
          {/* Diagram box: SVG overlay + hub + cards share this exact box, so
              measured coordinates map 1:1 onto the SVG's pixel space. */}
          <div ref={diagramRef} className="relative">
            <svg
              width={size.width}
              height={size.height}
              className="pointer-events-none absolute inset-0 z-0 overflow-visible"
              aria-hidden="true"
            >
              {paths.map((path) => {
                const isActive = path.id === selected;
                return (
                  <g key={`relay-base-${path.id}`}>
                    {isActive && (
                      <path
                        d={path.d}
                        fill="none"
                        stroke={activeNode.accent}
                        strokeWidth={5}
                        strokeLinecap="round"
                        opacity={0.15}
                      />
                    )}
                    <path
                      id={`relay-path-${path.id}`}
                      d={path.d}
                      fill="none"
                      stroke={isActive ? activeNode.accent : 'rgba(255,255,255,0.10)'}
                      strokeWidth={isActive ? 1.75 : 1.5}
                      strokeLinecap="round"
                    />
                    {isActive && (
                      <>
                        {/* crisp 3px endpoint anchors on the active curve */}
                        <circle cx={path.startX} cy={path.startY} r={1.5} fill={activeNode.accent} />
                        <circle cx={path.endX} cy={path.endY} r={1.5} fill={activeNode.accent} />
                      </>
                    )}
                  </g>
                );
              })}
              {!reduced && activePath && (
                <g>
                  <ellipse rx="12" ry="3.5" fill={activeNode.accent} opacity="0.22" />
                  <circle r="3.4" fill={activeNode.accent} />
                  <circle r="1.6" fill="#FFFFFF" opacity="0.9" />
                  <animateMotion
                    ref={(el) => {
                      pulseRefs.current[selected] = el as SVGAnimationElement | null;
                    }}
                    dur="0.55s"
                    calcMode="spline"
                    keyTimes="0;1"
                    keySplines="0 0 0.58 1"
                    begin="indefinite"
                    fill="freeze"
                  >
                    <mpath href={`#relay-path-${selected}`} />
                  </animateMotion>
                </g>
              )}
            </svg>

            <div className="relative z-10 flex flex-col items-center gap-10 sm:flex-row sm:items-center sm:justify-center sm:gap-24 md:gap-32 lg:gap-44">
              {/* hub */}
              <div className="relative z-10 flex flex-col items-center gap-2">
                <div
                  ref={hubBoxRef}
                  className={cx(
                    'flex h-16 w-16 items-center justify-center rounded-2xl border bg-[#141820] transition-colors duration-500',
                    activeNode.hubBorder,
                  )}
                >
                  <HubMark className={cx('h-7 w-7 transition-colors duration-500', activeNode.hubTint || 'text-zinc-500')} />
                </div>
                <span className="font-mono text-[10px] text-zinc-500">{flow.hubLabel}</span>
              </div>

              {/* 4 relay module cards */}
              <div className="relative z-10 flex w-full max-w-[340px] flex-col gap-3">
                {RELAY.map((node) => {
                  const isActive = node.id === selected;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      ref={(el) => {
                        cardRefs.current[node.id] = el;
                      }}
                      onClick={() => selectNode(node.id)}
                      aria-pressed={isActive}
                      className={cx(
                        'flex items-center gap-3.5 rounded-2xl border px-3.5 py-3 text-left transition-all duration-300',
                        isActive ? node.tileActive : 'border-white/[0.06] bg-[#131720] hover:border-white/15',
                      )}
                    >
                      <span
                        className={cx(
                          'flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl transition-colors duration-300',
                          isActive
                            ? node.iconTileActive
                            : 'border border-white/[0.06] bg-white/[0.04] text-zinc-500',
                        )}
                      >
                        <node.icon size={18} strokeWidth={1.75} aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-mono text-sm font-semibold text-white">{node.title}</span>
                        <span className="mt-0.5 block text-xs text-zinc-400">{flow.nodes[node.id].subtitle}</span>
                      </span>
                      {isActive && <span aria-hidden="true" className={cx('h-1.5 w-1.5 shrink-0 rounded-full', node.dot)} />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* live inspection strip */}
        <div className="border-t border-white/[0.07] bg-white/[0.02] p-5 md:p-6 lg:border-l lg:border-t-0">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeNode.id}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: reduced ? 0 : 0.2, ease: 'easeOut' }}
              aria-live="polite"
            >
              <div className="flex items-center gap-2.5">
                <span className={cx('flex h-8 w-8 items-center justify-center rounded-lg', activeNode.iconTileActive)}>
                  <activeNode.icon size={15} strokeWidth={1.75} aria-hidden="true" />
                </span>
                <span className="font-mono text-[13px] font-semibold text-white">{activeNode.title}</span>
              </div>
              <dl className="mt-4 space-y-3">
                <div>
                  <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                    {flow.inspect.sourcePath}
                  </dt>
                  <dd className="mt-1 break-words font-mono text-xs text-zinc-200">{activeNode.path}</dd>
                </div>
                <div>
                  <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                    {flow.inspect.sinkLabel}
                  </dt>
                  <dd className="mt-1 text-xs leading-5 text-zinc-300">{flow.nodes[activeNode.id].sink}</dd>
                </div>
                <div>
                  <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                    {flow.inspect.findingLabel}
                  </dt>
                  <dd className="mt-1 text-xs leading-5 text-zinc-400">{flow.nodes[activeNode.id].finding}</dd>
                </div>
              </dl>
              <Link
                href="/explore?project=pos-php5"
                onClick={() => onOpenSample('pos-php5')}
                className="mt-5 inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/10"
              >
                {flow.inspect.migrate}
                <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
              </Link>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}