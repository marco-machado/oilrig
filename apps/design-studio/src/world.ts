import { Box3, Vector3, type PerspectiveCamera } from 'three/webgpu';
import { createModel as createPlatform } from '@oilrig/platform';
import { dimensions as D } from '@oilrig/platform/definition';
import { fitDistance, place, shortEdgeLens } from './framing.ts';
import type { StudioModel } from './model.ts';

/** Fit a box at the same lens on the short edge. */
function fit(box: Box3, direction: Vector3, camera: PerspectiveCamera) {
  shortEdgeLens(camera, 15);
  const target = box.getCenter(new Vector3());
  const corners = [box.min.x, box.max.x].flatMap(x =>
    [box.min.y, box.max.y].flatMap(y => [box.min.z, box.max.z].map(z => new Vector3(x, y, z))));
  place(camera, target, direction, fitDistance(corners, target, direction, camera, 1.1));
  return target;
}

const { DECK, ELEVATOR, HELIPAD, LANDING, SEABED } = D;
const east = HELIPAD.x1 + HELIPAD.net;
const above = new Box3(new Vector3(DECK.x0, 0, DECK.z0), new Vector3(east, ELEVATOR.head, LANDING.z1));
const lift = new Box3(
  new Vector3(ELEVATOR.x0, ELEVATOR.stops[0], ELEVATOR.z0), new Vector3(ELEVATOR.x1, ELEVATOR.head, ELEVATOR.z1),
);
const jacket = new Box3(new Vector3(DECK.x0, SEABED, DECK.z0), new Vector3(DECK.x1, DECK.top, LANDING.z1));

/** The floor stands for the sea: only a camera below it sees the submerged jacket. North is at the top of the plan. */
const platformViews: Record<string, { box: Box3; direction: Vector3 }> = {
  platform: { box: above, direction: new Vector3(-0.6, 0.45, 1) },
  front: { box: above, direction: new Vector3(0, 0.05, 1) },
  top: { box: above, direction: new Vector3(0, 1, 0) },
  elevator: { box: lift, direction: new Vector3(0.7, 0.2, 1) },
  jacket: { box: jacket, direction: new Vector3(-0.6, -0.3, 1) },
};

export function createPlatformModel(): StudioModel {
  const platform = createPlatform();
  return {
    group: platform.group,
    dispose: platform.dispose,
    stageScale: 7,
    inspect: { platform },
    frame(view, camera) {
      const { box, direction } = platformViews[view];
      return fit(box, direction.clone().normalize(), camera);
    },
    // Dim lighting turns the platform's own lamps on. The slider does the same in bright light.
    update: (dt, { params, night }) => platform.update(dt, { ...params, night: Math.max(Number(params.night), Number(night)) }),
  };
}
