import { CylinderGeometry, Group, type Material, Mesh, Vector3 } from 'three/webgpu';
import { dimensions as D } from './definition.ts';
import { Fittings, piping, surface } from '@oilrig/geometry';
import { beam, crown, halfWidthAt, nose, shell, sill } from './airframe.ts';
import type { Finishes } from './finishes.ts';

// The Manta's cabin: two seats side by side, the pilot on the left with the flight display
// ahead of them, a centre console, the dash under the canopy and the lining.

const { PI, sin, cos, abs, sqrt } = Math;
const tau = 2 * PI;
const signed = (x: number, p: number) => Math.sign(x) * abs(x) ** p;
/** How far each seat sits from the centreline. */
const seatX = D.seats[1][0];
/** The flight display's glass (m): what is drawn on it has this shape. */
const DISPLAY = { width: 0.53, height: 0.177 } as const;
export const displayAspect = DISPLAY.width / DISPLAY.height;

// Soft radiused profiles, with separate longitudinal and transverse fullness.
function pad(x: number, y: number, z: number, w: number, h: number, d: number, tilt = 0, p = 0.44) {
  return surface(40, 20, (u, v) => {
    const a = u * tau, b = (v - 0.5) * PI, r = signed(cos(b), p);
    const dy = h * signed(sin(b), p);
    return new Vector3(x + w * r * signed(cos(a), p), y + dy, z + d * r * signed(sin(a), p) + dy * tilt);
  });
}

function emblem(parts: Fittings, m: Finishes, x: number, y: number, z: number, size: number, back = false) {
  for (const s of [-1, 1]) for (const t of [-1, 1]) {
    parts.add(back ? m.leather : m.alloy, surface(16, 4, (u, v) => new Vector3(
      x + s * size * u, y + t * size * 0.42 * (1 - u) ** 2 * v,
      z + (back ? -1 : 1) * (1 - u) * (1 - v) * 0.009)));
  }
}

function seat(side: number, m: Finishes) {
  const parts = new Fittings();
  // The centre upholstery is inset between a pair of swept leather bolsters.
  const back = (u: number, v: number) => {
    const x = (u - 0.5) * (0.434 - 0.083 * v);
    return new Vector3(x, 0.913 + 0.723 * v, -0.613 + 0.153 * v - 0.53 * x * x - 0.014 * sin(v * PI * 2));
  };
  parts.add(m.carbon, pad(0, 1.23, -0.365, 0.329, 0.482, 0.111, 0.23),
    pad(0, 0.795, -0.78, 0.343, 0.088, 0.39), pad(0, 0.72, -0.77, 0.235, 0.122, 0.265));
  parts.add(m.leather, pad(0, 1.272, -0.381, 0.298, 0.397, 0.081, 0.23),
    pad(0, 0.872, -0.807, 0.321, 0.101, 0.35), pad(0, 1.789, -0.335, 0.185, 0.136, 0.096, 0.12));
  parts.add(m.insert, surface(42, 48, back), surface(40, 36, (u, v) => new Vector3(
    (u - 0.5) * 0.446, 0.964 + 0.021 * sin(PI * v) + 0.005 * (u - 0.5) ** 2, -1.11 + 0.55 * v)));
  parts.add(m.seal, pad(0, 1.65, -0.328, 0.11, 0.058, 0.062));
  emblem(parts, m, 0, 1.79, -0.432, 0.042, true);
  for (const s of [-1, 1]) {
    parts.add(m.leather, surface(32, 44, (u, v) => {
      const w = sin(PI * v) ** 0.39;
      return new Vector3(s * (0.267 - 0.052 * v + 0.079 * w * cos(u * tau)),
        0.88 + 0.793 * v, -0.597 + 0.178 * v + w * 0.117 * sin(u * tau));
    }), pad(s * 0.271, 0.929, -0.812, 0.075, 0.095, 0.32, 0, 0.68));
    parts.add(m.stitch, piping(v => back(s > 0 ? 1 : 0, v), 46, 0.0019),
      piping(v => new Vector3(s * 0.131, 1.789 + 0.125 * signed(sin((v - 0.5) * PI), 0.44),
        -0.335 - 0.092 * cos((v - 0.5) * PI) ** 0.44 + 0.015 * signed(sin((v - 0.5) * PI), 0.44)), 36, 0.0018));
    parts.add(m.alloy, piping(t => new Vector3(s * (0.328 - 0.045 * t), 1.07 + 0.546 * t, -0.521 + 0.134 * t), 24, 0.005));
  }
  const belt = (u: number, v: number) => new Vector3(side * (0.25 + 0.07 * (u - 0.5) + 0.02 * sin(PI * v)),
    0.906 + 0.736 * v, -0.825 + 0.409 * v - 0.053 * sin(PI * v) - 0.007 * sin(PI * u));
  parts.add(m.webbing, surface(8, 46, belt));
  parts.add(m.seal, pad(side * 0.25, 1.0, -0.78, 0.037, 0.042, 0.027, 0.37));
  parts.add(m.alloy, pad(side * 0.25, 1.642, -0.411, 0.051, 0.019, 0.061),
    pad(-side * 0.335, 1.005, -0.677, 0.033, 0.056, 0.05, -0.19));
  parts.add(m.seal, pad(-side * 0.335, 0.98, -0.675, 0.036, 0.07, 0.055, -0.19));
  const group = parts.build(side < 0 ? 'Pilot seat' : 'Passenger seat');
  group.position.x = side * seatX;
  return group;
}

function centreConsole(parts: Fittings, m: Finishes) {
  parts.add(m.carbon, pad(0, 0.826, -0.867, 0.11, 0.302, 0.602));
  parts.add(m.suede, pad(0, 1.092, -0.88, 0.113, 0.075, 0.572, 0, 0.27));
  for (const s of [-1, 1]) parts.add(m.stitch, piping(t => new Vector3(s * 0.086, 1.164, -0.429 - 0.89 * t), 18, 0.0014));
  parts.add(m.alloy, pad(0, 1.162, -1.279, 0.082, 0.008, 0.098));
  const dial = (r: number, y: number, h: number) => new CylinderGeometry(r, r, h, 72).translate(0, y, -1.28);
  parts.add(m.alloy, dial(0.056, 1.187, 0.033), surface(240, 3, (u, v) => {
    const r = 0.0565 + 0.001 * cos(120 * PI * u);
    return new Vector3(r * cos(tau * u), 1.174 + 0.026 * v, -1.28 + r * sin(tau * u));
  }));
  parts.add(m.hull, dial(0.051, 1.204, 0.003));
  parts.add(m.ice, piping(t => new Vector3(0, 1.206, -1.325 + t * 0.016), 4, 0.001));
}

function fasciaDepth(x: number, y: number) {
  return -1.757 + 0.112 * x * x + 0.196 * x ** 6 + (1.34 - y) * 0.25;
}

/** The pilot's display in its bezel. Returns the glass, which shows `display`. */
function instruments(parts: Fittings, m: Finishes, display: Material) {
  const cols = 84, rows = 16;
  const panel = (w: number, h: number, depth: number) => surface(cols, rows, (u, v) => {
    const x = (u - 0.5) * w, r = 0.049;
    const edge = Math.max(0, abs(x) - w / 2 + r);
    const y = (v - 0.5) * (h - 2 * (r - sqrt(Math.max(0, r * r - edge * edge))));
    return new Vector3(x - seatX, 1.153 + y, fasciaDepth(x - seatX, 1.153 + y) + 0.008 + depth);
  });
  parts.add(m.seal, panel(0.551, 0.191, -0.002));
  parts.add(m.alloy, panel(0.543, 0.189, 0));
  const glass = panel(DISPLAY.width, DISPLAY.height, 0.003);
  // The glass's ends are rounded, where its rows draw together: map the picture by height, so
  // it keeps its proportions there and loses only its corners.
  const { position, uv } = glass.attributes;
  for (let i = 0; i < uv.count; i++) uv.setY(i, 0.5 + (position.getY(i) - 1.153) / DISPLAY.height);
  const screen = new Mesh(glass, display);
  screen.name = 'Pilot flight display';
  screen.castShadow = false;
  screen.receiveShadow = true;
  // A few points round its edge, for asking whether a camera sees all of it.
  const rim = [0, cols / 2, cols].flatMap((i) => [0, rows / 2, rows].map((j) => new Vector3().fromBufferAttribute(position, j * (cols + 1) + i)));
  return { screen, rim };
}

function dash(parts: Fittings, m: Finishes, display: Material) {
  // All the inlays follow one double arch, sweeping back into the doors.
  const profile = (u: number) => {
    const x = (u - 0.5) * 2.12, lobe = sin(PI * abs(x)) ** 2;
    return { x, y: 1.346 + 0.041 * lobe - 0.083 * x ** 6, z: fasciaDepth(x, 1.34) };
  };
  const face = (u: number, v: number) => {
    const { x, y, z } = profile(u);
    const bottom = 1.016 - 0.041 * sin(PI * x) ** 2 - 0.035 * x ** 6;
    const height = bottom + (y - 0.086 - bottom) * v;
    // Tuck the lower trim inward where the side lining curves under the sill.
    const inset = 0.038 * (x / 1.06) ** 10 * (1 - v);
    return new Vector3(x * (1 - inset), height, z + (1.34 - height) * 0.25);
  };
  const light = (u: number, v: number) => {
    const { x, y, z } = profile(u);
    return new Vector3(x, y - 0.086 + v * 0.063, z + (1.426 - y - v * 0.063) * 0.25);
  };
  parts.add(m.carbon, surface(124, 14, face));
  parts.add(m.flute, surface(160, 10, light));
  for (const v of [0, 1]) parts.add(m.alloy, piping(t => light(t, v), 128, v ? 0.009 : 0.004));
  parts.add(m.alloy, piping(t => face(t, 0), 128, 0.005));
  // Continue the brow all the way to the windshield seal. Use the same sections
  // as the glass so the deck narrows with the nose and cannot cross the canopy.
  const deck = (u: number, v: number) => {
    const lip = light(u, 1);
    const t = 1 - (1 - v) ** 2;
    const z = lip.z + (nose - lip.z) * t;
    const f = lip.x / beam(lip.z);
    const ratio = f + (0.994 * (2 * u - 1) - f) * t;
    const depth = (crown(z) - sill(z)) * sqrt(1 - ratio ** 2);
    const start = (lip.y - sill(lip.z)) / ((crown(lip.z) - sill(lip.z)) * sqrt(1 - f * f));
    const rise = start * (1 - t) + 0.19 * t + 0.07 * sin(PI * sqrt(t));
    return new Vector3(beam(z) * ratio, sill(z) + depth * rise, z);
  };
  parts.add(m.suede, surface(128, 64, deck));
  // Recessed demister slots follow the sweep of the glass.
  for (const side of [-1, 1]) {
    for (const row of [0, 1]) parts.add(m.seal, surface(64, 4, (u, v) => {
      const p = deck(0.5 + side * (0.044 + 0.319 * u), 0.257 - 0.067 * u * u
        + row * 0.013 + 0.006 * (v - 0.5) * sin(PI * u) ** 0.35);
      p.y += 0.0012;
      return p;
    }));
  }
  // Wrap the instrument panel into the doors. All three materials follow the
  // same return so the inlay and its edging stay continuous around the corners.
  for (const end of [0, 1]) {
    const side = 2 * end - 1;
    const corner = (p: Vector3, u: number, drop: number) => {
      const blend = 1 - (1 - u) ** 7;
      const z = p.z + (0.022 - p.z) * u;
      const y = p.y + (sill(z) - drop - p.y) * blend;
      const inset = halfWidthAt(p.y, p.z) - abs(p.x);
      return new Vector3(side * (halfWidthAt(y, z) - inset - (0.052 - inset) * blend), y, z);
    };
    const inlay = (u: number, v: number) => corner(light(end, v), u, 0.115 - 0.041 * v);
    const panel = (u: number, v: number) => corner(face(end, v), u, 0.297 - 0.182 * v);
    const cap = (p: Vector3, v: number) => p.lerp(
      new Vector3(side * 0.989 * beam(p.z), sill(p.z), p.z), v);
    parts.add(m.suede, surface(64, 8, (u, v) => cap(deck(end, u), v)),
      surface(80, 8, (u, v) => cap(inlay(u, 1), v)));
    parts.add(m.carbon, surface(72, 14, panel));
    parts.add(m.flute, surface(80, 8, inlay));
    for (const v of [0, 1]) parts.add(m.alloy, piping(t => inlay(t, v), 80, v ? 0.009 : 0.004));
    parts.add(m.alloy, piping(t => panel(t, 0), 80, 0.005));
  }
  parts.add(m.suede, surface(116, 12, (u, v) => {
    const p = face(u, 0);
    p.y += (0.598 - p.y) * v;
    p.z -= 0.194 * v;
    p.x = Math.sign(p.x) * Math.min(abs(p.x), 0.968 * halfWidthAt(p.y, p.z));
    return p;
  }));
  for (let i = 0; i < 148; i++) {
    parts.add(m.stitch, piping(t => {
      const p = deck((i + t * 0.63) / 148, 0.013);
      p.y += 0.0009;
      return p;
    }, 3, 0.0015));
  }
  emblem(parts, m, seatX, 1.158, -1.681, 0.055);
  return instruments(parts, m, display);
}

function lining(parts: Fittings, m: Finishes) {
  const wall = (side: number, z: number, v: number) => {
    const p = shell(z, side * (PI / 2 + 1.21 * (1 - v)));
    p.x *= 0.975;
    return p;
  };
  for (const side of [-1, 1]) {
    parts.add(m.suede, surface(84, 28, (u, v) => wall(side, -2.36 + u * 2.415, v)));
    parts.add(m.seal, piping(t => wall(side, -2.36 + 2.415 * t, 1), 72, 0.019));
    parts.add(m.alloy, piping(t => wall(side, -2.36 + 2.415 * t, 1).add(new Vector3(-side * 0.018, 0, 0)), 72, 0.006));
    parts.add(m.leather, surface(24, 48, (u, v) => {
      const z = -1.33 + 1.32 * v, y = 0.932 + 0.132 * v;
      const r = sin(PI * v) ** 0.28;
      return new Vector3(side * (halfWidthAt(y, z) - 0.095 + 0.069 * r * cos(u * tau)),
        y + 0.041 * r * sin(u * tau), z);
    }));
    // Recess the ends of the slim door pulls into the lining.
    parts.add(m.alloy, surface(24, 40, (u, t) => {
      const z = -1.182 + 0.39 * t;
      const r = sin(PI * t) ** 0.45;
      const y = 1.036 + 0.047 * t + 0.02 * r * sin(u * tau);
      return new Vector3(side * (halfWidthAt(y, z) - 0.017 - r * (0.111 + 0.018 * cos(u * tau))), y, z);
    }));
  }
  parts.add(m.suede, surface(32, 42, (u, v) => {
    const z = -1.97 + 2 * v;
    return new Vector3((u * 2 - 1) * halfWidthAt(0.611, z) * 0.994, 0.611, z);
  }), surface(32, 64, (u, v) => {
    const z = 0.025, y = 0.585 + (crown(z) - 0.585) * sin(v * PI / 2);
    return new Vector3((u * 2 - 1) * halfWidthAt(y, z) * 0.997, y, z);
  }));
  const arch = (u: number, v: number) => {
    const p = shell(0, (u - 0.5) * PI);
    p.x *= 0.955 + 0.023 * v;
    p.y -= 0.062 - 0.023 * v;
    return p;
  };
  parts.add(m.flute, surface(100, 4, arch));
  parts.add(m.alloy, piping(t => arch(t, 0), 98, 0.005));
  emblem(parts, m, 0, 1.89, 0.023, 0.087, true);
}

export function cabin(m: Finishes, display: Material) {
  const parts = new Fittings();
  lining(parts, m);
  const { screen, rim } = dash(parts, m, display);
  centreConsole(parts, m);
  const group = new Group();
  group.name = 'Manta cabin';
  const seats = [seat(-1, m), seat(1, m)];
  group.add(parts.build('Cockpit'), ...seats, screen);
  return { group, screen, rim, seats };
}
