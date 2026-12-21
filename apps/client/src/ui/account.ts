import { type Account, type ApiKeyInfo, DisplayName, MAX_KEYS_PER_USER, NET, Password } from '@oilrig/shared';
import { AuthError, auth } from '../net/auth.ts';
import { type ConfirmDialog, button, el, field, icon, iconButton, input, row, setButton, setText } from './components/index.ts';
import { action, photo, tabs } from './tablet.ts';

// The Account section of the menu: display name, password, and API keys for AI agents.

const when = (ms: number | null) => (ms === null ? 'never used' : `used ${new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`);

/** A one-line status under a form: empty, a note, or an error. */
function status() {
  const e = el('p', { class: 'oh-form-status', role: 'status' });
  return {
    el: e,
    set(text: string, error = false) {
      e.textContent = text;
      e.classList.toggle('is-error', error);
    },
  };
}

const errorText = (err: unknown) => (err instanceof AuthError ? err.message : 'Something went wrong.');

export function buildAccount(page: HTMLElement, dialog: ConfirmDialog, onChanged: (a: Account) => void) {
  let account: Account | null = null;
  let session = 0;

  // Display name
  const nameInput = input({ type: 'text', maxlength: String(NET.nameMaxLength), autocomplete: 'nickname', 'aria-label': 'Display name' });
  const nameStatus = status();
  const nameBtn = action('Save name');
  const nameForm = el(
    'form',
    { class: 'oh-form', novalidate: '' },
    field('Display name', nameInput, 'Shown above your avatar and in chat'),
    el('div', { class: 'oh-form__actions' }, nameBtn),
    nameStatus.el,
  );
  nameForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const parsed = DisplayName.safeParse(nameInput.value);
    if (!parsed.success) return nameStatus.set(parsed.error.issues[0].message, true);
    if (parsed.data === account?.displayName) return nameStatus.set('That is already your name.');
    setButton(nameBtn, 'Saving…', { busy: true });
    try {
      const { user } = await auth.rename(parsed.data);
      if (user.username !== account?.username) return;
      account = user;
      nameInput.value = user.displayName;
      nameStatus.set('Saved. Your new name is visible to everyone.');
      showProfile(user);
      onChanged(user);
    } catch (err) {
      nameStatus.set(errorText(err), true);
    } finally {
      setButton(nameBtn, 'Save name', { trail: 'arrow' });
    }
  });

  // Password
  const current = input({ type: 'password', autocomplete: 'current-password', 'aria-label': 'Current password' });
  const next = input({ type: 'password', autocomplete: 'new-password', 'aria-label': 'New password' });
  const again = input({ type: 'password', autocomplete: 'new-password', 'aria-label': 'New password again' });
  const pwStatus = status();
  const pwBtn = action('Change password');
  const pwForm = el(
    'form',
    { class: 'oh-form', novalidate: '' },
    field('Current password', current),
    field('New password', next, 'At least 8 characters'),
    field('New password again', again),
    el('div', { class: 'oh-form__actions' }, pwBtn),
    pwStatus.el,
  );
  pwForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const parsed = Password.safeParse(next.value);
    if (!parsed.success) return pwStatus.set(parsed.error.issues[0].message, true);
    if (next.value !== again.value) return pwStatus.set('The new passwords do not match.', true);
    setButton(pwBtn, 'Changing…', { busy: true });
    try {
      await auth.changePassword(current.value, next.value);
      current.value = next.value = again.value = '';
      pwStatus.set('Changed. Other browsers and devices were signed out.');
    } catch (err) {
      pwStatus.set(errorText(err), true);
    } finally {
      setButton(pwBtn, 'Change password', { trail: 'arrow' });
    }
  });

  // Agent credentials
  const keyList = el('div', { class: 'ag-agents' });
  const keyName = input({ type: 'text', maxlength: '40', placeholder: 'Agent name', 'aria-label': 'Agent name' });
  const keyBtn = action('Create key');
  const keyStatus = status();
  const reveal = el('div', { class: 'oh-keybox' });
  reveal.hidden = true;
  const keyForm = el('form', { class: 'ag-actions', novalidate: '' }, keyName, keyBtn);
  let keys: ApiKeyInfo[] = [];

  const renderKeys = () => {
    keyList.replaceChildren(
      ...(keys.length
        ? keys.map((k) =>
            row(
              k.name,
              `${k.prefix}… · ${when(k.lastUsed)}`,
              iconButton('trash', `Revoke ${k.name}`, async () => {
                const revoke = await dialog.ask({
                  icon: 'trash',
                  title: `Revoke “${k.name}”?`,
                  body: 'Agents using this key lose access, and their avatars leave the platform. This cannot be undone.',
                  confirm: 'Revoke key',
                  cancel: 'Keep it',
                });
                if (!revoke) return;
                try {
                  await auth.revokeKey(k.id);
                  keyStatus.set(`Revoked "${k.name}".`);
                  await loadKeys();
                } catch (err) {
                  keyStatus.set(errorText(err), true);
                }
              }),
            ),
          )
        : [el('div', { class: 'oh-row' }, el('div', { class: 'oh-row__desc' }, 'Name an agent to create its first key.'))]),
    );
    keyForm.hidden = keys.length >= MAX_KEYS_PER_USER;
    setText(count, keys.length + ' of ' + MAX_KEYS_PER_USER);
  };

  const loadKeys = async () => {
    const request = session;
    try {
      const result = await auth.keys();
      if (request !== session) return;
      keys = result.keys;
      renderKeys();
    } catch (err) {
      if (request === session) keyStatus.set(errorText(err), true);
    }
  };

  keyForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = keyName.value.trim();
    if (!name) return keyStatus.set('Name the key first.', true);
    setButton(keyBtn, 'Creating…', { busy: true });
    const request = session;
    try {
      const r = await auth.createKey(name);
      if (request !== session) return;
      keyName.value = '';
      keyStatus.set('');
      const code = el('code', { class: 'oh-keybox__key' }, r.key);
      const copy = button({
        label: 'Copy',
        variant: 'ghost',
        size: 'sm',
        icon: 'copy',
        onClick: async () => {
          try {
            await navigator.clipboard.writeText(r.key);
            setButton(copy, 'Copied', { icon: 'check' });
          } catch {
            keyStatus.set('Select the key and copy it manually.', true);
          }
        },
      });
      reveal.replaceChildren(el('p', {}, icon('alert'), `Copy “${r.info.name}” now: it is shown only once.`), el('div', { class: 'oh-keybox__row' }, code, copy));
      reveal.hidden = false;
      await loadKeys();
    } catch (err) {
      if (request === session) keyStatus.set(errorText(err), true);
    } finally {
      setButton(keyBtn, 'Create key', { trail: 'arrow' });
    }
  });

  const who = el('p');
  const display = el('h2');
  const initial = el('span', { class: 'ag-initial' });
  const count = el('small');
  const portrait = el('aside', { class: 'ag-aside ag-profile' }, photo(3), initial, display, who);
  const agentPane = el(
    'div',
    { class: 'ag-agent-pane' },
    el('div', { class: 'ag-between' }, el('h2', {}, 'Agent access'), count),
    el('p', {}, 'Each agent uses its own key for MCP or the REST API.'),
    keyList,
    reveal,
    keyStatus.el,
    keyForm,
  );
  const panes = [nameForm, pwForm, agentPane];
  const nav = tabs('Account sections', ['Profile', 'Password', 'Agents'], (index) => {
    panes.forEach((pane, i) => (pane.hidden = i !== index));
    if (index === 2) void loadKeys();
  });
  page.append(portrait, el('div', { class: 'ag-details' }, nav.el, ...panes));

  function showProfile(a: Account) {
    setText(who, '@' + a.username);
    setText(display, a.displayName);
    setText(initial, Array.from(a.displayName)[0]?.toUpperCase() ?? '');
  }
  function resetDrafts() {
    nameInput.value = account?.displayName ?? '';
    keyName.value = '';
  }
  function close() {
    session++;
    // Only non-sensitive drafts survive closing the tablet.
    current.value = next.value = again.value = '';
    reveal.replaceChildren();
    reveal.hidden = true;
    keyList.replaceChildren();
    count.textContent = '';
    keyForm.hidden = true;
    keyStatus.set('');
    keys = [];
  }
  return {
    setAccount(a: Account | null) {
      const changed = account?.id !== a?.id;
      const editing = nameInput.value !== account?.displayName;
      account = a;
      if (changed) {
        close();
        resetDrafts();
      } else if (a && !editing) nameInput.value = a.displayName;
      if (a) showProfile(a);
    },
    opened() {
      nav.select(0);
      nameStatus.set('');
      pwStatus.set('');
    },
    close,
    resetDrafts,
  };
}
