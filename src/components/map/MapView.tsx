'use client';

import '@xyflow/react/dist/style.css';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  useNodesState,
  type BuiltInEdge,
  type Edge,
  type FitViewOptions,
  type Node,
  type NodeChange,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import { AppWindow, Database, FileCode2, Globe, HardDrive, RefreshCcw, Terminal } from 'lucide-react';
import { Dot, EmptyState, ICON, PageHeader, Segmented, TIER_TONE, cx, type Tone } from '@/components/ui';
import { filterGraph, type GraphFilter } from '@/lib/analyzer';
import { useStudio } from '@/lib/store';
import type { Theme } from '@/lib/store/persist';
import type { DependencyGraph, GraphNode, RiskTier } from '@/lib/types';
import { FILE_HEADER, layoutGraph } from './layout';
import { NodePanel } from './NodePanel';

type FlowNode = Node<{ node: GraphNode }>;

const FILTERS: GraphFilter[] = ['all', 'high-risk', 'sinks', 'coupling'];
const TIERS: RiskTier[] = ['critical', 'high', 'medium', 'low'];

/** Edge colours as plain values: arrow heads are SVG markers and cannot read CSS variables reliably. */
const EDGE_COLOURS: Record<Theme, { line: string; active: string; critical: string; warning: string }> = {
  light: { line: '#a1a1aa', active: '#09090b', critical: '#e11d48', warning: '#d97706' },
  dark: { line: '#52525b', active: '#fafafa', critical: '#fb7185', warning: '#f59e0b' },
};

const BORDER: Record<Tone, string> = {
  critical: 'border-critical',
  warning: 'border-warning',
  safe: 'border-line-strong',
  neutral: 'border-line-strong',
};

const HEADER: Record<Tone, string> = {
  critical: 'bg-critical-soft',
  warning: 'bg-warning-soft',
  safe: 'bg-subtle',
  neutral: 'bg-subtle',
};

const SWATCH: Record<Tone, string> = {
  critical: 'bg-critical',
  warning: 'bg-warning',
  safe: 'bg-safe',
  neutral: 'bg-ink-3',
};

const PORT = '!h-px !min-h-0 !w-px !min-w-0 !border-0 !bg-transparent !opacity-0';

/** Connection points. They are invisible: the map is read-only. */
function Ports({ top, arcs }: { top?: number; arcs?: boolean }) {
  const style = top === undefined ? undefined : { top };
  return (
    <>
      <Handle id="in" type="target" position={Position.Left} isConnectable={false} className={PORT} style={style} />
      <Handle id="out" type="source" position={Position.Right} isConnectable={false} className={PORT} style={style} />
      {arcs && (
        <>
          <Handle id="arc-in" type="target" position={Position.Left} isConnectable={false} className={PORT} />
          <Handle id="arc-out" type="source" position={Position.Left} isConnectable={false} className={PORT} />
        </>
      )}
    </>
  );
}

function FileNode({ data, selected }: NodeProps<FlowNode>) {
  const { t } = useStudio();
  const { node } = data;
  const tone = TIER_TONE[node.riskTier];
  return (
    <div className={cx('h-full w-full overflow-hidden rounded-md border bg-panel', selected ? 'border-ink' : BORDER[tone])}>
      <div className={cx('flex items-center gap-2 px-3', HEADER[tone])} style={{ height: FILE_HEADER }}>
        <FileCode2 {...ICON} className="shrink-0 text-ink-3" />
        <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium text-ink">{node.label}</span>
        <Dot tone={tone} label={t.tier[node.riskTier]} />
      </div>
      <Ports top={FILE_HEADER / 2} />
    </div>
  );
}

function FunctionNode({ data, selected }: NodeProps<FlowNode>) {
  const { t } = useStudio();
  const { node } = data;
  const tone = TIER_TONE[node.riskTier];
  return (
    <div className={cx('flex h-full w-full items-center gap-2 rounded border bg-canvas px-2', selected ? 'border-ink' : tone === 'critical' || tone === 'warning' ? BORDER[tone] : 'border-line')}>
      <Dot tone={tone} label={t.tier[node.riskTier]} />
      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink">{node.label}</span>
      <Ports arcs />
    </div>
  );
}

const SINK_ICON: Record<string, typeof Database> = {
  'ext:http': Globe,
  'ext:dom': AppWindow,
  'ext:shell': Terminal,
  'ext:fs': HardDrive,
};

function SinkNode({ data, selected }: NodeProps<FlowNode>) {
  const { t } = useStudio();
  const { node } = data;
  const tone = TIER_TONE[node.riskTier];
  const Icon = SINK_ICON[node.id] ?? Database;
  return (
    <div className={cx('flex h-full w-full items-center gap-2 rounded-full border px-3', node.sink ? HEADER[tone] : 'bg-canvas', selected ? 'border-ink' : BORDER[tone])}>
      <Icon {...ICON} className="shrink-0 text-ink-2" />
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">{node.label}</span>
      <Dot tone={tone} label={node.sink ? `${t.map.sink} · ${t.tier[node.riskTier]}` : t.tier[node.riskTier]} />
      <Ports />
    </div>
  );
}

const NODE_TYPES: NodeTypes = { file: FileNode, function: FunctionNode, sink: SinkNode };

/** Small graphs keep their natural size instead of being blown up to fill the canvas. */
const FIT = { padding: 0.12, maxZoom: 1 } satisfies FitViewOptions;
/** Width of the slide-over (23rem) plus a gap, kept free on the right while it is open. */
const PANEL_ROOM = '392px';

function Legend() {
  const { t, theme } = useStudio();
  const colours = EDGE_COLOURS[theme];
  const lines: Array<[string, string, boolean]> = [
    [t.map.legendCircular, colours.critical, true],
    [t.map.legendSinkEdge, colours.warning, false],
    [t.map.legendState, colours.line, true],
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line bg-panel px-6 py-2 text-xs text-ink-2">
      <p className="font-medium text-ink">{t.map.legend}</p>
      <ul className="flex flex-wrap items-center gap-x-5 gap-y-1">
        {TIERS.map((tier) => (
          <li key={tier} className="flex items-center gap-2">
            <span className={cx('inline-block h-2 w-2 rounded-full', SWATCH[TIER_TONE[tier]])} />
            {t.tier[tier]}
          </li>
        ))}
        {lines.map(([label, colour, dashed]) => (
          <li key={label} className="flex items-center gap-2">
            <svg width="20" height="8" aria-hidden="true" className="shrink-0">
              <line x1="0" y1="4" x2="20" y2="4" stroke={colour} strokeWidth="1.5" strokeDasharray={dashed ? '5 4' : undefined} />
            </svg>
            {label}
          </li>
        ))}
      </ul>
      <p className="ml-auto text-ink-3">{t.map.select}</p>
    </div>
  );
}

const toFlowNodes = (graph: DependencyGraph): { nodes: FlowNode[]; layout: ReturnType<typeof layoutGraph> } => {
  const layout = layoutGraph(graph);
  const nodes = layout.nodes.map((placed): FlowNode => ({
    id: placed.node.id,
    type: placed.node.kind === 'file' || placed.node.kind === 'function' ? placed.node.kind : 'sink',
    position: { x: placed.x, y: placed.y },
    width: placed.width,
    height: placed.height,
    data: { node: placed.node },
    ...(placed.parent ? { parentId: placed.parent, extent: 'parent' as const, draggable: false } : {}),
  }));
  return { nodes, layout };
};

/** The graph of one project under one filter. Remounted when either changes, so the view fits again. */
function Canvas({ graph }: { graph: DependencyGraph }) {
  const { t, theme, analysis } = useStudio();
  const [{ nodes: initial, layout }] = useState(() => toFlowNodes(graph));
  const [nodes, setNodes, onNodesChange] = useNodesState(initial);
  // a node picked from the connection list that the current filter hides
  const [hidden, setHidden] = useState<string | null>(null);

  const selectedId = hidden ?? nodes.find((node) => node.selected)?.id ?? null;
  const selected = selectedId ? analysis.graph.nodes.find((node) => node.id === selectedId) : undefined;

  // the slide-over covers the right edge of the canvas: fit the graph into what stays visible
  const flow = useRef<{ fitView: (options?: FitViewOptions<FlowNode>) => Promise<boolean> } | null>(null);
  const panelOpen = selected !== undefined;
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current === panelOpen) return;
    wasOpen.current = panelOpen;
    // below the sm breakpoint the panel takes the full width, so there is nothing to make room for
    const beside = panelOpen && window.matchMedia('(min-width: 640px)').matches;
    void flow.current?.fitView({ ...FIT, padding: beside ? { x: FIT.padding, y: FIT.padding, right: PANEL_ROOM } : FIT.padding, duration: 200 });
  }, [panelOpen]);

  const select = useCallback(
    (id: string | null) => {
      setNodes((current) => current.map((node) => (node.selected === (node.id === id) ? node : { ...node, selected: node.id === id })));
      setHidden(id !== null && !nodes.some((node) => node.id === id) ? id : null);
    },
    [nodes, setNodes],
  );

  const handleNodesChange = useCallback(
    (changes: NodeChange<FlowNode>[]) => {
      if (changes.some((change) => change.type === 'select' && change.selected)) setHidden(null);
      onNodesChange(changes);
    },
    [onNodesChange],
  );

  const edges = useMemo(() => {
    const colours = EDGE_COLOURS[theme];
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    const drawn: Array<Edge | BuiltInEdge> = [];
    layout.edges.forEach(({ edge, internal }, index) => {
      // a script calling a function of its own file is already shown by containment
      if (internal && byId.get(edge.source)?.kind === 'file') return;
      const active = edge.source === selectedId || edge.target === selectedId;
      const tone = edge.circular ? colours.critical : byId.get(edge.target)?.sink ? colours.warning : null;
      const colour = tone ?? (active ? colours.active : colours.line);
      const common = {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        selectable: false,
        focusable: false,
        style: { stroke: colour, strokeWidth: active ? 2 : 1.25, strokeDasharray: edge.circular || edge.kind === 'state' ? '5 4' : undefined },
        markerEnd: { type: MarkerType.ArrowClosed, color: colour, width: 14, height: 14 },
      };
      if (internal) {
        drawn.push({ ...common, type: 'smoothstep', sourceHandle: 'arc-out', targetHandle: 'arc-in', pathOptions: { offset: 8 + (index % 3) * 5, borderRadius: 6 } });
      } else drawn.push({ ...common, sourceHandle: 'out', targetHandle: 'in' });
    });
    return drawn;
  }, [graph, layout, theme, selectedId]);

  return (
    <>
      <ReactFlow
        aria-label={t.map.title}
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        onNodesChange={handleNodesChange}
        onPaneClick={() => setHidden(null)}
        onInit={(instance) => {
          flow.current = instance;
        }}
        fitView
        fitViewOptions={FIT}
        minZoom={0.2}
        maxZoom={1.75}
        nodesConnectable={false}
        edgesFocusable={false}
        edgesReconnectable={false}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.5} />
        <Controls position="top-left" showInteractive={false} />
      </ReactFlow>
      {selected && <NodePanel key={selected.id} node={selected} onClose={() => select(null)} onSelect={select} />}
    </>
  );
}

// a stable number per analysis, so the canvas remounts when the project or its code changes
const serials = new WeakMap<object, number>();
let lastSerial = 0;
function serialOf(value: object): number {
  let serial = serials.get(value);
  if (serial === undefined) {
    lastSerial += 1;
    serial = lastSerial;
    serials.set(value, serial);
  }
  return serial;
}

export function MapView() {
  const { t, analysis } = useStudio();
  const [filter, setFilter] = useState<GraphFilter>('all');
  const graphs = useMemo(() => new Map(FILTERS.map((mode) => [mode, filterGraph(analysis.graph, mode)])), [analysis]);
  const graph = graphs.get(filter) ?? analysis.graph;
  const cycles = analysis.graph.cycles;

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t.map.title} meta={t.map.subtitle} />
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line px-6 py-3">
        <div className="max-w-full overflow-x-auto">
          <Segmented
            label={t.map.title}
            value={filter}
            onChange={setFilter}
            options={FILTERS.map((mode) => ({ value: mode, label: t.map.filters[mode], count: graphs.get(mode)?.nodes.length ?? 0 }))}
          />
        </div>
        <p
          title={cycles.map((cycle) => cycle.join(' ↔ ')).join('\n') || undefined}
          className={cx('inline-flex items-center gap-2 text-[13px]', cycles.length > 0 ? 'text-critical-ink' : 'text-ink-2')}
        >
          <RefreshCcw {...ICON} />
          {cycles.length > 0 ? t.map.cycles(cycles.length) : t.map.noCycles}
        </p>
      </div>
      <div className="relative min-h-[24rem] flex-1 overflow-hidden">
        {graph.nodes.length === 0 ? (
          <EmptyState>{t.map.empty}</EmptyState>
        ) : (
          <div className="absolute inset-0">
            <Canvas key={`${serialOf(analysis)}:${filter}`} graph={graph} />
          </div>
        )}
      </div>
      {graph.nodes.length > 0 && <Legend />}
    </div>
  );
}
