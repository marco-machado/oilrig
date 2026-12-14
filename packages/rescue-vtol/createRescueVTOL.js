import { definition, dimensions } from './definition.js';
import * as THREE from 'three';

// L is the sole physical size. The fixed drawing coordinates below run
// from station -6 to +6. Scale about the ground datum once, including
// clearances, so changing L or passing options.length preserves every ratio.
const L = 12.0;
const noseZ = -6, tailZ = 6;
const drawingLength = tailZ - noseZ;
const { PI, sin, cos } = Math;
const v = (x, y, z) => new THREE.Vector3(x, y, z);
const up = v(0, 1, 0);
const sides = [-1, 1];
const hand = side => side < 0 ? 'L' : 'R';
const mix = (a, b, t) => a.clone().lerp(b, t);

function finishes() {
  const paint = (name, color, roughness, metalness) =>
    new THREE.MeshStandardMaterial({ name, color, roughness, metalness, flatShading: false });
  return {
    olive: paint('matHullOlive', 0x4B5338, 0.72, 0.15),
    orange: paint('matSafetyOrange', 0xFF6600, 0.55, 0.10),
    mech: paint('matCharcoalMech', 0x2B2D2F, 0.60, 0.45),
    glass: paint('matTintedGlass', 0x1A2226, 0.12, 0.85),
    rubber: paint('matRubberTire', 0x1C1D1F, 0.90, 0.05),
  };
}

function add(parent, name, object, position) {
  object.name = name;
  if (position) object.position.copy(position);
  parent?.add(object);
  return object;
}

function assembly(parent, name, position) {
  return add(parent, name, new THREE.Group(), position);
}

function mesh(parent, name, geometry, material, position) {
  const part = new THREE.Mesh(geometry, material);
  part.castShadow = part.receiveShadow = true;
  return add(parent, name, part, position);
}

// Repeated fasteners stay in one draw per cover, even on the long wing box.
function fasteners(parent, material, positions, normal) {
  const stud = new THREE.CylinderGeometry(0.013, 0.019, 0.015, 8);
  const bolts = new THREE.InstancedMesh(stud, material, positions.length);
  bolts.castShadow = bolts.receiveShadow = true;
  const matrix = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(up, normal));
  positions.forEach((p, i) => bolts.setMatrixAt(i, matrix.setPosition(p)));
  add(parent, 'Fasteners', bolts);
}

function rod(parent, name, material, a, b, radius, endRadius = radius) {
  const cylinder = new THREE.CylinderGeometry(endRadius, radius, a.distanceTo(b), 20);
  const part = mesh(parent, name, cylinder, material, mix(a, b, 0.5));
  part.quaternion.setFromUnitVectors(up, b.clone().sub(a).normalize());
  return part;
}

function lathe(profile, segments = 64) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);
}

// Closed loft through convex perimeter loops. Choose winding from the section
// normal and sweep direction so either hand has outward faces. Split normals
// across the creases, but keep the two triangles of each facet together.
function loft(rings, recess) {
  const points = [], indices = [];
  const first = rings[0], last = rings.at(-1);
  const normal = new THREE.Triangle(first[0], first[1], first[2]).getNormal(v());
  const reverse = normal.dot(last[0].clone().sub(first[0])) < 0;
  function face(loop) {
    const start = points.length;
    points.push(...loop);
    for (let i = 2; i < loop.length; i++) {
      if (reverse) indices.push(start, start + i, start + i - 1);
      else indices.push(start, start + i - 1, start + i);
    }
  }
  face(first.slice().reverse());
  for (let j = 1; j < rings.length; j++) {
    const a = rings[j - 1], b = rings[j];
    for (let i = 0; i < a.length; i++) {
      const next = (i + 1) % a.length;
      const wall = [a[i], a[next], b[next], b[i]];
      const well = recess?.(j, i);
      if (!well) {
        face(wall);
        continue;
      }
      // Each corner of a clipped opening corresponds to two points on its rim.
      const { rim, back } = well;
      for (let k = 0; k < 4; k++) {
        const l = (k + 1) % 4;
        face([wall[k], rim[k * 2 + 1], rim[k * 2]]);
        face([wall[k], wall[l], rim[l * 2], rim[k * 2 + 1]]);
      }
      for (let k = 0; k < rim.length; k++) {
        const l = (k + 1) % rim.length;
        face([rim[k], rim[l], back[l], back[k]]);
      }
      face(back);
    }
  }
  face(last);
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function clipped(loop, bevel) {
  return loop.flatMap((p, i) => [loop.at(i - 1), loop[(i + 1) % loop.length]].map(q =>
    mix(p, q, Math.min(0.4, bevel / p.distanceTo(q)))));
}

const raised = (loop, normal, d) => loop.map(p => p.clone().addScaledVector(normal, d));
const inset = (loop, fraction) => {
  const centre = loop.reduce((sum, p) => sum.add(p), v()).divideScalar(loop.length);
  return loop.map(p => mix(p, centre, fraction));
};

function plate(parent, name, material, outline, normal, back, front, bevel = 0) {
  const base = raised(outline, normal, back);
  const top = raised(bevel ? inset(outline, bevel) : outline, normal, front);
  return mesh(parent, name, loft([base, top]), material);
}

// A and B are transverse edges of the same facet, ordered from inboard to outboard.
function patch([a, b], [c, d], u0, u1, t0, t1) {
  const p = (u, t) => mix(mix(a, b, u), mix(c, d, u), t);
  return [p(u0, t0), p(u1, t0), p(u1, t1), p(u0, t1)];
}

function flank(x, z0, z1, y0, y1, cut = 0.045) {
  return clipped([v(x, y0, z0), v(x, y1, z0), v(x, y1, z1), v(x, y0, z1)], cut);
}

function canopy(parent, m, sections) {
  const cockpit = assembly(parent, 'Cockpit_Canopy_Group');
  const frames = assembly(cockpit, 'Windshield_Frames');
  const main = assembly(cockpit, 'Main_Windshield_Panes');
  const chin = assembly(cockpit, 'Lower_Chin_Glazing');
  const roof = assembly(cockpit, 'Front_Skylight_Panes');
  function pane(holder, name, outline, outside) {
    const normal = new THREE.Triangle(...outline).getNormal(v());
    if (normal.dot(outside) < 0) normal.negate();
    const seal = clipped(outline, 0.038);
    plate(frames, name + '_Mullion', m.mech, seal, normal, -0.018, 0.017, 0.025);
    plate(frames, name + '_Rim', m.olive, inset(seal, 0.048), normal, 0.01, 0.028, 0.035);
    plate(holder, name, m.glass, inset(seal, 0.105), normal, 0.02, 0.035, 0.02);
  }
  for (const side of sides) {
    const id = hand(side);
    const [nose, sill, brow, bulkhead] = sections.map(r => side > 0 ? r.slice(0, 4) : r.slice(4).reverse());
    const centre = p => v(0, p.y, p.z);
    const out = v(side, 0, 0);
    const crown = ([top]) => [centre(top), top];
    pane(main, 'Windshield_' + id, patch(crown(sill), crown(brow), 0.024, 0.97, 0.035, 0.972), up);
    pane(main, 'Quarter_' + id, patch(sill, brow, 0.035, 0.965, 0.05, 0.97), out);
    pane(main, 'Side_' + id, patch(brow, bulkhead, 0.035, 0.96, 0.03, 0.94), out);
    pane(main, 'Lookdown_' + id, patch(nose, sill, 0.06, 0.955, 0.17, 0.95), out);
    pane(chin, 'Chin_' + id, patch(nose.slice(1), sill.slice(1), 0.055, 0.93, 0.17, 0.93), out);
    pane(roof, 'Skylight_' + id, patch(crown(brow), crown(bulkhead), 0.19, 0.85, 0.085, 0.85), up);
  }
}

// One continuous armoured shell. The 1.3:1 shoulder slope keeps the forward
// facets planar right through the canopy and its lower observation windows.
function fuselage(parent, m) {
  const body = assembly(parent, 'Fuselage_Group');
  const section = (z, crown, top, beam, chine, keel, bottom) => {
    const half = [v(crown, top, z), v(beam, top - (beam - crown) * 1.3, z),
      v(beam, chine, z), v(keel, bottom, z)];
    return [...half, ...half.slice().reverse().map(p => v(-p.x, p.y, z))];
  };
  const mid = z => section(z, 0.84, 3.30, 1.32, 1.20, 0.93, 0.90);
  const sections = [
    section(noseZ, 0.305, 1.96, 0.445, 1.55, 0.307, 1.425),
    section(-4.78, 0.595, 2.45, 1.0, 1.27, 0.625, 1.025),
    section(-3.60, 0.68, 3.07, 1.195, 1.20, 0.84, 0.9),
    mid(-2.40), mid(2.08),
    section(2.60, 0.79, 3.29, 1.245, 1.28, 0.86, 1.01),
    section(4.27, 0.55, 3.25, 0.845, 2.35, 0.52, 2.16),
    section(5.88, 0.32, 3.12, 0.46, 2.73, 0.31, 2.59),
    section(tailZ, 0.29, 3.08, 0.42, 2.76, 0.28, 2.64),
  ];
  const perimeter = sections.map(r => clipped(r, 0.022));
  const outlet = inset(perimeter.at(-1), 0.26);
  const duct = raised(outlet, v(0, 0, -1), 0.089);
  const shell = loft([...perimeter, outlet, duct], (station, edge) => {
    // The cabin spans stations 3–4. On each flank the vertical facet
    // between the shoulder and chine runs in the opposite direction.
    if (station !== 4 || (edge !== 3 && edge !== 11)) return;
    const side = edge === 3 ? 1 : -1;
    const rim = doorOpening(side);
    return { rim, back: raised(rim, v(side, 0, 0), -0.098) };
  });
  const hull = mesh(body, 'Hull_Main_Body', shell, m.olive);
  plate(hull, 'Tail_Outlet', m.mech, duct, v(0, 0, 1), -0.012, 0.024);
  wingBox(body, m);
  canopy(body, m, sections);
  const doors = assembly(body, 'Side_Cargo_Doors_Group');
  const pods = assembly(body, 'Side_Sponsons_Group');
  const trim = assembly(body, 'Livery_Trim_Group');
  accessPanels(trim, sections, m);
  for (const side of sides) {
    const id = hand(side);
    cargoDoor(assembly(doors, 'Door_' + id), side, m);
    sponson(assembly(pods, 'Sponson_' + id), side, m);
    // Trace the actual hull facets at a constant waterline. Leave the door
    // gasket visible and continue the same stripe across the door skin.
    const band = assembly(trim, 'Rescue_Stripe_' + id);
    const stripe = (name, x0, z0, x1, z1, rake = 0) => {
      const a = v(side * x0, 1.565, z0), b = v(side * x1, 1.565, z1);
      const c = b.clone(), d = mix(a, b, rake);
      c.y = d.y = 1.775;
      plate(band, name, m.orange, [a, b, c, d], v(side, 0, 0), -0.005, 0.012);
    };
    stripe('Leading', 1.0975, -4.19, 1.195, -3.6, 0.29);
    stripe('Cheek', 1.195, -3.6, 1.32, -2.4);
    stripe('Forward', 1.32, -2.4, 1.32, -2.175);
    stripe('Door', 1.306, -2.119, 1.306, -0.466);
    stripe('Aft', 1.32, -0.41, 1.32, 2.08);
    stripe('Haunch', 1.32, 2.08, 1.245, 2.60);
    stripe('Trailing', 1.245, 2.60, 1.1372, 3.05);
  }
  return trim;
}

// Inspection covers follow the same oblique planes as the hull. The front
// and aft bulkheads also carry a narrow seam where the outer skins meet.
function accessPanels(trim, sections, m) {
  const panels = assembly(trim, 'Access_Panels');
  function hatch(name, loop, direction) {
    const normal = new THREE.Triangle(...loop).getNormal(v());
    if (normal.dot(direction) < 0) normal.negate();
    const outline = clipped(loop, 0.061);
    plate(panels, name + '_Seal', m.mech, outline, normal, -0.015, 0.008);
    const hatch = plate(panels, name, m.olive, inset(outline, 0.029), normal, 0.002, 0.017, 0.023);
    if (loop[0].distanceTo(loop[1]) > 0.4) fasteners(hatch, m.mech, raised(inset(loop, 0.206), normal, 0.017), normal);
  }
  const top = (i, start, end, t0, t1) => {
    const edge = r => [r[0], r[7]];
    return patch(edge(sections[i]), edge(sections[i + 1]), start, end, t0, t1);
  };
  hatch('Radome', top(0, 0.059, 0.941, 0.107, 0.853), up);
  hatch('Power_Bay', top(5, 0.119, 0.881, 0.11, 0.767), up);
  hatch('Tail_Service', top(6, 0.124, 0.876, 0.178, 0.729), up);
  const ramp = patch(sections[5].slice(3), sections[6].slice(3), 0.06, 0.94, 0.036, 0.957);
  hatch('Loading_Ramp', ramp, v(0, -1, 0));
  for (const side of sides) {
    const id = hand(side);
    const flankEdge = r => side > 0 ? [r[1], r[2]] : [r[6], r[5]];
    const fairing = patch(flankEdge(sections[2]), flankEdge(sections[3]), 0.79, 0.954, 0.20, 0.875);
    hatch('Forward_Bay_' + id, fairing, v(side, 0, 0));
    for (const [i, z] of [0.531, 1.262].entries()) {
      const x = side * 1.32, end = i ? 1.963 : 1.113;
      hatch('Service_' + id + i, [v(x, 1.875, z), v(x, 2.519, z), v(x, 2.519, end), v(x, 1.875, end)], v(side, 0, 0));
    }
    for (const index of [3, 4]) {
      const r = sections[index];
      const edge = side > 0 ? r : r.slice().reverse();
      for (const k of [0, 1, 2]) {
        const a = edge[k], b = edge[k + 1];
        rod(panels, 'Joint_' + id + '_' + index + '_' + k, m.mech, mix(a, b, 0.036), mix(b, a, 0.036), 0.006);
      }
    }
    const x = side * 0.46;
    rod(panels, 'Ramp_Hinge_' + id, m.mech, v(x - 0.129, 1.044, 2.72), v(x + 0.129, 1.044, 2.72), 0.055);
  }
}

function wingBox(parent, m) {
  const roof = assembly(parent, 'WingBox_Roof_Housing');
  const rim = (z, half, top) => [
    v(-half, 3, z), v(half, 3, z), v(half, top - 0.115, z), v(half - 0.14, top, z),
    v(-half + 0.14, top, z), v(-half, top - 0.115, z),
  ];
  mesh(roof, 'Armoured_Spine', loft([rim(-1.6, 0.87, 3.34), rim(-1.29, 1.04, 3.518),
    rim(1.47, 1.04, 3.518), rim(2, 0.855, 3.34)]), m.olive);
  for (const side of sides) {
    const scoop = assembly(roof, 'Intake_' + hand(side));
    const out = v(side, 0, 0);
    const surround = flank(side * 1.04, -1.235, 0.28, 3.073, 3.355, 0.063);
    plate(scoop, 'Cowl', m.olive, surround, out, -0.05, 0.074, 0.05);
    plate(scoop, 'Throat', m.mech, inset(surround, 0.13), out, 0.063, 0.087);
    for (let i = 0; i < 8; i++) {
      const fin = new THREE.BoxGeometry(0.055, 0.195, 0.035);
      mesh(scoop, 'Louver_' + i, fin, m.olive, v(side * 1.133, 3.212, -1.02 + i * 0.153)).rotation.x = 0.28;
    }
  }
  const screws = [];
  for (const [i, z] of [-0.852, 0.022, 0.896].entries()) {
    const cover = clipped([v(-0.825, 3.54, z - 0.397), v(0.825, 3.54, z - 0.397),
      v(0.825, 3.54, z + 0.397), v(-0.825, 3.54, z + 0.397)], 0.067);
    plate(roof, 'Seal_' + i, m.mech, cover, up, -0.04, -0.014);
    plate(roof, 'Access_' + i, m.olive, inset(cover, 0.025), up, -0.021, -0.0075, 0.02);
    for (const side of sides) for (const x of [-0.735, 0, 0.735]) screws.push(v(x, 3.5325, z + side * 0.31));
  }
  fasteners(roof, m.mech, screws, up);
}

function doorOpening(side) {
  const [a, b] = side > 0 ? [2.496, 1.24] : [1.24, 2.496];
  return flank(side * 1.32, -2.175, -0.41, a, b, 0.108);
}

function cargoDoor(door, side, m) {
  const out = v(side, 0, 0), x = side * 1.306;
  const panel = doorOpening(side);
  plate(door, 'Recess', m.mech, inset(panel, -0.007), out, -0.122, -0.034);
  plate(door, 'Door_Skin', m.olive, inset(panel, 0.029), out, -0.048, -0.014, 0.026);
  const port = flank(x, -1.782, -0.86, 1.901, 2.362, 0.071);
  plate(door, 'Window_Seal', m.mech, port, out, -0.014, 0.019, 0.052);
  plate(door, 'Window', m.glass, inset(port, 0.125), out, 0.01, 0.029, 0.035);
  const latch = flank(x, -2.023, -1.91, 1.812, 2.095, 0.025);
  plate(door, 'Handle_Well', m.mech, latch, out, -0.01, 0.013);
  plate(door, 'Handle', m.olive, inset(latch, 0.38), out, 0.005, 0.05, 0.16);
  for (const [i, z] of [-1.94, -0.67].entries()) {
    rod(door, 'Step_Brace_' + i, m.mech, v(side * 1.128, 1.125, z), v(side * 1.575, 0.934, z), 0.032);
  }
  rod(door, 'Step', m.mech, v(side * 1.575, 0.934, -1.965), v(side * 1.575, 0.934, -0.645), 0.038);
}

function sponson(pod, side, m) {
  const out = v(side, 0, 0);
  function ring(z, width, high, low) {
    const a = side * 1.036, b = side * width;
    return clipped([v(a, low, z), v(b, low, z), v(b, high, z), v(a, high, z)], 0.091);
  }
  mesh(pod, 'Wheel_Fairing', loft([ring(0.20, 1.53, 1.324, 1.12), ring(0.454, 1.94, 1.489, 0.978),
    ring(1.67, 1.94, 1.489, 0.978), ring(2, 1.532, 1.33, 1.098)]), m.olive);
  const hatch = flank(side * 1.94, 0.508, 1.615, 1.094, 1.364);
  plate(pod, 'Door_Seal', m.mech, hatch, out, -0.02, 0.01);
  plate(pod, 'Gear_Door', m.olive, inset(hatch, 0.055), out, 0.002, 0.037, 0.043);
}

// Tapered spars have a solid nose, a flat service surface and a thinner
// trailing edge. They terminate inside the duct wall, clear of the blade tips.
function wings(parent, trim, m) {
  const wing = assembly(parent, 'Forward_High_Wing');
  for (const side of sides) {
    const id = hand(side);
    const rib = (x, y, z, chord, height) => [
      [-0.5, -0.15], [-0.46, -0.42], [-0.32, -0.5], [0.4, -0.30], [0.5, -0.16],
      [0.5, 0.1], [0.34, 0.5], [-0.33, 0.5], [-0.46, 0.37], [-0.5, 0.16],
    ].map(([u, h]) => v(side * x, y + h * height, z + u * chord));
    const root = rib(0.76, 2.815, -0.795, 2.06, 0.597);
    const cuff = rib(1.382, 2.79, -0.795, 1.812, 0.503);
    const end = rib(2.68, 2.75, -0.8, 1.066, 0.333);
    const spar = mesh(wing, 'Spar_' + id, loft([root, cuff, end]), m.olive);
    const cover = patch(cuff.slice(6), end.slice(6), 0.024, 0.412, 0.13, 0.695);
    const normal = v(side * 0.096, 1, 0).normalize();
    plate(spar, 'Flap_Seal', m.mech, clipped(cover, 0.032), normal, -0.02, 0.01);
    plate(spar, 'Flap', m.olive, clipped(inset(cover, 0.047), 0.024), normal, 0.001, 0.019, 0.023);
    fasteners(spar, m.mech, raised(inset(cover, 0.286), normal, 0.019), normal);
    const rear = assembly(parent, 'Rear_Swept_Pylon_' + id);
    const foot = rib(0.374, 2.839, 3.515, 1.42, 0.462);
    const elbow = rib(1.158, 3.024, 4.287, 0.834, 0.314);
    const tip = rib(1.489, 3.05, 4.4, 0.702, 0.286);
    mesh(rear, 'Swept_Spar', loft([foot, elbow, tip]), m.olive);

    function sleeve(holder, name, material, a, b, t0, t1) {
      const ring = t => inset(a.map((p, i) => mix(p, b[i], t)), -0.052);
      mesh(holder, name, loft([ring(t0), ring(t1)]), material);
    }
    sleeve(wing, 'Joint_' + id, m.mech, cuff, end, 0.023, 0.05);
    sleeve(wing, 'Cuff_' + id, m.olive, cuff, end, 0.776, 0.915);
    sleeve(trim, 'Pylon_Band_' + id, m.orange, elbow, tip, 0.038, 0.445);
    for (const [part, x, y, z] of [[wing, 2.52, 2.75, -0.80], [rear, 1.32, 3.05, 4.40]]) {
      rod(part, 'Tilt_Bearing_' + id, m.mech, v(side * (x - 0.175), y, z), v(side * (x + 0.151), y, z), 0.238);
    }
  }
}

// Partition the lathe's triangles along profile edges. The paint and the
// outboard safety marking share the shroud surface, with no overlay faces.
function shroudGeometry() {
  const profile = [
    [1.522, -0.222], [1.548, -0.182], [1.56, -0.102], [1.56, 0.161],
    [1.554, 0.195], [1.541, 0.20], [1.54, 0.216], [1.549, 0.221],
    [1.532, 0.28], [1.502, 0.319], [1.475, 0.33], [1.409, 0.33],
    [1.365, 0.322], [1.331, 0.282], [1.32, 0.205], [1.32, -0.13],
    [1.354, -0.291], [1.375, -0.33], [1.481, -0.33], [1.506, -0.307], [1.522, -0.222],
  ];
  const segments = 96;
  const ring = lathe(profile, segments);
  const groups = [[], [], []];
  const index = ring.index.array;
  for (let i = 0; i < index.length; i += 6) {
    const edge = i / 6 % (profile.length - 1);
    const angle = Math.floor(i / 6 / (profile.length - 1));
    const band = Math.abs(angle + 0.5 - segments / 4) < 1;
    const paint = edge < 11 && edge !== 5;
    groups[paint ? (band ? 2 : 1) : 0].push(...index.subarray(i, i + 6));
  }
  let start = 0;
  groups.forEach((triangles, i) => {
    ring.addGroup(start, triangles.length, i);
    start += triangles.length;
  });
  return ring.setIndex(groups.flat());
}

function bladeGeometry() {
  // Cambered section, with increasing sweep and decreasing pitch toward the tip.
  function foil(radius, chord, pitch, sweep) {
    return [[-0.50, 0], [-0.42, 0.083], [-0.22, 0.12], [0.083, 0.085], [0.5, 0.01],
      [0.5, -0.043], [-0.12, -0.075], [-0.44, -0.058]].map(([u, h]) =>
      v(radius, chord * (h * cos(pitch) - u * sin(pitch)), sweep + chord * (u * cos(pitch) + h * sin(pitch))));
  }
  return loft([foil(0.16, 0.157, 0.6, 0), foil(0.42, 0.306, 0.49, 0.002),
    foil(0.86, 0.34, 0.34, 0.036), foil(1.245, 0.246, 0.225, 0.105), foil(1.276, 0.18, 0.21, 0.108)]);
}

function createDuctedFan({ parent, id, position, m, shroud, blade }) {
  const fan = assembly(parent, 'Nacelle_' + id, position);
  const ring = mesh(fan, 'Shroud_Ring', shroud, [m.mech, m.olive, m.orange]);
  if (position.x < 0) ring.rotation.y = PI;
  const stators = assembly(fan, 'Stator_Struts');
  const hub = assembly(fan, 'Central_Hub');
  rod(hub, 'Motor', m.mech, v(0, -0.24, 0), v(0, 0.226, 0), 0.241, 0.275);
  mesh(hub, 'Spinner', lathe([[0.262, 0.203], [0.264, 0.244], [0.233, 0.303],
    [0.18, 0.37], [0.085, 0.432], [0, 0.445]]), m.mech);
  mesh(hub, 'Tail_Cone', lathe([[0, -0.431], [0.09, -0.415], [0.175, -0.358],
    [0.234, -0.262], [0.236, -0.206]]), m.mech);
  rod(hub, 'Spinner_Collar', m.olive, v(0, 0.192, 0), v(0, 0.219, 0), 0.281);

  const rotor = assembly(fan, 'Rotor_Assembly', v(0, 0.063, 0));
  const strut = loft([0.135, 1.428].map(r => clipped([
    v(r, -0.239, -0.068), v(r, -0.112, -0.068), v(r, -0.128, 0.065), v(r, -0.206, 0.065),
  ], 0.024)));
  for (let i = 0; i < 4; i++) {
    const angle = i * PI / 2;
    mesh(stators, 'Stator_' + (i + 1), strut, m.mech).rotation.y = angle + PI / 4;
    mesh(rotor, 'Blade_' + (i + 1), blade, m.mech).rotation.y = angle;
  }
  return { fan, rotor, direction: id === 'FL' || id === 'RR' ? -1 : 1 };
}

function propulsion(parent, trim, m) {
  const rack = assembly(parent, 'Propulsion_Group');
  wings(rack, trim, m);
  const shared = { parent: rack, m, shroud: shroudGeometry(), blade: bladeGeometry() };
  return dimensions.fans.flatMap(({ x, y, z }, i) => sides.map(side =>
    createDuctedFan({ ...shared, id: (i ? 'R' : 'F') + hand(side), position: v(side * x, y, z) })));
}

function sensors(parent, m) {
  const sensors = assembly(parent, 'Avionics_Sensors_Group');
  const mount = assembly(sensors, 'Chin_Turret_Mount', v(0, 0, -5.05));
  rod(mount, 'Collar', m.olive, v(0, 0.918, 0), v(0, 1.26, 0), 0.323, 0.464);
  rod(mount, 'Yaw_Race', m.mech, v(0, 0.87, 0), v(0, 0.952, 0), 0.318);
  const ball = assembly(sensors, 'Chin_Turret_Gimbal', v(0, 0.72, -5.05));
  mesh(ball, 'Sensor_Ball', new THREE.SphereGeometry(0.026 * drawingLength, 40, 24), m.mech);
  rod(ball, 'Face_Plate', m.mech, v(0, 0, -0.18), v(0, 0, -0.3), 0.247, 0.214);
  for (const side of sides) {
    const r = side < 0 ? 0.098 : 0.069;
    const x = side < 0 ? -0.081 : 0.109;
    mesh(ball, 'Bezel_' + hand(side), new THREE.TorusGeometry(r, 0.014, 10, 32),
      m.olive, v(x, 0, -0.315));
    rod(ball, 'Lens_' + hand(side), m.glass, v(x, 0, -0.28), v(x, 0, -0.316), r);
    rod(mount, 'Trunnion_' + hand(side), m.mech, v(side * 0.27, 0.72, 0), v(side * 0.27, 1, 0), 0.081);
  }
  const probes = assembly(sensors, 'Nose_Detail_Probes');
  for (const side of sides) {
    const foot = v(side * 0.912, 1.4, -4.46), tip = v(side * 1.13, 1.304, -4.672);
    rod(probes, 'Socket_' + hand(side), m.mech, foot, tip, 0.064, 0.037);
    rod(probes, 'Pitot_' + hand(side), m.mech, tip, v(tip.x, tip.y, -5.21), 0.025, 0.012);
    const lamp = v(side * 1.064, 1.821, -4.415);
    const out = v(side, 0, -0.165).normalize();
    rod(probes, 'Nav_Housing_' + hand(side), m.mech, lamp.clone().addScaledVector(out, -0.039),
      lamp.clone().addScaledVector(out, 0.033), 0.081, 0.065);
    rod(probes, 'Nav_Light_' + hand(side), m.orange, lamp, lamp.clone().addScaledVector(out, 0.046), 0.045);
  }
}

function landingGear(parent, m) {
  const gear = assembly(parent, 'Landing_Gear_Group');
  const tire = lathe([
    [0.53, -0.206], [0.59, -0.277], [0.70, -0.306], [0.851, -0.294], [0.96, -0.229],
    [1, -0.174], [1, -0.099], [0.976, -0.088], [0.976, -0.063], [1, -0.053],
    [1, 0.053], [0.976, 0.063], [0.976, 0.088], [1, 0.099], [1, 0.174],
    [0.96, 0.229], [0.851, 0.294], [0.70, 0.306], [0.59, 0.277], [0.53, 0.206], [0.53, -0.206],
  ], 48);
  function pair(name, x, z, radius) {
    const unit = assembly(gear, name, v(x, 0, z));
    const axle = v(0, radius, 0);
    const half = radius * 0.658;
    rod(unit, 'Oleo', m.mech, axle, v(0, 0.98, 0), 0.068);
    rod(unit, 'Strut', m.olive, v(0, 0.684, 0), v(0, 1.165, 0), 0.107, 0.134);
    rod(unit, 'Seal', m.mech, v(0, 0.642, 0), v(0, 0.719, 0), 0.119);
    rod(unit, 'Drag_Brace', m.mech, v(0, 0.694, 0), v(0, 1.156, 0.422), 0.047);
    const knee = v(0, 0.56, -0.218);
    rod(unit, 'Torque_Link_Lower', m.mech, axle, knee, 0.037);
    rod(unit, 'Torque_Link_Upper', m.mech, knee, v(0, 0.753, 0), 0.037);
    rod(unit, 'Pivot', m.olive, v(-0.067, knee.y, knee.z), v(0.067, knee.y, knee.z), 0.052);
    rod(unit, 'Axle', m.mech, v(-half, radius, 0), v(half, radius, 0), 0.091);
    for (const side of sides) {
      const id = hand(side);
      const wheel = mesh(unit, 'Tire_' + id, tire, m.rubber, v(half * side, radius, 0));
      wheel.scale.setScalar(radius);
      wheel.rotation.z = PI / 2;
      const at = dx => v(side * (half + radius * dx), radius, 0);
      rod(unit, 'Wheel_' + id, m.mech, at(-0.246), at(0.272), radius * 0.56);
      rod(unit, 'Rim_' + id, m.olive, at(0.247), at(0.30), radius * 0.476);
      rod(unit, 'Bearing_' + id, m.mech, at(0.29), at(0.343), radius * 0.357);
      rod(unit, 'Hub_Cap_' + id, m.olive, at(0.31), at(0.389), radius * 0.181, radius * 0.124);
    }
  }
  pair('Nose_Gear_Assembly', 0, dimensions.skids.front, 0.025 * drawingLength);
  for (const side of sides) pair('Main_Gear_' + hand(side), side * dimensions.skids.x, dimensions.skids.back, 0.028 * drawingLength);
}

/**
 * Freestanding rescue aircraft. +Y up, -Z forward, with the wheels on y=0.
 * @param {{length?: number}} options Fuselage length in metres.
 */
export function createRescueVTOL(options = {}) {
  const length = options.length ?? L;
  if (!Number.isFinite(length) || length <= 0) throw new RangeError('Expected a positive fuselage length in metres');
  const group = assembly(null, 'VTOL_Root');
  group.scale.setScalar(length / drawingLength);
  const m = finishes();
  const trim = fuselage(group, m);
  const units = propulsion(group, trim, m);
  sensors(group, m);
  landingGear(group, m);

  function update(deltaSeconds, { rotorRpm = 900, nacelleTiltRad = 0 } = {}) {
    const advance = deltaSeconds * rotorRpm * PI / 30;
    for (const { fan, rotor, direction } of units) {
      // Positive tilt points thrust toward -Z. Clockwise is seen from above.
      fan.rotation.x = -nacelleTiltRad;
      rotor.rotation.y = (rotor.rotation.y + direction * advance) % (2 * PI);
    }
  }

  function validate() {
    // Measure in the parent's frame. A raised or rotated display stand
    // should not affect the result, but moving VTOL_Root itself should.
    const box = new THREE.Box3().setFromObject(group.parent ? group.clone() : group);
    let nacelleCount = 0, meshCount = 0;
    group.traverse(part => {
      if (part.isMesh) meshCount++;
      if (part.isGroup && part.name.startsWith('Nacelle_')) nacelleCount++;
    });
    const minY = box.min.y;
    return { dimensions: box.getSize(v()), minY, isGrounded: Math.abs(minY) < 0.005, nacelleCount, meshCount };
  }

  return { group, update, validate, hull: m.olive };
}

export { definition };
export const parameters = definition.parameters;
export const settings = Object.fromEntries(Object.entries(parameters).map(([key, p]) => [key, p.initial]));
export function createModel(options = {}) {
  const values = { ...settings, ...options };
  const aircraft = createRescueVTOL();
  function update(dt, patch) {
    Object.assign(values, patch);
    aircraft.group.scale.setScalar(values.length / drawingLength);
    aircraft.hull.color.set(values.color);
    aircraft.update(dt, { rotorRpm: values.rotorRpm, nacelleTiltRad: values.tilt * PI / 180 });
  }
  update(0);
  return { ...aircraft, update };
}
