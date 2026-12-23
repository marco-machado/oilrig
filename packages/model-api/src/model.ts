import type { Object3D, WebGPURenderer } from 'three/webgpu';
import type { Values } from './index.ts';

/** Host-owned runtime resources. Never serialized with the preset. */
export interface ModelContext {
  readonly renderer?: WebGPURenderer;
}

export type ModelFactory = (options?: Values, context?: ModelContext) => Model<Values>;

/** A Three.js model instance. Its factory owns construction options, its host owns the clock. */
export interface Model<Inputs = object> {
  /** Attach this root to the host scene or a placement group. */
  readonly group: Object3D;
  /** Optional application of edited local mount points or collision metadata. */
  readonly setLayout?: (parts: readonly import('./index.ts').Part[]) => void;
  readonly dispose?: () => void;
  /**
   * Apply the current inputs and advance by elapsed seconds. A zero delta applies
   * inputs without advancing time. Hosts may reuse the input object between calls.
   * Static models can omit this function.
   */
  readonly update?: (deltaSeconds: number, inputs: Readonly<Inputs>) => void;
}
