// Reine Höhenfunktion: die grosse Stadt und der Flughafen sind flach (0 m).
// Nur ausserhalb der Spielfläche steigen weiche Hügel als Kulisse auf.

import { WORLD } from '../core/config';
import { fbm2, smoothstep } from './noise';

export function terrainHeight(x: number, z: number): number {
  const lim = WORLD.playHalfSize - 20;
  const dx = Math.max(0, Math.abs(x) - lim);
  const dz = Math.max(0, Math.abs(z) - lim);
  const d = Math.hypot(dx, dz);
  const outside = smoothstep(0, 70, d);
  if (outside <= 0) return 0;
  const n = fbm2(x * 0.015 + 3.1, z * 0.015 - 2.4, 3, 19) * 0.5 + 0.5;
  return outside * (6 + n * 34);
}

export const WORLD_EDGE = WORLD.halfSize;
