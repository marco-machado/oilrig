import { svg } from '../ui/components/dom.ts';
import { levels, type Level } from './model.ts';
import { DIMS, getLayout, type Rect, type Vec3 } from '@oilrig/shared/layout/index.ts';

const { DECK, TERRACE, PAVILION, BRIDGE, HELIPAD, LOWER, NORTH_STAIR, LEGS, LEG_RADIUS,
  LANDING, SWIM, TOWER, TOWER_X1, TENDER, ELEVATOR } = DIMS;

// SVG units are world metres. Negative Z points north.
function rect({ x0, x1, z0, z1 }: Rect, fill = 'none') {
  return `<rect x="${x0}" y="${z0}" width="${x1 - x0}" height="${z1 - z0}" fill="${fill}"/>`;
}

function stairs(area: Rect, steps: number) {
  const { x0, x1, z0, z1 } = area;
  return rect(area, '#102935') + Array.from({ length: steps - 1 }, (_, i) =>
    `<path d="M${x0 + (i + 1) * (x1 - x0) / steps} ${z0}V${z1}"/>`).join('');
}

function tower() {
  return [TOWER.laneA, TOWER.laneB].map(([z0, z1]) =>
    rect({ x0: TOWER.x0, x1: TOWER_X1, z0, z1 }, '#244c59') +
    stairs({ x0: TOWER.x0 + TOWER.landing, x1: TOWER_X1 - TOWER.landing, z0, z1 }, 12)).join('');
}

function mainDeck() {
  const layout = getLayout();
  const padX = (HELIPAD.x0 + HELIPAD.x1) / 2;
  return rect(DECK, '#214553') + rect(TERRACE, 'url(#boards)') + rect(PAVILION, '#2d5967') +
    stairs(NORTH_STAIR.opening, 18) + rect(ELEVATOR, '#38616b') + rect(BRIDGE, '#244c59') +
    rect(HELIPAD, '#214952') +
    `<g transform="translate(${padX} 0)" stroke="#89c8cd" stroke-width=".28">
       <circle r="8.4"/><path d="M-2 -3V3M2 -3V3M-2 0H2" stroke-width=".85"/>
     </g>` +
    layout.props.filter(p => p.kind === 'helipadLight').map(({ position: [x,,z] }) =>
      `<circle cx="${x}" cy="${z}" r=".17" fill="#93e7da"/>`).join('') +
    layout.elements.map(e => {
      if (e.type !== 'box' || !['planter', 'glass-wall', 'outdoor-sofa', 'firepit'].includes(e.kind)) return '';
      const [x,,z] = e.center;
      const [w,,d] = e.size;
      return rect({ x0: x - w/2, x1: x + w/2, z0: z - d/2, z1: z + d/2 }, '#48767a');
    }).join('');
}

function lowerDeck() {
  const { outer, inner } = LOWER;
  return [
    { ...outer, z1: inner.z0 }, { ...outer, z0: inner.z1 },
    { ...inner, x0: outer.x0, x1: inner.x0 }, { ...inner, x0: inner.x1, x1: outer.x1 },
  ].map(r => rect(r, 'url(#boards)')).join('') +
    LEGS.map(([x,z]) => `<circle cx="${x}" cy="${z}" r="${LEG_RADIUS}" fill="#204453"/>`).join('') +
    stairs(NORTH_STAIR.opening, 18) + tower();
}

function landing() {
  const { xTop, xBottom, z0, z1 } = SWIM.stair;
  return rect(LANDING, 'url(#boards)') + rect(SWIM, 'url(#boards)') +
    stairs({ x0: xTop, x1: xBottom, z0, z1 }, 8) + tower() + rect(ELEVATOR, '#38616b') +
    `<g transform="translate(${TENDER.x} ${TENDER.z})">
      <rect x="${-TENDER.length/2}" y="${-TENDER.beam/2}" width="${TENDER.length}" height="${TENDER.beam}" rx=".9" fill="#214553"/>
      <path d="M-1.6 -.6v1.2M0 -.6v1.2M1.6 -.6v1.2"/>
    </g>`;
}

// An overhead chart keeps locations accessible on devices without WebGL 2.
export function createPlan(canvas: HTMLCanvasElement, project: (point: (position: Vec3) => [number, number]) => void) {
  const plan = svg('<svg width="100%" height="100%" aria-hidden="true"></svg>');
  canvas.replaceWith(plan);
  let current: Level;
  function update() {
    const { center: [x,,z], width } = current;
    const w = plan.clientWidth, h = plan.clientHeight;
    const scale = Math.min(w / width, h / (width * .67));
    project(([px,,pz]) => [w / 2 + (px - x) * scale, h / 2 + (pz - z) * scale]);
  }
  new ResizeObserver(update).observe(plan);
  return (level: Level) => {
    if (level === current) return;
    current = level;
    const { center: [x,,z], width } = level;
    const height = width * .67;
    plan.setAttribute('viewBox', [x - width / 2, z - height / 2, width, height].join(' '));
    const draw = [mainDeck, lowerDeck, landing][levels.indexOf(level)];
    plan.innerHTML = `<defs>
      <pattern id="boards" width="1" height="1" patternUnits="userSpaceOnUse">
        <rect width="1" height="1" fill="#1d414e"/><path d="M0 0H1" stroke="#375c66" stroke-width=".12"/>
      </pattern>
    </defs><g fill="none" stroke="#79b8c5" stroke-width="${width / 900}">${draw()}</g>`;
    update();
  };
}
