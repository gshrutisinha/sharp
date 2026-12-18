// Shared state for the landing world: scroll progress, the track layout and small math helpers.
import * as THREE from "three";

/** 0 → 1 across the journey. Written by the scroll handler, read every frame by the scene. */
export const scroll = { p: 0, smooth: 0 };

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const ease = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
/** 0 before a, 1 after b, eased in between */
export const span = (p: number, a: number, b: number) => ease((p - a) / (b - a));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// ---------- noise ----------
function hash(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
export function noise(x: number, y: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  return lerp(lerp(a, b, u), lerp(c, d, u), v) * 2 - 1;
}
export function fbm(x: number, y: number, oct = 4) {
  let s = 0;
  let amp = 0.5;
  let f = 1;
  for (let i = 0; i < oct; i++) {
    s += amp * noise(x * f, y * f);
    f *= 2.03;
    amp *= 0.5;
  }
  return s;
}
/** deterministic random for scattering */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---------- track layout (x along the journey, z toward the camera) ----------
const v = (x: number, z: number) => new THREE.Vector3(x, 0, z);
const curve = (pts: [number, number][]) => new THREE.CatmullRomCurve3(pts.map(([x, z]) => v(x, z)), false, "centripetal");

/** our line: station → junction → SHARP branch → tunnel → result station */
export const MAIN = curve([
  [-60, 0], [-30, 0], [-10, 0], [0, 0], [12, 0], [24, 0], [31, 0.4], [38, 2.8], [46, 5.6], [54, 6], [66, 6], [80, 6], [94, 6], [106, 6], [120, 6], [140, 6], [190, 6],
]);
export const KALSHI = curve([[24, 0], [31, 0.1], [38, 0], [46, -1.2], [53, -5.5], [58, -13], [60, -24], [60, -34]]);
export const POLY = curve([[24, 0], [31, -0.3], [38, -3.6], [45, -7.2], [49, -12.5], [49, -22], [46, -32]]);
export const TRACKS = [MAIN, KALSHI, POLY];

/** arc-length position on MAIN for a given x (MAIN is monotonic in x) */
const lookup: { x: number; u: number }[] = [];
for (let i = 0; i <= 2000; i++) {
  const u = i / 2000;
  lookup.push({ x: MAIN.getPointAt(u).x, u });
}
export function uAtX(x: number) {
  let lo = 0;
  let hi = lookup.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (lookup[m].x < x) lo = m;
    else hi = m;
  }
  const a = lookup[lo];
  const b = lookup[hi];
  return lerp(a.u, b.u, clamp01((x - a.x) / (b.x - a.x || 1)));
}
export const MAIN_LEN = MAIN.getLength();

/** horizontal distance from (x,z) to the nearest track (samples bucketed by x for speed) */
const BUCKET = 4;
const buckets = new Map<number, THREE.Vector3[]>();
for (const c of TRACKS)
  for (let i = 0; i <= 900; i++) {
    const pt = c.getPointAt(i / 900);
    const k = Math.floor(pt.x / BUCKET);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k)!.push(pt);
  }
export function trackDistance(x: number, z: number) {
  let d = Infinity;
  const k = Math.floor(x / BUCKET);
  for (let j = k - 3; j <= k + 3; j++) {
    const b = buckets.get(j);
    if (!b) continue;
    for (const s of b) {
      const dx = s.x - x;
      const dz = s.z - z;
      const q = dx * dx + dz * dz;
      if (q < d) d = q;
    }
  }
  return Math.min(Math.sqrt(d), 13);
}

// ---------- the mountain (MagicBlock's enclave) ----------
export const MOUNT = { c: new THREE.Vector3(80, -3, -1), r: new THREE.Vector3(13, 12.5, 15) };
export const PORTAL_IN = 69.4;
export const PORTAL_OUT = 90.6;

// ---------- the story beats (journey progress p) ----------
// where the train is at each moment, as x on MAIN
export function trainX(p: number) {
  if (p < 0.07) return 2;
  if (p < 0.42) return lerp(2, 62, span(p, 0.07, 0.42));
  if (p < 0.55) return lerp(62, 80, span(p, 0.42, 0.55));
  if (p < 0.7) return 80; // inside the mountain
  if (p < 0.86) return lerp(80, 110, span(p, 0.7, 0.86));
  return 110;
}
/** the NO train comes from the right and disappears into the far portal */
export function noTrainX(p: number) {
  return lerp(150, 84, span(p, 0.4, 0.58));
}
export const matched = (p: number) => p >= 0.62;

export const PALETTE = {
  ink: "#1d1a17",
  cream: "#f6eddc",
  lime: "#c6ff3a",
  coral: "#ef6a4c",
  poly: "#6f75f2",
  kalshi: "#2fb995",
  grass: ["#7f9c4f", "#93ad58", "#6c8a45", "#a7b862"],
  rock: "#a08a72",
  ballast: "#9f9183",
};
