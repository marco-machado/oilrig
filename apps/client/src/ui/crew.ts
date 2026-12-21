import type { ChatEntry, PlayerInfo } from '@oilrig/shared';
import { el, icon, input } from './components/index.ts';
import { action, link } from './tablet.ts';

/** A null recipient is the shared channel. Private threads are always addressed by player ID. */
export function buildCrew(page: HTMLElement, send: (text: string, recipient?: string) => void) {
  const list = el('nav', { class: 'ag-contacts', 'aria-label': 'Crew and conversations' });
  const selfRow = el('div', { class: 'ag-contact', hidden: '' });
  const heading = el('h2');
  const log = el('div', { class: 'ag-thread', role: 'log' });
  const draft = input({ maxlength: '280', 'aria-label': 'Crew message', autocomplete: 'off' });
  const submit = action('Send');
  const form = el('form', { class: 'ag-actions' }, draft, submit);
  page.append(list, el('div', { class: 'ag-details' }, heading, log, form));
  const drafts = new Map<string | null, string>();
  const messages: { channel: string | null; line: HTMLElement }[] = [];
  let selected: string | null = null;
  let contacts: PlayerInfo[] = [];
  let connected = false;

  function render() {
    const focused = document.activeElement;
    const recipient = focused instanceof HTMLElement && list.contains(focused) ? focused.dataset.recipient : undefined;
    const contact = contacts.find((p) => p.id === selected);
    const name = contact?.name ?? 'Everyone';
    const item = (id: string | null, title: string, subtitle: string) => {
      const b = link(
        'ag-contact',
        () => {
          drafts.set(selected, draft.value);
          selected = id;
          draft.value = drafts.get(id) ?? '';
          render();
          draft.focus();
        },
        el('span', { class: 'ag-initial', 'aria-hidden': 'true' }, id ? Array.from(title)[0] : icon('users')),
        el('span', {}, title, el('small', {}, subtitle)),
      );
      b.dataset.recipient = id ?? '';
      b.setAttribute('aria-current', String(id === selected));
      return b;
    };
    list.replaceChildren(
      item(null, 'Everyone', connected ? 'Shared channel' : 'Offline'),
      selfRow,
      ...contacts.map((p) => item(p.id, p.name, p.kind === 'agent' ? 'AI agent' : 'Private message')),
    );
    if (recipient !== undefined) {
      const buttons = [...list.querySelectorAll('button')];
      (buttons.find((b) => b.dataset.recipient === recipient) ?? buttons[0]).focus({ preventScroll: true });
    }
    heading.textContent = name;
    draft.placeholder = contact ? 'Private message to ' + name : connected ? 'Message everyone' : 'Local message';
    log.replaceChildren(...messages.filter((m) => m.channel === selected).map((m) => m.line));
    log.scrollTop = log.scrollHeight;
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = draft.value.trim();
    if (!text || (selected && !contacts.some((p) => p.id === selected))) return;
    send(text, selected ?? undefined);
    draft.value = '';
    drafts.delete(selected);
    draft.focus();
  });
  render();

  return {
    opened() {
      log.scrollTop = log.scrollHeight;
    },
    update(players: PlayerInfo[], self: PlayerInfo | null, online: boolean) {
      contacts = players.filter((p) => p.id !== self?.id);
      // Include the player counted by the header, without offering a DM to yourself.
      const me = online && players.find((p) => p.id === self?.id);
      selfRow.hidden = !me;
      if (me) selfRow.replaceChildren(
        el('span', { class: 'ag-initial', 'aria-hidden': 'true' }, Array.from(me.name)[0]),
        el('span', {}, me.name, el('small', {}, 'You')),
      );
      connected = online;
      if (selected !== null && !contacts.some((p) => p.id === selected)) {
        // Never leave a private draft in the shared composer after a disconnect.
        selected = null;
        draft.value = drafts.get(null) ?? '';
      }
      for (const id of drafts.keys()) if (id && !contacts.some((p) => p.id === id)) drafts.delete(id);
      render();
    },
    add(entry: ChatEntry | { system: string }, self: PlayerInfo | null) {
      const system = 'system' in entry;
      const channel = !system && entry.to ? (entry.from === self?.id ? entry.to.id : entry.from) : null;
      const line = system
        ? el('p', { class: 'ag-system' }, entry.system)
        : el('p', {}, el('b', {}, entry.name), el('time', {}, new Date(entry.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })), el('span', {}, entry.text));
      messages.push({ channel, line });
      if (messages.length > 200) messages.shift()?.line.remove();
      if (selected === channel) {
        const bottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 30;
        log.append(line);
        if (bottom) log.scrollTop = log.scrollHeight;
      }
    },
    reset() {
      messages.length = 0;
      drafts.clear();
      selected = null;
      draft.value = '';
      contacts = [];
      selfRow.hidden = true;
      selfRow.replaceChildren();
      connected = false;
      render();
    },
  };
}
