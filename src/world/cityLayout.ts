// Geometrie der Zürich-inspirierten Stadt ElDorado (reine Daten und Funktionen,
// ohne Three.js): Limmat, See, Strassen, Brücken, Gebäude, Wahrzeichen, Shops,
// Loops für Verkehr und NPCs. Wird von Grafik, Spieler-Kollision und
// Physik-Worker gemeinsam genutzt.
//
// Karte: +X = Osten, +Z = Süden. Stadtgebiet CITY_RECT (Norden = negative z),
// Zürichsee im Süden (z > 150), Limmat fliesst vom See nach Norden.
// Der Zürich HB steht im Zentrum bei (-12, -25).

import { mulberry32 } from './noise';

export type Vec2 = [number, number];

export const WATER_Y = -0.8;
export const LAKE_Z0 = 160;
export const RIVER_HALF = 13;
export const RIVER_BANK = 21;
export const CITY_RECT = { x0: -380, z0: -450, x1: 356, z1: 150 } as const;

// ---------------------------------------------------------------- Wasser

/** Flussmitte der Limmat als [z, x]-Stützpunkte (von Süd nach Nord). */
const RIVER_PTS: ReadonlyArray<readonly [number, number]> = [
  [160, 40],
  [120, 43],
  [84, 48],
  [50, 54],
  [24, 57],
  [-12, 61],
  [-70, 64],
  [-140, 57],
  [-230, 40],
  [-340, 30],
  [-460, 10],
  [-640, -40],
];

export function riverX(z: number): number {
  const p = RIVER_PTS;
  if (z >= p[0]![0]) return p[0]![1];
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i]!;
    const b = p[i + 1]!;
    if (z <= a[0] && z >= b[0]) {
      const t = (a[0] - z) / (a[0] - b[0]);
      return a[1] + (b[1] - a[1]) * t;
    }
  }
  return p[p.length - 1]![1];
}

/** Mitte der Uferstrasse (Seite -1 = Westen, +1 = Osten). */
export function bankX(z: number, side: -1 | 1): number {
  return riverX(z) + side * RIVER_BANK;
}

export function lakeCenterX(z: number): number {
  return 40 + Math.max(0, z - LAKE_Z0) * 0.09;
}

export function lakeHalfWidth(z: number): number {
  return z <= LAKE_Z0 ? 0 : 57 + (z - LAKE_Z0) * 0.5;
}

export function isWater(x: number, z: number): boolean {
  if (z <= LAKE_Z0 + 4) {
    const d = Math.abs(x - riverX(Math.max(z, -640))) - RIVER_HALF;
    if (z < LAKE_Z0 - 8) return d < 0;
    if (d < -2) return true;
  }
  if (z > LAKE_Z0) return Math.abs(x - lakeCenterX(z)) < lakeHalfWidth(z);
  return false;
}

/** 0 = Land, 1 = mitten im Wasser (weicher Uferübergang für die Geländehöhe). */
export function waterMask(x: number, z: number): number {
  const sm = (a: number, b: number, v: number): number => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  let w = 0;
  if (z <= LAKE_Z0 + 8) {
    const d = Math.abs(x - riverX(z)) - RIVER_HALF;
    w = Math.max(w, 1 - sm(-3, 6, d));
  }
  if (z >= LAKE_Z0 - 8) {
    const d = Math.abs(x - lakeCenterX(z)) - lakeHalfWidth(z);
    w = Math.max(w, 1 - sm(-4, 7, d));
  }
  return w;
}

/** Begrenzt eine Polyline auf den sichtbaren Kartenbereich. */
export function isInsidePlay(x: number, z: number): boolean {
  return Math.abs(x) <= 600 && Math.abs(z) <= 600;
}

// ---------------------------------------------------------------- Wahrzeichen

/** Fussabdrücke der Wahrzeichen (Kollision für Spieler und Physik). */
export interface LandmarkBox {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  top: number;
  bottom?: number;
}

export const LANDMARK_BOXES: LandmarkBox[] = [
  // Zürich HB: Haupthalle, Bahnhofshalle über den Gleisen, Uhrturm
  // Haupthalle: Wände mit offenem Süd-Eingang (Arkaden)
  { x0: -60, z0: -52, x1: -58, z1: 2, top: 21 },
  { x0: 33, z0: -52, x1: 36, z1: 2, top: 21 },
  { x0: -60, z0: -52, x1: 36, z1: -50, top: 21 },
  // Bahnhofshalle: Seitenwände, Nord-/Süd-Eingang offen (Tore)
  { x0: -58, z0: -150, x1: -56, z1: -52, top: 24 },
  { x0: 31, z0: -150, x1: 33, z1: -52, top: 24 },
  { x0: -58, z0: -150, x1: -46, z1: -148, top: 24 },
  { x0: 21, z0: -150, x1: 33, z1: -148, top: 24 },
  { x0: -58, z0: -54, x1: -46, z1: -52, top: 24 },
  { x0: 21, z0: -54, x1: 33, z1: -52, top: 24 },
  // Uhrturm
  { x0: 28, z0: -10, x1: 36, z1: -2, top: 36 },
  // Landesmuseum
  { x0: -140, z0: -192, x1: -80, z1: -152, top: 29 },
  { x0: -150, z0: -186, x1: -138, z1: -174, top: 40 },
  // Prime Tower (Nordwesten)
  { x0: -207, z0: -137, x1: -173, z1: -103, top: 126 },
  // Grossmünster (zwei Türme + Schiff)
  { x0: 86, z0: 18, x1: 93, z1: 25, top: 46 },
  { x0: 101, z0: 18, x1: 108, z1: 25, top: 46 },
  { x0: 90, z0: 25, x1: 104, z1: 52, top: 22 },
  // Fraumünster
  { x0: 13, z0: 68, x1: 19, z1: 74, top: 44 },
  { x0: 11, z0: 62, x1: 23, z1: 76, top: 20 },
  // St. Peter
  { x0: 17, z0: 39, x1: 25, z1: 47, top: 40 },
  // Uetliberg-Aussichtsturm (auf dem Hügel)
  { x0: -496, z0: 24, x1: -484, z1: 36, top: 150, bottom: 50 },
  // ETH auf dem Zürichberg
  { x0: 410, z0: -190, x1: 460, z1: -140, top: 80, bottom: 12 },
];

export const LANDMARKS = {
  hb: { x: -12, z: -25 },
  landesmuseum: { x: -108, z: -172 },
  primeTower: { x: -190, z: -120 },
  grossmuenster: { x: 97, z: 36 },
  fraumuenster: { x: 17, z: 70 },
  stPeter: { x: 21, z: 43 },
  lindenhof: { x: 21, z: 27 },
  paradeplatz: { x: 2, z: 84 },
  bellevue: { x: 78, z: 146 },
  eth: { x: 435, z: -165 },
  uetliberg: { x: -490, z: 30 },
} as const;

/** Bereich, in dem keine Standardgebäude stehen (Wahrzeichen, Plätze, Gleise). */
interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
const EXCLUDE: Rect[] = [
  { x0: -72, z0: -160, x1: 46, z1: 24 }, // HB, Vorplatz, Gleisfeld südlich
  { x0: -150, z0: -200, x1: -72, z1: -142 }, // Landesmuseum
  { x0: -216, z0: -146, x1: -166, z1: -96 }, // Prime Tower
  { x0: 80, z0: 12, x1: 114, z1: 58 }, // Grossmünster
  { x0: 8, z0: 58, x1: 26, z1: 80 }, // Fraumünster
  { x0: 14, z0: 36, x1: 28, z1: 50 }, // St. Peter
  { x0: 12, z0: 16, x1: 30, z1: 34 }, // Lindenhof
  { x0: -12, z0: 74, x1: 16, z1: 96 }, // Paradeplatz
  { x0: 60, z0: 130, x1: 100, z1: 160 }, // Bellevue
  { x0: -60, z0: -400, x1: 12, z1: -150 }, // Gleisfeld nördlich des HB
];

// ---------------------------------------------------------------- Strassen

export interface RoadDef {
  name: string;
  width: number;
  points: Vec2[];
  bridge?: boolean;
}

function bankRoad(side: -1 | 1, width: number, name: string, z0 = 150, z1 = -260): RoadDef {
  const pts: Vec2[] = [];
  for (let z = z0; z >= z1 - 1e-6; z -= 25) pts.push([bankX(z, side), z]);
  return { name, width, points: pts };
}

export const ROADS: RoadDef[] = [
  bankRoad(-1, 13, 'Bahnhofquai'),
  bankRoad(1, 13, 'Limmatquai'),
  { name: 'Bahnhofplatz', width: 16, points: [[-380, 16], [bankX(16, -1), 16]] },
  { name: 'Uraniastrasse', width: 14, points: [[-70, -140], [-70, 84]] },
  { name: 'Sihlstrasse', width: 16, points: [[-120, -450], [-120, 150]] },
  { name: 'Weststrasse', width: 16, points: [[-200, -450], [-200, 84]] },
  { name: 'Hardstrasse', width: 16, points: [[-320, -450], [-320, 150]] },
  { name: 'Westring', width: 16, points: [[-380, -450], [-380, 150]] },
  // Bahnhofstrasse: vom HB zum See
  { name: 'Bahnhofstrasse', width: 19, points: [[-8, 16], [-5, 50], [-2, 84], [2, 118], [6, 150]] },
  { name: 'Paradeplatz', width: 16, points: [[-380, 84], [bankX(84, -1), 84]] },
  { name: 'Münsterbrücke', width: 16, points: [[bankX(84, -1), 84], [bankX(84, 1), 84]], bridge: true },
  { name: 'Oberdorfstrasse', width: 14, points: [[bankX(84, 1), 84], [356, 84]] },
  { name: 'Rathausbrücke', width: 16, points: [[bankX(24, -1), 24], [bankX(24, 1), 24]], bridge: true },
  { name: 'Kirchgasse Ost', width: 14, points: [[bankX(24, 1), 24], [356, 24]] },
  { name: 'Nordring', width: 18, points: [[-380, -70], [356, -70]] },
  { name: 'Letten', width: 18, points: [[-380, -140], [356, -140]] },
  { name: 'Oerlikonstrasse', width: 18, points: [[-380, -230], [356, -230]] },
  { name: 'Südwest', width: 16, points: [[-380, -260], [bankX(-260, -1), -260]] },
  { name: 'Oststrasse', width: 16, points: [[bankX(-340, 1), -340], [356, -340]] },
  { name: 'Seefeldstrasse', width: 14, points: [[bankX(110, 1), 110], [356, 110]] },
  { name: 'Quaibrücke', width: 18, points: [[-30, 150], [bankX(150, 1), 150]], bridge: true },
  { name: 'Limmatquai Nord', width: 16, points: [[bankX(-260, 1), -260], [bankX(-260, 1), -340]] },
  { name: 'Niederdorfstrasse', width: 14, points: [[100, -70], [100, 150]] },
  { name: 'Oberdorf', width: 14, points: [[150, -140], [150, 150]] },
  { name: 'Hottingerstrasse', width: 16, points: [[240, -450], [240, 150]] },
  { name: 'Schwamendingenstrasse', width: 16, points: [[330, -450], [330, 150]] },
  { name: 'Ostring', width: 14, points: [[356, -450], [356, 150]] },
  { name: 'Nordstrasse', width: 16, points: [[100, -450], [100, -70]] },
];

// Markiere alle Strassen, die den Fluss (oder See) queren, als Brücke.
for (const road of ROADS) {
  if (road.bridge) continue;
  let crossesWater = false;
  for (let i = 0; i < road.points.length - 1; i++) {
    const a = road.points[i]!;
    const b = road.points[i + 1]!;
    const mx = (a[0] + b[0]) / 2;
    const mz = (a[1] + b[1]) / 2;
    if (isWater(mx, mz)) { crossesWater = true; break; }
  }
  if (crossesWater) road.bridge = true;
}

// ---------------------------------------------------------------- Gebäude

// ---------------------------------------------------------------- Ampeln / Kreuzungen

/** Kreuzungspunkte aus dem Strassennetz (für Ampeln). */
export interface TrafficLight {
  x: number;
  z: number;
}

function segIntersect(a: [number, number], b: [number, number], c: [number, number], d: [number, number]): { x: number; z: number } | null {
  const d1x = b[0] - a[0], d1z = b[1] - a[1];
  const d2x = d[0] - c[0], d2z = d[1] - c[1];
  const cross = d1x * d2z - d1z * d2x;
  if (Math.abs(cross) < 1e-6) return null;
  const t = ((c[0] - a[0]) * d2z - (c[1] - a[1]) * d2x) / cross;
  const u = ((c[0] - a[0]) * d1z - (c[1] - a[1]) * d1x) / cross;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: a[0] + d1x * t, z: a[1] + d1z * t };
}

/** Ampel grün? (zeitbasiert, pro Kreuzung versetzt). */
export function trafficLightGreen(x: number, z: number, timeMs: number): boolean {
  const phase = (Math.abs(Math.round(x * 7 + z * 13)) % 1000) / 1000;
  const cycle = (timeMs * 0.001 + phase * 6) % 12;
  return cycle < 6;
}

export const TRAFFIC_LIGHTS: TrafficLight[] = (() => {
  const out: TrafficLight[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < ROADS.length; i++) {
    for (let j = i + 1; j < ROADS.length; j++) {
      const r1 = ROADS[i]!;
      const r2 = ROADS[j]!;
      for (let a = 0; a < r1.points.length - 1; a++) {
        for (let b = 0; b < r2.points.length - 1; b++) {
          const p = segIntersect(r1.points[a]!, r1.points[a + 1]!, r2.points[b]!, r2.points[b + 1]!);
          if (!p) continue;
          const key = Math.round(p.x) + ',' + Math.round(p.z);
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ x: p.x, z: p.z });
        }
      }
    }
  }
  return out;
})();

export interface BlockDef {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  kind: 'old' | 'modern';
}

export interface BuildingDef {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  kind: 'old' | 'modern' | 'tower';
  color: number;
  /** Unterkante des Gebäudes (Geländehöhe). Default 0. */
  bottom?: number;
}

interface District {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  cell: number;
  street: number;
  kind: 'old' | 'modern';
  hMin: number;
  hMax: number;
  towerChance: number;
}

const DISTRICTS: District[] = [
  // Altstadt westlich der Limmat (dicht, niedrig)
  { x0: -70, z0: 16, x1: 42, z1: 150, cell: 26, street: 7, kind: 'old', hMin: 13, hMax: 24, towerChance: 0 },
  // Altstadt östlich der Limmat (Niederdorf)
  { x0: 66, z0: -20, x1: 176, z1: 150, cell: 26, street: 7, kind: 'old', hMin: 12, hMax: 23, towerChance: 0 },
  // Zentrum West (mittlere Höhe)
  { x0: -200, z0: -140, x1: -70, z1: 150, cell: 46, street: 11, kind: 'modern', hMin: 18, hMax: 34, towerChance: 0.06 },
  // Osten (mittlere Höhe)
  { x0: 176, z0: -160, x1: 356, z1: 150, cell: 46, street: 11, kind: 'modern', hMin: 16, hMax: 32, towerChance: 0.14 },
  // Nordwesten (Hochhäuser, modernes Viertel)
  { x0: -380, z0: -450, x1: -60, z1: -140, cell: 48, street: 12, kind: 'modern', hMin: 26, hMax: 56, towerChance: 0.4 },
  // Nordosten (Oerlikon)
  { x0: 12, z0: -450, x1: 356, z1: -160, cell: 48, street: 12, kind: 'modern', hMin: 22, hMax: 48, towerChance: 0.3 },
  // Westen
  { x0: -380, z0: -140, x1: -200, z1: 150, cell: 46, street: 11, kind: 'modern', hMin: 16, hMax: 32, towerChance: 0.08 },
];

const OLD_COLORS = [0x2a3a5c, 0x3b4f7a, 0x4a6fa5, 0x5b7fb5, 0x2e4a6b, 0x3f6a8f, 0x4c7aa0, 0x6b8fc0];
const MODERN_COLORS = [0x1e6b8a, 0x2a8faa, 0x3fb5c8, 0x5fd0e0, 0x1a5a7a, 0x2f7f9f, 0x4a9fbf, 0x6fc0d5];
const TOWER_COLORS = [0x0ea5e9, 0x38bdf8, 0x7dd3fc, 0x0284c7, 0x1d4ed8, 0x4338ca, 0x6366f1, 0x818cf8];

interface RoadSample {
  x: number;
  z: number;
  r: number;
}

function buildRoadSamples(): RoadSample[] {
  const out: RoadSample[] = [];
  for (const road of ROADS) {
    const r = road.width / 2 + 1.0;
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i]!;
      const b = road.points[i + 1]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.ceil(len / 3));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        out.push({ x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, r });
      }
    }
  }
  return out;
}

const ROAD_SAMPLES = buildRoadSamples();

function pointInRect(px: number, pz: number, r: { x0: number; z0: number; x1: number; z1: number }, m = 0): boolean {
  return px >= r.x0 - m && px <= r.x1 + m && pz >= r.z0 - m && pz <= r.z1 + m;
}

function rectOverlaps(a: { x0: number; z0: number; x1: number; z1: number }, b: { x0: number; z0: number; x1: number; z1: number }): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
}

function hitsRoad(x0: number, z0: number, x1: number, z1: number): boolean {
  for (const s of ROAD_SAMPLES) {
    if (s.x + s.r > x0 && s.x - s.r < x1 && s.z + s.r > z0 && s.z - s.r < z1) return true;
  }
  return false;
}

function nearWater(x0: number, z0: number, x1: number, z1: number): boolean {
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  if (isWater(cx, cz)) return true;
  const m = 4;
  const pts: Vec2[] = [
    [x0 - m, z0 - m], [x1 + m, z0 - m], [x0 - m, z1 + m], [x1 + m, z1 + m],
    [cx, z0 - m], [cx, z1 + m], [x0 - m, cz], [x1 + m, cz],
  ];
  for (const [px, pz] of pts) if (isWater(px, pz)) return true;
  return false;
}

interface CityData {
  blocks: BlockDef[];
  buildings: BuildingDef[];
}

function buildCity(): CityData {
  const rng = mulberry32(20900742);
  const blocks: BlockDef[] = [];
  const buildings: BuildingDef[] = [];
  const city = CITY_RECT;

  const tryBuilding = (x0: number, z0: number, x1: number, z1: number, h: number, kind: BuildingDef['kind'], color: number): boolean => {
    if (x1 - x0 < 7 || z1 - z0 < 7) return false;
    if (x0 < city.x0 || x1 > city.x1 || z1 > city.z1 || z0 < city.z0) return false;
    if (nearWater(x0, z0, x1, z1)) return false;
    const rect = { x0, z0, x1, z1 };
    for (const e of EXCLUDE) if (rectOverlaps(rect, e)) return false;
    if (hitsRoad(x0, z0, x1, z1)) return false;
    for (const o of buildings) {
      if (x0 < o.x + o.w / 2 + 1.2 && x1 > o.x - o.w / 2 - 1.2 && z0 < o.z + o.d / 2 + 1.2 && z1 > o.z - o.d / 2 - 1.2) return false;
    }
    buildings.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0, h, kind, color });
    return true;
  };

  const pick = (arr: number[]): number => arr[Math.floor(rng() * arr.length)] ?? arr[0] ?? 0x888888;

  for (const d of DISTRICTS) {
    const nx = Math.max(1, Math.floor((d.x1 - d.x0) / d.cell));
    const nz = Math.max(1, Math.floor((d.z1 - d.z0) / d.cell));
    const offX = d.x0 + ((d.x1 - d.x0) - nx * d.cell) / 2;
    const offZ = d.z0 + ((d.z1 - d.z0) - nz * d.cell) / 2;
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const bx0 = offX + ix * d.cell + d.street / 2;
        const bx1 = offX + (ix + 1) * d.cell - d.street / 2;
        const bz0 = offZ + iz * d.cell + d.street / 2;
        const bz1 = offZ + (iz + 1) * d.cell - d.street / 2;
        const cx = (bx0 + bx1) / 2;
        const cz = (bz0 + bz1) / 2;
        if (cx < city.x0 || cx > city.x1 || cz < city.z0 || cz > city.z1) continue;
        if (isWater(cx, cz)) continue;
        if (EXCLUDE.some((e) => pointInRect(cx, cz, e, 2))) continue;

        const block: BlockDef = { x0: bx0, z0: bz0, x1: bx1, z1: bz1, kind: d.kind };
        blocks.push(block);

        if (d.kind === 'old') {
          // Zwei bis drei schmale Häuser pro Block.
          const alongX = bx1 - bx0 >= bz1 - bz0;
          const parts = 2 + Math.floor(rng() * 2);
          for (let p = 0; p < parts; p++) {
            const t0 = p / parts;
            const t1 = (p + 1) / parts;
            const gap = 0.7;
            if (alongX) {
              const x0 = bx0 + (bx1 - bx0) * t0 + gap;
              const x1 = bx0 + (bx1 - bx0) * t1 - gap;
              const inset = 1.2 + rng() * 1.6;
              tryBuilding(x0, bz0 + inset, x1, bz1 - inset, d.hMin + rng() * (d.hMax - d.hMin), 'old', pick(OLD_COLORS));
            } else {
              const z0 = bz0 + (bz1 - bz0) * t0 + gap;
              const z1 = bz0 + (bz1 - bz0) * t1 - gap;
              const inset = 1.2 + rng() * 1.6;
              tryBuilding(bx0 + inset, z0, bx1 - inset, z1, d.hMin + rng() * (d.hMax - d.hMin), 'old', pick(OLD_COLORS));
            }
          }
          continue;
        }

        if (rng() < d.towerChance) {
          // Hochhaus in der Blockmitte.
          const size = Math.min(bx1 - bx0, bz1 - bz0) * (0.56 + rng() * 0.16);
          const h = 56 + rng() * 70;
          tryBuilding(cx - size / 2, cz - size / 2, cx + size / 2, cz + size / 2, h, 'tower', pick(TOWER_COLORS));
          continue;
        }

        // Bis zu 2x2 Häuser pro Block mit kleinem Innenhof.
        const splitX = bx1 - bx0 > 30 ? 2 : 1;
        const splitZ = bz1 - bz0 > 30 ? 2 : 1;
        const gap = 3.2;
        for (let sz = 0; sz < splitZ; sz++) {
          for (let sx = 0; sx < splitX; sx++) {
            const x0 = bx0 + ((bx1 - bx0) * sx) / splitX + (sx === 0 ? 0 : gap / 2);
            const x1 = bx0 + ((bx1 - bx0) * (sx + 1)) / splitX - (sx === splitX - 1 ? 0 : gap / 2);
            const z0 = bz0 + ((bz1 - bz0) * sz) / splitZ + (sz === 0 ? 0 : gap / 2);
            const z1 = bz0 + ((bz1 - bz0) * (sz + 1)) / splitZ - (sz === splitZ - 1 ? 0 : gap / 2);
            if (splitX === 1 && splitZ === 1) {
              tryBuilding(x0 + 1.5, z0 + 1.5, x1 - 1.5, z1 - 1.5, d.hMin + rng() * (d.hMax - d.hMin), 'modern', pick(MODERN_COLORS));
            } else {
              tryBuilding(x0, z0, x1, z1, d.hMin + rng() * (d.hMax - d.hMin), 'modern', pick(MODERN_COLORS));
            }
          }
        }
      }
    }
  }

  // Nachverdichtung: freie Flächen in den Blöcken (neben Hauptstrassen,
  // Wahrzeichen und Lücken) mit kleineren Häusern auffüllen.
  const districtAt = (x: number, z: number): District | undefined =>
    DISTRICTS.find((d) => x >= d.x0 && x <= d.x1 && z >= d.z0 && z <= d.z1);
  for (const block of blocks) {
    const d = districtAt((block.x0 + block.x1) / 2, (block.z0 + block.z1) / 2);
    if (!d) continue;
    const target = block.kind === 'old' ? 10.5 : 17;
    const nx = Math.max(1, Math.round((block.x1 - block.x0) / target));
    const nz = Math.max(1, Math.round((block.z1 - block.z0) / target));
    for (let sz = 0; sz < nz; sz++) {
      for (let sx = 0; sx < nx; sx++) {
        if (rng() < 0.07) continue; // Lücke oder Innenhof
        const x0 = block.x0 + ((block.x1 - block.x0) * sx) / nx + 1.2;
        const x1 = block.x0 + ((block.x1 - block.x0) * (sx + 1)) / nx - 1.2;
        const z0 = block.z0 + ((block.z1 - block.z0) * sz) / nz + 1.2;
        const z1 = block.z0 + ((block.z1 - block.z0) * (sz + 1)) / nz - 1.2;
        const w = x1 - x0;
        const dp = z1 - z0;
        if (d.kind === 'old') {
          tryBuilding(x0, z0, x1, z1, d.hMin + rng() * (d.hMax - d.hMin), 'old', pick(OLD_COLORS));
        } else if (rng() < d.towerChance * 0.3 && w >= 14 && dp >= 14) {
          const bx = (x0 + x1) / 2;
          const bz = (z0 + z1) / 2;
          const s = Math.min(w, dp) * 0.82;
          tryBuilding(bx - s / 2, bz - s / 2, bx + s / 2, bz + s / 2, 56 + rng() * 70, 'tower', pick(TOWER_COLORS));
        } else {
          tryBuilding(x0, z0, x1, z1, d.hMin + rng() * (d.hMax - d.hMin), 'modern', pick(MODERN_COLORS));
        }
      }
    }
  }

  return { blocks, buildings };
}

const CITY_DATA = buildCity();

export const BLOCKS: readonly BlockDef[] = CITY_DATA.blocks;
// Gebäude aus prozeduralem futuristischem Stadgenerator (kein Zürich-Bezug).
export const BUILDINGS: readonly BuildingDef[] = CITY_DATA.buildings;

// ---------------------------------------------------------------- Kollision

export interface ColliderBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bottom: number;
  top: number;
}

/** Alle statischen Hindernisse der Stadt (Gebäude, Wahrzeichen, Kioske). */
export function allColliders(): ColliderBox[] {
  const out: ColliderBox[] = [];
  for (const b of BUILDINGS) {
    const bottom = b.bottom ?? 0;
    // Dachhöhe inkl. Attika/Krone, damit Dächer begehbar sind.
    let top = b.h;
    if (b.kind === 'modern' && b.w > 12 && b.d > 12) top = b.h + 0.7;
    if (b.kind === 'tower') top = b.h + 2.6;
    out.push({ minX: b.x - b.w / 2, maxX: b.x + b.w / 2, minZ: b.z - b.d / 2, maxZ: b.z + b.d / 2, bottom, top: bottom + top });
  }
  for (const l of LANDMARK_BOXES) {
    out.push({ minX: l.x0, maxX: l.x1, minZ: l.z0, maxZ: l.z1, bottom: l.bottom ?? 0, top: l.top });
  }
  // Brücken: begehbare Deckplatten (pro Strassensegment, passend zur Strasse).
  for (const road of ROADS) {
    if (!road.bridge) continue;
    const half = road.width / 2 + 0.5;
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i]!;
      const b = road.points[i + 1]!;
      const x0 = Math.min(a[0], b[0]) - half;
      const x1 = Math.max(a[0], b[0]) + half;
      const z0 = Math.min(a[1], b[1]) - half;
      const z1 = Math.max(a[1], b[1]) + half;
      out.push({ minX: x0, maxX: x1, minZ: z0, maxZ: z1, bottom: -0.6, top: 0.2 });
    }
  }
  // HB-Dächer: flache Platten über Haupthalle und Bahnhofshalle (begehbar).
  // Haupthalle (Flachdach y=21)
  out.push({ minX: -60, maxX: 36, minZ: -52, maxZ: 2, bottom: 20.7, top: 21.1 });
  // Bahnhofshalle (Glasgewölbe, höchster Punkt ~25)
  out.push({ minX: -58, maxX: 33, minZ: -150, maxZ: -52, bottom: 23.7, top: 25.1 });
  for (const s of SHOPS) {
    out.push({ minX: s.x - 2.2, maxX: s.x + 2.2, minZ: s.z - 1.8, maxZ: s.z + 1.8, bottom: 0, top: 3.2 });
  }
  // Flughafen (südöstlich der Stadt, ebene Fläche).
  const AP = { x0: 260, x1: 560, z0: 180, z1: 460 };
  // Start-/Landebahn
  out.push({ minX: AP.x0 + 40, maxX: AP.x1 - 40, minZ: AP.z0 + 60, maxZ: AP.z1 - 60, bottom: -0.2, top: 0.4 });
  // Terminal
  out.push({ minX: AP.x0, maxX: AP.x0 + 60, minZ: AP.z0 + 100, maxZ: AP.z0 + 220, bottom: 0, top: 14 });
  // Kontrollturm
  out.push({ minX: AP.x0 + 92, maxX: AP.x0 + 108, minZ: AP.z0 + 32, maxZ: AP.z0 + 48, bottom: 0, top: 40 });
  // Rollweg
  out.push({ minX: AP.x0 + 130, maxX: AP.x0 + 150, minZ: AP.z0 + 20, maxZ: AP.z1 - 20, bottom: -0.2, top: 0.4 });
  // Hangars
  for (let i = 0; i < 3; i++) {
    out.push({ minX: AP.x1 - 80, maxX: AP.x1 - 20, minZ: AP.z0 + 40 + i * 90, maxZ: AP.z0 + 120 + i * 90, bottom: 0, top: 12 });
  }
  // Landeplätze Helikopter
  for (let i = 0; i < 4; i++) {
    out.push({ minX: AP.x0 + 80 + i * 40, maxX: AP.x0 + 110 + i * 40, minZ: AP.z1 - 80, maxZ: AP.z1 - 50, bottom: -0.2, top: 0.4 });
  }
  return out;
}

// ---------------------------------------------------------------- Shops

export interface ShopItemDef {
  id: string;
  name: string;
  price: number;
  desc: string;
  effect: 'speed' | 'weapon' | 'ammo' | 'accent' | 'item';
  /** seconds (speed), 'pistol' | 'karabiner' (weapon), Schusszahl (ammo), Farbe (accent). */
  value?: number | string;
}

export interface ShopDef {
  id: string;
  name: string;
  kind: 'kiosk' | 'weapons' | 'clothes' | 'food';
  x: number;
  z: number;
  /** Blickrichtung des Eingangs: (sin yaw, cos yaw). */
  yaw: number;
  color: number;
  items: ShopItemDef[];
}

const AMMO_PACK = 24;

export const SHOPS: ShopDef[] = [
  {
    id: 'kiosk-hb',
    name: 'Kiosk HB',
    kind: 'kiosk',
    x: -34,
    z: 5.5,
    yaw: 0,
    color: 0xffd23f,
    items: [
      { id: 'energydrink', name: 'Energydrink', price: 6, desc: '+25 % Tempo für 25 s', effect: 'speed', value: 25 },
      { id: 'zeitung', name: 'Zeitung', price: 3, desc: 'Bleibt im Rucksack', effect: 'item' },
      { id: 'brille', name: 'Sonnenbrille', price: 15, desc: 'Bleibt im Rucksack', effect: 'item' },
    ],
  },
  {
    id: 'waffen-bahnhof',
    name: 'Waffenkammer',
    kind: 'weapons',
    x: -15.5,
    z: 60,
    yaw: Math.PI / 2,
    color: 0xff5a4a,
    items: [
      { id: 'pistol', name: 'Plasma-Pistole', price: 150, desc: 'Schusswaffe, linke Maustaste feuert', effect: 'weapon', value: 'pistol' },
      { id: 'karabiner', name: 'Schock-Karabiner', price: 420, desc: 'Stärkerer Schuss, schnellere Schussfolge', effect: 'weapon', value: 'karabiner' },
      { id: 'ammo', name: `Munition (${AMMO_PACK} Schuss)`, price: 30, desc: 'Nachschub für die aktuelle Waffe', effect: 'ammo', value: AMMO_PACK },
    ],
  },
  {
    id: 'waffen-niederdorf',
    name: 'Arsenal Altstadt',
    kind: 'weapons',
    x: 90.5,
    z: 72,
    yaw: Math.PI / 2,
    color: 0xff5a4a,
    items: [
      { id: 'pistol', name: 'Plasma-Pistole', price: 150, desc: 'Schusswaffe, linke Maustaste feuert', effect: 'weapon', value: 'pistol' },
      { id: 'karabiner', name: 'Schock-Karabiner', price: 420, desc: 'Stärkerer Schuss, schnellere Schussfolge', effect: 'weapon', value: 'karabiner' },
      { id: 'ammo', name: `Munition (${AMMO_PACK} Schuss)`, price: 30, desc: 'Nachschub für die aktuelle Waffe', effect: 'ammo', value: AMMO_PACK },
    ],
  },
  {
    id: 'mode-bahnhofstrasse',
    name: 'Neon & Faden',
    kind: 'clothes',
    x: 13.5,
    z: 104,
    yaw: -Math.PI / 2,
    color: 0xff3fd0,
    items: [
      { id: 'jacke', name: 'Neon-Jacke', price: 60, desc: 'Färbt die Akzentteile des Anzugs magenta', effect: 'accent', value: 0xff3fd0 },
      { id: 'anzug', name: 'Polar-Anzug', price: 90, desc: 'Färbt die Akzentteile cyan', effect: 'accent', value: 0x22e6ff },
    ],
  },
  {
    id: 'imbiss-bahnhofstrasse',
    name: 'Sternen-Grill',
    kind: 'food',
    x: 6.5,
    z: 40,
    yaw: -Math.PI / 2,
    color: 0xff9f43,
    items: [
      { id: 'hotdog', name: 'Stadt-Hotdog', price: 12, desc: '+15 % Tempo für 15 s', effect: 'speed', value: 15 },
      { id: 'curry', name: 'Currywurst', price: 14, desc: '+20 % Tempo für 18 s', effect: 'speed', value: 18 },
    ],
  },
  {
    id: 'doener-limmat',
    name: 'Limmat-Döner',
    kind: 'food',
    x: 86,
    z: 44,
    yaw: -Math.PI / 2,
    color: 0xff9f43,
    items: [
      { id: 'doener', name: 'Limmat-Döner', price: 14, desc: '+15 % Tempo für 15 s', effect: 'speed', value: 15 },
      { id: 'ayran', name: 'Ayran', price: 5, desc: 'Bleibt im Rucksack', effect: 'item' },
    ],
  },
  {
    id: 'kiosk-bellevue',
    name: 'Kiosk Bellevue',
    kind: 'kiosk',
    x: 68,
    z: 138,
    yaw: 0,
    color: 0xffd23f,
    items: [
      { id: 'energydrink', name: 'Energydrink', price: 6, desc: '+25 % Tempo für 25 s', effect: 'speed', value: 25 },
      { id: 'eis', name: 'Glace', price: 5, desc: 'Bleibt im Rucksack', effect: 'item' },
      { id: 'brille', name: 'Sonnenbrille', price: 15, desc: 'Bleibt im Rucksack', effect: 'item' },
    ],
  },
  {
    id: 'kiosk-niederdorf',
    name: 'Kiosk Niederdorf',
    kind: 'kiosk',
    x: 90,
    z: 100,
    yaw: -Math.PI / 2,
    color: 0xffd23f,
    items: [
      { id: 'energydrink', name: 'Energydrink', price: 6, desc: '+25 % Tempo für 25 s', effect: 'speed', value: 25 },
      { id: 'zeitung', name: 'Zeitung', price: 3, desc: 'Bleibt im Rucksack', effect: 'item' },
    ],
  },
];

// ---------------------------------------------------------------- Loops

/** Geschlossene Schleife (erster Punkt wird nicht wiederholt). */
export type LoopDef = Vec2[];

function circleLoop(cx: number, cz: number, rx: number, rz: number, n = 48): LoopDef {
  const pts: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * rx, cz + Math.sin(a) * rz]);
  }
  return pts;
}

function roundedRect(x0: number, z0: number, x1: number, z1: number, r: number, step = 8): LoopDef {
  const pts: Vec2[] = [];
  const corner = (cx: number, cz: number, a0: number): void => {
    const n = Math.max(2, Math.ceil((Math.PI / 2 * r) / step));
    for (let i = 0; i <= n; i++) {
      const a = a0 + (i / n) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
  };
  const edge = (ax: number, az: number, bx: number, bz: number): void => {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(len / step));
    for (let i = 1; i < n; i++) pts.push([ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n]);
  };
  // Reihenfolge: unten links → unten rechts → oben rechts → oben links (in XZ).
  corner(x0 + r, z1 - r, Math.PI / 2);
  edge(x0 + r, z1, x1 - r, z1);
  corner(x1 - r, z1 - r, 0);
  edge(x1, z1 - r, x1, z0 + r);
  corner(x1 - r, z0 + r, -Math.PI / 2);
  edge(x1 - r, z0, x0 + r, z0);
  corner(x0 + r, z0 + r, Math.PI);
  edge(x0, z0 + r, x0, z1 - r);
  return pts;
}

/** Bodenverkehr: geschlossene Runden auf den Strassen (Mittellinie). */
export const GROUND_LOOPS: LoopDef[] = [
  // Altstadt-Runde via Bahnhofplatz und Sihlstrasse
  [[-120, 16], [bankX(16, -1), 16], [bankX(50, -1), 50], [bankX(84, -1), 84], [-120, 84]],
  // Ufer-Runde über Münsterbrücke und Quaibrücke
  [
    [bankX(24, -1), 24],
    [bankX(24, 1), 24],
    [bankX(50, 1), 50],
    [bankX(84, 1), 84],
    [bankX(110, 1), 110],
    [bankX(135, 1), 135],
    [bankX(150, 1), 150],
    [bankX(150, -1), 150],
    [bankX(125, -1), 125],
    [bankX(100, -1), 100],
    [bankX(75, -1), 75],
    [bankX(50, -1), 50],
    [bankX(30, -1), 30],
  ],
  // Ost-Runde
  [[150, -70], [240, -70], [240, 24], [150, 24]],
  // Nordwest-Runde
  [[-320, -70], [-120, -70], [-120, -260], [-320, -260]],
  // Nordost-Runde
  [[100, -230], [330, -230], [330, -340], [100, -340]],
  // HB-Nord-Runde über Letten- und Bahnhofbrücke
  [
    [bankX(-12, -1), -12],
    [bankX(-12, 1), -12],
    [bankX(-70, 1), -70],
    [bankX(-140, 1), -140],
    [bankX(-140, -1), -140],
    [bankX(-70, -1), -70],
  ],
  // Seefeld-Runde
  [[100, 24], [240, 24], [240, 110], [100, 110]],
  // West-Runde
  [[-380, 16], [-380, -70], [-200, -70], [-200, 16]],
];

export interface AirLoopDef {
  points: LoopDef;
  alt: number;
}

/** Luftverkehr: Flugschleifen für fliegende Autos (Höhe in m). */
export const AIR_LOOPS: AirLoopDef[] = [
  { points: roundedRect(-300, -320, 300, 120, 60), alt: 72 },
  { points: roundedRect(-180, -180, 190, 140, 45), alt: 98 },
  { points: circleLoop(-20, -80, 440, 440, 56), alt: 150 },
];

export interface HeliLoopDef {
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  alt: number;
}

export const HELI_LOOPS: HeliLoopDef[] = [
  { cx: 0, cz: -30, rx: 170, rz: 120, alt: 84 },
  { cx: 50, cz: 210, rx: 170, rz: 110, alt: 66 },
  { cx: 255, cz: -230, rx: 120, rz: 110, alt: 96 },
  { cx: -250, cz: -270, rx: 140, rz: 110, alt: 108 },
];

export const PLANE_LOOPS: HeliLoopDef[] = [
  { cx: -20, cz: -60, rx: 520, rz: 420, alt: 240 },
  { cx: 120, cz: 90, rx: 420, rz: 340, alt: 285 },
];

/** Zug-Strecken: geschlossene Runde rund um die Stadt (auf flachem Gelände).
 *  Züge bleiben auf diesen Gleisen und fahren im Kreis. */
export const TRAIN_TRACKS: LoopDef[] = [
  roundedRect(-330, -420, 330, 120, 40, 12),
];
// Rückwärtskompatibel:
export const TRAIN_LOOPS = TRAIN_TRACKS;

/** Fussgänger-Runden: um Altstadt-Blöcke (Bürgersteig, 3 m vor dem Block). */
export const NPC_LOOPS: LoopDef[] = BLOCKS.filter((b) => b.kind === 'old' && b.x1 - b.x0 >= 18 && b.z1 - b.z0 >= 18).map((b) => {
  const m = 3.2;
  return [
    [b.x0 - m, b.z0 - m],
    [b.x1 + m, b.z0 - m],
    [b.x1 + m, b.z1 + m],
    [b.x0 - m, b.z1 + m],
  ];
});

// ---------------------------------------------------------------- Spawns

export const PLAYER_SPAWN = { x: 80, z: -190, yaw: Math.PI } as const;
export const CAR_SPAWN = { x: 80, y: 0, z: -200, yaw: Math.PI } as const;
