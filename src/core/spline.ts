// Small numeric helpers shared by the body surface engine and solvers.

export type Key = [number, number];

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Monotone cubic Hermite interpolation (Fritsch–Carlson / PCHIP).
 * Keys must be sorted by x. No overshoot between keys, which keeps the
 * body silhouette from wobbling when the user drags dimension sliders.
 */
export function pchip(keys: Key[], x: number): number {
  const n = keys.length;
  if (n === 0) return 0;
  if (x <= keys[0][0]) return keys[0][1];
  if (x >= keys[n - 1][0]) return keys[n - 1][1];
  if (n === 1) return keys[0][1];

  // Locate interval.
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid][0] <= x) lo = mid;
    else hi = mid;
  }
  const h: number[] = [];
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    h[i] = keys[i + 1][0] - keys[i][0] || 1e-9;
    d[i] = (keys[i + 1][1] - keys[i][1]) / h[i];
  }
  // Tangents.
  const m: number[] = new Array(n);
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  const endSlope = (h0: number, h1: number, d0: number, d1: number) => {
    let v = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
    if (v * d0 <= 0) v = 0;
    else if (d0 * d1 <= 0 && Math.abs(v) > 3 * Math.abs(d0)) v = 3 * d0;
    return v;
  };
  m[0] = endSlope(h[0], h[1] ?? h[0], d[0], d[1] ?? d[0]);
  m[n - 1] = endSlope(h[n - 2], h[n - 3] ?? h[n - 2], d[n - 2], d[n - 3] ?? d[n - 2]);
  const i = lo;
  const t = (x - keys[i][0]) / h[i];
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return h00 * keys[i][1] + h10 * h[i] * m[i] + h01 * keys[i + 1][1] + h11 * h[i] * m[i + 1];
}

/** Uniform Catmull–Rom point between p1 and p2 at local t (0..1). */
export function catmullRom(
  p0x: number, p0y: number,
  p1x: number, p1y: number,
  p2x: number, p2y: number,
  p3x: number, p3y: number,
  t: number,
): [number, number] {
  const t2 = t * t;
  const t3 = t2 * t;
  const x = 0.5 * (2 * p1x + (-p0x + p2x) * t + (2 * p0x - 5 * p1x + 4 * p2x - p3x) * t2 + (-p0x + 3 * p1x - 3 * p2x + p3x) * t3);
  const y = 0.5 * (2 * p1y + (-p0y + p2y) * t + (2 * p0y - 5 * p1y + 4 * p2y - p3y) * t2 + (-p0y + 3 * p1y - 3 * p2y + p3y) * t3);
  return [x, y];
}

/** Build sorted, de-duplicated monotone keys from raw [x,y] pairs. */
export function cleanKeys(raw: Key[]): Key[] {
  const sorted = raw.slice().sort((a, b) => a[0] - b[0]);
  const out: Key[] = [];
  for (const k of sorted) {
    if (out.length && Math.abs(out[out.length - 1][0] - k[0]) < 1e-4) out[out.length - 1] = k;
    else out.push(k);
  }
  return out;
}
