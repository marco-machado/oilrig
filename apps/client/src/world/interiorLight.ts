import {
  ArrayCamera,
  HalfFloatType,
  NearestFilter,
  type Object3D,
  PerspectiveCamera,
  RenderTarget,
  type Scene,
  Vector3,
  Vector4,
  type WebGPURenderer,
} from 'three/webgpu';
import { LightProbeGrid } from 'three/addons/lighting/LightProbeGrid.js';
import { replaceSunLights, restoreSunLights } from 'three/addons/lighting/LightProbeGridUtils.js';
import { DIMS } from '@oilrig/shared';
import type { OceanSky } from '@oilrig/sky';

// Each probe renders the scene six times (a cube map), and every bake() call also re-renders
// the bake light's shadow map and repacks the grid, whatever the number of probes. Measured on
// three r187 (1440p High, M5 Pro; docs/performance.md): with one probe a call the frames of a
// re-bake are ~0.5 ms longer than the rest (no frame cap) and the grid takes 135 frames; with two
// they are ~1.1 ms longer, and both the time and the main-thread work halve (97 → 53 ms of bake()
// per re-bake). Four or eight per call cost 2–4 ms a frame.
const PER_FRAME = 2;
const MIN_INTERVAL_MS = 20_000;
const JUMP_INTERVAL_MS = 2_000;
const BAKE = { cubemapSize: 16, near: 0.05, far: 80 };
/** three r187 captures 8 probes per render: 8 × 6 cube faces of one ArrayCamera. */
const PROBES_PER_CAPTURE = 8;

/** The parts of three's LightProbeGrid the precompile copies (private in r187). */
interface BakeInternals {
  _updateBounceGrid(renderer: WebGPURenderer, scene: Scene, pass: number, start: number): void;
  _bounceGrid: Object3D | null;
}

/**
 * Bounce light inside the Bridge from a grid of irradiance probes. The grid is
 * re-baked a few probes per frame whenever the sun has moved or the sky changed, so
 * the cost is spread out and no single frame stalls.
 */
export class InteriorLight {
  private readonly grid: LightProbeGrid;
  private readonly renderer: WebGPURenderer;
  private readonly scene: Scene;
  private readonly sky: OceanSky;
  private readonly hidden: Object3D[];
  private cursor = -1;
  private readonly total: number;
  private readonly lastSun = new Vector3(0, -1, 0);
  private lastCloud = -1;
  private lastNight = -1;
  private lastDirect = -1;
  private lastBake = -Infinity;

  constructor(renderer: WebGPURenderer, scene: Scene, sky: OceanSky, hiddenDuringBake: Object3D[]) {
    this.renderer = renderer;
    this.scene = scene;
    this.sky = sky;
    this.hidden = hiddenDuringBake;
    const P = DIMS.BRIDGE;
    // The whole room: since three r187 the grid lights only what is inside its box (there is
    // no falloff beyond it), and the probes sit half a cell in from the box's faces.
    const w = P.x1 - P.x0;
    const h = P.height;
    const d = P.z1 - P.z0;
    this.grid = new LightProbeGrid(w, h, d, 9, 3, 5);
    this.grid.position.set((P.x0 + P.x1) / 2, P.floor + P.height / 2, (P.z0 + P.z1) / 2);
    this.grid.updateBoundingBox();
    // Half of the 0.8 used up to r186: there the floor and ceiling lay 0.4 m outside the grid's
    // box, halfway through its 0.8 m falloff, so they got half the bounce light. Now they are
    // inside the box and get all of it.
    this.grid.intensity = 0.4;
    this.total = 9 * 3 * 5;
    scene.add(this.grid);
  }

  /**
   * Builds the bake's pipelines in the background, before the first bake. The bake lights the
   * scene differently (the sun swapped for a directional light, this grid hidden and an unlit
   * copy of it added for bounce light), so it needs pipelines of its own: built by the first
   * bake, one at a time, they froze a cold start for ~17 s. This copies three r187's capture
   * setup (see docs/startup-shader-compile.md); if three changes it, the bake compiles its own
   * pipelines again, slowly but correctly.
   */
  async compileAsync() {
    const size = BAKE.cubemapSize;
    const compileTarget = new RenderTarget(6 * size, PROBES_PER_CAPTURE * size, {
      type: HalfFloatType,
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      generateMipmaps: false,
    });
    const faces: PerspectiveCamera[] = [];
    for (let i = 0; i < PROBES_PER_CAPTURE * 6; i++) {
      const face = new PerspectiveCamera(90, 1, BAKE.near, BAKE.far);
      face.viewport = new Vector4((i % 6) * size, Math.floor(i / 6) * size, size, size);
      face.position.copy(this.grid.position);
      face.updateMatrixWorld();
      faces.push(face);
    }
    const grid = this.grid as unknown as BakeInternals;
    const visibility = this.hidden.map((o) => o.visible);
    for (const o of this.hidden) o.visible = false;
    const gridVisible = this.grid.visible;
    this.grid.visible = false;
    // In the bake's own order: the lights' order in the scene is part of the shaders' cache key,
    // and the other way round the first bake built every pipeline again.
    const replaced = replaceSunLights(this.scene);
    grid._updateBounceGrid(this.renderer, this.scene, 0, 0);
    const target = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(compileTarget);
    try {
      await this.renderer.compileAsync(this.scene, new ArrayCamera(faces));
    } finally {
      this.renderer.setRenderTarget(target);
      compileTarget.dispose();
      if (replaced) restoreSunLights(this.scene, replaced);
      grid._bounceGrid?.removeFromParent();
      this.grid.visible = gridVisible;
      this.hidden.forEach((o, i) => (o.visible = visibility[i]));
    }
  }

  /** Describes the probes baked this frame (range and time), or null when none were. */
  update(sunDir: Vector3, cloudCover: number, nightLights = 0, directLight = 1): string | null {
    const now = performance.now();
    if (this.cursor < 0) {
      const angle = this.lastSun.angleTo(sunDir);
      const dCloud = Math.abs(this.lastCloud - cloudCover);
      const dNight = Math.abs(this.lastNight - nightLights);
      const dDirect = this.lastDirect >= 0 ? Math.abs(this.lastDirect - directLight) : 0;
      const bigJump = angle > 0.35 || dNight > 0.4 || dDirect > 0.4;
      const drifted = angle > 0.05 || dCloud > 0.1 || dNight > 0.15 || dDirect > 0.25;
      const interval = bigJump ? JUMP_INTERVAL_MS : MIN_INTERVAL_MS;
      if (!drifted || now - this.lastBake < interval) return null;
      this.lastSun.copy(sunDir);
      this.lastCloud = cloudCover;
      this.lastNight = nightLights;
      this.lastDirect = directLight;
      this.lastBake = now;
      this.cursor = 0;
    }
    const start = this.cursor;
    const count = Math.min(PER_FRAME, this.total - start);
    const visibility = this.hidden.map((o) => o.visible);
    for (const o of this.hidden) o.visible = false;
    const t0 = performance.now();
    try {
      this.sky.withoutFlashes(() => this.grid.bake(this.renderer, this.scene, { start, count, ...BAKE }));
    } finally {
      this.hidden.forEach((o, i) => (o.visible = visibility[i]));
    }
    const bakeMs = performance.now() - t0;
    this.cursor += PER_FRAME;
    if (this.cursor >= this.total) this.cursor = -1;
    return `probe bake ${start}–${start + count} of ${this.total}, bake() ${bakeMs.toFixed(0)} ms`;
  }
}
