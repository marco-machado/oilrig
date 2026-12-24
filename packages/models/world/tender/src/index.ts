import {
  BoxGeometry, BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, DoubleSide, Group, type Material,
  Mesh, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, TubeGeometry, Vector3,
} from 'three/webgpu';
import { mergeAll, tubeGeometry, type Vec3 } from '@oilrig/geometry';
import { createMaterials, createState, disposal, updateState, visualModel } from '@oilrig/geometry/finishes';
import type { Values } from '@oilrig/model-api';
import { definition } from './definition.ts';

export { definition };

/** Hull half-section at station s (0 = transom, 1 = stem), freeboard F: [halfBeam, keelY, chineY, sheerY]. */
function section(s: number, B: number, F: number): [number, number, number, number] {
  const bowStart = 0.62;
  const u = Math.max(0, (s - bowStart) / (1 - bowStart));
  const half = (B / 2) * Math.sqrt(Math.max(0, 1 - u * u * u));
  const keel = -0.38 + 0.62 * u * u;
  const sheer = F + 0.25 * u * u;
  const chine = keel + 0.22 + 0.15 * u;
  return [half, keel, Math.min(chine, sheer - 0.05), sheer];
}

/** Height of the cockpit floor at station s. */
function deckY(s: number, B: number, F: number) {
  return Math.min(section(s, B, F)[3], F + 0.07) - 0.12;
}

function hullGeometry(L: number, B: number, F: number): BufferGeometry {
  const N = 24;
  const verts: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const s = i / N;
    const z = L / 2 - s * L; // transom at +z, stem at -z
    const [b, k, c, sh] = section(s, B, F);
    // port sheer, port chine, keel, starboard chine, starboard sheer
    verts.push(-b, sh, z, -b * 0.82, c, z, 0, k, z, b * 0.82, c, z, b, sh, z);
  }
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < 4; j++) {
      const a = i * 5 + j;
      const b = (i + 1) * 5 + j;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  // Transom.
  const t0 = verts.length / 3;
  const [b0, k0, c0, s0] = section(0, B, F);
  verts.push(-b0, s0, L / 2, -b0 * 0.82, c0, L / 2, 0, k0, L / 2, b0 * 0.82, c0, L / 2, b0, s0, L / 2);
  idx.push(t0, t0 + 1, t0 + 2, t0, t0 + 2, t0 + 3, t0, t0 + 3, t0 + 4);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(verts), 3));
  g.setIndex(idx);
  const ni = g.toNonIndexed();
  g.dispose();
  ni.computeVertexNormals();
  ni.setAttribute('uv', new BufferAttribute(new Float32Array(ni.getAttribute('position').count * 2), 2));
  return ni;
}

function deckGeometry(L: number, B: number, F: number): BufferGeometry {
  const N = 20;
  const verts: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const s = (i / N) * 0.9;
    const z = L / 2 - s * L;
    const [b] = section(s, B, F);
    const y = deckY(s, B, F);
    verts.push(-b * 0.92, y, z, b * 0.92, y, z);
  }
  for (let i = 0; i < N; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(verts), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.setAttribute('uv', new BufferAttribute(new Float32Array((N + 1) * 2 * 2), 2));
  return g;
}

/** The inflatable collar: a tube following the sheer round the bow. */
function collarGeometry(L: number, B: number, F: number): BufferGeometry {
  const pts: Vector3[] = [];
  const N = 14;
  for (let i = 0; i <= N; i++) {
    const s = (i / N) * 0.985;
    const [b, , , sh] = section(s, B, F);
    pts.push(new Vector3(-b - 0.05, sh + 0.05, L / 2 + 0.15 - s * (L + 0.1)));
  }
  for (let i = N; i >= 0; i--) {
    const s = (i / N) * 0.985;
    const [b, , , sh] = section(s, B, F);
    pts.push(new Vector3(b + 0.05, sh + 0.05, L / 2 + 0.15 - s * (L + 0.1)));
  }
  return new TubeGeometry(new CatmullRomCurve3(pts, false, 'centripetal'), 120, 0.24, 14, false);
}

export interface TenderFinishes {
  /** Planks along the hull. */
  deck: Material;
  /** The console's grab rail. */
  steel: Material;
}
export type TenderSize = readonly [length: number, beam: number, freeboard: number];

/** Where the mooring lines are made fast, just inboard of the tube, in the hull's frame. */
export const cleats = ([L, B, F]: TenderSize): { bow: Vec3; stern: Vec3 } => ({
  bow: [-(B / 2 - 0.47), F + 0.2, -L / 2 + 0.5],
  stern: [B / 2 - 0.4, F + 0.2, L / 2 - 0.4],
});

/** The boat itself (hull, deck, collar, console, outboard) in its own frame: bow at -z, waterline at y = 0. */
export function createTender([L, B, F]: TenderSize, finishes: TenderFinishes) {
  const hull = new Group();
  hull.name = 'tender-hull';
  const white = new MeshPhysicalNodeMaterial({ color: 0xf4f5f2, roughness: 0.25, clearcoat: 0.6 });
  const tube = new MeshStandardNodeMaterial({ color: 0x3b4148, roughness: 0.75 });
  const dark = new MeshStandardNodeMaterial({ color: 0x1d1f22, roughness: 0.45, metalness: 0.2 });
  // Up close it writes depth, so its edges are shaded as its own surface.
  const glass = new MeshPhysicalNodeMaterial({ color: 0x9fb4bd, roughness: 0.05, transmission: 0.6, transparent: true, opacity: 0.5, side: DoubleSide });
  // The windshield as seen from afar: a plain transparent pane, with what the
  // transmissive one lets through (60% transmission at 50% opacity: 0.5 + 0.3 × tint).
  const glassFar = new MeshPhysicalNodeMaterial({ color: new Color(0x9fb4bd).multiplyScalar(0.54), roughness: 0.05, transparent: true, opacity: 0.37, depthWrite: false, side: DoubleSide });
  const add = (g: BufferGeometry, m: Material) => {
    const mesh = new Mesh(g, m);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    hull.add(mesh);
    return mesh;
  };
  add(deckGeometry(L, B, F), finishes.deck);
  add(collarGeometry(L, B, F), tube);
  // Center console with windshield, a bench seat and the outboard; console and bench stand on the floor.
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const geo = new BoxGeometry(w, h, d);
    geo.translate(x, y + h / 2, z);
    return geo;
  };
  const floorAt = (z: number) => deckY((L / 2 - z) / L, B, F);
  const consoleY = floorAt(0.1);
  add(mergeAll([hullGeometry(L, B, F), box(0.75, 0.92, 0.65, 0, consoleY, 0.1), box(0.9, 0.42, 0.5, 0, floorAt(1.05), 1.05)]), white);
  const windshield = box(0.72, 0.32, 0.03, 0, consoleY + 0.9, -0.18);
  const near = add(windshield, glass);
  near.name = WINDSHIELD;
  const far = add(windshield, glassFar);
  far.name = WINDSHIELD_FAR;
  far.visible = false;
  add(mergeAll([box(0.42, 0.55, 0.42, 0, 0.35, L / 2 + 0.2), box(0.22, 0.6, 0.22, 0, -0.25, L / 2 + 0.22)]), dark);
  add(tubeGeometry([0.25, consoleY + 0.92, 0.12], [-0.25, consoleY + 0.92, 0.12], 0.018, 8), finishes.steel);
  return {
    hull,
    /** Draws the windshield for an eye this far from the boat (m). */
    seenFrom(distance: number) {
      if (near.visible ? distance <= WINDSHIELD_NEAR_M + 2 : distance >= WINDSHIELD_NEAR_M - 2) return;
      near.visible = !near.visible;
      far.visible = !near.visible;
    },
    dispose: disposal(hull, [white, tube, dark, glass, glassFar]),
  };
}

const WINDSHIELD = 'tender-windscreen';
const WINDSHIELD_FAR = 'tender-windscreen-far';
/**
 * Beyond this the plain windshield is drawn (m, with a band either side so it does not flicker).
 * A transmissive material makes three copy the whole frame and build the copy's mip chain
 * whenever it is in view: at 1440p that was 12 render passes, a 37.5 MB texture and 3–4% of the
 * frame for a 0.7 m pane, which from 40 m is under 20 pixels wide.
 */
const WINDSHIELD_NEAR_M = 40;

/** Host supplies the local sea pose, with angles in degrees. The placement group stays fixed. */
export function createModel(options: Values = {}) {
  return visualModel(definition, options, ['length', 'beam', 'freeboard'], values => {
    const state = createState();
    const materials = createMaterials(state, { altitude: 0 });
    const boat = createTender(
      [Number(values.length), Number(values.beam), Number(values.freeboard)], { deck: materials.teakZ, steel: materials.steelGray },
    );
    const { hull } = boat;
    const rad = Math.PI / 180;
    return {
      group: hull,
      update(dt: number, v: Values) {
        updateState(state, dt, v);
        hull.position.set(Number(v.surgeX), Number(v.heave), Number(v.surgeZ));
        hull.rotation.set(Number(v.pitch) * rad, Number(v.yaw) * rad, Number(v.roll) * rad, 'YXZ');
        boat.seenFrom(Number(v.cameraDistance));
      },
      dispose() {
        boat.dispose();
        materials.dispose();
      },
    };
  });
}
