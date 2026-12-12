type Choice = { value: string; label: string };
export type Parameter = { label: string } & (
  | { type: 'range'; min: number; max: number; step: number; initial: number; unit?: string }
  | { type: 'select'; options: Choice[]; initial: string }
  | { type: 'color'; initial: string }
  | { type: 'toggle'; initial: boolean }
);

export type Parameters = Record<string, Parameter>;
export type Values = Record<string, number | string | boolean>;

export function defaults(schema: Parameters): Values {
  return Object.fromEntries(Object.entries(schema).map(([key, field]) => [key, field.initial]));
}

export function parseValue(field: Parameter, raw: string) {
  switch (field.type) {
    case 'range': {
      const n = Number(raw);
      if (!Number.isFinite(n) || !raw.trim()) return field.initial;
      const steps = Math.round((n - field.min) / field.step);
      return Math.max(field.min, Math.min(field.max, Number((field.min + steps * field.step).toFixed(6))));
    }
    case 'select': return field.options.some(o => o.value === raw) ? raw : field.initial;
    case 'toggle': return raw === 'true' || (raw !== 'false' && field.initial);
    case 'color': return /^#[0-9a-f]{6}$/i.test(raw) ? raw : field.initial;
  }
}

/** The same controls run in the Studio and the exported single-model viewer. */
export function parameterForm(container: HTMLElement, schema: Parameters, values: Values, change: (key: string) => void) {
  const refresh: (() => void)[] = [];
  container.replaceChildren();
  for (const [key, field] of Object.entries(schema)) {
    const label = document.createElement('label');
    label.className = 'parameter';
    const title = document.createElement('span');
    title.textContent = field.label;
    const input = field.type === 'select' ? document.createElement('select') : document.createElement('input');
    input.dataset.parameter = key;
    input.setAttribute('aria-label', field.label);
    const value = document.createElement('span');
    if (input instanceof HTMLSelectElement && field.type === 'select') {
      for (const option of field.options) input.add(new Option(option.label, option.value));
    } else if (input instanceof HTMLInputElement) {
      input.type = field.type === 'toggle' ? 'checkbox' : field.type;
      if (field.type === 'range') {
        input.min = String(field.min);
        input.max = String(field.max);
        input.step = String(field.step);
        label.append(value);
      }
    }
    label.prepend(title);
    label.append(input);
    container.append(label);
    const sync = () => {
      if (input instanceof HTMLInputElement && field.type === 'toggle') input.checked = !!values[key];
      else input.value = String(values[key]);
      if (field.type === 'range') value.textContent = input.value + (field.unit ?? '');
    };
    refresh.push(sync);
    input.oninput = () => {
      values[key] = input instanceof HTMLInputElement && field.type === 'toggle'
        ? input.checked : parseValue(field, input.value);
      sync();
      change(key);
    };
    sync();
  }
  return () => refresh.forEach(sync => sync());
}
