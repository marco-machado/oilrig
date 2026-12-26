function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Wave numbers are relative to the grid centre. Keep the same random pair for each
// wave at every resolution by taking the middle of the full grid.
const SIZE = 512;

export function gaussianNoise(N: number, seed = 0x5eed0cea) {
  if (N > SIZE) throw new RangeError(`Ocean noise grid exceeds ${SIZE} samples per side.`);
  const rand = mulberry32(seed);
  const data = new Float32Array(SIZE * SIZE * 2);
  for (let i = 0; i < SIZE * SIZE; i++) {
    const u1 = Math.max(rand(), 1e-7);
    const u2 = rand();
    const r = Math.sqrt(-2 * Math.log(u1));
    data[i * 2] = r * Math.cos(2 * Math.PI * u2);
    data[i * 2 + 1] = r * Math.sin(2 * Math.PI * u2);
  }
  if (N === SIZE) return data;

  const offset = (SIZE - N) / 2;
  const middle = new Float32Array(N * N * 2);
  for (let y = 0; y < N; y++) {
    const start = ((y + offset) * SIZE + offset) * 2;
    middle.set(data.subarray(start, start + N * 2), y * N * 2);
  }
  return middle;
}
