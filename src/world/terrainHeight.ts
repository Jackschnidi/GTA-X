// Reine Höhenfunktion des Geländes. Wird von der Grafik, der Spielfigur
// (Hauptthread) und dem Physik-Worker (Rapier-Kollisionsnetz) identisch genutzt.
// Das Stadtgebiet ist flach (0 m), See und Limmat sind eingeschnitten,
// Uetliberg, Zürichberg, Käferberg und ein Randgebirge umgeben die Stadt.

import { WORLD } from '../core/config';
import { CITY_RECT, WATER_Y, waterMask } from './cityLayout';
import { fbm2, lerp, smoothstep } from './noise';

function bump(x: number, z: number, cx: number, cz: number, r: number): number {
  const dx = x - cx;
  const dz = z - cz;
  const e = Math.max(0, 1 - (dx * dx + dz * dz) / (r * r));
  return e * e;
}

export function terrainHeight(x: number, z: number): number {
  // Abstand zum Stadtgebiet: 0 innerhalb, > 0 ausserhalb (Hügel erst dort).
  const cx = (CITY_RECT.x0 + CITY_RECT.x1) / 2;
  const hx = (CITY_RECT.x1 - CITY_RECT.x0) / 2;
  const dx = Math.max(0, Math.abs(x - cx) - hx);
  const dz = Math.max(0, CITY_RECT.z0 - z, z - CITY_RECT.z1);
  const cityFlat = smoothstep(0, 70, Math.hypot(dx, dz));

  let hills = 0;
  hills += bump(x, z, -500, 30, 150) * 105; // Uetliberg (Westen)
  hills += bump(x, z, 480, -160, 150) * 62; // Zürichberg (Osten)
  hills += bump(x, z, -90, -540, 170) * 55; // Käferberg (Norden)
  const rim = smoothstep(560, 760, Math.hypot(x, z));
  hills += rim * (70 + (fbm2(x * 0.012 + 1.7, z * 0.012 - 2.9, 4, 17) * 0.5 + 0.5) * 70);

  let h = hills * cityFlat;
  // Sanfte Wellen nur ausserhalb der Stadt (innerorts exakt 0 m).
  h += (fbm2(x * 0.02 + 3.3, z * 0.02 - 7.1, 3, 7) * 1.6 + fbm2(x * 0.05, z * 0.05, 2, 11) * 0.35) * cityFlat;

  // Wasser: See und Limmat.
  h = lerp(h, WATER_Y - 3.2, waterMask(x, z));
  return h;
}

/** Nur für Kompatibilität: Randgrenze der Welt. */
export const WORLD_EDGE = WORLD.halfSize;
