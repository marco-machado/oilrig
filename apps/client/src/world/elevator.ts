import { BoxGeometry, type BufferGeometry, CylinderGeometry, Group, Mesh, MeshStandardNodeMaterial, PointLight } from 'three/webgpu';
import { color, uniform } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DIMS, type ElevatorPose, carPanel, elevatorPanels } from '@oilrig/shared';
import { U } from '../state.ts';
import type { MaterialSet } from './materials/index.ts';
import { tubeGeometry } from '@oilrig/geometry';

/* eslint-disable @typescript-eslint/no-explicit-any */

const E = DIMS.ELEVATOR;
/** One of the four door leaves: where it stands closed, and how far it slides to open (signed). */
interface Leaf {
  group: Group;
  closed: number;
  travel: number;
}

function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
  const g = new BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return g;
}

/** The glass elevator's moving parts: the car, the landing doors at both stops and the buttons. */
export class ElevatorView {
  readonly group = new Group();
  private readonly car = new Group();
  private readonly doors: Leaf[][] = [];
  private readonly lit = E.stops.map(() => uniform(0));
  private readonly carLit = uniform(0);
  private readonly light = new PointLight(0xfff1dc, 0, 5, 2);

  constructor(materials: MaterialSet) {
    this.group.name = 'elevator';
    const w = E.x1 - E.x0;
    const d = E.z1 - E.z0;
    const cx = (E.x0 + E.x1) / 2;
    const cz = (E.z0 + E.z1) / 2;
    const hw = w / 2;
    const hd = d / 2;

    const bronze = new MeshStandardNodeMaterial({ color: 0x8c6a43, metalness: 0.85, roughness: 0.32 });
    const steel = new MeshStandardNodeMaterial({ color: 0x9a9da0, metalness: 0.9, roughness: 0.38 });
    const plateMat = new MeshStandardNodeMaterial({ color: 0x16181b, metalness: 0.6, roughness: 0.35 });
    const buttonMat = (lit: any) => {
      const m = new MeshStandardNodeMaterial({ color: 0x1b1d20, roughness: 0.3, metalness: 0.6 });
      m.emissiveNode = color(0x46d8ff).mul(lit.mul(4).add(0.25));
      return m;
    };
    /** A slim plate with a round button standing out of its face on the side `n` (a unit axis). */
    const station = (at: readonly [number, number, number], n: readonly [number, number, number], lit: any, parent: Group) => {
      const along = n[0] !== 0;
      const plate = new BoxGeometry(along ? 0.02 : 0.1, 0.26, along ? 0.1 : 0.02);
      plate.translate(at[0] - n[0] * 0.01, at[1], at[2] - n[2] * 0.01);
      parent.add(new Mesh(plate, plateMat));
      const button = new CylinderGeometry(0.03, 0.03, 0.016, 20);
      if (along) button.rotateZ(Math.PI / 2);
      else button.rotateX(Math.PI / 2);
      button.translate(at[0] + n[0] * 0.006, at[1], at[2] + n[2] * 0.006);
      parent.add(new Mesh(button, buttonMat(lit)));
    };

    // Car, built around the middle of its floor at y = 0. The floor fills the shaft but for a
    // finger's width at the glass, and a steel sill reaches out to the landing's in the doorway.
    this.car.add(new Mesh(box(-hw + 0.06, hw - 0.06, -0.12, 0, -hd + 0.06, hd - 0.06), materials.stone));
    const dx0 = E.door.x0 - cx;
    const dx1 = E.door.x1 - cx;
    this.car.add(new Mesh(box(dx0 + 0.01, dx1 - 0.01, -0.06, -0.001, -hd + 0.004, -hd + 0.06), steel));
    const frame: BufferGeometry[] = [box(-hw + 0.06, hw - 0.06, 2.38, 2.46, -hd + 0.06, hd - 0.06)];
    for (const x of [-hw + 0.1, hw - 0.1]) for (const z of [-hd + 0.1, hd - 0.1]) frame.push(tubeGeometry([x, 0, z], [x, 2.4, z], 0.035, 8));
    // Handrails on the three glass sides, on short brackets off the floor posts.
    const rail = (a: [number, number, number], b: [number, number, number]) => frame.push(tubeGeometry(a, b, 0.02, 8));
    const cp = carPanel(0);
    const px = cp[0] - cx;
    const pz = cp[2] - cz;
    rail([-hw + 0.14, 0.95, -hd + 0.3], [-hw + 0.14, 0.95, hd - 0.14]);
    rail([hw - 0.14, 0.95, pz + 0.12], [hw - 0.14, 0.95, hd - 0.14]);
    rail([-hw + 0.14, 0.95, hd - 0.14], [hw - 0.14, 0.95, hd - 0.14]);
    for (const [x, z] of [
      [-hw + 0.14, -hd + 0.3],
      [-hw + 0.14, 0],
      [-hw + 0.14, hd - 0.14],
      [hw - 0.14, hd - 0.14],
      [hw - 0.14, 0.3],
      [0, hd - 0.14],
    ] as const) {
      frame.push(tubeGeometry([x, 0, z], [x, 0.95, z], 0.016, 6));
    }
    // The button panel stands on its own post, east of the doorway.
    frame.push(tubeGeometry([px + 0.03, 0, pz], [px + 0.03, cp[1] + 0.16, pz], 0.022, 8));
    const frameMesh = new Mesh(mergeGeometries(frame, false)!, bronze);
    frameMesh.castShadow = true;
    this.car.add(frameMesh);
    station([px, cp[1], pz], [-1, 0, 0], this.carLit, this.car);
    const lampMat = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.5 });
    lampMat.emissiveNode = color(0xfff1dc).mul(U.nightLights.mul(5).add(1.5));
    this.car.add(new Mesh(box(-hw + 0.25, hw - 0.25, 2.36, 2.38, -hd + 0.25, hd - 0.25), lampMat));
    this.light.position.set(0, 2.2, 0);
    this.car.add(this.light);
    this.car.position.set(cx, E.stops[1], cz);
    // Without this the car floor stays sunlit in the shade under the deck.
    this.car.traverse((o) => {
      if ((o as Mesh).isMesh) (o as Mesh).receiveShadow = true;
    });
    this.group.add(this.car);

    // Landing doors at each stop: four glass leaves, two a side, opening from the middle. The
    // inner pair runs on the track nearer the glass and goes twice as far as the outer pair, so
    // each side's two leaves end up one behind the other in the pocket beside the doorway.
    const dw = E.door.x1 - E.door.x0;
    const q = dw / 4;
    const mid = (E.door.x0 + E.door.x1) / 2;
    const h = E.door.height - 0.02;
    const stile = 0.03;
    const leafGlass = box(-q / 2, q / 2, 0, h, -0.008, 0.008);
    const leafFrame = mergeGeometries(
      [
        box(-q / 2, q / 2, h - 0.05, h, -0.016, 0.016),
        box(-q / 2, q / 2, 0, 0.07, -0.016, 0.016),
        box(-q / 2, -q / 2 + stile, 0, h, -0.016, 0.016),
        box(q / 2 - stile, q / 2, 0, h, -0.016, 0.016),
      ],
      false,
    )!;
    E.stops.forEach((y, i) => {
      const leaves: Leaf[] = [];
      for (const side of [-1, 1]) {
        for (const inner of [true, false]) {
          const leaf = new Group();
          const frameMesh = new Mesh(leafFrame, bronze);
          frameMesh.castShadow = true;
          leaf.add(new Mesh(leafGlass, materials.glassThin), frameMesh);
          leaf.position.set(0, y + 0.012, E.z0 - (inner ? 0.06 : 0.115));
          this.group.add(leaf);
          leaves.push({ group: leaf, closed: mid + side * q * (inner ? 0.5 : 1.5), travel: side * q * (inner ? 2 : 1) });
        }
      }
      this.doors.push(leaves);
      // Call button on the pilaster beside the door.
      const stop = new Group();
      station(elevatorPanels()[i].position, [0, 0, -1], this.lit[i], stop);
      this.group.add(stop);
    });
  }

  /** `calling`: the stop the car has been called to and is not standing at yet, if any. */
  update(p: ElevatorPose, calling: number | null) {
    this.car.position.y = p.y;
    this.doors.forEach((leaves, i) => {
      const open = p.stop === i ? p.doors : 0;
      for (const l of leaves) l.group.position.x = l.closed + l.travel * open;
      (this.lit[i] as any).value = calling === i || (p.phase === 'travel' && i === (p.vy < 0 ? 0 : 1)) ? 1 : 0;
    });
    (this.carLit as any).value = p.phase === 'travel' ? 1 : 0;
    this.light.intensity = 1.5 + 4 * U.nightLights.value;
  }
}
