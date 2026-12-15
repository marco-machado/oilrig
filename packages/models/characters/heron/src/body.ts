import { Group } from 'three/webgpu';
import { finish, lamp, parts, pivot, type Point } from '@oilrig/geometry';
import type { CharacterModel } from '@oilrig/model-api';

export function createHeron() {
  const body = new Group();
  const { oval, shaft, tube, hoop } = parts(body);
  const pearl = finish(0xf7f3df, 0.19, 0.26);
  const navy = finish(0x132642, 0.48);
  const blue = finish(0x235891, 0.4);
  const steel = finish(0x8099ad, 0.74);
  const orange = finish(0xff6413);
  const iris = lamp(0xffbd32);

  const legs: { s: number; upper: Group; lower: Group; foot: Group; wing: Group }[] = [];
  // A swept keel with shingled flight panels on either side.
  oval(navy, [0, 0.96, -0.075], 0.232, 0.215, 0.44).rotation.x = 0.17;
  oval(pearl, [0, 1.02, -0.075], 0.259, 0.217, 0.455).rotation.x = 0.13;
  for (const s of [-1, 1]) {
    const wing = pivot(body, [s * 0.25, 1.04, 0.06], () => {
      for (let i = 0; i < 5; i++) {
        const panel = oval([navy, blue, steel, pearl, pearl][i],
          [s * (0.16 + i * 0.026), 1.083 - i * 0.018, -0.38 + i * 0.093],
          0.052, 0.089 + i * 0.008, 0.34 - i * 0.026);
        panel.rotation.set(0.27 + i * 0.05, s * 0.11, s * 0.16);
      }
    });
    const pin = (y: number, z: number, x: number, radius: number) => {
      const a: Point = [s * x, y, z];
      const b: Point = [s * (x + radius * 0.9), y, z];
      shaft(navy, a, b, radius);
      shaft(orange, b, [s * (Math.abs(b[0]) + 0.012), y, z], radius * 0.71);
      oval(steel, [s * (Math.abs(b[0]) + 0.01), y, z], radius * 0.33);
    };
    pin(1.04, 0.06, 0.27, 0.066);
    // Staggered footfalls, rear-facing hocks and three splayed toes per foot.
    const hip: Point = [s * 0.124, 0.904, 0];
    const knee: Point = [s * 0.143, 0.535, -0.155 - s * 0.055];
    const ankle: Point = [s * 0.156, 0.075, 0.015 - s * 0.11];
    const upper = pivot(body, hip, () => {
      shaft(navy, hip, knee, 0.068, 0.039);
      shaft(blue, hip, knee, 0.073, 0.026);
    });
    const lower = pivot(body, knee, () => {
      oval(navy, knee, 0.061);
      pin(knee[1], knee[2], 0.17, 0.042);
      shaft(steel, knee, ankle, 0.029, 0.022);
      shaft(orange, knee, [s * 0.15, 0.304, (knee[2] + ankle[2]) / 2], 0.039, 0.03);
    });
    const foot = pivot(body, ankle, () => {
      oval(navy, ankle, 0.056, 0.061, 0.067);
      for (const t of [-1, 0, 1]) {
        const toe: Point = [ankle[0] + t * 0.091, 0.022, ankle[2] + (t ? 0.146 : 0.211)];
        shaft(orange, ankle, toe, 0.027, 0.016);
        oval(navy, toe, 0.023, 0.022, 0.038);
      }
      shaft(navy, ankle, [ankle[0], 0.023, ankle[2] - 0.111], 0.032, 0.023);
    });
    legs.push({ s, upper, lower, foot, wing });
  }

  const neck: Point[] = [[0, 1.016, 0.203], [0, 1.169, 0.307], [0, 1.298, 0.284],
    [0, 1.49, 0.125], [0, 1.622, 0.111], [0, 1.737, 0.235]];
  const throat = pivot(body, neck[0], () => {
    tube(navy, neck, 0.079);
    tube(pearl, neck.slice(0, 3), 0.112);
    tube(pearl, neck.slice(3), 0.088);
    for (const s of [-1, 1]) {
      tube(steel, neck.map(([_, y, z]) => [s * 0.077, y, z - 0.014]), 0.014);
      oval(orange, [s * 0.084, 1.495, 0.127], 0.015, 0.037, 0.037);
    }
  });

  // The head turns toward the viewer, away from the wing line.
  const head = new Group();
  body.add(head);
  head.position.set(0, 1.762, 0.257);
  head.rotation.set(0.1, 0.24, -0.08);
  const h = parts(head);
  h.oval(navy, [0, 0, 0], 0.153, 0.134, 0.238);
  h.oval(pearl, [0, 0.052, -0.023], 0.164, 0.114, 0.25);
  h.oval(pearl, [0, -0.072, 0.011], 0.132, 0.069, 0.191);
  for (const s of [-1, 1]) {
    h.oval(blue, [s * 0.056, 0.069, -0.24], 0.035, 0.041, 0.221).rotation.x = 0.16;
    h.oval(navy, [s * 0.134, 0.006, 0.058], 0.052, 0.093, 0.103);
    const eye: Point = [s * 0.178, 0.008, 0.06];
    h.hoop(steel, eye, 0.067, 0.009).rotation.y = Math.PI / 2;
    h.oval(iris, eye, 0.019, 0.059, 0.059);
    h.oval(navy, [s * 0.193, 0.009, 0.072], 0.012, 0.036, 0.036);
    h.oval(iris, [s * 0.204, 0.021, 0.08], 0.009);
  }
  h.shaft(orange, [0, -0.012, 0.158], [0, -0.048, 0.583], 0.085, 0.004).scale.z = 0.78;
  h.shaft(navy, [0, -0.062, 0.169], [0, -0.053, 0.575], 0.052, 0.003).scale.z = 0.47;
  const collar = hoop(orange, [0, 1.309, 0.274], 0.102, 0.015);
  collar.rotation.x = 0.98;
  throat.attach(collar);
  throat.attach(head);
  const trunk = new Group();
  body.add(trunk);
  const joints = new Set(legs.flatMap(({ upper, lower, foot }) => [upper, lower, foot]));
  for (const child of [...body.children]) {
    if (child !== trunk && !(child instanceof Group && joints.has(child))) trunk.attach(child);
  }

  const update: CharacterModel['update'] = (_dt, { time, movement }) => {
    const t = time * Math.PI / 4;
    const gait = 5 * t;
    const peck = Math.pow(Math.max(0, Math.sin(2 * t)), 6) * (1 - movement);
    const bob = Math.sin(gait) ** 2;
    const rise = 0.009 * Math.sin(2 * t) - 0.035 * peck + movement * (0.038 * bob - 0.032);
    trunk.position.y = rise;
    throat.rotation.x = 0.44 * peck + movement * (0.12 - 0.075 * Math.cos(2 * gait));
    head.rotation.set(0.1 + 0.38 * peck - 0.05 * movement * Math.sin(2 * gait),
      0.24 + (1 - movement) * 0.47 * Math.sin(t), -0.08 + 0.11 * Math.cos(3 * t));

    for (const { s, upper, lower, foot, wing } of legs) {
      wing.rotation.y = -s * (0.065 + 0.045 * Math.sin(2 * t) + movement * (0.18 + 0.1 * bob));
      wing.rotation.x = 0.075 * Math.sin(2 * t) + 0.2 * movement * bob;
      const step = s * Math.sin(gait);
      const lift = Math.max(0, step) ** 2 * movement;
      const z = 0.015 - s * (0.11 * (1 - movement) + 0.235 * movement * Math.cos(gait));
      foot.position.set(s * 0.156, 0.075 + 0.21 * lift, z);
      foot.rotation.x = lift * (0.32 - 0.38 * s * Math.cos(gait));
      // Solve the rear-facing hock in the sagittal plane, keeping the supporting sole flat.
      const hipY = 0.904 + rise;
      const dy = hipY - foot.position.y;
      const d = Math.hypot(dy, z);
      const a = Math.hypot(0.369, 0.155 + s * 0.055);
      const b = Math.hypot(0.46, 0.17 - s * 0.055);
      const along = (a * a + d * d - b * b) / (2 * d);
      const bend = Math.sqrt(Math.max(0, a * a - along * along));
      const ky = hipY - (dy * along + z * bend) / d;
      const kz = (z * along - dy * bend) / d;
      upper.position.y = hipY;
      upper.rotation.x = Math.atan2(-kz, hipY - ky) - Math.atan2(0.155 + s * 0.055, 0.369);
      lower.position.set(s * 0.143, ky, kz);
      lower.rotation.x = Math.atan2(kz - z, ky - foot.position.y) + Math.atan2(0.17 - s * 0.055, 0.46);
    }
  };
  // Keep host placement independent of the animated local transform.
  return { group: new Group().add(body), update };
}
