import { msg } from '../locales/index.js';
const flat = (a) => (Array.isArray(a[0]) ? a.flat() : a);

export async function initQP(downloads) {
  await downloads.load(['physics/daqp.mjs', 'physics/daqp.wasm']);
  const load = (await downloads.module('physics/daqp.mjs')).default;
  const mod = await load({
    wasmBinary: downloads.bytes('physics/daqp.wasm'),
    locateFile: () => new URL('physics/daqp.wasm', self.location.origin + import.meta.env.BASE_URL).href,
  });
  return createQP(mod);
}

export function createQP(mod) {
  const nmax = 80;
  let mmax = 64 + nmax;
  const capacities = [nmax * nmax, nmax, nmax * mmax, mmax, mmax, mmax, nmax];
  const pointers = capacities.map((n, i) => mod._malloc(n * (i === 5 ? 4 : 8)));
  const solve = (H, f, A, upper, lower, sense, context = msg.qp.title) => {
    if (f.length > nmax) throw new RangeError(msg.qp.workspace);
    if (upper.length > mmax) {
      mmax = Math.max(upper.length, mmax * 2);
      for (let i = 2; i < 6; i++) {
        mod._free(pointers[i]);
        pointers[i] = mod._malloc(mmax * (i === 2 ? nmax : 1) * (i === 5 ? 4 : 8));
      }
    }
    mod.HEAPF64.set(flat(H), pointers[0] / 8);
    mod.HEAPF64.set(f, pointers[1] / 8);
    mod.HEAPF64.set(flat(A), pointers[2] / 8);
    mod.HEAPF64.set(upper, pointers[3] / 8);
    mod.HEAPF64.set(lower, pointers[4] / 8);
    mod.HEAP32.set(sense, pointers[5] / 4);
    mod.HEAPF64.fill(0, pointers[6] / 8, pointers[6] / 8 + f.length);
    const status = mod._solve_qp(f.length, upper.length, ...pointers);
    if (status !== 1) throw new Error(`${context} · DAQP status ${status}`);
    const result = mod.HEAPF64.subarray(pointers[6] / 8, pointers[6] / 8 + f.length);
    if (!result.every(Number.isFinite)) throw new Error(msg.qp.invalid);
    return result;
  };
  return { solve, mod, dispose: () => pointers.forEach((p) => mod._free(p)) };
}
