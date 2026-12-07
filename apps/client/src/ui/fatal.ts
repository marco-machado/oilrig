import { brandMark, button, el, icon } from './components/index.ts';
import { COORDS } from './coords.ts';

/**
 * The screen for a game that cannot run here: the start screen's brand column with a card
 * that says why. `retry`: a reload may help (a failed start), so offer one.
 */
export function showFatal(app: HTMLElement, title: string, detail: string, retry = false) {
  app.replaceChildren(
    el(
      'div',
      { class: 'oh fatal oh-fatal', role: 'alert' },
      el(
        'div',
        { class: 'oh-intro' },
        el('div', { class: 'oh-intro__brand' }, brandMark(40), el('span', { class: 'oh-eyebrow' }, COORDS)),
        el('h1', { class: 'oh-wordmark' }, 'Oilrig'),
        el(
          'div',
          { class: 'oh-intro__card oh-glass oh-glass--strong' },
          el('div', { class: 'oh-dialog__icon' }, icon('alert')),
          el('h2', { class: 'oh-dialog__title' }, title),
          el('p', { class: 'oh-dialog__body' }, detail),
          retry ? button({ label: 'Reload', variant: 'secondary', block: true, onClick: () => location.reload() }) : null,
        ),
      ),
    ),
  );
}
