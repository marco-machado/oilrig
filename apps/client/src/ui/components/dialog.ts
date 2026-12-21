import { button, setButton } from './controls.ts';
import { el, reveal, shown } from './dom.ts';
import { type IconName, icon } from './icons.ts';

export interface Question {
  icon: IconName;
  title: string;
  body: string;
  /** The button that goes ahead; it is the danger button. */
  confirm: string;
  /** The button that keeps things as they are; it has the focus. */
  cancel: string;
}

/**
 * The menu's one dialog: it asks before something that cannot be undone and answers true
 * (go ahead) or false (Cancel, Esc, or a click beside it). The browser's own confirm
 * dialog would stop the game and look like another program (check.ts `native-dialog`).
 */
export function confirmDialog() {
  const iconBox = el('div', { class: 'oh-dialog__icon' });
  const title = el('h2', { class: 'oh-dialog__title', id: 'oh-dialog-title' });
  const body = el('p', { class: 'oh-dialog__body', id: 'oh-dialog-body' });
  let answer: ((ok: boolean) => void) | null = null;
  let opener: HTMLElement | null = null;
  const settle = (ok: boolean) => {
    opener?.focus({ preventScroll: true });
    opener = null;
    backdrop.inert = true;
    reveal(backdrop, false, 200);
    answer?.(ok);
    answer = null;
  };
  const cancel = button({ label: '', variant: 'secondary', onClick: () => settle(false) });
  const confirm = button({ label: '', variant: 'danger', onClick: () => settle(true) });
  const backdrop = el(
    'div',
    { class: 'oh-dialog-backdrop' },
    el(
      'div',
      { class: 'oh-dialog oh-glass oh-glass--strong', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'oh-dialog-title', 'aria-describedby': 'oh-dialog-body' },
      iconBox,
      title,
      body,
      el('div', { class: 'oh-dialog__actions' }, cancel, confirm),
    ),
  );
  backdrop.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    (e.target === cancel ? confirm : cancel).focus();
  });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) settle(false);
  });
  backdrop.hidden = true;
  return {
    el: backdrop,
    /** Asks, replacing any question still open (which counts as cancelled). */
    ask(q: Question): Promise<boolean> {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      answer?.(false);
      iconBox.replaceChildren(icon(q.icon));
      title.textContent = q.title;
      body.textContent = q.body;
      setButton(cancel, q.cancel);
      setButton(confirm, q.confirm, { icon: q.icon });
      backdrop.inert = false;
      reveal(backdrop, true);
      cancel.focus();
      return new Promise((resolve) => (answer = resolve));
    },
    /** Closes it as cancelled, if open. */
    dismiss() {
      if (shown(backdrop)) settle(false);
    },
    get open() {
      return shown(backdrop);
    },
  };
}

export type ConfirmDialog = ReturnType<typeof confirmDialog>;
