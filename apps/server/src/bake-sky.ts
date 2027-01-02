// Bakes how much sky each part of the rig sees, and the light its surfaces send on, for
// apps/client/src/render/skyVisibility.ts. Run it from the repository's root after every layout change:
//   node apps/server/src/bake-sky.ts
// The file holds three RGBA8 volumes: visibility (mean, then direction), bounced sky, bounced sun.
import { writeFileSync } from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { descsFor, getLayout } from '@oilrig/shared';
import { CELL, CELLS, MIN, skyKey } from './bake-sky-key.ts';

const OUT = 'apps/client/public/sky-visibility.bin';
const RAYS = 56;
const REACH = 70;
const BOUNCES = 3;

/** Linear color and the share of light that passes through. */
type Surface = [r: number, g: number, b: number, through: number];
const OTHER: Surface = [0.2, 0.2, 0.2, 0];
const SURFACES: Record<string, Surface> = {
  steelYellow: [0.72, 0.42, 0.02, 0], steelDark: [0.03, 0.03, 0.03, 0], steelGray: [0.2, 0.2, 0.2, 0],
  grating: [0.16, 0.16, 0.17, 0.5], net: [0.02, 0.02, 0.02, 0.85],
  teak: [0.22, 0.1, 0.045, 0], teakZ: [0.22, 0.1, 0.045, 0],
  concrete: [0.42, 0.4, 0.37, 0], plaster: [0.82, 0.8, 0.76, 0], mullion: [0.01, 0.01, 0.01, 0],
  glass: [0, 0, 0, 0.86], glassThin: [0, 0, 0, 0.8],
  helideck: [0.05, 0.06, 0.055, 0], corten: [0.18, 0.06, 0.02, 0],
};
/** Colliders that stand for nothing visible. */
const UNSEEN = new Set(['stair-ramp', 'stair-wall', 'tower-wall', 'tower-stair-ramp', 'net-stop']);

await RAPIER.init();
const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
const surfaces: Surface[] = [OTHER, ...Object.values(SURFACES)];
const surfaceOf = new Map<number, number>();
for (const e of getLayout().elements) {
  if (UNSEEN.has(e.kind) || e.type === 'rail' || e.type === 'stair') continue;
  const { material, surface } = e as { material?: string; surface?: string };
  const found = SURFACES[material ?? surface ?? ''];
  for (const d of descsFor(RAPIER, e)) surfaceOf.set(world.createCollider(d).handle, found ? surfaces.indexOf(found) : 0);
}
world.step();

const [NX, NY, NZ] = CELLS;
const COUNT = NX * NY * NZ;
const index = (x: number, y: number, z: number) => x + NX * (y + NY * z);
const inGrid = (x: number, y: number, z: number) => x >= 0 && y >= 0 && z >= 0 && x < NX && y < NY && z < NZ;
function eachCell(f: (i: number, x: number, y: number, z: number) => void) {
  for (let z = 0; z < NZ; z++) for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) f(index(x, y, z), x, y, z);
}
/** Directions spread evenly over the sphere. */
const DIRS = Array.from({ length: RAYS }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / RAYS;
  const r = Math.sqrt(1 - y * y);
  const a = i * Math.PI * (3 - Math.sqrt(5));
  return [Math.cos(a) * r, y, Math.sin(a) * r];
});

const sky = new Float32Array(COUNT * 4);
const solid = new Uint8Array(COUNT);
// For each ray of each cell, the first surface that sends light back: the cell in front of it, its
// normal, its surface and how much of the ray got there.
const hitCell = new Int32Array(COUNT * RAYS).fill(-1);
const hitNormal = new Float32Array(COUNT * RAYS * 3);
const hitSurface = new Uint8Array(COUNT * RAYS);
const hitShare = new Uint8Array(COUNT * RAYS);

eachCell((i, x, y, z) => {
  const from = { x: MIN[0] + (x + 0.5) * CELL[0], y: MIN[1] + (y + 0.5) * CELL[1], z: MIN[2] + (z + 0.5) * CELL[2] };
  const sum = [0, 0, 0, 0];
  for (let k = 0; k < RAYS; k++) {
    const d = DIRS[k];
    let share = 1;
    let o = { ...from };
    let last: RAPIER.Collider | undefined;
    for (let s = 0; s < 5 && share > 0.05; s++) {
      const hit = world.castRayAndGetNormal(new RAPIER.Ray(o, { x: d[0], y: d[1], z: d[2] }), REACH, true, undefined, undefined, last);
      if (!hit) break;
      const id = surfaceOf.get(hit.collider.handle)!;
      const through = surfaces[id][3];
      if (hit.timeOfImpact <= 0 && through === 0) {
        solid[i] = 1;
        return;
      }
      const at = { x: o.x + d[0] * hit.timeOfImpact, y: o.y + d[1] * hit.timeOfImpact, z: o.z + d[2] * hit.timeOfImpact };
      const j = i * RAYS + k;
      if (hitCell[j] < 0 && (through === 0 || (s === 0 && through < 0.6))) {
        const n = hit.normal;
        const c = [
          Math.floor((at.x + n.x * 0.6 - MIN[0]) / CELL[0]),
          Math.floor((at.y + n.y * 0.45 - MIN[1]) / CELL[1]),
          Math.floor((at.z + n.z * 0.6 - MIN[2]) / CELL[2]),
        ] as const;
        if (inGrid(...c)) {
          hitCell[j] = index(...c);
          hitNormal.set([n.x, n.y, n.z], j * 3);
          hitSurface[j] = id;
          hitShare[j] = Math.round(share * 255);
        }
      }
      share *= through;
      last = hit.collider;
      o = { x: at.x + d[0] * 1e-3, y: at.y + d[1] * 1e-3, z: at.z + d[2] * 1e-3 };
    }
    if (share <= 0.05) continue;
    sum[0] += share;
    for (let q = 0; q < 3; q++) sum[q + 1] += 3 * share * d[q];
  }
  for (let q = 0; q < 4; q++) sky[i * 4 + q] = sum[q] / RAYS;
});

/** Fills the cells inside solids from their neighbors, three cells deep, so that blending at a wall does not darken it. */
function fillSolids(volume: Float32Array) {
  const empty = solid.slice();
  for (let pass = 0; pass < 3; pass++) {
    const was = empty.slice();
    eachCell((i, x, y, z) => {
      if (!was[i]) return;
      const sum = [0, 0, 0, 0];
      let n = 0;
      for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        if (!inGrid(x + dx, y + dy, z + dz)) continue;
        const j = index(x + dx, y + dy, z + dz);
        if (was[j]) continue;
        n++;
        for (let q = 0; q < 4; q++) sum[q] += volume[j * 4 + q];
      }
      if (!n) return;
      for (let q = 0; q < 4; q++) volume[i * 4 + q] = sum[q] / n;
      empty[i] = 0;
    });
  }
}
fillSolids(sky);

/** The light that reaches each cell from surfaces, `first(ray, cell)` being what the source itself lays on one. */
function bounced(first: (j: number, cell: number) => number) {
  let light = new Float32Array(COUNT * 4);
  for (let bounce = 0; bounce < BOUNCES; bounce++) {
    const next = new Float32Array(COUNT * 4);
    for (let i = 0; i < COUNT; i++) {
      if (solid[i]) continue;
      for (let k = 0; k < RAYS; k++) {
        const j = i * RAYS + k;
        const cell = hitCell[j];
        if (cell < 0) continue;
        const s = surfaces[hitSurface[j]];
        const share = (hitShare[j] / 255) * (1 - s[3]);
        const source = first(j, cell);
        for (let q = 0; q < 3; q++) next[i * 4 + q] += (share * s[q] * (source + light[cell * 4 + q])) / RAYS;
      }
    }
    fillSolids(next);
    light = next;
  }
  return light;
}
const fromSky = bounced((j, c) => {
  let facing = 0;
  for (let q = 0; q < 3; q++) facing += sky[c * 4 + q + 1] * hitNormal[j * 3 + q];
  return Math.max(0, sky[c * 4] + (2 / 3) * facing);
});
// A high sun, on level surfaces with open sky above them.
const fromSun = bounced((j, c) => (hitNormal[j * 3 + 1] > 0.7 ? Math.min(1, Math.max(0, (sky[c * 4] + sky[c * 4 + 2] * 0.9 - 0.45) * 1.8)) : 0));

const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
const out = new Uint8Array(COUNT * 12).fill(255);
for (let i = 0; i < COUNT; i++) {
  out[i * 4] = byte(sky[i * 4]);
  for (let q = 0; q < 3; q++) {
    out[i * 4 + q + 1] = byte(sky[i * 4 + q + 1] / 3 + 0.5);
    out[(COUNT + i) * 4 + q] = byte(fromSky[i * 4 + q]);
    out[(2 * COUNT + i) * 4 + q] = byte(fromSun[i * 4 + q]);
  }
}
writeFileSync(OUT, out);
writeFileSync(OUT.replace('.bin', '.json'), `${JSON.stringify({ key: skyKey() })}\n`);
console.log(`${OUT}: ${(out.length / 1e6).toFixed(1)} MB in ${(performance.now() / 1000).toFixed(0)} s`);
