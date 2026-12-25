export * from './character.ts';
export * from './clouds.ts';
export * from './compass.ts';
export type * from './finish.ts';
export * from './once.ts';
export * from './rect.ts';
export * from './rotor.ts';
export type * from './sound.ts';
export type { Model, ModelContext, ModelFactory } from './model.ts';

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

export type XYZ = [number, number, number];
export type Part = {
  id: string;
  kind: 'seat' | 'camera' | 'boarding' | 'landing' | 'attachment' | 'collider';
  position: XYZ;
  /** Full extents in metres, for axis-aligned collision boxes. */
  size?: XYZ;
};

export interface Definition {
  id: string;
  version: string;
  parameters: Parameters;
  parts?: readonly Part[];
}
export interface Preset {
  format: 1;
  model: string;
  version: string;
  parameters: Values;
  parts: Part[];
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function vector(value: unknown, positive = false): XYZ {
  if (!Array.isArray(value) || value.length !== 3 ||
      !value.every(n => Number.isFinite(n) && Math.abs(n) <= 10000 && (!positive || n > 0))) {
    throw new Error('Invalid physical dimensions.');
  }
  return [value[0], value[1], value[2]];
}

/** Strict at file boundaries. A preset may override known fields, never supply executable behavior. */
export function readPreset(def: Definition, input: unknown): Preset {
  if (!record(input) || input.format !== 1 || input.model !== def.id || input.version !== def.version ||
      !record(input.parameters)) throw new Error('Incompatible model or preset version.');
  const parameters = defaults(def.parameters);
  for (const [key, value] of Object.entries(input.parameters)) {
    const field = def.parameters[key];
    if (!Object.hasOwn(def.parameters, key) || typeof value !== typeof field.initial ||
        parseValue(field, String(value)) !== value) throw new Error('Invalid parameter ' + key);
    parameters[key] = value as Values[string];
  }
  const original = def.parts ?? [];
  const raw = input.parts === undefined ? original : input.parts;
  if (!Array.isArray(raw) || raw.length !== original.length) throw new Error('Incompatible physical layout.');
  const parts = original.map((part, i): Part => {
    const edit: unknown = raw[i];
    if (!record(edit) || edit.id !== part.id || edit.kind !== part.kind ||
        (edit.size !== undefined) !== (part.kind === 'collider')) throw new Error('Invalid part ' + part.id);
    return { id: part.id, kind: part.kind, position: vector(edit.position),
      ...(part.kind === 'collider' ? { size: vector(edit.size, true) } : {}) };
  });
  return { format: 1, model: def.id, version: def.version, parameters, parts };
}

export function preset(def: Definition, parameters: Values = {}, parts = def.parts): Preset {
  return readPreset(def, { format: 1, model: def.id, version: def.version, parameters, parts });
}

/** A registry is local to a host. Definitions can carry a factory, or be data only on a server. */
export class Registry<T extends Definition = Definition> {
  private readonly entries = new Map<string, T>();
  constructor(entries: readonly T[] = []) {
    for (const entry of entries) this.register(entry);
  }
  register(entry: T) {
    if (!entry.id || !entry.version || this.entries.has(entry.id)) throw new Error('Invalid or duplicate model ' + entry.id);
    const names = new Set<string>();
    for (const part of entry.parts ?? []) {
      if (!part.id || names.has(part.id)) throw new Error('Invalid or duplicate part ' + part.id);
      names.add(part.id);
    }
    for (const [key, field] of Object.entries(entry.parameters)) {
      if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) || key === 'constructor' ||
          (field.type === 'range' && (![field.min, field.max, field.step, field.initial].every(Number.isFinite) ||
            field.min > field.max || field.step <= 0)) ||
          (field.type === 'select' && !field.options.some(option => option.value === field.initial))) {
        throw new Error('Invalid control ' + key);
      }
    }
    preset(entry, defaults(entry.parameters));
    this.entries.set(entry.id, entry);
    return this;
  }
  get(id: string): T {
    const entry = this.entries.get(id);
    if (!entry) throw new Error('Unknown model ' + id);
    return entry;
  }
  list() { return [...this.entries.values()]; }
  resolve(input: unknown) {
    if (!record(input) || typeof input.model !== 'string') throw new Error('Expected a model preset.');
    const definition = this.get(input.model);
    return { definition, preset: readPreset(definition, input) };
  }
}
