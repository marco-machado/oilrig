import { buildPlatform } from '@oilrig/platform/definition';
import type { LayoutBuilder } from './builder.ts';
import { GANGWAY, HELIPAD, LANDING, LEG_TOP, LOWER, TENDER } from './dims.ts';
import type { Vec3 } from './types.ts';

/** Lamps under a deck light what is below them, not the deck they hang from. */
const DOWN = { aim: [0, -1, 0] as Vec3, cone: 0.05 };

function walkwayLights(b: LayoutBuilder) {
  const { outer, inner } = LOWER;
  // Bulkhead lamps under the main deck along the ring.
  for (let x = -22; x <= 22; x += 11) {
    b.light('bulkhead', [x, LEG_TOP - 0.2, (outer.z0 + inner.z0) / 2], 0xffedd0, 14, 10, true, DOWN);
    b.light('bulkhead', [x, LEG_TOP - 0.2, (outer.z1 + inner.z1) / 2], 0xffedd0, 14, 10, true, DOWN);
  }
  for (const z of [-8, 8]) {
    b.light('bulkhead', [(outer.x0 + inner.x0) / 2, LEG_TOP - 0.2, z], 0xffedd0, 14, 10, true, DOWN);
    b.light('bulkhead', [(outer.x1 + inner.x1) / 2, LEG_TOP - 0.2, z], 0xffedd0, 14, 10, true, DOWN);
  }
}

function boatLanding(b: LayoutBuilder) {
  const L = LANDING;
  for (let x = L.x0 + 1; x <= L.x1 - 0.5; x += 2) b.prop('fender', [x, L.top - 2.1, L.z1 + 0.35]);
  // Boarding ladder down to the tender beside its stern half; the rail above stays closed, like a shut gate.
  b.prop('ladder', [TENDER.x + 1.5, L.top, L.z1 + 0.15], { size: [0.6, L.top + 0.8, 0] });
  b.light('flood', [L.x0 + 1, L.top + 3.2, L.z1 - 0.3], 0xfff4e0, 40, 18, true, { aim: [0.3, -1, -0.4], cone: 0.25 });
  b.light('flood', [L.x1 - 0.6, L.top + 3.2, L.z1 - 0.3], 0xfff4e0, 40, 18, true, { aim: [-0.3, -1, -0.4], cone: 0.25 });
}

function padFixtures(b: LayoutBuilder) {
  const H = HELIPAD;
  const ny = H.top - 0.08;
  const ox0 = H.x0 - H.net, ox1 = H.x1 + H.net;
  const oz0 = H.z0 - H.net, oz1 = H.z1 + H.net;
  // Green perimeter lights (emissive) with a few real lights for spill.
  const edgeLights: Vec3[] = [];
  for (let x = H.x0; x <= H.x1 + 1e-6; x += 2.5) {
    edgeLights.push([x, H.top, H.z0 + 0.15], [x, H.top, H.z1 - 0.15]);
  }
  for (let z = H.z0 + 2.5; z <= H.z1 - 2.5 + 1e-6; z += 2.5) {
    edgeLights.push([H.x1 - 0.15, H.top, z]);
    if (z < GANGWAY.z0 - 0.5 || z > GANGWAY.z1 + 0.5) edgeLights.push([H.x0 + 0.15, H.top, z]);
  }
  for (const p of edgeLights) b.prop('helipadLight', p);
  for (const [x, z] of [
    [H.x0 + 0.5, H.z0 + 0.5],
    [H.x1 - 0.5, H.z0 + 0.5],
    [H.x0 + 0.5, H.z1 - 0.5],
    [H.x1 - 0.5, H.z1 - 0.5],
  ] as const) {
    b.light('helipadEdge', [x, H.top + 0.3, z], 0x30ff60, 6, 8);
  }
  for (const [x, z, rot] of [
    [ox0 + 0.3, oz0 + 0.3, Math.PI * 0.25],
    [ox1 - 0.3, oz0 + 0.3, Math.PI * 0.75],
    [ox1 - 0.3, oz1 - 0.3, Math.PI * 1.25],
    [ox0 + 0.3, oz1 - 0.3, Math.PI * 1.75],
  ] as const) {
    b.prop('flood', [x, ny, z], { rotationY: rot });
    // Aimed across the pad: the rails beside the lamp and the deck right under it stay out of the beam.
    const pc = [(H.x0 + H.x1) / 2, H.top, (H.z0 + H.z1) / 2];
    b.light('flood', [x, ny + 0.6, z], 0xfff8ee, 60, 26, true, { aim: [pc[0] - x, pc[1] - (ny + 0.6) - 3, pc[2] - z], cone: 0.62 });
  }
  // Windsock on the north-east corner, with an obstruction light on top.
  const ws: Vec3 = [ox1 - 0.2, ny, oz0 + 0.2];
  b.tube('windsock-pole', ws, [ws[0], ws[1] + 4.5, ws[2]], 0.06, 'steelGrey');
  b.prop('windsock', [ws[0], ws[1] + 4.4, ws[2]]);
  b.light('obstruction', [ws[0], ws[1] + 4.7, ws[2]], 0xff2010, 4, 6);
}

/** Keep fixtures in construction order so existing element and light IDs stay stable. */
export function buildRig(b: LayoutBuilder) {
  const start = b.elements.length;
  buildPlatform(b, {
    walkway: () => walkwayLights(b),
    towerLamp: position => b.light('bulkhead', position, 0xffedd0, 8, 6),
    landing: () => boatLanding(b),
    liftLamp: position => b.light('bulkhead', position, 0xffedd0, 8, 6),
    helipad: () => padFixtures(b),
  });
  // The host supplies the windsock and its pole. Maps and the viewer still draw all elements.
  for (const el of b.elements.slice(start)) {
    if (el.render && el.kind !== 'windsock-pole') el.platform = true;
  }
}
