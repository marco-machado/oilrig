import { expect, test } from 'vitest';
import { bearing, direction, subtractRects } from '@oilrig/model-api';
import { Vector2, Vector3 } from 'three/webgpu';

test('bearings run clockwise from north, which is −Z', () => {
  const wind = new Vector2();
  const sun = new Vector3();
  for (const [degrees, x, z] of [[0, 0, -1], [90, 1, 0], [180, 0, 1], [270, -1, 0]]) {
    bearing(wind, degrees);
    expect(wind.distanceTo(new Vector2(x, z))).toBeLessThan(1e-12);
    direction(sun, degrees, 0);
    expect(sun.distanceTo(new Vector3(x, 0, z))).toBeLessThan(1e-12);
  }
  direction(sun, 90, 30);
  expect(sun.distanceTo(new Vector3(Math.sqrt(3) / 2, 0.5, 0))).toBeLessThan(1e-12);
});

test('rectangles less their holes cover what is left, once', () => {
  const outer = { x0: 0, x1: 10, z0: 0, z1: 6 };
  const holes = [{ x0: 2, x1: 4, z0: 1, z1: 3 }, { x0: 3, x1: 6, z0: 2, z1: 9 }];
  const left = subtractRects(outer, holes);
  const inside = (r: typeof outer, x: number, z: number) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1;
  for (let x = 0.25; x < 10; x += 0.5) for (let z = 0.25; z < 6; z += 0.5) {
    expect(left.filter(r => inside(r, x, z)).length, `${x}, ${z}`).toBe(holes.some(h => inside(h, x, z)) ? 0 : 1);
  }
  expect(subtractRects(outer, [])).toEqual([outer]);
  expect(subtractRects(outer, [outer])).toEqual([]);
});
