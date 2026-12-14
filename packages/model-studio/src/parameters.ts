import { parseValue, type Parameters, type Values } from '@marco.machado/model-api';
export type { Parameters, Values } from '@marco.machado/model-api';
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
