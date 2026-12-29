// Small drawing helpers shared by the board, the stage and the record cover.
export const TAU = Math.PI * 2;
export const INK = '#0B0420';
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const frac = (v) => v - Math.floor(v);
export const smooth = (v) => { const k = clamp(v); return k * k * (3 - 2 * k); };
export const outCubic = (t) => 1 - (1 - t) ** 3;

export function mix(a, b, t) {
  const p = parseInt(a.slice(1), 16), q = parseInt(b.slice(1), 16);
  const c = [16, 8, 0].map((s) => Math.round(lerp((p >> s) & 255, (q >> s) & 255, t)));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
/** Repeatable 0..1 noise, so scenery looks the same after every resize. */
export const hash = (n) => frac(Math.sin(n * 127.1 + 311.7) * 43758.5453);
