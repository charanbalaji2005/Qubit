// Pane layout tree for split terminals. Pure functions, unit tested.

export type Dir = "row" | "col";
export type LayoutNode =
  | { type: "pane"; paneId: string }
  | { type: "split"; dir: Dir; children: LayoutNode[]; sizes: number[] };

export function paneIds(n: LayoutNode): string[] {
  return n.type === "pane" ? [n.paneId] : n.children.flatMap(paneIds);
}

/** Split `target` in direction `dir`, inserting `newPane` after it. */
export function splitPane(n: LayoutNode, target: string, newPane: string, dir: Dir): LayoutNode {
  if (n.type === "pane") {
    if (n.paneId !== target) return n;
    return { type: "split", dir, children: [n, { type: "pane", paneId: newPane }], sizes: [50, 50] };
  }
  // Same-direction split of a direct child: add a sibling instead of nesting.
  const idx = n.children.findIndex((c) => c.type === "pane" && c.paneId === target);
  if (idx >= 0 && n.dir === dir) {
    const children = [...n.children];
    children.splice(idx + 1, 0, { type: "pane", paneId: newPane });
    const even = 100 / children.length;
    return { ...n, children, sizes: children.map(() => even) };
  }
  return { ...n, children: n.children.map((c) => splitPane(c, target, newPane, dir)) };
}

/** Remove a pane; collapses splits left with a single child. Returns null if empty. */
export function removePane(n: LayoutNode, target: string): LayoutNode | null {
  if (n.type === "pane") return n.paneId === target ? null : n;
  const kept: LayoutNode[] = [];
  const sizes: number[] = [];
  n.children.forEach((c, i) => {
    const r = removePane(c, target);
    if (r) {
      kept.push(r);
      sizes.push(n.sizes[i] ?? 100 / n.children.length);
    }
  });
  if (kept.length === 0) return null;
  if (kept.length === 1) return kept[0];
  const total = sizes.reduce((a, b) => a + b, 0) || 1;
  return { ...n, children: kept, sizes: sizes.map((s) => (s / total) * 100) };
}

/** Update the sizes of the split found by following `path` (child indices). */
export function resizeAt(n: LayoutNode, path: number[], sizes: number[]): LayoutNode {
  if (n.type === "pane") return n;
  if (path.length === 0) return { ...n, sizes };
  const [head, ...rest] = path;
  return { ...n, children: n.children.map((c, i) => (i === head ? resizeAt(c, rest, sizes) : c)) };
}
