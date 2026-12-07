import { z } from 'zod';

// What the game's page tells the server when it turns a visitor away for want of WebGPU. The
// server writes one log line for each, which is the only record of them. Shared so the page
// sends what the server accepts.

/** Which step failed: the browser has no `navigator.gpu`, gave no adapter, or gave no device. */
export const RefusedCause = z.enum(['no-api', 'no-adapter', 'no-device']);
export type RefusedCause = z.infer<typeof RefusedCause>;

/** The longest graphics card name kept. */
export const REFUSED_GPU_MAX = 200;

export const RefusedReport = z.object({
  cause: RefusedCause,
  /** Whether the browser made a WebGL2 context. */
  webgl2: z.boolean(),
  /** The graphics card as WebGL names it; null without WebGL2. */
  gpu: z.string().max(REFUSED_GPU_MAX).nullable(),
});
export type RefusedReport = z.infer<typeof RefusedReport>;
