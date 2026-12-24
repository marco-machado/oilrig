/** An axis-aligned rectangle in plan. */
export interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** Subtracts axis-aligned holes from a rectangle, returning disjoint rectangles. */
export function subtractRects(outer: Rect, holes: Rect[]): Rect[] {
  const clipped = holes
    .map((h) => ({
      x0: Math.max(h.x0, outer.x0),
      x1: Math.min(h.x1, outer.x1),
      z0: Math.max(h.z0, outer.z0),
      z1: Math.min(h.z1, outer.z1),
    }))
    .filter((h) => h.x1 > h.x0 && h.z1 > h.z0);
  const xs = [...new Set([outer.x0, outer.x1, ...clipped.flatMap((h) => [h.x0, h.x1])])].sort(
    (a, b) => a - b,
  );
  const out: Rect[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const x0 = xs[i];
    const x1 = xs[i + 1];
    const mid = (x0 + x1) / 2;
    const blocks = clipped
      .filter((h) => h.x0 <= mid && h.x1 >= mid)
      .map((h) => [h.z0, h.z1] as const)
      .sort((a, b) => a[0] - b[0]);
    let z = outer.z0;
    for (const [b0, b1] of blocks) {
      if (b0 > z) out.push({ x0, x1, z0: z, z1: b0 });
      z = Math.max(z, b1);
    }
    if (z < outer.z1) out.push({ x0, x1, z0: z, z1: outer.z1 });
  }
  // Merge vertically adjacent strips with identical z spans to keep the count low.
  const merged: Rect[] = [];
  for (const r of out) {
    const prev = merged.find(
      (m) => Math.abs(m.x1 - r.x0) < 1e-9 && Math.abs(m.z0 - r.z0) < 1e-9 && Math.abs(m.z1 - r.z1) < 1e-9,
    );
    if (prev) prev.x1 = r.x1;
    else merged.push({ ...r });
  }
  return merged;
}
