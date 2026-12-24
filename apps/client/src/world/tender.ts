import { Group, type InstancedMesh, type Object3D, Vector3, type WebGPURenderer } from 'three/webgpu';
import { createMooringLines } from '@oilrig/deck-equipment';
import { disposeGeometry } from '@oilrig/geometry/finishes';
import { type Ocean, WaveSampler } from '@oilrig/ocean';
import { cleats, createTender, type TenderFinishes } from '@oilrig/tender';
import { DIMS, type Vec3, type VesselDef } from '@oilrig/shared';
import type { MaterialSet } from './materials.ts';

/** The game's teak runs along the world's x, and so does the moored hull: its planks lie from bow to stern. */
export const tenderFinishes = ({ teak, steelGray }: MaterialSet): TenderFinishes => ({ deck: teak, steel: steelGray });

// A rigid-inflatable tender moored at the boat landing. Its heave, pitch and roll follow
// the ocean heights read back from the GPU at five points around the hull.

/** How light the lines are (linear): weathered darker than the package's new rope. */
const ROPE_SHADE = 0.5625;

/** The mooring lines from the hull's cleats to the landing edge, in world space. */
export class MooringLines {
  readonly mesh: InstancedMesh;
  private readonly hull: Object3D;
  private readonly ends: Array<{ cleat: Vec3; bollard: Vector3 }>;
  private readonly hang: ReturnType<typeof createMooringLines>['hang'];
  private readonly cleat = new Vector3();

  constructor(def: VesselDef, materials: MaterialSet, hull: Object3D) {
    this.hull = hull;
    const { bow, stern } = cleats(def.size);
    const reach = def.size[0] / 2;
    const bollard = (dx: number) => new Vector3(def.position[0] + dx, DIMS.LANDING.top + 0.15, DIMS.LANDING.z1);
    this.ends = [
      { cleat: bow, bollard: bollard(-reach - 0.6) },
      { cleat: stern, bollard: bollard(reach + 0.4) },
    ];
    const { mesh, hang } = createMooringLines(materials.fabric, this.ends.length, ROPE_SHADE);
    this.mesh = mesh;
    this.hang = hang;
    // Compiled with the rest at startup, wherever the first frame looks.
    this.mesh.frustumCulled = false;
  }

  /** Lays the lines out from where the hull is now. */
  update() {
    this.ends.forEach(({ cleat, bollard }, line) => this.hang(line, this.hull.localToWorld(this.cleat.set(...cleat)), bollard));
  }
}

interface Spring {
  x: number;
  v: number;
}
/** Seconds between readbacks of the wave heights: about 20 a second, every third frame at 60 Hz. */
const SAMPLE_EVERY_S = 0.045;

const spring = (s: Spring, target: number, k: number, damping: number, dt: number) => {
  const a = k * (target - s.x) - damping * s.v;
  s.v += a * dt;
  s.x += s.v * dt;
};

export class Tender {
  readonly group = new Group();
  readonly sampler: WaveSampler;
  /** Seconds until the next readback. */
  private sampleIn = 0;
  private readonly hull: Group;
  private readonly def: VesselDef;
  private readonly heave: Spring = { x: 0, v: 0 };
  private readonly pitch: Spring = { x: 0, v: 0 };
  private readonly roll: Spring = { x: 0, v: 0 };
  private readonly surgeX: Spring = { x: 0, v: 0 };
  private readonly surgeZ: Spring = { x: 0, v: 0 };
  private readonly ropes: MooringLines;
  private readonly boat: ReturnType<typeof createTender>;
  private time = 0;
  /** Latest sampled surface heights at bow, stern, port, starboard, centre (for tests and debugging). */
  readonly heights = new Float32Array(5);

  constructor(renderer: WebGPURenderer, ocean: Ocean, def: VesselDef, materials: MaterialSet) {
    this.def = def;
    this.sampler = new WaveSampler(renderer, ocean.sim.cascades, 5);
    this.boat = createTender(def.size, tenderFinishes(materials));
    this.hull = this.boat.hull;
    this.hull.rotation.order = 'YXZ';
    this.group.add(this.hull);
    this.group.position.set(def.position[0], 0, def.position[2]);
    this.group.rotation.y = def.rotationY;
    this.group.name = 'tender';
    this.ropes = new MooringLines(def, materials, this.hull);
  }

  /** Mooring lines live in world space next to the boat. */
  get lines() {
    return this.ropes.mesh;
  }

  /** `eye`: where the camera is, which decides how the windscreen is drawn. */
  update(dt: number, eye: Vector3) {
    this.time += dt;
    this.boat.seenFrom(eye.distanceTo(this.group.position));
    const [L, B] = this.def.size;
    // Sample around the hull's current footprint (in world space).
    const c = Math.cos(this.def.rotationY);
    const s = Math.sin(this.def.rotationY);
    const ox = this.def.position[0] + this.surgeX.x;
    const oz = this.def.position[2] + this.surgeZ.x;
    const half = L * 0.42;
    const side = B * 0.45;
    // Bow, stern, port, starboard, centre.
    this.sampler.setPoint(0, ox - half * s, oz - half * c);
    this.sampler.setPoint(1, ox + half * s, oz + half * c);
    this.sampler.setPoint(2, ox - side * c, oz + side * s);
    this.sampler.setPoint(3, ox + side * c, oz - side * s);
    this.sampler.setPoint(4, ox, oz);
    // The swell under a hull changes over seconds and the springs below smooth what arrives, so
    // the heights need not be read back (a compute pass, a copy and a map) every frame.
    this.sampleIn -= dt;
    if (this.sampleIn <= 0) {
      this.sampleIn = SAMPLE_EVERY_S;
      this.sampler.update();
    }
    const r = this.sampler.result;
    for (let i = 0; i < 5; i++) this.heights[i] = r[i * 3];
    if (this.sampler.readbacks > 0) {
      const [bow, stern, port, stb, mid] = this.heights;
      const meanH = (bow + stern + port + stb + 2 * mid) / 6;
      spring(this.heave, meanH, 9, 3.2, dt);
      // Nose up when the water under the bow is higher (rotation.x positive lifts the -z bow).
      // A hull spans several metres, so it follows the long swell more than the chop.
      spring(this.pitch, 0.7 * Math.atan2(bow - stern, L * 0.84), 7, 3.0, dt);
      // Rolls towards the lower side: rotation.z positive lifts +x (starboard).
      spring(this.roll, 0.6 * Math.atan2(stb - port, B * 0.9), 10, 2.6, dt);
      const clamp = (v: number) => Math.max(-0.6, Math.min(0.6, v));
      spring(this.surgeX, clamp(r[12 + 1] * 0.6), 1.2, 1.4, dt);
      spring(this.surgeZ, clamp(r[12 + 2] * 0.6), 1.2, 1.4, dt);
    }
    this.group.position.set(ox, this.heave.x, oz);
    this.hull.rotation.set(this.pitch.x, 0, this.roll.x + 0.012 * Math.sin(this.time * 0.7));
    this.hull.rotation.y = 0.03 * Math.sin(this.time * 0.13) + 0.02 * Math.sin(this.time * 0.31);
    this.group.updateMatrixWorld(true);
    this.ropes.update();
  }

  /** Takes the boat and its lines out of the scene. The finishes stay with the caller. */
  dispose() {
    this.sampler.dispose();
    this.group.removeFromParent();
    this.boat.dispose();
    disposeGeometry(this.ropes.mesh);
  }

  /** For tests: the boat's heave/pitch/roll and how often the GPU heights arrived. */
  get state() {
    return {
      heave: this.heave.x,
      pitch: this.pitch.x,
      roll: this.roll.x,
      readbacks: this.sampler.readbacks,
      heights: [...this.heights],
    };
  }
}
