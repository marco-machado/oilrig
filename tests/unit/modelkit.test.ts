import { describe, expect, it } from 'vitest';
import { Registry, preset, type Definition } from '@marco.machado/model-api';
import { definition as manta } from '@marco.machado/manta/definition';
import { definition as rescue } from '@marco.machado/rescue-vtol/definition';
import { createModel } from '@marco.machado/rescue-vtol';
import { configureAircraft } from '@oilrig/shared/layout/aircraft.ts';

describe('portable model definitions', () => {
  it('reads deployment presets without loading a renderer and keeps independent copies', () => {
    const registry = new Registry<Definition>([manta, rescue]);
    const original = preset(rescue, { length: 9, color: '#aa6633' });
    const copy = registry.resolve(JSON.parse(JSON.stringify(original))).preset;
    copy.parts[0].position[0] = -0.7;
    expect(original.parts[0].position[0]).toBe(-0.53);
    const aircraft = configureAircraft(copy);
    expect(aircraft.seats[0][0]).toBeCloseTo(-0.525);
    expect(aircraft.landing).toHaveLength(3);
    expect(aircraft.body.nose).toBe(-4.5);
    expect(aircraft.cameras).toHaveLength(2);
    expect(aircraft.attachments).toHaveLength(1);
    expect(configureAircraft(preset(manta)).landing).toHaveLength(4);
    expect(() => registry.register(manta)).toThrow('duplicate');
    expect(() => registry.resolve({ ...original, model: 'missing' })).toThrow('Unknown');
    expect(() => registry.resolve({ ...original, version: 'future' })).toThrow('version');
    expect(() => registry.resolve({ ...original, parts: [] })).toThrow('layout');
    for (const parameters of [{ extra: true }, { length: '9' }, { length: 9.123 }, { tilt: 91 }, { color: 'blue' }]) {
      expect(() => registry.resolve({ ...original, parameters })).toThrow('Invalid parameter');
    }
    copy.parts.at(-1)!.size![0] = -1;
    expect(() => registry.resolve(copy)).toThrow('dimensions');
  });

  it('keeps visual dimensions and simulation geometry in agreement', () => {
    const settings = preset(rescue, { length: 10, color: '#ac1133' });
    const model = createModel(settings.parameters);
    const physics = configureAircraft(settings);
    expect(model.hull.color.getHexString()).toBe('ac1133');
    expect(model.validate().dimensions.z).toBeCloseTo(physics.body.tail - physics.body.nose);
    const hub = model.group.getObjectByName('Nacelle_FR')!;
    expect(hub.position.x * model.group.scale.x).toBeCloseTo(physics.fans[0].x);
    model.update(0, { tilt: 30 });
    expect(hub.rotation.x).toBeCloseTo(-Math.PI / 6);
    expect(model.validate().dimensions.z).toBeCloseTo(10);
  });
});
