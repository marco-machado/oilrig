import {
  BoxGeometry, DirectionalLight, DoubleSide, EdgesGeometry, ExtrudeGeometry, HemisphereLight,
  LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshPhongMaterial,
  OrthographicCamera, Plane, PlaneGeometry, RingGeometry, Scene, ShaderMaterial, Shape,
  Vector3, WebGLRenderer,
} from 'three';
import { DIMS, getLayout, type MaterialId, type Vec3 } from '@oilrig/shared/layout/index.ts';
import { buildStructure } from '../world/structure.ts';

const { HELIPAD, TENDER } = DIMS;
const palette: Record<MaterialId, number> = {
  steelYellow: 0x68afb9, steelDark: 0x234860, steelGrey: 0x8cbbca, grating: 0x32596e,
  net: 0x578893, teak: 0x3b6e7e, concrete: 0x558e9b, plaster: 0xc1e1eb,
  mullion: 0xabeaf2, glass: 0x88e9ff, glassThin: 0x5bd6e9, helideck: 0x23535d,
  rubber: 0x27485a, corten: 0x72b3ab, soil: 0x223341, lamp: 0xffdc90, fabric: 0xdaecec,
  oak: 0x46757c, stone: 0x264358,
};

// Use the same geometry as the world. Leave the roof off so the pavilion stays readable.
function rig(focus: Vector3, sweep: { value: number }) {
  const layout = getLayout();
  const materials = Object.fromEntries(Object.entries(palette).map(([id, color]) => {
    const glass = ['glass', 'glassThin', 'net'].includes(id);
    return [id, new MeshPhongMaterial({
      color, shininess: 24, specular: 0x315968, side: DoubleSide,
      transparent: glass, opacity: glass ? .38 : 1, depthWrite: !glass,
    })];
  })) as Record<MaterialId, MeshPhongMaterial>;
  // World-space etching continues across the separate panels of each floor.
  for (const id of ['teak', 'concrete', 'grating', 'helideck'] as const) {
    materials[id].onBeforeCompile = shader => {
      shader.uniforms.focus = { value: focus };
      shader.uniforms.sweep = sweep;
      shader.vertexShader = 'varying vec3 world;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nworld = (modelMatrix * vec4(position, 1.)).xyz;');
      shader.fragmentShader = 'varying vec3 world; uniform vec3 focus; uniform float sweep;\n' +
        shader.fragmentShader.replace('#include <opaque_fragment>', `
          vec2 uvGrid = world.xz / 2.;
          vec2 dist = abs(fract(uvGrid + .5) - .5) / max(fwidth(uvGrid), vec2(.0001));
          float seam = 1. - smoothstep(.0, .85, min(dist.x, dist.y));
          float d = distance(world, focus);
          float wave = (1. - smoothstep(.0, .35, abs(d - sweep * 12.))) * (1. - sweep);
          float pool = exp(-d*d / 19.);
          outgoingLight *= .52 + .2 * seam + .18 * sin(world.x * .09 - world.z * .08);
          outgoingLight += vec3(1., .49, .08) * (pool * .57 + .65 * wave);
          #include <opaque_fragment>`);
    };
  }
  const group = buildStructure({
    ...layout, elements: layout.elements.filter(e => !['roof', 'fascia', 'roof-column', 'helideck-strut'].includes(e.kind)),
  }, materials);
  const supports = buildStructure({
    ...layout, elements: layout.elements.filter(e => e.kind === 'helideck-strut'),
  }, materials);
  group.add(supports);
  const edges = new LineBasicMaterial({ color: 0xa2f7ff, transparent: true, opacity: .58 });
  for (const mesh of group.children) {
    if (mesh instanceof Mesh && !mesh.material.transparent) {
      mesh.add(new LineSegments(new EdgesGeometry(mesh.geometry, 34), edges));
    }
  }
  const light = new MeshBasicMaterial({ color: 0xbdfaff });
  function box(position: Vec3, size: Vec3, material = light) {
    const part = new Mesh(new BoxGeometry(...size), material);
    part.position.set(...position);
    group.add(part);
  }
  const cx = (HELIPAD.x0 + HELIPAD.x1) / 2;
  const ring = new Mesh(new RingGeometry(7.9, 8.15, 96), light);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(cx, HELIPAD.top + .05, 0);
  group.add(ring);
  for (const x of [-2, 2]) box([cx + x, HELIPAD.top + .05, 0], [.85, .05, 6]);
  box([cx, HELIPAD.top + .05, 0], [4, .05, .85]);
  for (const p of layout.props) {
    if (p.kind === 'helipadLight') box(p.position, [.21, .22, .21]);
  }
  for (const item of layout.furniture) {
    const [x,y,z] = item.position;
    const [w,h,d] = item.size;
    const side = Math.abs(Math.sin(item.rotationY)) > .5;
    box([x, y + h / 2, z], side ? [d,h,w] : [w,h,d], item.kind === 'firepit'
      ? new MeshBasicMaterial({ color: 0xffb638 }) : light);
  }
  const bow = TENDER.length / 2, beam = TENDER.beam / 2;
  const outline = new Shape();
  outline.moveTo(-bow, -beam);
  outline.lineTo(bow - beam * 2, -beam);
  outline.quadraticCurveTo(bow, -beam, bow, 0);
  outline.quadraticCurveTo(bow, beam, bow - beam * 2, beam);
  outline.lineTo(-bow, beam);
  outline.closePath();
  const hull = new Mesh(new ExtrudeGeometry(outline, { depth: .56, bevelThickness: .1, bevelSize: .1, bevelSegments: 2 }), materials.steelDark);
  hull.add(new LineSegments(new EdgesGeometry(hull.geometry, 20), edges));
  hull.rotation.x = -Math.PI / 2;
  hull.position.set(TENDER.x, .1, TENDER.z);
  group.add(hull);
  for (const x of [-1.6, 0, 1.4]) box([TENDER.x + x, .81, TENDER.z], [.32, .18, 1.48]);
  return { group, supports };
}

// A survey grid at sea level, fading into the water at the edges of the chart.
function water() {
  const sea = new Mesh(new PlaneGeometry(600, 600), new ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `
      varying vec2 p, screen;
      void main() {
        p = (modelMatrix * vec4(position, 1.)).xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        screen = gl_Position.xy;
      }`,
    fragmentShader: `
      varying vec2 p, screen;
      float line(float v) {
        return 1. - smoothstep(0., fwidth(v) * 1.1, abs(fract(v + .5) - .5));
      }
      void main() {
        float r = length(p);
        float grid = max(line(p.x / 5.), line(p.y / 5.));
        float rings = line(r / 10.);
        float ticks = line(atan(p.y, p.x) * 57.29578) * smoothstep(48.5, 49., r) * (1. - step(50., r));
        float crosshair = line(p.x / 10.) * line(p.y / 10.);
        float a = grid * .16 + rings * .24 + ticks * .55 + crosshair * .68;
        float fade = 1. - smoothstep(.72, 1., max(abs(screen.x), abs(screen.y)));
        gl_FragColor = vec4(.36, .78, .88, a * fade * (1. - smoothstep(37., 79., r)));
      }`,
  }));
  sea.rotation.x = -Math.PI / 2;
  return sea;
}

export const levels = [
  { name: 'Main deck', minY: DIMS.DECK.top, ceiling: 25, center: [9, 13, 0], width: 104 },
  { name: 'Lower walkway', minY: DIMS.LOWER.top, ceiling: 17.65, center: [0, 11, 0], width: 84 },
  { name: 'Landing', minY: -Infinity, ceiling: 5, center: [-15.8, 2, 21], width: 30 },
];
export type Level = typeof levels[number];

export function createModel(canvas: HTMLCanvasElement, project: (point: (position: Vec3) => [number, number]) => void) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  const camera = new OrthographicCamera(-1, 1, 1, -1, .1, 500);
  const scene = new Scene();
  const sun = new DirectionalLight(0xd7faff, 2.1);
  sun.position.set(-24, 40, -30);
  const focus = new Vector3();
  const sweep = { value: 1 };
  const { group: model, supports } = rig(focus, sweep);
  scene.add(model, sun, new HemisphereLight(0xc6edff, 0x123450, 1.45), water());
  const cut = new Plane(new Vector3(0, -1, 0), 25);
  const back = new Plane(new Vector3(0, 0, 1), 100);
  renderer.clippingPlanes = [cut, back, new Plane(new Vector3(0, 1, 0), .01)];
  const center = new Vector3();
  let span = 105, tilt = 1, frame = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  function render() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const unit = Math.min(w / span, h / (span * .67));
    camera.right = w / unit / 2;
    camera.left = -camera.right;
    camera.top = h / unit / 2;
    camera.bottom = -camera.top;
    camera.position.set(-.43 * tilt, 1, tilt + .0001).normalize().multiplyScalar(180).add(center);
    camera.up.set(0, tilt, tilt - 1);
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    project(position => {
      const p = new Vector3(...position).project(camera);
      return [(p.x + 1) * w / 2, (1 - p.y) * h / 2];
    });
  }

  new ResizeObserver(() => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    render();
  }).observe(canvas);

  let lastLevel: Level | undefined;
  let lastView = false;
  return (level: Level, overhead: boolean, position: Vec3) => {
    const move = lastLevel !== level || lastView !== overhead;
    lastLevel = level;
    lastView = overhead;
    focus.set(...position);
    cancelAnimationFrame(frame);
    const start = performance.now();
    const from = center.clone(), target = new Vector3(...level.center);
    const startTilt = tilt, startSpan = span, ceiling = cut.constant, rear = back.constant;
    function step(now: number) {
      const t = reduced.matches ? 1 : Math.min(1, Math.max(0, now - start) / 750);
      sweep.value = move ? 1 : t;
      const f = 1 - (1 - t) ** 4;
      center.lerpVectors(from, target, f);
      tilt = startTilt + ((overhead ? 0 : 1) - startTilt) * f;
      span = startSpan + (level.width - startSpan) * f;
      cut.constant = ceiling + (level.ceiling - ceiling) * f;
      back.constant = rear + ((level === levels[2] ? -17.95 : 100) - rear) * f;
      supports.visible = cut.constant > HELIPAD.top;
      render();
      if (t < 1) frame = requestAnimationFrame(step);
    }
    step(start);
  };
}
