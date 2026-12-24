import { createMaterials, createState, disposeTree } from '@oilrig/geometry/finishes';
import { once } from '@oilrig/model-api';
import { elevator, type LiftInputs } from './lift.ts';
import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('elevator');
export const createModel = factory(definition, 'elevator');

/** Moving parts and call stations without the fixed shaft, in platform coordinates. It has landings at `stops` only. */
export function createMovingLift(stops?: readonly number[]) {
  const state = createState();
  const lift = elevator(createMaterials(state), state.nightLights, stops);
  return {
    group: lift.group,
    update(inputs: LiftInputs, night: number) {
      state.nightLights.value = night;
      lift.update(inputs);
    },
    dispose: once(() => disposeTree(lift.group)),
  };
}
