import { DoubleSide, Group, LatheGeometry, Vector2 } from 'three/webgpu';
import { finish, lamp, parts, pivot, type Point } from '@oilrig/geometry';
import type { CharacterModel } from '@oilrig/model-api';

export function createMedusa() {
  const body = new Group();
  const { add, oval, shaft, hoop, tube } = parts(body);
  const ink = finish(0x171732, 0.52, 0.22);
  const shell = finish(0x8462cf, 0.42, 0.25);
  const lilac = finish(0xc8acff);
  const gold = finish(0xe9964c, 0.62);
  const aqua = lamp(0x37ffde);
  const pi = Math.PI;
  const radial = (a: number, r: number, y: number): Point => [Math.sin(a) * r, y, Math.cos(a) * r];
  function ring(m: typeof ink, y: number, r: number, w: number) {
    hoop(m, [0, y, 0], r, w).rotation.x = pi / 2;
  }

  // Ceramic petals share a revolved bell profile. Open seams expose the light guide beneath.
  const profile = [[0.07, 1.62], [0.16, 1.615], [0.26, 1.59], [0.36, 1.54],
    [0.45, 1.465], [0.51, 1.38], [0.553, 1.28], [0.56, 1.235],
    [0.555, 1.22], [0.54, 1.215], [0.51, 1.23]].reverse().map(([r,y]) => new Vector2(r,y));
  shell.side = lilac.side = DoubleSide;
  const bell = pivot(body, [0, 1.21, 0], () => {
    oval(ink, [0, 1.26, 0], 0.535, 0.35, 0.535);
    ring(aqua, 1.222, 0.53, 0.013);
    ring(gold, 1.2, 0.51, 0.012);
    for (let i = 0; i < 12; i++) {
      const a = i * pi / 6;
      add(new LatheGeometry(profile, 16, a - pi / 12 + 0.009, pi / 6 - 0.018),
        i % 3 === 0 ? lilac : shell, [0, 0, 0]);
      oval(gold, radial(a, 0.554, 1.265), 0.016);
      for (let j = -1; j <= 1; j++) {
        oval(aqua, radial(a + j * 0.055, 0.497, 1.42 - Math.abs(j) * 0.014), 0.009);
      }
    }
    oval(gold, [0, 1.615, 0], 0.12, 0.023, 0.12);
    oval(aqua, [0, 1.632, 0], 0.072, 0.022, 0.072);
  });
  oval(ink, [0, 1.11, 0], 0.46, 0.26, 0.46);
  const optic = pivot(body, [0, 1.093, 0], () => {
    // Single gimballed optic and its two tiny rangefinders.
    for (const s of [-1, 1]) {
      oval(gold, [s * 0.245, 1.08, 0.383], 0.04);
      oval(aqua, [s * 0.25, 1.08, 0.405], 0.024);
    }
    oval(ink, [0, 1.093, 0.44], 0.163, 0.153, 0.09);
    hoop(gold, [0, 1.093, 0.488], 0.132, 0.016);
    hoop(aqua, [0, 1.093, 0.522], 0.095, 0.012);
    oval(ink, [0, 1.093, 0.52], 0.083, 0.083, 0.042);
    oval(aqua, [-0.02, 1.11, 0.559], 0.031);
  });
  ring(shell, 0.946, 0.344, 0.04);
  ring(aqua, 0.912, 0.316, 0.012);
  oval(lilac, [0, 0.89, 0], 0.24, 0.13, 0.24);
  // Each flexible probe takes a different path through the same rotating current.
  const probes: { a: number; base: Group; elbow: Group; wrist: Group }[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i + 0.5) * pi / 4;
    const h = 0.14 + 0.105 * (1 + Math.sin(3 * a));
    const p = radial(a, 0.283, 0.9);
    const tip = radial(a + 0.42, 0.43 + 0.13 * Math.cos(3 * a), h);
    const cable = [p, radial(a, 0.31, 0.79), radial(a + 0.14, 0.28, 0.64),
      radial(a + 0.35, 0.34, h + 0.13), tip];
    oval(gold, p, 0.052);
    const base = pivot(body, p, () => {
      tube(ink, cable.slice(0, 2), 0.029);
    });
    const elbow = pivot(body, cable[1], () => {
      tube(shell, cable.slice(1, 4), 0.033);
      oval(lilac, cable[1], 0.038);
    });
    const wrist = pivot(body, cable[3], () => {
      oval(lilac, cable[3], 0.038);
      tube(ink, cable.slice(3), 0.029);
      oval(gold, tip, 0.044);
      const end = radial(a + 0.48, Math.hypot(tip[0], tip[2]) + 0.021, h - 0.061);
      shaft(gold, tip, end, 0.041, 0.023);
      oval(aqua, end, 0.025);
    });
    elbow.attach(wrist);
    base.attach(elbow);
    probes.push({ a, base, elbow, wrist });
  }

  const update: CharacterModel['update'] = (_dt, { time, movement }) => {
    const t = time * pi / 4;
    const drift = Math.sin(2 * t);
    const thrust = Math.sin(8 * t);
    const pulse = 0.035 * drift + 0.085 * movement * thrust;
    bell.scale.set(1 - pulse, 1 + 1.4 * pulse, 1 - pulse);
    aqua.emissiveIntensity = 1.9 + 9 * pulse;
    // Bank into each pulse about the bell centre. The probes follow with increasing lag.
    body.rotation.set(movement * (0.29 + 0.055 * thrust), 0.14 * Math.sin(t), 0.06 * drift);
    body.position.set(0.07 * drift, 0.095 + 0.15 * movement + 0.056 * drift - 0.06 * movement * Math.cos(8 * t),
      -0.36 * movement + 0.045 * Math.cos(2 * t));
    optic.rotation.set(0.13 * Math.cos(3 * t) - 0.23 * movement, 0.4 * Math.sin(2 * t), 0);
    for (const { a, base, elbow, wrist } of probes) {
      const wave = (lag: number) => 0.13 * Math.sin(3 * t + a - lag)
        + movement * 0.21 * Math.sin(8 * t - lag + 0.35 * Math.cos(a));
      const curl = wave(0);
      base.rotation.set(-Math.cos(a) * curl + 0.24 * movement, 0, Math.sin(a) * curl);
      elbow.rotation.set(-Math.cos(a) * wave(1) + 0.22 * movement, 0, Math.sin(a) * wave(1));
      wrist.rotation.set(-1.9 * Math.cos(a) * wave(2), 0, 1.9 * Math.sin(a) * wave(2));
    }
  };
  // Keep host placement independent of the animated local transform.
  return { group: new Group().add(body), update };
}
