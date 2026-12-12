import type { Object3D } from 'three';

/** A Three.js model instance. Its factory owns construction options, its host owns the clock. */
export interface Model<Inputs = object> {
  /** Attach this root to the host scene or a placement group. */
  readonly group: Object3D;
  /**
   * Apply the current inputs and advance by elapsed seconds. A zero delta applies
   * inputs without advancing time. Hosts may reuse the input object between calls.
   * Static models can omit this function.
   */
  readonly update?: (deltaSeconds: number, inputs: Readonly<Inputs>) => void;
}
