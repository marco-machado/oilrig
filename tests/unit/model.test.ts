import { describe, expect, it } from 'vitest';
import { createRescueVTOL, type RescueVTOLControls } from '@marco.machado/rescue-vtol';
import type { Model } from '../../apps/client/src/model.ts';
import type { AgentMotion } from '../../apps/client/src/design-studio/agents/model.ts';
import { courier } from '../../apps/client/src/design-studio/agents/courier.ts';
import { fiddler } from '../../apps/client/src/design-studio/agents/fiddler.ts';
import { heron } from '../../apps/client/src/design-studio/agents/heron.ts';
import { medusa } from '../../apps/client/src/design-studio/agents/medusa.ts';
import { skipper } from '../../apps/client/src/design-studio/agents/skipper.ts';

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
      const model: Model<AgentMotion> = create();
      const idle = Object.freeze({ time: 0, movement: 0, travelTime: 0 });
      const start = sample(model, idle);
      expect(sample(model, { time: 1.5, movement: 1, travelTime: 1 })).not.toEqual(start);
      expect(sample(model, idle)).toEqual(start);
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
