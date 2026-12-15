import { describe, expect, it } from 'vitest';
import { createRescueVTOL, type RescueVTOLControls } from '@oilrig/rescue-vtol';
import type { Model, CharacterMotion } from '@oilrig/model-api';
import { createSkipper as skipper } from '@oilrig/skipper';
import { createFiddler as fiddler } from '@oilrig/fiddler';
import { createCourier as courier } from '@oilrig/courier';
import { createMedusa as medusa } from '@oilrig/medusa';
import { createHeron as heron } from '@oilrig/heron';

// A host that samples transforms without a renderer, camera, or Studio adapter.
function sample<Inputs>(model: Model<Inputs>, inputs: NoInfer<Inputs>, dt = 0) {
  model.update?.(dt, inputs);
  model.group.updateMatrixWorld();
  const matrices: number[] = [];
  model.group.traverse(node => matrices.push(...node.matrixWorld.elements));
  return matrices;
}

describe('Three.js model API', () => {
  for (const [name, create] of Object.entries({ courier, fiddler, heron, medusa, skipper })) {
    it(`seeks to any ${name} pose without running a clock`, () => {
      const model: Model<CharacterMotion> = create();
      const idle = Object.freeze({ time: 0, movement: 0, travelTime: 0 });
      model.group.position.set(2, 3, 4);
      const start = sample(model, idle);
      expect(sample(model, { time: 1.5, movement: 1, travelTime: 1 })).not.toEqual(start);
      expect(sample(model, idle)).toEqual(start);
      expect(model.group.position.toArray()).toEqual([2, 3, 4]);
    });
  }

  it('applies Rescue VTOL controls at zero delta and advances only the active instance', () => {
    const a = createRescueVTOL() satisfies Model<RescueVTOLControls>;
    const b = createRescueVTOL();
    const controls = { rotorRpm: 60, nacelleTiltRad: Math.PI / 6 };
    const rotor = a.group.getObjectByName('Rotor_Assembly')!;
    const angle = rotor.rotation.y;
    const tilted = sample(a, controls);
    expect(a.group.getObjectByName('Nacelle_FL')!.rotation.x).toBeCloseTo(-Math.PI / 6);
    expect(rotor.rotation.y).toBe(angle);
    expect(sample(a, controls, 0.25)).not.toEqual(tilted);
    expect(sample(b, controls)).toEqual(tilted);
  });
});
