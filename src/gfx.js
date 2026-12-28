// Small drawing helpers shared by the stage, the world and the character.
export const TAU = Math.PI * 2;
export const RAINBOW = ['#FF3E9D', '#FF7A3D', '#FFE64D', '#4DFF9A', '#35F3FF', '#6C7BFF', '#C04DFF'];
export const INK = '#0B0420';
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const frac = (v) => v - Math.floor(v);
export const smooth = (v) => { const k = clamp(v); return k * k * (3 - 2 * k); };
export const outCubic = (t) => 1 - (1 - t) ** 3;
export const outBack = (t) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;

export function mix(a, b, t) {
  const p = parseInt(a.slice(1), 16), q = parseInt(b.slice(1), 16);
  const c = [16, 8, 0].map((s) => Math.round(lerp((p >> s) & 255, (q >> s) & 255, t)));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
export function surface(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
  return c;
}
/** Repeatable 0..1 noise, so scenery looks the same after every resize. */
export const hash = (n) => frac(Math.sin(n * 127.1 + 311.7) * 43758.5453);
