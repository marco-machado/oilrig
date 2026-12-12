import { Group } from 'three/webgpu';
import type { AgentModel } from '../agents/model.ts';
import type { Values } from '../parameters.ts';

export function animated(agent: AgentModel) {
  const group = new Group();
  group.add(agent.group);
  let time = 0, travelTime = 0;
  return {
    group,
    update(dt: number, values: Values) {
      const elapsed = dt * Number(values.rate);
      const movement = Number(values.movement);
      time += elapsed;
      travelTime += movement * elapsed;
      agent.update(elapsed, { time, movement, travelTime });
    },
  };
}
