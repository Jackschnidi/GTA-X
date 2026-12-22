// Reine Höhenfunktion der El-Dorado-Insel: Stadt und Flughafen sind flach (0 m),
// darum liegen Hügel, Wälder, Strände und ein grosses Meer rundherum.
// Im Süden führt ein flaches Tal zur Hafenplattform.

import { WORLD } from '../core/config';
import { fbm2, smoothstep } from './noise';

/** Meerespiegel der Insel. */
export const SEA_Y = -2.5;
/** Flaches Kernland: Stadt, Flughafen und das Hafen-Tal. */
export const LAND_RECT = { x0: -560, z0: -560, x1: 1340, z1: 760 } as const;
/** Strassenachse des Hafentals (x) und Übergang Land → Meer (z). */
export const HARBOR_ROAD_X = 150;
export const HARBOR_SHORE_Z = 1060;
const SEA_FLOOR = -16;

function distOutsideLand(x: number, z: number): number {
  const dx = Math.max(0, LAND_RECT.x0 - x, x - LAND_RECT.x1);
  const dz = Math.max(0, LAND_RECT.z0 - z, z - LAND_RECT.z1);
  return Math.hypot(dx, dz);
}

export function terrainHeight(x: number, z: number): number {
  const d = distOutsideLand(x, z);
  const n = fbm2(x * 0.011 + 3.1, z * 0.011 - 2.4, 3, 19) * 0.5 + 0.5;
  const n2 = fbm2(x * 0.031 - 7.3, z * 0.031 + 1.7, 2, 29) * 0.5 + 0.5;

  // Hügel- und Waldgürtel rund um das Kernland, danach Strand und Meer.
  let h = 0;
  if (d > 0) {
    const hills = (4 + n * 44 + n2 * 8) * smoothstep(8, 190, d);
    const shelf = 1 - smoothstep(185, 320, d);
    h = hills * shelf;
    const depth = smoothstep(255, 420, d);
    h = h * (1 - depth) + SEA_FLOOR * depth;
  }

  // Hafen-Tal im Süden: flaches Land bis zum Ufer, dann ein schmaler Kanal.
  if (z > 760 && Math.abs(x - HARBOR_ROAD_X) < 115) {
    const side = smoothstep(65, 115, Math.abs(x - HARBOR_ROAD_X));
    let valley: number;
    if (z < HARBOR_SHORE_Z) valley = 0;
    else if (z < HARBOR_SHORE_Z + 90) valley = SEA_FLOOR * smoothstep(HARBOR_SHORE_Z, HARBOR_SHORE_Z + 90, z);
    else valley = SEA_FLOOR;
    h = h * side + valley * (1 - side);
  }
  return h;
}

/** Liegt der Punkt im Meer (Tiefe unter dem Meeresspiegel)? */
export function isSeaAt(x: number, z: number): boolean {
  return terrainHeight(x, z) < SEA_Y - 0.15;
}

export const WORLD_EDGE = WORLD.halfSize;
