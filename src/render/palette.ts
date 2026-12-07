/** 统一配色与共享材质。 */
import * as THREE from 'three';

export const PALETTE = {
  waterDeep: 0x0a4a6b,
  waterMid: 0x1587a8,
  waterShallow: 0x3fd0d8,
  foam: 0xeafcff,
  sand: 0xf0cd85,
  sandWet: 0xd8ad68,
  sandDark: 0xb98d52,
  path: 0xc79a5b,
  grass: 0x4f9a63,
  rock: 0x5b6470,
  rockDark: 0x3d444e,
  metal: 0x2f3d4f,
  metalDark: 0x1e2937,
  metalLight: 0x4a5c73,
  coral: 0xff7a45,
  coralSoft: 0xffa26b,
  white: 0xf4f7fb,
  danger: 0xff4d4d,
  heal: 0x7dffb0
};

const cache = new Map<string, THREE.Material>();

export function mat(color: number, opts: { rough?: number; metal?: number; emissive?: number; emissiveIntensity?: number; flat?: boolean; transparent?: boolean; opacity?: number } = {}): THREE.MeshStandardMaterial {
  const key = `${color}|${opts.rough ?? 0.7}|${opts.metal ?? 0.1}|${opts.emissive ?? 0}|${opts.emissiveIntensity ?? 0}|${opts.flat ? 1 : 0}|${opts.transparent ? 1 : 0}|${opts.opacity ?? 1}`;
  let m = cache.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color,
      roughness: opts.rough ?? 0.7,
      metalness: opts.metal ?? 0.1,
      flatShading: !!opts.flat,
      transparent: !!opts.transparent,
      opacity: opts.opacity ?? 1
    });
    if (opts.emissive !== undefined) {
      m.emissive = new THREE.Color(opts.emissive);
      m.emissiveIntensity = opts.emissiveIntensity ?? 1;
    }
    cache.set(key, m);
  }
  return m;
}

/** 自发光能量材质（不受光照影响，配合辉光）。 */
export function glowMat(color: number, intensity = 1.6): THREE.MeshBasicMaterial {
  const key = `glow|${color}|${intensity}`;
  let m = cache.get(key) as THREE.MeshBasicMaterial | undefined;
  if (!m) {
    const c = new THREE.Color(color).multiplyScalar(intensity);
    m = new THREE.MeshBasicMaterial({ color: c, toneMapped: false });
    cache.set(key, m);
  }
  return m;
}

export function disposeMaterials() {
  for (const m of cache.values()) m.dispose();
  cache.clear();
}
