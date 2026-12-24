import { createMaterials, createState, disposeTree } from '@oilrig/geometry/finishes';
import { elevator, type LiftInputs } from './lift.ts';
import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('elevator');
export const createModel = factory(definition, 'elevator');

/** Moving parts and call stations without the fixed shaft, in platform coordinates. */
export function createMovingLift() {
  const state = createState();
  const lift = elevator(createMaterials(state), state);
  return {
    group: lift.group,
    update(inputs: LiftInputs, night: number) {
      state.nightLights.value = night;
      lift.update(inputs);
    },
    dispose: () => disposeTree(lift.group),
  };
}
