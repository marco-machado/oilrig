// GPU inverse FFT (Stockham/Cooley-Tukey butterflies) in TSL compute.
// Ported from owenyuwono/poseidon (MIT), itself after gasgiant/FFT-Ocean (MIT).
import { Fn, attributeArray, localId, uint, vec4, workgroupArray, workgroupBarrier, workgroupId } from 'three/tsl';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Buf = any;
type Kernel = any;

export class FFT {
  readonly N: number;
  private readonly twiddles: Buf;

  constructor(N: number) {
    this.N = N;
    this.twiddles = attributeArray(N / 2, 'vec2');
    const data = this.twiddles.value.array as Float32Array;
    for (let i = 0; i < N / 2; i++) {
      const angle = (2 * Math.PI * i) / N;
      data[2 * i] = Math.cos(angle);
      data[2 * i + 1] = Math.sin(angle);
    }
    this.twiddles.value.needsUpdate = true;
  }

  /**
   * A workgroup owns one entire row or column. Each lane computes both outputs of one
   * butterfly, for two complex numbers packed into a vec4. Only the first and last stages
   * touch the field, at the same two indices for each lane. The intermediate stages alternate
   * between two workgroup arrays (16 KiB total at the largest preset, N = 512).
   */
  private transform(field: Buf, layers: number, vertical: boolean): Kernel {
    const N = this.N;
    const half = N / 2;
    const banks: Buf[] = [workgroupArray('vec4', N), workgroupArray('vec4', N)];
    const kernel = Fn(() => {
      const line = workgroupId.x;
      const base = vertical ? line.div(uint(N)).mul(uint(N * N)).add(line.mod(uint(N))) : line.mul(uint(N));
      const j = localId.x;
      const first = base.add(vertical ? j.mul(uint(N)) : j).toVar();
      const second = first.add(uint(vertical ? half * N : half)).toVar();
      let bank = 0;
      for (let stride = half; stride >= 1; stride /= 2) {
        // Insert a zero bit at the stride position of j for the first input, a one for the second.
        const group = j.div(uint(stride)).mul(uint(stride));
        const i = j.add(group);
        const src = banks[bank];
        const a = (stride === half ? field.element(first) : src.element(i)).toVar();
        const b = (stride === half ? field.element(second) : src.element(i.add(uint(stride)))).toVar();
        const tw = this.twiddles.element(group).toVar();
        const twb = vec4(tw.x.mul(b.x).sub(tw.y.mul(b.y)), tw.x.mul(b.y).add(tw.y.mul(b.x)), tw.x.mul(b.z).sub(tw.y.mul(b.w)), tw.x.mul(b.w).add(tw.y.mul(b.z))).toVar();
        if (stride === 1) {
          field.element(first).assign(a.add(twb));
          field.element(second).assign(a.sub(twb));
        } else {
          bank = 1 - bank;
          banks[bank].element(j).assign(a.add(twb));
          banks[bank].element(j.add(uint(half))).assign(a.sub(twb));
          workgroupBarrier();
        }
      }
    })().computeKernel([half]);
    // Dispatch whole groups. An invocation-count bounds check could return before a barrier.
    kernel.dispatchSize = [layers * N, 1, 1];
    return kernel;
  }

  /**
   * Transform all N×N layers in place. The result still carries the sign (-1)^(x+y) of the
   * centred spectrum: whoever reads it multiplies by `1 - 2·((x + y) mod 2)`.
   */
  build(fields: Buf[], layers: number): Kernel[] {
    return fields.flatMap((field) => [this.transform(field, layers, false), this.transform(field, layers, true)]);
  }
}
