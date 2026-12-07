import { getLayout, type PlaceDef } from '@oilrig/shared/layout/index.ts';
import { el, svg } from '../ui/components/dom.ts';
import { brandMark, icon } from '../ui/components/icons.ts';
import { COORDS } from '../ui/coords.ts';
import '../ui/components.css';
import { createModel, levels, type Level } from './model.ts';

const { places } = getLayout();
const levelOf = (place: PlaceDef) => levels.find(level => place.position[1] >= level.minY)!;
const chart = document.querySelector<HTMLElement>('#chart')!;
const markers = document.querySelector<HTMLElement>('#markers')!;
const list = document.querySelector('#places')!;
const tabs = document.querySelector('#levels')!;
const detail = document.querySelector('#detail')!;
const view = document.querySelector<HTMLButtonElement>('#view')!;
const home = document.querySelector('header a')!;
const dialog = window.frameElement?.closest('dialog');
if (dialog) {
  const close = el('button', { type: 'button', class: 'oh-btn oh-btn--secondary oh-btn--sm close', 'aria-label': 'Close map' },
    icon('close'), el('span', {}, 'Close map'));
  home.replaceWith(close);
  close.onclick = () => dialog.close();
  close.focus({ preventScroll: true });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      dialog.close();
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
view.prepend(icon('compass'));

// Callout endpoints in a 1000 × 670 frame. The other end follows the world position.
const labels: Record<string, [number, number, string?]> = {
  bedroom: [105, 206], kitchen: [544, 155], 'living-room': [175, 108],
  terrace: [570, 442], firepit: [171, 523], 'east-terrace': [678, 344],
  helipad: [762, 78], 'north-stair-top': [368, 54, 'North stair'],
  'elevator-deck': [425, 607, 'Elevator'], 'elevator-landing': [496, 105, 'Elevator'],
  'walkway-north': [300, 75, 'North walkway'], 'walkway-south': [692, 553, 'South walkway'],
  'walkway-east': [865, 221, 'East walkway'], 'walkway-west': [105, 365, 'West walkway'],
  'tower-top': [308, 609, 'Stair tower'], 'boat-landing': [246, 517],
};
const number = (i: number) => String(i + 1).padStart(2, '0');
let current: Level;
let selected: PlaceDef;
let overhead = false;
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
  document.body.classList.add('overhead');
}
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
  detail.replaceChildren(
    el('h2', {}, place.name),
    el('code', {}, place.id),
    el('div', { class: 'coords' }, ...place.position.map((v,i) =>
      el('span', {}, el('b', {}, 'XYZ'[i]), String(Number(v.toFixed(2))) + ' m'))),
  );
  document.title = place.name + ' · Platform map · Oilrig';
}

view.onclick = () => {
  overhead = !overhead;
  view.setAttribute('aria-pressed', String(overhead));
  view.replaceChildren(icon('compass'), overhead ? '3D view' : 'Top view');
  document.body.classList.toggle('overhead', overhead);
  show(current, overhead, selected.position);
};

window.addEventListener('hashchange', select);
select();
