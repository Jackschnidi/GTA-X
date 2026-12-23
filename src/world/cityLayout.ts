// Neue futuristische Grossstadt El Dorado (komplett prozedural, kein Zürich).
// Ein grosses Strassenraster mit farbigen Blöcken, Plätzen, Parks, Flughafen
// im Südosten, Zug-Gleisrunde um die Stadt und Fussgänger-Runden auf den
// Gehsteigen. Alle Daten werden von Grafik, Kollision und Physik geteilt.

import { mulberry32 } from './noise';
import { SEA_Y, isSeaAt, terrainHeight } from './terrainHeight';

export type Vec2 = [number, number];

export { SEA_Y };
export const WATER_Y = SEA_Y;
export const LAKE_Z0 = 2000;
export const RIVER_HALF = 0;
export const RIVER_BANK = 10;
export const CITY_RECT = { x0: -540, z0: -540, x1: 540, z1: 540 } as const;

// Kein Fluss/See: die Karte ist eine grosse, flache, farbige Metropole.
export function riverX(_z: number): number {
  return 0;
}
export function bankX(z: number, side: -1 | 1): number {
  return side * RIVER_BANK + z * 0;
}
export function lakeCenterX(_z: number): number {
  return 0;
}
export function lakeHalfWidth(_z: number): number {
  return 0;
}
export function isWater(x: number, z: number): boolean {
  return isSeaAt(x, z);
}
export function waterMask(x: number, z: number): number {
  const depth = SEA_Y - 0.6 - terrainHeight(x, z);
  return depth <= 0 ? 0 : Math.min(1, depth / 11);
}
export function isInsidePlay(x: number, z: number): boolean {
  return Math.abs(x) <= 2450 && Math.abs(z) <= 2450;
}

// ---------------------------------------------------------------- Flughafen

// Grosser Flughafen im Osten: 790 m breit, 490 m tief, Startbahn Ost-West (680 m).
export const AIRPORT = { x0: 540, x1: 1330, z0: 250, z1: 740 } as const;
/** Start-/Landebahn (Ost-West). */
export const RUNWAY = { x0: 610, x1: 1290, zCenter: 470, halfWidth: 24, y: 0.34 } as const;

// ---------------------------------------------------------------- Strassen

export interface RoadDef {
  name: string;
  width: number;
  points: Vec2[];
  bridge?: boolean;
}

// 9 × 9 Rasterlinien im Abstand von 120 m, von -480 bis +480.
export const GRID_LINES: readonly number[] = [-480, -360, -240, -120, 0, 120, 240, 360, 480];
export const ROAD_WIDTH = 20;

const X_NAMES = [
  'Neon-Allee',
  'Solar-Boulevard',
  'Quantenstrasse',
  'Aurora-Promenade',
  'Zentralachse',
  'Lumina-Allee',
  'Kosmos-Boulevard',
  'Plasma-Strasse',
  'Orbit-Allee',
];
const Z_NAMES = [
  'Nordlicht-Strasse',
  'Titan-Boulevard',
  'Silber-Promenade',
  'Holos-Allee',
  'Sternenachse',
  'Cyan-Boulevard',
  'Fusion-Strasse',
  'Kometen-Allee',
  'Südlicht-Strasse',
];

export const ROADS: RoadDef[] = [];
for (let i = 0; i < GRID_LINES.length; i++) {
  const x = GRID_LINES[i]!;
  ROADS.push({ name: X_NAMES[i]!, width: ROAD_WIDTH, points: [[x, -520], [x, 520]] });
}
for (let j = 0; j < GRID_LINES.length; j++) {
  const z = GRID_LINES[j]!;
  ROADS.push({ name: Z_NAMES[j]!, width: ROAD_WIDTH, points: [[-520, z], [520, z]] });
}
// Zufahrt zum Flughafen.
ROADS.push({
  name: 'Skyport-Zubringer',
  width: 16,
  points: [[480, 360], [560, 360]],
});
// Hafenstrasse: vom Stadtrand durch das Hafental bis zur Hafenplattform.
ROADS.push({
  name: 'Hafenstrasse',
  width: 16,
  points: [[150, 520], [150, 1052]],
});

// ---------------------------------------------------------------- Ampeln

export interface TrafficLight {
  x: number;
  z: number;
}

export function trafficLightGreen(x: number, z: number, timeMs: number): boolean {
  const phase = (Math.abs(Math.round(x * 3 + z * 7)) % 12) / 12;
  const cycle = (timeMs * 0.001 + phase * 8) % 16;
  return cycle < 8;
}

export const TRAFFIC_LIGHTS: TrafficLight[] = (() => {
  const out: TrafficLight[] = [];
  for (let i = 0; i < GRID_LINES.length; i += 2) {
    for (let j = 0; j < GRID_LINES.length; j += 2) {
      out.push({ x: GRID_LINES[i]!, z: GRID_LINES[j]! });
    }
  }
  return out;
})();

// ---------------------------------------------------------------- Blöcke & Gebäude

export type BlockKind = 'habitat' | 'modern' | 'tower' | 'plaza' | 'park' | 'gas';

export interface BlockDef {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  kind: BlockKind;
}

export interface BuildingDef {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  kind: 'old' | 'modern' | 'tower';
  color: number;
  bottom?: number;
}

interface District {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  kind: BlockKind;
  hMin: number;
  hMax: number;
  towerChance: number;
}

const DISTRICTS: District[] = [
  { x0: -120, z0: -120, x1: 120, z1: 120, kind: 'modern', hMin: 34, hMax: 78, towerChance: 0.55 },
  { x0: -300, z0: -300, x1: 300, z1: 300, kind: 'modern', hMin: 24, hMax: 58, towerChance: 0.34 },
  { x0: -540, z0: -540, x1: -300, z1: 540, kind: 'habitat', hMin: 14, hMax: 36, towerChance: 0.08 },
  { x0: 300, z0: -540, x1: 540, z1: 300, kind: 'habitat', hMin: 14, hMax: 36, towerChance: 0.1 },
  { x0: -540, z0: 300, x1: 540, z1: 540, kind: 'habitat', hMin: 12, hMax: 32, towerChance: 0.08 },
  { x0: -300, z0: -540, x1: 300, z1: -300, kind: 'modern', hMin: 26, hMax: 64, towerChance: 0.3 },
];

const HABITAT_COLORS = [0xff6b9d, 0xffa552, 0xffe066, 0x6ee7b7, 0x67e8f9, 0xa78bfa, 0xfb7185, 0xfdba74, 0x86efac, 0x7dd3fc, 0xc4b5fd, 0xf0abfc];
const MODERN_COLORS = [0x2dd4bf, 0x38bdf8, 0x818cf8, 0xe879f9, 0xfb923c, 0xf472b6, 0x34d399, 0xfacc15, 0x60a5fa, 0xc084fc];
const TOWER_COLORS = [0x22d3ee, 0xec4899, 0xa855f7, 0xf59e0b, 0x10b981, 0x3b82f6, 0xf43f5e, 0xeab308];

function districtAt(x: number, z: number): District {
  for (const d of DISTRICTS) {
    if (x >= d.x0 && x <= d.x1 && z >= d.z0 && z <= d.z1) return d;
  }
  return DISTRICTS[2]!;
}

interface CityData {
  blocks: BlockDef[];
  buildings: BuildingDef[];
}

function buildCity(): CityData {
  const rng = mulberry32(991733);
  const blocks: BlockDef[] = [];
  const buildings: BuildingDef[] = [];
  const half = ROAD_WIDTH / 2;

  const pick = (arr: number[]): number => arr[Math.floor(rng() * arr.length)] ?? arr[0] ?? 0x888888;

  const addBuilding = (x0: number, z0: number, x1: number, z1: number, h: number, kind: BuildingDef['kind'], color: number): void => {
    if (x1 - x0 < 5 || z1 - z0 < 5) return;
    buildings.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0, h, kind, color });
  };

  // Blöcke zwischen den Rasterlinien. Die Gehsteige liegen innerhalb des Blocks.
  for (let i = 0; i < GRID_LINES.length - 1; i++) {
    for (let j = 0; j < GRID_LINES.length - 1; j++) {
      const lx0 = GRID_LINES[i]!;
      const lx1 = GRID_LINES[i + 1]!;
      const lz0 = GRID_LINES[j]!;
      const lz1 = GRID_LINES[j + 1]!;
      const bx0 = lx0 + half + 0.5;
      const bx1 = lx1 - half - 0.5;
      const bz0 = lz0 + half + 0.5;
      const bz1 = lz1 - half - 0.5;
      const cx = (bx0 + bx1) / 2;
      const cz = (bz0 + bz1) / 2;

      // Zwei zentrale Plätze: Nexus-Platz (Norden) und Markt-Platz (Süden).
      let kind: BlockKind;
      if (i === 4 && j === 3) kind = 'plaza'; // Nexus-Platz mit Turm
      else if (i === 4 && j === 4) kind = 'plaza'; // Markt-Platz mit Läden
      else if ((i === 5 && j === 3) || (i === 3 && j === 5)) kind = 'gas'; // zwei Tankstellen statt Wohnblöcken
      else if ((i === 1 && j === 6) || (i === 6 && j === 1) || (i === 2 && j === 1) || (i === 6 && j === 6)) kind = 'park';
      else {
        const d = districtAt(cx, cz);
        kind = d.kind;
      }

      const block: BlockDef = { x0: bx0, z0: bz0, x1: bx1, z1: bz1, kind };
      blocks.push(block);

      if (kind === 'plaza' || kind === 'park' || kind === 'gas') continue;

      const d = districtAt(cx, cz);
      // Gebäude stehen mit 5.5 m Abstand zur Blockkante: Strassen und Gehsteige bleiben frei.
      const lotX0 = bx0 + 5.5;
      const lotX1 = bx1 - 5.5;
      const lotZ0 = bz0 + 5.5;
      const lotZ1 = bz1 - 5.5;
      const lw = lotX1 - lotX0;
      const ld = lotZ1 - lotZ0;

      if (kind === 'tower' || rng() < d.towerChance) {
        // Hoher Turm mit Sockel und Rücksprüngen.
        const size = Math.min(lw, ld) * (0.56 + rng() * 0.16);
        const h = 72 + rng() * 84;
        addBuilding(cx - size / 2, cz - size / 2, cx + size / 2, cz + size / 2, h, 'tower', pick(TOWER_COLORS));
        // Niedriger Sockel drumherum.
        const pod = Math.min(lw, ld) * 0.9;
        addBuilding(cx - pod / 2, cz - pod / 2, cx + pod / 2, cz + pod / 2, 8 + rng() * 6, 'modern', pick(MODERN_COLORS));
        continue;
      }

      const nx = lw > 62 ? 3 : lw > 36 ? 2 : 1;
      const nz = ld > 62 ? 3 : ld > 36 ? 2 : 1;
      const gap = 1.4;
      for (let sx = 0; sx < nx; sx++) {
        for (let sz = 0; sz < nz; sz++) {
          if (rng() < 0.06) continue;
          const x0 = lotX0 + (lw * sx) / nx + (sx === 0 ? 0 : gap / 2);
          const x1 = lotX0 + (lw * (sx + 1)) / nx - (sx === nx - 1 ? 0 : gap / 2);
          const z0 = lotZ0 + (ld * sz) / nz + (sz === 0 ? 0 : gap / 2);
          const z1 = lotZ0 + (ld * (sz + 1)) / nz - (sz === nz - 1 ? 0 : gap / 2);
          if (rng() < 0.1 && nx * nz > 1) continue; // kleine Lücke/Innenhof
          const h = d.hMin + rng() * (d.hMax - d.hMin);
          if (kind === 'habitat') {
            addBuilding(x0, z0, x1, z1, h, 'old', pick(HABITAT_COLORS));
          } else {
            addBuilding(x0, z0, x1, z1, h, rng() < 0.22 ? 'tower' : 'modern', rng() < 0.22 ? pick(TOWER_COLORS) : pick(MODERN_COLORS));
          }
        }
      }
    }
  }

  return { blocks, buildings };
}

const CITY_DATA = buildCity();

export const BLOCKS: readonly BlockDef[] = CITY_DATA.blocks;
export const BUILDINGS: readonly BuildingDef[] = CITY_DATA.buildings;

// ---------------------------------------------------------------- Wahrzeichen

export interface LandmarkBox {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  top: number;
  bottom?: number;
}

export const LANDMARKS = {
  nexus: { x: 60, z: -60 },
  airport: { x: 935, z: 495 },
} as const;

/** Tankstellen: zwei Blöcke, in denen statt Gebäuden Tankstellen stehen. */
export const GAS_STATIONS: ReadonlyArray<{ x: number; z: number }> = BLOCKS.filter((b) => b.kind === 'gas').map((b) => ({
  x: (b.x0 + b.x1) / 2,
  z: (b.z0 + b.z1) / 2,
}));

export const LANDMARK_BOXES: LandmarkBox[] = [
  // Nexus-Spire auf dem Nexus-Platz: gestufte Kollisionskörper (Setbacks).
  { x0: 46, z0: -74, x1: 74, z1: -46, top: 12 },
  { x0: 48.5, z0: -71.5, x1: 71.5, z1: -48.5, bottom: 12.5, top: 58 },
  { x0: 51, z0: -69, x1: 69, z1: -51, bottom: 58.5, top: 104 },
  { x0: 53.5, z0: -66.5, x1: 66.5, z1: -53.5, bottom: 104.5, top: 142 },
  { x0: 54, z0: -64, x1: 66, z1: -54, bottom: 142.2, top: 160 },
  { x0: 57.4, z0: -62.6, x1: 62.6, z1: -57.4, bottom: 159.8, top: 162.6 },
  // Flughafen: Terminal, Kontrollturm, zwei Hangars.
  { x0: 620, z0: 270, x1: 820, z1: 330, top: 17 },
  { x0: 862, z0: 282, x1: 880, z1: 300, top: 52 },
  { x0: 1175, z0: 268, x1: 1310, z1: 348, top: 16 },
  { x0: 1175, z0: 578, x1: 1310, z1: 658, top: 16 },
];

// ---------------------------------------------------------------- Nachtclub-Gebäude

export interface ColliderBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bottom: number;
  top: number;
}

/**
 * Das bestehende Altstadt-Gebäude, in dem der Club „Vanilla Unicorn“ steckt.
 * Es wird aus der normalen Gebäudeliste herausgenommen und als begehbares
 * Zunfthaus mit Türnische an der Strassenseite (z0) gebaut.
 */
export const CLUB_SITE = (() => {
  // Nur echte Altstadt-Blöcke (habitat) nehmen, und dort ein Haus direkt an der
  //Strassenseite (Vorderkante auf der Bauflucht), damit man hineinlaufen kann.
  const inHabitatBlock = (b: { x: number; z: number; d: number }): boolean => {
    const bl = BLOCKS.find((k) => b.x > k.x0 && b.x < k.x1 && b.z > k.z0 && b.z < k.z1);
    if (!bl || bl.kind !== 'habitat') return false;
    const lotFront = bl.z0 + 5.5;
    return Math.abs(b.z - b.d / 2 - lotFront) < 1.2;
  };
  const candidates = BUILDINGS.filter(
    (b) => b.kind === 'old' && b.w >= 10 && b.w <= 30 && b.d >= 10 && b.d <= 30 && Math.abs(b.x) < 240 && inHabitatBlock(b),
  );
  candidates.sort((a, b) => Math.hypot(a.x, a.z - 390) - Math.hypot(b.x, b.z - 390));
  const b = candidates[0] ?? { x: -30.3, z: 390.3, w: 28.6, d: 28.6, h: 25.6, kind: 'old' as const, color: 0xffa552 };
  const x0 = b.x - b.w / 2;
  const x1 = b.x + b.w / 2;
  const z0 = b.z - b.d / 2;
  const z1 = b.z + b.d / 2;
  return { building: b, x0, x1, z0, z1, h: b.h, doorX: b.x, doorHalf: 1.35, recess: 1.5 };
})();

/** Kollision des Club-Gebäudes: volle Box, aber mit begehbarer Türnische an der Vorderseite. */
export const CLUB_EXTERIOR_COLLIDERS: ColliderBox[] = (() => {
  const s = CLUB_SITE;
  const top = s.h + 3;
  return [
    { minX: s.x0, maxX: s.doorX - s.doorHalf, minZ: s.z0, maxZ: s.z1, bottom: 0, top },
    { minX: s.doorX + s.doorHalf, maxX: s.x1, minZ: s.z0, maxZ: s.z1, bottom: 0, top },
    { minX: s.doorX - s.doorHalf, maxX: s.doorX + s.doorHalf, minZ: s.z0 + s.recess, maxZ: s.z1, bottom: 0, top },
  ];
})();

/**
 * Bestehendes Stadthaus, in dem die Tuning-Werkstatt „Turbo-Schmiede“ steckt.
 * Nahe beim Startpunkt, Vorderkante auf der Bauflucht, Türnische an der Nordseite.
 */
export const WORKSHOP_SITE = (() => {
  const inBlock = (b: { x: number; z: number; d: number }): boolean => {
    const bl = BLOCKS.find((k) => b.x > k.x0 && b.x < k.x1 && b.z > k.z0 && b.z < k.z1);
    if (!bl || bl.kind === 'gas' || bl.kind === 'park' || bl.kind === 'plaza') return false;
    return Math.abs(b.z - b.d / 2 - (bl.z0 + 5.5)) < 1.2;
  };
  const candidates = BUILDINGS.filter(
    (b) =>
      b !== CLUB_SITE.building &&
      b.w >= 10 && b.w <= 32 && b.d >= 10 && b.d <= 32 &&
      Math.abs(b.x) < 480 && inBlock(b),
  );
  candidates.sort((a, b) => Math.hypot(a.x - 13.5, a.z - 50) - Math.hypot(b.x - 13.5, b.z - 50));
  const b = candidates[0] ?? { x: -30.3, z: 30.3, w: 28.6, d: 28.6, h: 45.4, kind: 'modern' as const, color: 0x2dd4bf };
  const x0 = b.x - b.w / 2;
  const x1 = b.x + b.w / 2;
  const z0 = b.z - b.d / 2;
  const z1 = b.z + b.d / 2;
  return { building: b, x0, x1, z0, z1, h: b.h, doorX: b.x, doorHalf: 1.45, recess: 1.6 };
})();

/** Kollision des Werkstatt-Gebäudes mit begehbarer Türnische an der Vorderseite. */
export const WORKSHOP_EXTERIOR_COLLIDERS: ColliderBox[] = (() => {
  const s = WORKSHOP_SITE;
  const top = s.h + 3;
  return [
    { minX: s.x0, maxX: s.doorX - s.doorHalf, minZ: s.z0, maxZ: s.z1, bottom: 0, top },
    { minX: s.doorX + s.doorHalf, maxX: s.x1, minZ: s.z0, maxZ: s.z1, bottom: 0, top },
    { minX: s.doorX - s.doorHalf, maxX: s.doorX + s.doorHalf, minZ: s.z0 + s.recess, maxZ: s.z1, bottom: 0, top },
  ];
})();

export function allColliders(): ColliderBox[] {
  const out: ColliderBox[] = [];
  for (const b of BUILDINGS) {
    // Club und Werkstatt werden als begehbare Häuser separat kollidiert.
    if (b === CLUB_SITE.building || b === WORKSHOP_SITE.building) continue;
    const bottom = b.bottom ?? 0;
    if (b.kind === 'tower') {
      // Gestufte Türme: Kollisionskörper folgen den einzelnen Stufen (Setback),
      // nicht die breiteste Stufe über die ganze Höhe.
      const x0 = b.x - b.w / 2;
      const x1 = b.x + b.w / 2;
      const z0 = b.z - b.d / 2;
      const z1 = b.z + b.d / 2;
      const top = bottom + b.h;
      const tier1 = bottom + b.h * 0.62;
      const ix = (x1 - x0) * 0.16;
      const iz = (z1 - z0) * 0.16;
      const tier2 = tier1 + (top - tier1) * 0.7;
      const jx = ix * 1.8;
      const jz = iz * 1.8;
      out.push({ minX: x0, maxX: x1, minZ: z0, maxZ: z1, bottom, top: tier1 });
      out.push({ minX: x0 + ix, maxX: x1 - ix, minZ: z0 + iz, maxZ: z1 - iz, bottom: tier1 + 0.16, top: tier2 });
      out.push({ minX: x0 + jx, maxX: x1 - jx, minZ: z0 + jz, maxZ: z1 - jz, bottom: tier2 + 0.3, top });
      out.push({ minX: b.x - 2.2, maxX: b.x + 2.2, minZ: b.z - 2.2, maxZ: b.z + 2.2, bottom: top + 0.25, top: top + 2.6 });
      continue;
    }
    let top = b.h;
    if (b.kind === 'modern' && b.w > 12 && b.d > 12) top = b.h + 0.5;
    out.push({ minX: b.x - b.w / 2, maxX: b.x + b.w / 2, minZ: b.z - b.d / 2, maxZ: b.z + b.d / 2, bottom, top: bottom + top });
  }
  for (const c of CLUB_EXTERIOR_COLLIDERS) out.push({ ...c });
  for (const c of WORKSHOP_EXTERIOR_COLLIDERS) out.push({ ...c });
  for (const l of LANDMARK_BOXES) {
    out.push({ minX: l.x0, maxX: l.x1, minZ: l.z0, maxZ: l.z1, bottom: l.bottom ?? 0, top: l.top });
  }
  for (const s of SHOPS) {
    // Laden-Gebäude: volle Box mit begehbarer Türnische an der Strassenseite.
    const b = s.b;
    const x0 = b.x - b.w / 2;
    const x1 = b.x + b.w / 2;
    const z0 = b.z - b.d / 2;
    const z1 = b.z + b.d / 2;
    const top = (b.bottom ?? 0) + b.h + 3;
    out.push({ minX: x0, maxX: s.x - s.doorHalf, minZ: z0, maxZ: z1, bottom: 0, top });
    out.push({ minX: s.x + s.doorHalf, maxX: x1, minZ: z0, maxZ: z1, bottom: 0, top });
    out.push({ minX: s.x - s.doorHalf, maxX: s.x + s.doorHalf, minZ: z0 + s.recess, maxZ: z1, bottom: 0, top });
  }
  for (const gs of GAS_STATIONS) {
    // Dachstützen der Tankstelle.
    for (const sx of [-12, 12]) {
      for (const sz of [-8, 8]) {
        out.push({ minX: gs.x + sx - 0.55, maxX: gs.x + sx + 0.55, minZ: gs.z + sz - 0.55, maxZ: gs.z + sz + 0.55, bottom: 0, top: 5.4 });
      }
    }
    // Zapfsäulen-Inseln.
    for (const sx of [-6, 6]) {
      out.push({ minX: gs.x + sx - 1.1, maxX: gs.x + sx + 1.1, minZ: gs.z - 3.2, maxZ: gs.z + 3.2, bottom: 0, top: 1.9 });
    }
  }
  // Flughafen: Start-/Landebahn ist eine flache begehbare Platte.
  out.push({ minX: RUNWAY.x0, maxX: RUNWAY.x1, minZ: RUNWAY.zCenter - RUNWAY.halfWidth, maxZ: RUNWAY.zCenter + RUNWAY.halfWidth, bottom: -0.2, top: RUNWAY.y });
  // Hafen: Plattform, Stege und Frachter (mit Nische für den versteckten Eingang).
  out.push({ minX: HARBOR.pad.x0, maxX: HARBOR.pad.x1, minZ: HARBOR.pad.z0, maxZ: HARBOR.pad.z1, bottom: -4, top: HARBOR.pad.y });
  for (const pier of HARBOR.piers) {
    out.push({ minX: pier.x0, maxX: pier.x1, minZ: pier.z0, maxZ: pier.z1, bottom: -4, top: HARBOR.pad.y });
  }
  for (const c of FREIGHTER_COLLIDERS) out.push({ ...c });
  // Hafenbrücke: Rampe vom Land (Stufen von 0,2 m) und Decks bis zur Plattform.
  const BR = HARBOR.bridge;
  const rampSegs = 6;
  for (let i = 0; i < rampSegs; i++) {
    const z0 = BR.z0 + ((BR.rampEnd - BR.z0) * i) / rampSegs;
    const z1 = BR.z0 + ((BR.rampEnd - BR.z0) * (i + 1)) / rampSegs;
    out.push({ minX: BR.x0, maxX: BR.x1, minZ: z0, maxZ: z1, bottom: -2, top: HARBOR.pad.y * ((i + 1) / rampSegs) });
  }
  out.push({ minX: BR.x0, maxX: BR.x1, minZ: BR.rampEnd, maxZ: BR.z1, bottom: -2, top: HARBOR.pad.y });
  return out;
}

// ---------------------------------------------------------------- Hafen, Boote, Frachter

/** Hafenplattform im Süden (über dem Meer), Stege, Bootshändler und Frachter. */
export const HARBOR = {
  pad: { x0: 30, x1: 356, z0: 1180, z1: 1300, y: 1.2 },
  /** Ankunftspunkt nach zu weitem Hinausgehen und nach dem Aussteigen aus dem Frachter. */
  spawn: { x: 150, z: 1240 },
  dealer: { x: 70, z: 1240, yaw: Math.PI },
  freighterDoor: { x: 290, z: 1303 },
  sailAway: { x: 300, z: 1450, yaw: 0 },
  /** Brücke vom Ufer (Land) zur Plattform: Rampe bis rampEnd, dann Deck. */
  bridge: { x0: 140, x1: 160, z0: 1046, z1: 1180, rampEnd: 1100 },
  piers: [
    { x0: 44, x1: 54, z0: 1300, z1: 1320 },
    { x0: 94, x1: 104, z0: 1300, z1: 1320 },
    { x0: 146, x1: 156, z0: 1300, z1: 1320 },
    { x0: 206, x1: 216, z0: 1300, z1: 1320 },
  ] as ReadonlyArray<{ x0: number; x1: number; z0: number; z1: number }>,
} as const;

export type BoatStyle = 'sailboat' | 'motorboat' | 'yacht-s' | 'yacht-l';

export interface BoatDef {
  style: BoatStyle;
  name: string;
  price: number;
  desc: string;
  /** Höchstgeschwindigkeit in m/s. */
  maxSpeed: number;
  mooring: { x: number; z: number; yaw: number };
}

export const BOATS: readonly BoatDef[] = [
  { style: 'sailboat', name: 'Segelboot „Möwe“', price: 900, desc: 'Ruhiges Segelboot für Küstenfahrten', maxSpeed: 11, mooring: { x: 74, z: 1326, yaw: 0 } },
  { style: 'motorboat', name: 'Motorboot „Pfeil“', price: 1800, desc: 'Schnelles Motorboot, wendig', maxSpeed: 24, mooring: { x: 124, z: 1326, yaw: 0 } },
  { style: 'yacht-s', name: 'Kleine Jacht „Luna“', price: 4200, desc: 'Gemütliche Jacht mit Kajüte', maxSpeed: 18, mooring: { x: 181, z: 1326, yaw: 0 } },
  { style: 'yacht-l', name: 'Grosse Jacht „El Dorado“', price: 9500, desc: 'Luxusjacht mit Sonnendeck', maxSpeed: 15, mooring: { x: 240, z: 1326, yaw: 0 } },
];

/** Frachter „Titan“: grosser Frachter am Hafen, sieht aus wie Deko – mit verstecktem Eingang. */
export const FREIGHTER = {
  x: 300,
  z: 1314,
  halfLength: 48,
  halfWidth: 10,
  /** Masse des Frachter-Körpers (Chassis-Mitte über Wasser). */
  floatY: 2.0,
  door: { x: 290, z: 1303, halfW: 1.6, depth: 8 },
} as const;

/** Kollision des Frachter-Rumpfs mit begehbarer Nische an der Nordseite (Stegseite). */
export const FREIGHTER_COLLIDERS: ColliderBox[] = (() => {
  const F = FREIGHTER;
  const top = 22;
  const x0 = F.x - F.halfLength;
  const x1 = F.x + F.halfLength;
  const z0 = F.z - F.halfWidth;
  const z1 = F.z + F.halfWidth;
  const dx0 = F.door.x - F.door.halfW;
  const dx1 = F.door.x + F.door.halfW;
  return [
    { minX: x0, maxX: dx0, minZ: z0, maxZ: z1, bottom: -6, top },
    { minX: dx1, maxX: x1, minZ: z0, maxZ: z1, bottom: -6, top },
    { minX: dx0, maxX: dx1, minZ: z0 + F.door.depth, maxZ: z1, bottom: -6, top },
  ];
})();

/** Geparkte Motorräder in der Stadt (zum Einsteigen). */
export const PARKED_MOTOS: ReadonlyArray<{ x: number; z: number; yaw: number }> = [
  { x: 18.5, z: 44.5, yaw: 0.35 },
  { x: 58, z: 40, yaw: Math.PI },
  { x: -22, z: 20.5, yaw: 1.2 },
];

// ---------------------------------------------------------------- Shops

export interface ShopItemDef {
  id: string;
  name: string;
  price: number;
  desc: string;
     effect: 'speed' | 'weapon' | 'ammo' | 'accent' | 'item' | 'tuning' | 'outfit' | 'armor' | 'medkit';
  value?: number | string;
}

export interface ShopDef {
  id: string;
  name: string;
  kind: 'kiosk' | 'weapons' | 'clothes' | 'food' | 'tuning';
  /** Tür/Prompt-Punkt an der Strassenseite des Gebäudes. */
  x: number;
  z: number;
  /** Blickrichtung der Fassade nach aussen (0 = +z, PI = -z). */
  yaw: number;
  color: number;
  items: ShopItemDef[];
  /** Gebäude, in dem der Laden steckt. City baut es nicht doppelt. */
  b: BuildingDef;
  /** Halbe Breite der Türnische und Tiefe der Nische. */
  doorHalf: number;
  recess: number;
}

const AMMO_PACK = 24;

const ITEMS_WEAPONS: ShopItemDef[] = [
  { id: 'pistol', name: 'Plasma-Pistole', price: 150, desc: '2 Schüsse töten, linke Maustaste feuert', effect: 'weapon', value: 'pistol' },
  { id: 'karabiner', name: 'Schock-Gewehr', price: 420, desc: '1 Schuss tötet, schnelle Schussfolge', effect: 'weapon', value: 'karabiner' },
  { id: 'shotgun', name: 'Schrotflinte', price: 680, desc: 'Nahkampf, hoher Schaden', effect: 'weapon', value: 'shotgun' },
  { id: 'smg', name: 'Maschinenpistole', price: 520, desc: 'Schnelle Schussfolge', effect: 'weapon', value: 'smg' },
  { id: 'sniper', name: 'Scharfschützengewehr', price: 950, desc: 'Sehr hohe Reichweite', effect: 'weapon', value: 'sniper' },
  { id: 'rocketlauncher', name: 'Raketenwerfer', price: 1800, desc: 'Explosiver Flächenschaden', effect: 'weapon', value: 'rocketlauncher' },
  { id: 'ammo', name: `Munition (${AMMO_PACK} Schuss)`, price: 30, desc: 'Nachschub für die aktuelle Waffe', effect: 'ammo', value: AMMO_PACK },
  { id: 'armor', name: 'Schutzweste', price: 200, desc: '+50 maximale Gesundheit', effect: 'armor', value: 50 },
  { id: 'medkit', name: 'Medikit', price: 80, desc: 'Heilt 50 HP', effect: 'medkit', value: 50 },
];
const ITEMS_MARKT: ShopItemDef[] = [
  { id: 'energydrink', name: 'Energydrink', price: 6, desc: '+25 % Tempo für 25 s', effect: 'speed', value: 25 },
  { id: 'zeitung', name: 'Holo-Zeitung', price: 3, desc: 'Bleibt im Rucksack', effect: 'item' },
  { id: 'brille', name: 'Sonnenbrille', price: 15, desc: 'Bleibt im Rucksack', effect: 'item' },
];
const ITEMS_MODE: ShopItemDef[] = [
  { id: 'outfit-street', name: 'Streetwear', price: 40, desc: 'Orange Jacke, dunkle Hose', effect: 'outfit', value: 'street' },
  { id: 'outfit-neon', name: 'Neon-Outfit', price: 60, desc: 'Magenta Jacke, Neon-Akzente', effect: 'outfit', value: 'neon' },
  { id: 'outfit-polar', name: 'Polar-Outfit', price: 90, desc: 'Cyan Jacke, helle Hose', effect: 'outfit', value: 'polar' },
  { id: 'outfit-formal', name: 'Abendanzug', price: 120, desc: 'Dunkler Anzug, goldene Akzente', effect: 'outfit', value: 'formal' },
];
const ITEMS_IMBISS: ShopItemDef[] = [
  { id: 'hotdog', name: 'Stadt-Hotdog', price: 12, desc: '+15 % Tempo für 15 s', effect: 'speed', value: 15 },
  { id: 'curry', name: 'Currywurst', price: 14, desc: '+20 % Tempo für 18 s', effect: 'speed', value: 18 },
];

interface ShopSeed {
  id: string;
  name: string;
  kind: ShopDef['kind'];
  color: number;
  items: ShopItemDef[];
  /** Ungefährer Wunschort (Strassenecke); das nächste passende Haus wird gewählt. */
  target: Vec2;
}

const SHOP_SEEDS: ShopSeed[] = [
  { id: 'waffen-markt', name: 'Waffenladen Nordlicht', kind: 'weapons', color: 0xb23a2e, items: ITEMS_WEAPONS, target: [40, 40] },
  { id: 'kiosk-markt', name: 'Markt Lumina', kind: 'kiosk', color: 0xc79a2e, items: ITEMS_MARKT, target: [80, 40] },
  { id: 'mode-markt', name: 'Modehaus Vesper', kind: 'clothes', color: 0x9a3f7a, items: ITEMS_MODE, target: [40, 80] },
  { id: 'imbiss-markt', name: 'Sternen-Grill', kind: 'food', color: 0xb8652a, items: ITEMS_IMBISS, target: [80, 80] },
  { id: 'kiosk-tank-nord', name: 'Tankstellen-Markt Nord', kind: 'kiosk', color: 0xc79a2e, items: ITEMS_MARKT, target: [180, -60] },
  { id: 'kiosk-tank-west', name: 'Tankstellen-Markt West', kind: 'kiosk', color: 0xc79a2e, items: ITEMS_MARKT, target: [-60, 180] },
  { id: 'waffen-airport', name: 'Skyport-Armory', kind: 'weapons', color: 0xb23a2e, items: ITEMS_WEAPONS, target: [480, 420] },
];

/** Gebäude, deren Vorderkante auf der Bauflucht an der Nordstrasse eines Blocks liegt. */
function inStreetRow(b: BuildingDef): boolean {
  const bl = BLOCKS.find((k) => b.x > k.x0 && b.x < k.x1 && b.z > k.z0 && b.z < k.z1);
  if (!bl || bl.kind === 'gas' || bl.kind === 'park' || bl.kind === 'plaza') return false;
  return Math.abs(b.z - b.d / 2 - (bl.z0 + 5.5)) < 1.2;
}

/** Die Häuser, in denen die Läden stecken (je ein bestehendes Stadthaus pro Laden). */
export const SHOP_SITES: BuildingDef[] = (() => {
  const used = new Set<BuildingDef>([CLUB_SITE.building, WORKSHOP_SITE.building]);
  const doors: Vec2[] = [];
  const out: BuildingDef[] = [];
  for (const seed of SHOP_SEEDS) {
    const candidates = BUILDINGS.filter(
      (b) =>
        !used.has(b) && b.kind !== 'tower' && b.w >= 11 && b.w <= 34 && b.d >= 11 && b.d <= 34 &&
        Math.abs(b.x) < 520 && inStreetRow(b),
    );
    const dist = (b: BuildingDef): number => Math.hypot(b.x - seed.target[0], b.z - b.d / 2 - seed.target[1]);
    candidates.sort((a, b) => dist(a) - dist(b));
    const pick = candidates.find((b) => doors.every((d) => Math.hypot(b.x - d[0], b.z - b.d / 2 - d[1]) > 26)) ?? candidates[0]!;
    used.add(pick);
    doors.push([pick.x, pick.z - pick.d / 2]);
    out.push(pick);
  }
  return out;
})();

export const SHOPS: ShopDef[] = SHOP_SEEDS.map((seed, i) => {
  const b = SHOP_SITES[i]!;
  return {
    id: seed.id,
    name: seed.name,
    kind: seed.kind,
    color: seed.color,
    items: seed.items,
    x: b.x,
    z: b.z - b.d / 2,
    yaw: Math.PI,
    b,
    doorHalf: 1.5,
    recess: 1.8,
  };
});

// ---------------------------------------------------------------- Loops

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
    const n = Math.max(2, Math.ceil(((Math.PI / 2) * r) / step));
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

function rectLoop(x0: number, z0: number, x1: number, z1: number): LoopDef {
  return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
}

/** Bodenverkehr: geschlossene Runden genau auf den Rasterstrassen. */
export const GROUND_LOOPS: LoopDef[] = [
  rectLoop(-480, -480, 480, 480),
  rectLoop(-360, -360, 360, 360),
  rectLoop(-240, -240, 240, 240),
  rectLoop(-120, -120, 120, 120),
  rectLoop(-480, -240, 480, 240),
  rectLoop(-240, -480, 240, 480),
  rectLoop(-360, -120, 360, 120),
  rectLoop(-120, -360, 120, 360),
  rectLoop(0, 0, 120, 120),
  rectLoop(-120, -120, 0, 0),
];

export interface AirLoopDef {
  points: LoopDef;
  alt: number;
}

export const AIR_LOOPS: AirLoopDef[] = [
  { points: roundedRect(-500, -500, 500, 500, 80), alt: 74 },
  { points: roundedRect(-260, -260, 260, 260, 55), alt: 112 },
  { points: circleLoop(0, 0, 600, 600, 64), alt: 168 },
];

export interface HeliLoopDef {
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  alt: number;
}

export const HELI_LOOPS: HeliLoopDef[] = [
  { cx: 0, cz: 0, rx: 300, rz: 300, alt: 88 },
  { cx: 0, cz: 0, rx: 480, rz: 420, alt: 132 },
  { cx: 935, cz: 495, rx: 120, rz: 150, alt: 74 },
];

export const PLANE_LOOPS: HeliLoopDef[] = [
  { cx: 0, cz: 0, rx: 640, rz: 640, alt: 245 },
  { cx: 180, cz: 180, rx: 480, rz: 420, alt: 300 },
];

/** Zug-Gleisrunde rund um die ganze Stadt. */
export const TRAIN_TRACKS: LoopDef[] = [roundedRect(-520, -520, 520, 520, 70, 12)];
export const TRAIN_LOOPS = TRAIN_TRACKS;

/** Fussgänger-Runden: rund um jeden Block, auf dem Gehsteig (2.4 m von der Blockkante). */
export const NPC_LOOPS: LoopDef[] = BLOCKS.map((b) => {
  const m = 2.4;
  return [
    [b.x0 + m, b.z0 + m],
    [b.x1 - m, b.z0 + m],
    [b.x1 - m, b.z1 - m],
    [b.x0 + m, b.z1 - m],
  ];
});

// ---------------------------------------------------------------- Spawns

export const PLAYER_SPAWN = { x: 13.5, z: 50, yaw: 0 } as const;
export const CAR_SPAWN = { x: 9, y: 0, z: 50, yaw: 0 } as const;
