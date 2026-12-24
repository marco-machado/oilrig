import type { WebGPURenderer } from 'three/webgpu';
import { Ocean, type Piercing } from '@oilrig/ocean';
import { quality } from '@oilrig/ocean/definition';
import type { Layout } from '@oilrig/shared';
import type { Quality } from '../render/quality.ts';
import { U } from '../state.ts';

/** Where the sea meets the platform's vertical members, for their rings of foam. */
const piercings = (layout: Layout): Piercing[] =>
  layout.elements.flatMap((el) => {
    if (el.type !== 'tube') return [];
    const vertical = Math.abs(el.a[0] - el.b[0]) < 0.01 && Math.abs(el.a[2] - el.b[2]) < 0.01;
    const crosses = Math.min(el.a[1], el.b[1]) < -1 && Math.max(el.a[1], el.b[1]) > 1;
    return vertical && crosses && el.radius > 0.2 ? [[el.a[0], el.a[2], el.radius] as const] : [];
  });

/** The package's sea around this platform. */
export const buildOcean = (renderer: WebGPURenderer, layout: Layout, q: Pick<Quality, 'name'>) =>
  new Ocean(renderer, quality[q.name], piercings(layout), U);
