import { getLayout, type PlaceDef } from '@oilrig/shared/layout/index.ts';
import { el, svg } from '../ui/components/dom.ts';
import { brandMark, icon } from '../ui/components/icons.ts';
import { COORDS } from '../ui/coords.ts';
import '../ui/components.css';
import { type Level, labels, levelOf, levels } from './levels.ts';
import { createModel } from './model.ts';

const { places } = getLayout();
const chart = document.querySelector<HTMLElement>('#chart')!;
const markers = document.querySelector<HTMLElement>('#markers')!;
const list = document.querySelector('#places')!;
const tabs = document.querySelector('#levels')!;
const detail = document.querySelector('#detail')!;
const view = document.querySelector<HTMLButtonElement>('#view')!;
const home = document.querySelector('header a')!;
const frame = window.frameElement as HTMLIFrameElement | null;
const dialog = frame?.closest('dialog');
if (dialog && frame) {
  document.documentElement.classList.add('embedded');
  const close = el('button', { type: 'button', class: 'oh-btn oh-btn--secondary oh-btn--sm close', 'aria-label': 'Close map' },
    icon('close'), el('span', {}, 'Close map'));
  home.replaceWith(close);
  close.onclick = () => dialog.close();
  close.focus({ preventScroll: true });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      if (!e.repeat) dialog.close();
    }
  });
  // Browsing places inside the modal must not add entries to the game's history.
  document.addEventListener('click', e => {
    const link = e.target instanceof Element && e.target.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!link || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    history.replaceState(null, '', link.hash);
    select();
  });
} else {
  home.prepend(brandMark(30));
}
document.querySelector('#position')!.textContent = COORDS;

const number = (i: number) => String(i + 1).padStart(2, '0');
let current: Level;
let selected: PlaceDef;
// The host dialog survives disposal of the iframe and its WebGL context.
let overhead = dialog?.dataset.overhead === 'true';
let group: PlaceDef[] = [];

function marker(p: PlaceDef, index: number) {
  const name = labels[p.id]?.[2] ?? p.name;
  return el('a', { class: 'marker', href: '#' + p.id, 'aria-label': p.name },
    el('span', { class: 'line' }), el('span', { class: 'pin' }),
    el('span', { class: 'badge' }, el('b', {}, number(index)), el('span', {}, name)));
}

const canvas = document.querySelector('canvas')!;
const has3D = !!canvas.getContext('webgl2', { alpha: true, antialias: true });
if (!has3D) {
  view.hidden = true;
  overhead = true;
}
function updateView() {
  document.body.classList.toggle('overhead', overhead);
  view.replaceChildren(icon('compass'), overhead ? '3D view' : 'Top view');
  view.setAttribute('aria-description', overhead ? 'Currently in top view' : 'Currently in 3D view');
}
updateView();
const createChart = has3D ? createModel : (await import('./plan.ts')).createPlan;
const show = createChart(canvas, project => {
  const w = chart.clientWidth, h = chart.clientHeight;
  const k = Math.min(w / 1000, h / 670);
  for (const [i, place] of group.entries()) {
    const [x, y] = project(place.position);
    const [u, v] = labels[place.id] ?? [500, 335];
    const dx = w / 2 + (u - 500) * k - x;
    const dy = h / 2 + (v - 335) * k - y;
    const link = markers.children[i] as HTMLElement;
    link.style.transform = `translate(${x}px, ${y}px)`;
    link.style.setProperty('--dx', dx + 'px');
    link.style.setProperty('--dy', dy + 'px');
    link.style.setProperty('--angle', Math.atan2(dy, dx) + 'rad');
    link.style.setProperty('--len', Math.hypot(dx, dy) + 'px');
  }
});

for (const [i, level] of levels.entries()) {
  const first = places.find(p => levelOf(p) === level)!;
  const layers = svg(`<svg viewBox="0 0 28 26" aria-hidden="true">
    ${levels.map((_,j) => `<path transform="translate(0 ${j * 5})" fill="${i === j ? 'currentColor' : 'none'}" d="M2 8 14 2 26 8 14 14Z"/>`).reverse().join('')}
  </svg>`);
  tabs.append(el('a', { href: '#' + first.id }, layers, level.name));
}

function draw(level: Level) {
  group = places.filter(p => levelOf(p) === level);
  markers.replaceChildren(...group.map(marker));
  list.replaceChildren(...group.map((p,i) => el('a', { href: '#' + p.id },
    el('span', {}, number(i)), p.name, icon('chev'))));
  document.querySelector('#count')!.textContent = String(group.length).padStart(2, '0');
  for (const [i, tab] of Array.from(tabs.children).entries()) {
    tab.setAttribute('aria-current', String(levels[i] === level));
  }
}

const guides: Record<string, [string, string]> = {
  terrace: ['fire', 'The open deck south of the Bridge. Follow the glass wall east toward the helipad.'],
  bridge: ['bridge', 'The glass room at the center of the platform. Enter through the sliding doors on the terrace.'],
  'east-terrace': ['pad', 'The open stretch of deck between the Bridge and the Manta gangway.'],
  helipad: ['manta', 'Home to the Manta. Cross the short gangway on the east side of the deck.'],
  'north-stair-top': ['steel', 'Follow the north edge of the Bridge to the stairs down to the lower walkway.'],
  'walkway-north': ['walk', 'The north stair leads back to the Bridge. Follow the rails to circle the platform.'],
  'walkway-east': ['steel', 'Look up through the girders toward the gangway that carries the helipad.'],
  'walkway-south': ['walk', 'Follow the southern rail west to the stair tower down to the boat landing.'],
  'walkway-west': ['steel', 'This stretch connects the north stair with the tower at the southwest corner.'],
  'tower-top': ['lift', 'Take the stairs down to the boat landing and the tender.'],
  'boat-landing': ['tender', 'The tender is moored just off the landing. The elevator and stair tower are both here.'],
  firepit: ['fire', 'A sheltered place to meet south of the Bridge. The sofas face the fire and the open water.'],
  'elevator-deck': ['lift', 'The glass elevator connects the main deck directly to the boat landing.'],
  'elevator-landing': ['lift', 'Call the glass elevator for a direct ride to the main deck.'],
};

function guide(place: PlaceDef, host: HTMLIFrameElement) {
  const [image, description] = guides[place.id] ?? ['steel', current.name];
  const pin = el('button', { type: 'button', class: 'oh-btn oh-btn--primary' });
  const update = () => {
    const active = host.dataset.pin === place.id;
    pin.textContent = active ? 'Unpin from HUD' : 'Pin on HUD';
    pin.setAttribute('aria-pressed', String(active));
  };
  pin.onclick = () => {
    host.dataset.pin = host.dataset.pin === place.id ? '' : place.id;
    host.dispatchEvent(new CustomEvent('waypoint'));
    update();
  };
  update();
  const adjacent = (step: number) => {
    const target = group[(group.indexOf(place) + step + group.length) % group.length];
    return el('a', { href: '#' + target.id, 'aria-label': step > 0 ? 'Next place' : 'Previous place' }, icon('chev'));
  };
  detail.replaceChildren(el('div', { class: 'location ' + image }), el('h2', {}, place.name),
    el('p', {}, description), el('div', { class: 'map-actions' }, adjacent(-1), adjacent(1), pin));
}

function select() {
  const place = places.find(p => p.id === location.hash.slice(1)) ?? places[0];
  selected = place;
  const level = levelOf(place);
  if (level !== current) {
    current = level;
    draw(level);
  }
  show(level, overhead, place.position);
  for (const link of document.querySelectorAll('.marker, #places a')) {
    link.setAttribute('aria-current', String(link.getAttribute('href') === '#' + place.id));
  }
  if (dialog && frame) guide(place, frame);
  else detail.replaceChildren(
    el('h2', {}, place.name),
    el('code', {}, place.id),
    el('div', { class: 'coords' }, ...place.position.map((v,i) =>
      el('span', {}, el('b', {}, 'XYZ'[i]), String(Number(v.toFixed(2))) + ' m'))),
  );
  document.title = place.name + ' · Platform map · Oilrig';
}

view.onclick = () => {
  overhead = !overhead;
  if (dialog) dialog.dataset.overhead = String(overhead);
  updateView();
  show(current, overhead, selected.position);
};

window.addEventListener('hashchange', select);
select();
