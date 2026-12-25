/** Wind displacement in metres (east, south) and the clock that evolves the cloud shapes. */
export interface CloudState {
  x: number;
  z: number;
  time: number;
}

export const CLOUD_LAYER = Object.freeze({ scale: 0.0002, elevation: 0.5, speed: 0.00002 });

/** Projection onto a deck 1.5 km up, matching the sky's UV coordinates. */
export function cloudUVPerMetre(scale: number = CLOUD_LAYER.scale, elevation: number = CLOUD_LAYER.elevation) {
  return scale / (1500 * (1 - 0.9 * elevation));
}

/** Advance by real seconds. The unit vector points downwind in the XZ plane. */
export function stepClouds(
  state: CloudState, windSpeed: number, windDir: { x: number; y: number }, dt: number,
  uvPerMetre = cloudUVPerMetre(), cloudSpeed: number = CLOUD_LAYER.speed,
): CloudState {
  const aloft = 2 * windSpeed;
  const distance = aloft * dt;
  return {
    x: state.x + windDir.x * distance,
    z: state.z + windDir.y * distance,
    // In still air only the shapes keep evolving.
    time: state.time + dt * (0.05 + aloft * uvPerMetre / cloudSpeed),
  };
}
