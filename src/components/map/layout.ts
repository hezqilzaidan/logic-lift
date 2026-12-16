import type { DependencyGraph, GraphEdge, GraphNode } from '@/lib/types';

/**
 * Positions for the dependency map. Files are boxes that contain their functions; they are laid
 * out left to right by how deep they sit in the dependency chain (entry points first), and the
 * database tables and external systems they reach form the last column.
 */

export const FILE_WIDTH = 264;
export const FILE_HEADER = 40;
export const FUNCTION_HEIGHT = 28;
export const SINK_WIDTH = 184;
export const SINK_HEIGHT = 36;

const FUNCTION_GAP = 6;
const PADDING = 12;
/** Room on the left of the functions for the arcs of calls inside one file. */
const ARC_GUTTER = 14;
const COLUMN_GAP = 150;
const ROW_GAP = 28;

export interface PlacedNode {
  node: GraphNode;
  /** Id of the file box this node sits in; its position is then relative to that box. */
  parent: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedEdge {
  edge: GraphEdge;
  /** Both ends belong to the same file. */
  internal: boolean;
}

export interface GraphLayout {
  nodes: PlacedNode[];
  edges: PlacedEdge[];
}

const fileHeight = (functions: number): number =>
  functions === 0 ? FILE_HEADER : FILE_HEADER + functions * FUNCTION_HEIGHT + (functions - 1) * FUNCTION_GAP + PADDING;

export function layoutGraph(graph: DependencyGraph): GraphLayout {
  const files = graph.nodes.filter((node) => node.kind === 'file');
  const fileIds = new Map(files.map((node) => [node.file ?? '', node.id]));
  const sinks = [
    ...graph.nodes.filter((node) => node.kind === 'table').sort((a, b) => a.label.localeCompare(b.label)),
    ...graph.nodes.filter((node) => node.kind === 'external').sort((a, b) => a.label.localeCompare(b.label)),
  ];
  const ownerOf = new Map(graph.nodes.map((node) => [node.id, node.file]));

  // files that use each file, to rank entry points first
  const users = new Map<string, Set<string>>(files.map((node) => [node.file ?? '', new Set<string>()]));
  for (const edge of graph.edges) {
    const from = ownerOf.get(edge.source);
    const to = ownerOf.get(edge.target);
    if (from && to && from !== to) users.get(to)?.add(from);
  }
  const cycleOf = new Map<string, number>();
  graph.cycles.forEach((cycle, index) => cycle.forEach((path) => cycleOf.set(path, index)));

  const depths = new Map<string, number>();
  const visiting = new Set<string>();
  const depthOf = (path: string): number => {
    const known = depths.get(path);
    if (known !== undefined) return known;
    visiting.add(path);
    let depth = 0;
    for (const user of users.get(path) ?? []) {
      // files in one cycle share a column
      if (visiting.has(user) || (cycleOf.has(path) && cycleOf.get(path) === cycleOf.get(user))) continue;
      depth = Math.max(depth, depthOf(user) + 1);
    }
    visiting.delete(path);
    depths.set(path, depth);
    return depth;
  };

  const levels = [...new Set(files.map((node) => depthOf(node.file ?? '')))].sort((a, b) => a - b);
  const columns = levels.map((level) =>
    files
      .filter((node) => depthOf(node.file ?? '') === level)
      .map((node) => {
        const functions = graph.nodes.filter((candidate) => candidate.kind === 'function' && candidate.file === node.file);
        return { node, functions, height: fileHeight(functions.length) };
      }),
  );

  const columnHeights = columns.map((column) => column.reduce((sum, box) => sum + box.height, 0) + Math.max(0, column.length - 1) * ROW_GAP);
  const sinkHeight = sinks.length * SINK_HEIGHT + Math.max(0, sinks.length - 1) * ROW_GAP;
  const tallest = Math.max(0, sinkHeight, ...columnHeights);

  const nodes: PlacedNode[] = [];
  columns.forEach((column, index) => {
    let y = (tallest - columnHeights[index]) / 2;
    for (const box of column) {
      nodes.push({ node: box.node, parent: null, x: index * (FILE_WIDTH + COLUMN_GAP), y, width: FILE_WIDTH, height: box.height });
      box.functions.forEach((fn, row) => {
        nodes.push({
          node: fn,
          parent: box.node.id,
          x: PADDING + ARC_GUTTER,
          y: FILE_HEADER + row * (FUNCTION_HEIGHT + FUNCTION_GAP),
          width: FILE_WIDTH - 2 * PADDING - ARC_GUTTER,
          height: FUNCTION_HEIGHT,
        });
      });
      y += box.height + ROW_GAP;
    }
  });

  let sinkY = (tallest - sinkHeight) / 2;
  for (const node of sinks) {
    nodes.push({ node, parent: null, x: columns.length * (FILE_WIDTH + COLUMN_GAP), y: sinkY, width: SINK_WIDTH, height: SINK_HEIGHT });
    sinkY += SINK_HEIGHT + ROW_GAP;
  }

  // a function whose file box is not part of this graph cannot be drawn inside it
  const placed = new Set(nodes.filter((entry) => entry.parent === null || fileIds.has(entry.node.file ?? '')).map((entry) => entry.node.id));
  const edges = graph.edges
    .filter((edge) => placed.has(edge.source) && placed.has(edge.target))
    .map((edge) => {
      const from = ownerOf.get(edge.source);
      return { edge, internal: Boolean(from) && from === ownerOf.get(edge.target) };
    });

  return { nodes, edges };
}
