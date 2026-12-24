const RAD = Math.PI / 180;

// Bearings are in degrees, clockwise from north (−Z). Both write a unit vector to `out`.

/** Toward a bearing, in plan: (x, z). */
export function bearing(out: { set(x: number, z: number): unknown }, degrees: number) {
  const a = degrees * RAD;
  out.set(Math.sin(a), -Math.cos(a));
}

/** Toward a bearing, so many degrees above the horizon. */
export function direction(out: { set(x: number, y: number, z: number): unknown }, azimuth: number, elevation: number) {
  const a = azimuth * RAD;
  const h = elevation * RAD;
  out.set(Math.sin(a) * Math.cos(h), Math.sin(h), -Math.cos(a) * Math.cos(h));
}
