import { createRain, type RainExclusion, type RainSite } from '@oilrig/particle-effects';
import { DIMS } from '@oilrig/shared';
import { Matrix4, Vector3 } from 'three/webgpu';
import { U } from '../state.ts';

const P = DIMS.BRIDGE;
const ROOF = { x0: P.x0 - P.overhang, x1: P.x1 + P.overhang, z0: P.z0 - P.overhang, z1: P.z1 + P.overhang, top: P.floor + P.height + P.roofThickness };
const SITE: RainSite = {
  covers: [ROOF, DIMS.DECK, DIMS.HELIPAD, { ...DIMS.ELEVATOR, top: DIMS.ELEVATOR.head }],
  // Top down: the terrace's boards, the helideck, the rest of the main deck.
  decks: [DIMS.TERRACE, DIMS.HELIPAD, DIMS.DECK],
  dry: [ROOF, DIMS.NORTH_STAIR.opening],
};

/** The drone's fuselage bounds in its body frame. */
const HULL = DIMS.DRONE.body;
const bodyToCabin = new Matrix4().makeTranslation(0, -(HULL.roof + HULL.belly) / 2, -(HULL.nose + HULL.tail) / 2);

/** The package's rain over this platform. */
export function buildRain(drops: number) {
  const { group, update, setExclusion, dispose } = createRain(drops, SITE, U);
  const cabin: RainExclusion = {
    worldToVolume: new Matrix4(),
    halfExtents: new Vector3(HULL.halfWidth, (HULL.roof - HULL.belly) / 2, (HULL.tail - HULL.nose) / 2),
  };
  return {
    group, dispose,
    /** `drone`: where its body is, whose cabin keeps dry, or null when it is away. */
    update(drone: Matrix4 | null) {
      if (drone) cabin.worldToVolume.copy(drone).invert().premultiply(bodyToCabin);
      setExclusion(drone && cabin);
      update();
    },
  };
}
