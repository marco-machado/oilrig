import { el, keys } from './components/index.ts';
import { photo, tabs } from './tablet.ts';

const bindings = [
  [
    [
      ['Move', 'W A S D'],
      ['Run', 'Shift'],
      ['Jump', 'Space'],
      ['Use', 'E'],
      ['View', 'V'],
      ['Chat', 'T / Enter'],
      ['Crew (hold)', 'L'],
      ['Tablet', 'Tab'],
      ['Release mouse', 'Esc'],
      ['Capture mouse', 'Click'],
      ['Screenshot', 'P'],
      ['Performance', 'F3'],
    ],
    [
      ['Fly', 'W A S D'],
      ['Climb', 'Space'],
      ['Descend', 'Shift / C'],
      ['Look freely', 'Right mouse'],
      ['Chase view', 'V'],
      ['Fly home', 'H'],
      ['Exit on pad', 'E'],
      ['Crew (hold)', 'L'],
      ['Tablet', 'Tab'],
      ['Release mouse', 'Esc'],
      ['Capture mouse', 'Click'],
    ],
  ],
  [
    [
      ['Move', 'Left stick'],
      ['Look', 'Right stick'],
      ['Run until stopped', 'L3'],
      ['Run (hold)', 'LB'],
      ['Jump', 'A'],
      ['Use', 'X'],
      ['View', 'R3'],
      ['Crew (hold)', 'D-pad ↑'],
      ['Map', 'View'],
      ['Tablet', 'Menu'],
    ],
    [
      ['Fly', 'Left stick'],
      ['Steer', 'RS ↔'],
      ['Climb', 'RT / A'],
      ['Descend', 'LT / B'],
      ['Free look', 'Hold RB RS'],
      ['Home / take over', 'Y'],
      ['View', 'R3'],
      ['Crew (hold)', 'D-pad ↑'],
      ['Map', 'View'],
      ['Tablet', 'Menu'],
      ['Exit on pad', 'X'],
    ],
  ],
  [
    [
      ['Move', 'Left thumb'],
      ['Look', 'Drag'],
      ['Run', 'Past ring'],
      ['Jump', 'Up arrow'],
      ['Use', 'Tap prompt'],
      ['View', 'Camera'],
    ],
    [
      ['Fly', 'Left thumb'],
      ['Climb', 'Up arrow'],
      ['Descend', 'Down arrow'],
      ['Look freely', 'Drag eye'],
      ['Fly home', 'House'],
      ['View', 'Camera'],
      ['Exit on pad', 'Use'],
    ],
  ],
];

export function buildGuide(page: HTMLElement) {
  let device = 0,
    mode = 0;
  const aside = el('aside', { class: 'ag-aside' });
  const grid = el('div', { class: 'ag-keys' });
  function render() {
    aside.replaceChildren(
      photo(mode ? 2 : 3),
      el('div', { class: 'oh-eyebrow' }, 'Field guide　/　0' + (mode + 1)),
      el(
        'div',
        {},
        el('h2', {}, mode ? 'Flying the Manta' : 'On the deck'),
        el(
          'p',
          {},
          device === 1
            ? mode ? 'Steer left or right with the right stick. Hold RB to look around, then release to face forward.' : 'Click the left stick to run until it centers. Click the right stick to change view.'
            : mode ? 'Fly home returns the Manta to the helipad and lands it for you.' : 'Glass doors open as you approach. Take the elevator to reach the boat landing.',
        ),
      ),
    );
    grid.replaceChildren(...bindings[device][mode].map(([name, combo]) => el('div', {}, name, device === 2 ? el('span', {}, combo) : keys(combo))));
  }
  const devices = tabs('Device', ['Keyboard', 'Gamepad', 'Touch'], (i) => {
    device = i;
    render();
  });
  const modes = tabs('Activity', ['On foot', 'Manta'], (i) => {
    mode = i;
    render();
  });
  modes.el.classList.add('ag-pills');
  page.append(aside, el('div', { class: 'ag-details' }, devices.el, modes.el, grid));
  return devices;
}
