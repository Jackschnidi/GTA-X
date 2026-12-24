// Stadt-Optik El Dorado 2090: realistische futuristische Grossstadt mit
// Rasterstrassen, Stein-/Beton-/Glasfassaden, echten Fenstern, Plätzen, Parks,
// Flughafen, Gleisrunde und Wahrzeichen. Alle Daten kommen aus cityLayout.ts.
// Alles wird in wenige Puffer gemerged (wenige Draw Calls, viele Dreiecke).

import * as THREE from 'three/webgpu';
import type { QualitySettings } from '../core/config';
import {
  AIRPORT,
  BLOCKS,
  BUILDINGS,
  CLUB_SITE,
  WORKSHOP_SITE,
  GAS_STATIONS,
  LANDMARKS,
  ROADS,
  RUNWAY,
  TRAFFIC_LIGHTS,
  TRAIN_TRACKS,
  type Vec2,
} from './cityLayout';

class GeoBuilder {
  private pos: number[] = [];
  private nrm: number[] = [];
  private col: number[] = [];
  private readonly c = new THREE.Color();
  private readonly v = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly nm = new THREE.Matrix3();
  private readonly pv = new THREE.Vector3();
  private readonly sv = new THREE.Vector3();

  add(geo: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    this.e.set(rx, ry, rz);
    this.q.setFromEuler(this.e);
    this.m.compose(this.pv.set(x, y, z), this.q, this.sv.set(sx, sy, sz));
    this.nm.getNormalMatrix(this.m);
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    this.c.setHex(color);
    for (let i = 0; i < p.count; i++) {
      this.v.fromBufferAttribute(p, i).applyMatrix4(this.m);
      this.pos.push(this.v.x, this.v.y, this.v.z);
      this.v.fromBufferAttribute(n, i).applyMatrix3(this.nm).normalize();
      this.nrm.push(this.v.x, this.v.y, this.v.z);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
    if (g !== geo) g.dispose();
    return this;
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: number): this {
    if (x1 <= x0 || y1 <= y0 || z1 <= z0) return this;
    return this.add(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), color, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  }

  cyl(x: number, y0: number, z: number, rTop: number, rBottom: number, h: number, seg: number, color: number): this {
    return this.add(new THREE.CylinderGeometry(rTop, rBottom, h, seg), color, x, y0 + h / 2, z);
  }

  quad(p0: [number, number, number], p1: [number, number, number], p2: [number, number, number], p3: [number, number, number], color: number): this {
    this.tri(p0, p1, p2, color);
    this.tri(p0, p2, p3, color);
    return this;
  }

  tri(p0: [number, number, number], p1: [number, number, number], p2: [number, number, number], color: number): this {
    const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
    const bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    this.c.setHex(color);
    for (const p of [p0, p1, p2]) {
      this.pos.push(p[0], p[1], p[2]);
      this.nrm.push(nx, ny, nz);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
    return this;
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nrm), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    geo.computeBoundingSphere();
    return geo;
  }
}

function hash01(i: number): number {
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function lighten(color: number, f: number): number {
  const r = Math.min(255, Math.round(((color >> 16) & 0xff) * f));
  const g = Math.min(255, Math.round(((color >> 8) & 0xff) * f));
  const b = Math.min(255, Math.round((color & 0xff) * f));
  return (r << 16) | (g << 8) | b;
}

// ---------------------------------------------------------------- Fassaden-Helfer

type Side = 'n' | 's' | 'w' | 'e';
type FacadeCtx = { o: GeoBuilder; g: GeoBuilder; l: GeoBuilder };

interface SideInfo {
  side: Side;
  pos: number;
  a0: number;
  a1: number;
  len: number;
  /** +1 = nach aussen in +Richtung (z bzw. x), -1 = in -Richtung. */
  out: number;
}

function sideList(x0: number, x1: number, z0: number, z1: number): SideInfo[] {
  return [
    { side: 'n', pos: z0, a0: x0, a1: x1, len: x1 - x0, out: -1 },
    { side: 's', pos: z1, a0: x0, a1: x1, len: x1 - x0, out: 1 },
    { side: 'w', pos: x0, a0: z0, a1: z1, len: z1 - z0, out: -1 },
    { side: 'e', pos: x1, a0: z0, a1: z1, len: z1 - z0, out: 1 },
  ];
}

/** Viereck auf einer Fassade (a = x bei n/s, z bei w/e), Normale zeigt nach aussen. */
function faceQuad(b: GeoBuilder, side: Side, pos: number, a0: number, a1: number, y0: number, y1: number, color: number): void {
  if (a1 <= a0 || y1 <= y0) return;
  if (side === 'n') b.quad([a1, y0, pos], [a0, y0, pos], [a0, y1, pos], [a1, y1, pos], color);
  else if (side === 's') b.quad([a0, y0, pos], [a1, y0, pos], [a1, y1, pos], [a0, y1, pos], color);
  else if (side === 'w') b.quad([pos, y0, a0], [pos, y0, a1], [pos, y1, a1], [pos, y1, a0], color);
  else b.quad([pos, y0, a1], [pos, y0, a0], [pos, y1, a0], [pos, y1, a1], color);
}

/** Quader, der um `depth` aus der Fassade ragt (für Gesimse, Rahmen, Pfosten). */
function faceBox(b: GeoBuilder, side: Side, pos: number, a0: number, a1: number, y0: number, y1: number, depth: number, color: number): void {
  if (a1 <= a0 || y1 <= y0) return;
  if (side === 'n') b.box(a0, a1, y0, y1, pos - depth, pos + 0.02, color);
  else if (side === 's') b.box(a0, a1, y0, y1, pos - 0.02, pos + depth, color);
  else if (side === 'w') b.box(pos - depth, pos + 0.02, y0, y1, a0, a1, color);
  else b.box(pos - 0.02, pos + depth, y0, y1, a0, a1, color);
}

function roofBand(o: GeoBuilder, x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, col: number): void {
  const t = Math.min(0.55, (x1 - x0) * 0.2, (z1 - z0) * 0.2);
  o.box(x0, x1, y0, y1, z0, z0 + t, col);
  o.box(x0, x1, y0, y1, z1 - t, z1, col);
  o.box(x0, x0 + t, y0, y1, z0, z1, col);
  o.box(x1 - t, x1, y0, y1, z0, z1, col);
}

// Gedeckte, realistische Farben.
const WARM = [0xffd9a0, 0xf2c98a, 0xffe6c0, 0xcfe0f0, 0xe8d4a8];
const GLASS = 0x4a5a66;

const TOWER_WALL = [0x586674, 0x4e5b68, 0x64717c, 0x56626b, 0x6b7680];
const MODERN_WALL = [0xc9c5bc, 0xafb5ba, 0xbcb0a0, 0x939ea7, 0xd5d1c7, 0xa59e94, 0xb4bfc4];
const OLD_WALL = [0x9d5f4a, 0x8f5140, 0xa8735a, 0xcfc6b4, 0xbcb19c, 0xd8d1c2, 0xb7a48e, 0x9a8f80];

interface MasonryOpts {
  bayW: number;
  floorH: number;
  litChance: number;
  glassH: number;
}

/** Lochfassade: echte Fenster im Raster, Gesimse pro Etage, Eckpilaster. */
function masonryFacade(
  c: FacadeCtx, x0: number, x1: number, z0: number, z1: number,
  y0: number, y1: number, trim: number, seed: number, opt: MasonryOpts,
): void {
  if (y1 - y0 < 2.5) return;
  const sides = sideList(x0, x1, z0, z1);
  const floors = Math.max(1, Math.floor((y1 - y0) / opt.floorH));
  const fh = (y1 - y0) / floors;
  for (let si = 0; si < sides.length; si++) {
    const s = sides[si]!;
    const margin = 0.9;
    const bays = Math.max(1, Math.floor((s.len - margin * 2) / opt.bayW));
    const bw = (s.len - margin * 2) / bays;
    // Horizontale Gesimse pro Etage.
    for (let f = 0; f <= floors; f++) {
      const yy = y0 + f * fh;
      faceBox(c.o, s.side, s.pos, s.a0 - 0.02, s.a1 + 0.02, yy - 0.07, yy + 0.09, 0.1, trim);
    }
    const winH = fh * opt.glassH;
    for (let f = 0; f < floors; f++) {
      const fy = y0 + f * fh;
      const wy0 = fy + (fh - winH) * 0.52;
      const wy1 = wy0 + winH;
      for (let bi = 0; bi < bays; bi++) {
        const k = seed * 7919 + si * 104729 + f * 1299709 + bi * 15485863;
        const wa = s.a0 + margin + bi * bw + bw * 0.17;
        const wb = s.a0 + margin + (bi + 1) * bw - bw * 0.17;
        if (hash01(k) < opt.litChance) {
          const warm = WARM[Math.floor(hash01(k + 17) * WARM.length)]!;
          faceQuad(c.l, s.side, s.pos + s.out * 0.045, wa, wb, wy0, wy1, warm);
        } else {
          faceQuad(c.g, s.side, s.pos + s.out * 0.035, wa, wb, wy0, wy1, GLASS);
        }
        // Fensterbank für Plastizität (nur bei niedrigen Häusern).
        if (floors <= 8) faceBox(c.o, s.side, s.pos, wa - 0.12, wb + 0.12, wy0 - 0.13, wy0 - 0.01, 0.17, trim);
      }
    }
    // Eckpilaster.
    faceBox(c.o, s.side, s.pos, s.a0 - 0.05, s.a0 + 0.45, y0, y1, 0.12, trim);
    faceBox(c.o, s.side, s.pos, s.a1 - 0.45, s.a1 + 0.05, y0, y1, 0.12, trim);
  }
}

/** Vorhangfassade für Türme: Glasflächen, Pfosten, Brüstungsbänder, beleuchtete Fenster. */
function curtainTier(
  c: FacadeCtx, x0: number, x1: number, z0: number, z1: number,
  y0: number, y1: number, frame: number, seed: number, bayW = 2.5, floorH = 3.6, litChance = 0.36,
): void {
  if (y1 - y0 < 1.2) return;
  const sides = sideList(x0, x1, z0, z1);
  const floors = Math.max(1, Math.floor((y1 - y0) / floorH));
  for (let si = 0; si < sides.length; si++) {
    const s = sides[si]!;
    const margin = 0.4;
    const bays = Math.max(1, Math.round((s.len - margin * 2) / bayW));
    const bw = (s.len - margin * 2) / bays;
    // Glasfläche über die ganze Fassade.
    faceBox(c.g, s.side, s.pos, s.a0 + margin * 0.5, s.a1 - margin * 0.5, y0, y1, 0.035, GLASS);
    for (let f = 0; f < floors; f++) {
      const fy0 = y0 + f * floorH;
      const fy1 = Math.min(y1, fy0 + floorH);
      // Brüstungsband (Spandrel) auf jeder Etage.
      faceBox(c.o, s.side, s.pos, s.a0 + margin * 0.5, s.a1 - margin * 0.5, fy0, Math.min(fy1, fy0 + 0.55), 0.15, frame);
      if (fy1 - fy0 < 1.6) continue;
      for (let bi = 0; bi < bays; bi++) {
        const k = seed * 7919 + si * 104729 + f * 1299709 + bi * 15485863;
        if (hash01(k) > litChance) continue;
        const wa = s.a0 + margin + bi * bw + 0.14;
        const wb = s.a0 + margin + (bi + 1) * bw - 0.14;
        const warm = WARM[Math.floor(hash01(k + 17) * WARM.length)]!;
        faceQuad(c.l, s.side, s.pos + s.out * 0.06, wa, wb, fy0 + 0.78, fy1 - 0.28, warm);
      }
    }
    // Senkrechte Pfosten.
    for (let bi = 0; bi <= bays; bi++) {
      const a = s.a0 + margin + bi * bw;
      faceBox(c.o, s.side, s.pos, a - 0.09, a + 0.09, y0, y1, 0.17, frame);
    }
    // Abschlussband oben.
    faceBox(c.o, s.side, s.pos, s.a0 + margin * 0.5, s.a1 - margin * 0.5, y1 - 0.3, y1, 0.19, frame);
  }
}

/** Erdgeschoss: Sockel, Schaufenster/Lobby, Pfosten, Eingangstür und Vordach. */
function groundFloor(
  c: FacadeCtx, x0: number, x1: number, z0: number, z1: number,
  base: number, h: number, seed: number,
): void {
  const top = base + h;
  const sides = sideList(x0, x1, z0, z1);
  for (let si = 0; si < sides.length; si++) {
    const s = sides[si]!;
    // Sockelband.
    faceBox(c.o, s.side, s.pos, s.a0 - 0.02, s.a1 + 0.02, base, base + 0.38, 0.12, 0x6a675f);
    const margin = 0.9;
    const bays = Math.max(1, Math.round((s.len - margin * 2) / 4.4));
    const bw = (s.len - margin * 2) / bays;
    for (let bi = 0; bi < bays; bi++) {
      const k = seed * 3571 + si * 7919 + bi * 15485863;
      const wa = s.a0 + margin + bi * bw + 0.45;
      const wb = s.a0 + margin + (bi + 1) * bw - 0.45;
      if (hash01(k) < 0.7) {
        faceQuad(c.l, s.side, s.pos + s.out * 0.05, wa, wb, base + 0.8, top - 0.8, 0xffe0b0);
      } else {
        faceQuad(c.g, s.side, s.pos + s.out * 0.04, wa, wb, base + 0.8, top - 0.8, GLASS);
      }
      // Fensterrahmen.
      faceBox(c.o, s.side, s.pos, wa - 0.13, wa - 0.02, base + 0.38, top - 0.4, 0.15, 0x3d4147);
      faceBox(c.o, s.side, s.pos, wb + 0.02, wb + 0.13, base + 0.38, top - 0.4, 0.15, 0x3d4147);
    }
    // Sturzband über dem Erdgeschoss.
    faceBox(c.o, s.side, s.pos, s.a0 - 0.03, s.a1 + 0.03, top - 0.4, top, 0.15, 0x585b60);
  }
  // Eingangstür mit Rahmen und Vordach an der Nordseite (Mitte).
  const dx = (x0 + x1) / 2;
  const dw = Math.min(2.4, (x1 - x0) * 0.18);
  faceQuad(c.o, 'n', z0 - 0.075, dx - dw / 2, dx + dw / 2, base + 0.05, base + 2.6, 0x22252a);
  faceBox(c.o, 'n', z0, dx - dw / 2 - 0.14, dx - dw / 2, base + 0.05, base + 2.65, 0.17, 0x3d4147);
  faceBox(c.o, 'n', z0, dx + dw / 2, dx + dw / 2 + 0.14, base + 0.05, base + 2.65, 0.17, 0x3d4147);
  faceBox(c.o, 'n', z0, dx - dw / 2 - 0.14, dx + dw / 2 + 0.14, base + 2.6, base + 2.78, 0.17, 0x3d4147);
  faceBox(c.o, 'n', z0, dx - dw * 1.35, dx + dw * 1.35, base + 2.98, base + 3.16, 1.35, 0x8b9096);
}

/** Dach: Dachfläche, Attika, Technik-Kästen, Schornstein (alte Häuser), Antenne. */
function roofDetails(
  c: FacadeCtx, x0: number, x1: number, z0: number, z1: number,
  top: number, seed: number, trim: number, old: boolean,
): void {
  const o = c.o;
  const w = x1 - x0;
  const d = z1 - z0;
  o.box(x0 + 0.45, x1 - 0.45, top, top + 0.14, z0 + 0.45, z1 - 0.45, old ? 0x6d4e40 : 0x8b8d8c);
  roofBand(o, x0, x1, z0, z1, top, top + (old ? 0.85 : 0.65), trim);
  // Technik-Kästen / Aufbauten.
  const units = old ? 2 : 2 + Math.floor(hash01(seed + 5) * 2);
  for (let i = 0; i < units; i++) {
    const hx = hash01(seed * 3 + i * 11 + 1);
    const hz = hash01(seed * 5 + i * 13 + 2);
    const hs = hash01(seed * 7 + i * 17 + 3);
    const ux = x0 + w * (0.25 + 0.5 * hx);
    const uz = z0 + d * (0.25 + 0.5 * hz);
    const uw = 1.6 + hs * 2.6;
    const ud = 1.6 + hash01(seed + i * 31 + 4) * 2.4;
    const uh = old ? 1.4 + hs * 0.8 : 1.6 + hs * 1.4;
    o.box(
      Math.max(x0 + 0.7, ux - uw / 2), Math.min(x1 - 0.7, ux + uw / 2),
      top + 0.14, top + 0.14 + uh,
      Math.max(z0 + 0.7, uz - ud / 2), Math.min(z1 - 0.7, uz + ud / 2),
      old ? 0x7d7770 : 0x9a9ea1,
    );
  }
  // Schornstein bei alten Häusern.
  if (old) {
    const cx = x0 + w * (0.2 + 0.25 * hash01(seed + 41));
    const cz = z0 + d * (0.35 + 0.3 * hash01(seed + 43));
    o.box(cx - 0.45, cx + 0.45, top, top + 2.1, cz - 0.45, cz + 0.45, 0x7a5a4c);
    o.box(cx - 0.55, cx + 0.55, top + 2.1, top + 2.3, cz - 0.55, cz + 0.55, 0x5f5a56);
  }
  // Antenne bei manchen Dächern.
  if (hash01(seed + 67) < 0.42) {
    const ax = x0 + w * (0.15 + 0.7 * hash01(seed + 71));
    const az = z0 + d * (0.15 + 0.7 * hash01(seed + 73));
    o.cyl(ax, top + 0.14, az, 0.07, 0.12, 5.5, 6, 0x7b8087);
    o.box(ax - 0.9, ax + 0.9, top + 4.6, top + 4.72, az - 0.05, az + 0.05, 0x7b8087);
  }
}

export class City {
  readonly group = new THREE.Group();

  private readonly opaque = new GeoBuilder();
  private readonly glass = new GeoBuilder();
  private readonly glow = new GeoBuilder();
  private readonly shadowMeshes: THREE.Mesh[] = [];

  constructor(settings: QualitySettings) {
    this.group.name = 'City';
    this.buildPavement();
    this.buildBuildings();
    this.buildLandmarks();
    this.buildRoads();
    this.buildTrafficLights();
    this.buildTrainRails();
    this.buildAirport();
    this.buildMilitaryBase();
    this.buildGasStations();

    const opaqueMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.06 });
    const opaqueMesh = new THREE.Mesh(this.opaque.build(), opaqueMat);
    opaqueMesh.name = 'CityOpaque';
    opaqueMesh.castShadow = true;
    opaqueMesh.receiveShadow = true;
    this.shadowMeshes.push(opaqueMesh);
    this.group.add(opaqueMesh);

    const glassMat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.12, metalness: 0.6, transparent: true, opacity: 0.86,
    });
    const glassMesh = new THREE.Mesh(this.glass.build(), glassMat);
    glassMesh.name = 'CityGlass';
    glassMesh.receiveShadow = true;
    this.group.add(glassMesh);

    // Beleuchtete Fenster, Lampen und Signale (gedeckt, kein Neon).
    const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    const glowMesh = new THREE.Mesh(this.glow.build(), glowMat);
    glowMesh.name = 'CityLights';
    this.group.add(glowMesh);

    this.setQuality(settings);
  }

  setQuality(settings: QualitySettings): void {
    for (const m of this.shadowMeshes) m.castShadow = settings.shadows;
  }

  // ------------------------------------------------------------ Gehsteige & Plätze

  private buildPavement(): void {
    const b = new GeoBuilder();
    let idx = 0;
    for (const blk of BLOCKS) {
      const t = hash01(idx++);
      let color: number;
      if (blk.kind === 'plaza') color = 0x9c9890;
      else if (blk.kind === 'park') color = 0x4d7a42;
      else if (blk.kind === 'tower') color = 0xa6a39c;
      else color = 0x97948f;
      color = lighten(color, 0.94 + t * 0.12);
      b.quad(
        [blk.x0, 0.02, blk.z0],
        [blk.x0, 0.02, blk.z1],
        [blk.x1, 0.02, blk.z1],
        [blk.x1, 0.02, blk.z0],
        color,
      );
      // Bordsteinkante aus hellem Stein rund um den Block.
      const curb = blk.kind === 'park' ? 0x8b8a80 : 0xc2beb4;
      const y = 0.03;
      const w = 0.42;
      b.quad([blk.x0, y, blk.z0], [blk.x1, y, blk.z0], [blk.x1, y, blk.z0 + w], [blk.x0, y, blk.z0 + w], curb);
      b.quad([blk.x0, y, blk.z1 - w], [blk.x1, y, blk.z1 - w], [blk.x1, y, blk.z1], [blk.x0, y, blk.z1], curb);
      b.quad([blk.x0, y, blk.z0], [blk.x0 + w, y, blk.z0], [blk.x0 + w, y, blk.z1], [blk.x0, y, blk.z1], curb);
      b.quad([blk.x1 - w, y, blk.z0], [blk.x1, y, blk.z0], [blk.x1, y, blk.z1], [blk.x1 - w, y, blk.z1], curb);
      // Gehsteig-Fugen (dünne dunkle Linien) für Struktur.
      const jy = 0.026;
      const jc = 0x7f7c77;
      for (let gx = blk.x0 + 8; gx < blk.x1 - 4; gx += 8) {
        b.quad([gx, jy, blk.z0 + 0.5], [gx + 0.09, jy, blk.z0 + 0.5], [gx + 0.09, jy, blk.z1 - 0.5], [gx, jy, blk.z1 - 0.5], jc);
      }
      for (let gz = blk.z0 + 8; gz < blk.z1 - 4; gz += 8) {
        b.quad([blk.x0 + 0.5, jy, gz], [blk.x1 - 0.5, jy, gz], [blk.x1 - 0.5, jy, gz + 0.09], [blk.x0 + 0.5, jy, gz + 0.09], jc);
      }
    }
    const mesh = new THREE.Mesh(
      b.build(),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -2,
      }),
    );
    mesh.name = 'CityPavement';
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  // ------------------------------------------------------------ Gebäude

  private buildBuildings(): void {
    const o = this.opaque;
    const c: FacadeCtx = { o, g: this.glass, l: this.glow };
    let bi = 0;
    for (const bd of BUILDINGS) {
      // Club- und Werkstatt-Gebäude werden von ClubSystem/WorkshopSystem als begehbare Häuser gebaut.
      if (bd === CLUB_SITE.building || bd === WORKSHOP_SITE.building) continue;
      const x0 = bd.x - bd.w / 2;
      const x1 = bd.x + bd.w / 2;
      const z0 = bd.z - bd.d / 2;
      const z1 = bd.z + bd.d / 2;
      const bottom = bd.bottom ?? 0;
      const top = bottom + bd.h;
      const seed = bi * 31 + 7;
      bi++;

      if (bd.kind === 'tower') {
        const wall = TOWER_WALL[bi % TOWER_WALL.length]!;
        const frame = 0x4b5159;
        const tier1 = bottom + bd.h * 0.62;
        o.box(x0, x1, bottom, tier1, z0, z1, wall);
        groundFloor(c, x0, x1, z0, z1, bottom, 5.2, seed);
        curtainTier(c, x0, x1, z0, z1, bottom + 5.2, tier1 - 0.3, frame, seed, 2.5, 3.6, 0.36);
        // Terrassenband zwischen den Rücksprüngen.
        roofBand(o, x0, x1, z0, z1, tier1 - 0.3, tier1 + 0.35, 0x8d9298);
        o.box(x0 + 0.55, x1 - 0.55, tier1, tier1 + 0.16, z0 + 0.55, z1 - 0.55, 0x777c81);
        const ix = (x1 - x0) * 0.16;
        const iz = (z1 - z0) * 0.16;
        // Zweite Stufe mit Rücksprung.
        const tier2 = tier1 + (top - tier1) * 0.7;
        o.box(x0 + ix, x1 - ix, tier1 + 0.16, tier2, z0 + iz, z1 - iz, lighten(wall, 1.08));
        curtainTier(c, x0 + ix, x1 - ix, z0 + iz, z1 - iz, tier1 + 0.4, tier2 - 0.25, frame, seed + 3, 2.5, 3.6, 0.36);
        roofBand(o, x0 + ix, x1 - ix, z0 + iz, z1 - iz, tier2 - 0.25, tier2 + 0.3, 0x8d9298);
        // Krone / Technikgeschoss.
        const jx = ix * 1.8;
        const jz = iz * 1.8;
        o.box(x0 + jx, x1 - jx, tier2 + 0.3, top, z0 + jz, z1 - jz, 0x6f757c);
        curtainTier(c, x0 + jx, x1 - jx, z0 + jz, z1 - jz, tier2 + 0.4, top - 0.35, frame, seed + 5, 2.2, 3.2, 0.3);
        roofBand(o, x0 + jx, x1 - jx, z0 + jz, z1 - jz, top - 0.35, top + 0.25, 0x7d838a);
        o.box(bd.x - 2.2, bd.x + 2.2, top + 0.25, top + 2.6, bd.z - 2.2, bd.z + 2.2, 0x70767d);
        o.cyl(bd.x, top + 2.6, bd.z, 0.14, 0.3, 13, 8, 0x8a9097);
        // Flugwarnleuchte (gedecktes Rot).
        this.glow.box(bd.x - 0.22, bd.x + 0.22, top + 15.2, top + 15.7, bd.z - 0.22, bd.z + 0.22, 0xd2402f);
      } else if (bd.kind === 'modern') {
        const wall = MODERN_WALL[bi % MODERN_WALL.length]!;
        const trim = lighten(0xb2afa8, 0.96 + hash01(seed) * 0.1);
        o.box(x0, x1, bottom, top, z0, z1, wall);
        groundFloor(c, x0, x1, z0, z1, bottom, 4.6, seed);
        masonryFacade(c, x0, x1, z0, z1, bottom + 4.6, top - 0.7, trim, seed, {
          bayW: 2.8, floorH: 3.6, litChance: 0.3, glassH: 0.62,
        });
        // Schmaler Sockelstreifen an der Basis.
        o.box(x0 - 0.05, x1 + 0.05, bottom, bottom + 0.5, z0 - 0.05, z1 + 0.05, 0x6f6c65);
        roofDetails(c, x0, x1, z0, z1, top, seed, trim, false);
      } else {
        // Wohn-/Kulturbauten: Ziegel, Stein, Putz.
        const wall = OLD_WALL[bi % OLD_WALL.length]!;
        const trim = lighten(0xbfb8aa, 0.94 + hash01(seed + 2) * 0.1);
        o.box(x0, x1, bottom, top, z0, z1, wall);
        groundFloor(c, x0, x1, z0, z1, bottom, 4.2, seed);
        masonryFacade(c, x0, x1, z0, z1, bottom + 4.2, top - 0.6, trim, seed, {
          bayW: 2.6, floorH: 3.3, litChance: 0.36, glassH: 0.55,
        });
        o.box(x0 - 0.06, x1 + 0.06, bottom, bottom + 1.0, z0 - 0.06, z1 + 0.06, 0x6f6b63);
        roofDetails(c, x0, x1, z0, z1, top, seed, trim, true);
      }
    }
  }

  // ------------------------------------------------------------ Wahrzeichen

  private buildLandmarks(): void {
    const o = this.opaque;
    const g = this.glass;
    const n = this.glow;
    const c: FacadeCtx = { o, g, l: n };
    const { x, z } = LANDMARKS.nexus;

    // Nexus-Spire: abgestufter Glas-/Stahl-Wolkenkratzer mit beleuchteten Fenstern.
    o.box(x - 14, x + 14, 0, 12, z - 14, z + 14, 0x9a968e);
    groundFloor(c, x - 14, x + 14, z - 14, z + 14, 0, 5.6, 911);
    masonryFacade(c, x - 14, x + 14, z - 14, z + 14, 5.6, 11.6, 0xb8b3a8, 911, { bayW: 3.0, floorH: 3.4, litChance: 0.5, glassH: 0.66 });
    roofBand(o, x - 14, x + 14, z - 14, z + 14, 12, 12.5, 0x8d9298);

    const tiers: Array<[number, number, number, number]> = [
      [12.5, 58, 2.5, 0x56636f],
      [58.5, 104, 5.0, 0x4f5c68],
      [104.5, 142, 7.5, 0x5d6975],
    ];
    let k = 0;
    for (const [y0, y1, inset, wall] of tiers) {
      const xa = x - 14 + inset;
      const xb = x + 14 - inset;
      const za = z - 14 + inset;
      const zb = z + 14 - inset;
      o.box(xa, xb, y0, y1, za, zb, wall);
      curtainTier(c, xa, xb, za, zb, y0, y1 - 0.3, 0x3f454d, 920 + k * 13, 2.4, 3.6, 0.44);
      roofBand(o, xa, xb, za, zb, y1 - 0.3, y1 + 0.25, 0x8d9298);
      k++;
    }
    o.box(x - 6, x + 6, 142.2, 160, z - 6, z + 6, 0x5a636d);
    curtainTier(c, x - 6, x + 6, z - 6, z + 6, 142.2, 159, 0x3f454d, 977, 2.0, 3.2, 0.4);
    roofBand(o, x - 6, x + 6, z - 6, z + 6, 159, 159.8, 0x7f858c);
    o.box(x - 2.6, x + 2.6, 159.8, 162.6, z - 2.6, z + 2.6, 0x6b7178);
    o.cyl(x, 162.6, z, 0.18, 0.6, 9.0, 10, 0x8c9299);
    // Flugwarnleuchten (gedecktes Rot) an der Krone.
    n.box(x - 0.32, x + 0.32, 171.4, 172.1, z - 0.32, z + 0.32, 0xd2402f);

    // Markt-Platz: steinerner Brunnen mit Wasserbecken.
    const m = { x: 60, z: 60 };
    o.cyl(m.x, 0.02, m.z, 5.4, 5.9, 0.35, 28, 0x8e8a81);
    o.cyl(m.x, 0.37, m.z, 5.1, 5.4, 0.55, 28, 0xa19d93);
    o.cyl(m.x, 0.92, m.z, 4.75, 4.75, 0.05, 28, 0x3d7893); // Wasserfläche
    o.cyl(m.x, 0.9, m.z, 0.75, 1.05, 1.9, 16, 0x8e8a81);
    o.cyl(m.x, 2.8, m.z, 2.1, 1.4, 0.28, 20, 0x9d9990);
    o.cyl(m.x, 3.06, m.z, 1.85, 1.85, 0.05, 20, 0x4a86a0);
    o.cyl(m.x, 3.2, m.z, 0.3, 0.5, 0.9, 10, 0x8e8a81);
    // Wassersäule (leicht transparentes Glas).
    g.cyl(m.x, 4.0, m.z, 0.14, 0.34, 2.4, 10, 0xa9d3e2);
    g.cyl(m.x, 3.0, m.z, 0.1, 0.16, 1.0, 8, 0xa9d3e2);
    // Bänke und Laternen rund um den Brunnen.
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.39;
      const bx = m.x + Math.cos(a) * 11;
      const bz = m.z + Math.sin(a) * 11;
      if (Math.abs(bx - m.x) < 3) continue;
      o.box(bx - 1.0, bx + 1.0, 0.42, 0.52, bz - 0.28, bz + 0.28, 0x6f5a45);
      o.box(bx - 0.85, bx - 0.7, 0.02, 0.42, bz - 0.22, bz + 0.22, 0x3a3d42);
      o.box(bx + 0.7, bx + 0.85, 0.02, 0.42, bz - 0.22, bz + 0.22, 0x3a3d42);
    }
    for (const [lx, lz] of [[m.x - 15, m.z - 15], [m.x + 15, m.z - 15], [m.x - 15, m.z + 15], [m.x + 15, m.z + 15]] as Array<[number, number]>) {
      o.cyl(lx, 0.05, lz, 0.08, 0.14, 4.6, 8, 0x33373c);
      o.box(lx - 0.28, lx + 0.28, 4.6, 4.95, lz - 0.28, lz + 0.28, 0xf2e2b8);
      o.box(lx - 0.36, lx + 0.36, 4.95, 5.08, lz - 0.36, lz + 0.36, 0x33373c);
    }

    // Park-Pavillons (Steinsockel, Stahlstützen, Ziegeldach) statt Holo-Ringen.
    const parkCenters: Array<[number, number]> = [
      [-420, 420], [420, -420], [-180, -420], [420, 420],
    ];
    for (const [px, pz] of parkCenters) {
      o.cyl(px, 0, pz, 3.4, 3.7, 0.25, 20, 0x9a958c);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const cx = px + Math.cos(a) * 2.6;
        const cz = pz + Math.sin(a) * 2.6;
        o.cyl(cx, 0.25, cz, 0.12, 0.14, 3.0, 8, 0x5c6168);
      }
      o.cyl(px, 3.25, pz, 0.35, 3.7, 1.5, 12, 0x8a4f3e);
      o.cyl(px, 4.72, pz, 0.08, 0.2, 0.5, 8, 0x8d9298);
    }
  }

  // ------------------------------------------------------------ Strassen

  private ribbon(b: GeoBuilder, pts: Vec2[], half: number, y: number, color: number): void {
    const n = pts.length;
    if (n < 2) return;
    const left: Vec2[] = [];
    const right: Vec2[] = [];
    for (let i = 0; i < n; i++) {
      const p = pts[i]!;
      const prev = pts[Math.max(0, i - 1)]!;
      const next = pts[Math.min(n - 1, i + 1)]!;
      let dx = next[0] - prev[0];
      let dz = next[1] - prev[1];
      const len = Math.hypot(dx, dz) || 1;
      dx /= len; dz /= len;
      left.push([p[0] - dz * half, p[1] + dx * half]);
      right.push([p[0] + dz * half, p[1] - dx * half]);
    }
    for (let i = 0; i < n - 1; i++) {
      const l0 = left[i]!, l1 = left[i + 1]!, r0 = right[i]!, r1 = right[i + 1]!;
      b.tri([l0[0], y, l0[1]], [l1[0], y, l1[1]], [r1[0], y, r1[1]], color);
      b.tri([l0[0], y, l0[1]], [r1[0], y, r1[1]], [r0[0], y, r0[1]], color);
    }
  }

  private dashes(b: GeoBuilder, pts: Vec2[], y: number, color: number, period = 10, dash = 4, half = 0.12): void {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!, c = pts[i + 1]!;
      const segLen = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (segLen < 1e-3) continue;
      const dx = (c[0] - a[0]) / segLen;
      const dz = (c[1] - a[1]) / segLen;
      const nx = -dz, nz = dx;
      for (let s = 0; s < segLen; s += period) {
        const e = Math.min(segLen, s + dash);
        if (e - s < 0.5) continue;
        const ax = a[0] + dx * s, az = a[1] + dz * s;
        const bx = a[0] + dx * e, bz = a[1] + dz * e;
        b.tri([ax + nx * half, y, az + nz * half], [bx + nx * half, y, bz + nz * half], [bx - nx * half, y, bz - nz * half], color);
        b.tri([ax + nx * half, y, az + nz * half], [bx - nx * half, y, bz - nz * half], [ax - nx * half, y, az - nz * half], color);
      }
    }
  }

  private buildRoads(): void {
    const b = new GeoBuilder();
    const ASPHALT = 0x2c2e33;
    const LINE_WHITE = 0xd9d6ce;
    const LINE_YELLOW = 0xc7a73e;
    let ri = 0;
    for (const road of ROADS) {
      const hw = road.width / 2;
      this.ribbon(b, road.points, hw, 0.04, lighten(ASPHALT, 0.94 + hash01(ri + 5) * 0.12));
      // Durchgezogene weisse Randlinien.
      for (const sign of [-1, 1]) {
        const edgePts: Vec2[] = [];
        const pts = road.points;
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i]!;
          const prev = pts[Math.max(0, i - 1)]!;
          const next = pts[Math.min(pts.length - 1, i + 1)]!;
          let dx = next[0] - prev[0];
          let dz = next[1] - prev[1];
          const len = Math.hypot(dx, dz) || 1;
          dx /= len; dz /= len;
          edgePts.push([p[0] - dz * (hw - 0.55) * sign, p[1] + dx * (hw - 0.55) * sign]);
        }
        this.ribbon(b, edgePts, 0.12, 0.052, LINE_WHITE);
      }
      // Gestrichelte Mittellinie.
      this.dashes(b, road.points, 0.058, road.width >= 16 ? LINE_WHITE : LINE_YELLOW, 10, 4, 0.13);
      ri++;
    }

    // Zebrastreifen an den Ampeln.
    for (const tl of TRAFFIC_LIGHTS) {
      const white = 0xe6e3da;
      for (let s = -9; s <= 9; s += 2.4) {
        // Quer über die Nord-Süd-Strasse (nördlich und südlich der Kreuzung).
        for (const dz of [12.5, -12.5]) {
          b.tri([tl.x + s - 0.55, 0.065, tl.z + dz - 1.6], [tl.x + s + 0.55, 0.065, tl.z + dz - 1.6], [tl.x + s + 0.55, 0.065, tl.z + dz + 1.6], white);
          b.tri([tl.x + s - 0.55, 0.065, tl.z + dz - 1.6], [tl.x + s + 0.55, 0.065, tl.z + dz + 1.6], [tl.x + s - 0.55, 0.065, tl.z + dz + 1.6], white);
        }
        // Quer über die Ost-West-Strasse (westlich und östlich der Kreuzung).
        for (const dx of [12.5, -12.5]) {
          b.tri([tl.x + dx - 1.6, 0.065, tl.z + s - 0.55], [tl.x + dx + 1.6, 0.065, tl.z + s - 0.55], [tl.x + dx + 1.6, 0.065, tl.z + s + 0.55], white);
          b.tri([tl.x + dx - 1.6, 0.065, tl.z + s - 0.55], [tl.x + dx + 1.6, 0.065, tl.z + s + 0.55], [tl.x + dx - 1.6, 0.065, tl.z + s + 0.55], white);
        }
      }
    }

    const mesh = new THREE.Mesh(
      b.build(),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.9,
        metalness: 0.04,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -6,
      }),
    );
    mesh.name = 'CityRoads';
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private buildTrafficLights(): void {
    const o = this.opaque;
    const n = this.glow;
    for (const tl of TRAFFIC_LIGHTS) {
      for (const [dx, dz] of [[-11.5, -11.5], [11.5, -11.5], [-11.5, 11.5], [11.5, 11.5]] as Array<[number, number]>) {
        const x = tl.x + dx;
        const z = tl.z + dz;
        o.cyl(x, 0, z, 0.09, 0.13, 5.0, 8, 0x2f3338);
        o.box(x - 0.06, x + 0.06, 4.95, 5.05, z - 0.06, z + 0.06, 0x2f3338);
        o.box(x - 0.24, x + 0.24, 5.0, 5.9, z - 0.2, z + 0.2, 0x1c1e22);
        o.box(x - 0.32, x + 0.32, 5.86, 5.96, z - 0.28, z + 0.28, 0x1c1e22);
        // Rote und grüne Lampe (gedeckt).
        n.box(x - 0.15, x + 0.15, 5.58, 5.8, z - 0.23, z - 0.2, 0xc23b2e);
        n.box(x - 0.15, x + 0.15, 5.1, 5.32, z - 0.23, z - 0.2, 0x3aa85c);
      }
    }
  }

  // ------------------------------------------------------------ Zug-Gleise

  private buildTrainRails(): void {
    const o = this.opaque;
    const RAIL = 0x9aa1a8;
    const TIE = 0x8a857a;
    const BED = 0x3a3835;
    for (const track of TRAIN_TRACKS) {
      for (let i = 0; i < track.length; i++) {
        const a = track[i]!;
        const c = track[(i + 1) % track.length]!;
        const dx = c[0] - a[0];
        const dz = c[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.1) continue;
        const ang = Math.atan2(dx, dz);
        const cx = (a[0] + c[0]) / 2;
        const cz = (a[1] + c[1]) / 2;
        // Schotterbett.
        o.add(new THREE.BoxGeometry(3.6, 0.16, len + 0.3), BED, cx, 0.03, cz, 0, ang, 0);
        // Betonschwellen.
        const count = Math.max(1, Math.floor(len / 2.6));
        for (let k = 0; k < count; k++) {
          const t = (k + 0.5) / count;
          const px = a[0] + dx * t;
          const pz = a[1] + dz * t;
          o.add(new THREE.BoxGeometry(3.0, 0.14, 0.34), TIE, px, 0.17, pz, 0, ang, 0);
        }
        const nx = -dz / len;
        const nz = dx / len;
        for (const sign of [-1, 1]) {
          const ox = nx * 0.8 * sign;
          const oz = nz * 0.8 * sign;
          o.add(new THREE.BoxGeometry(0.14, 0.18, len + 0.3), RAIL, cx + ox, 0.3, cz + oz, 0, ang, 0);
        }
      }
    }
  }

  // ------------------------------------------------------------ Tankstellen

  private buildGasStations(): void {
    const o = this.opaque;
    const n = this.glow;
    for (const gs of GAS_STATIONS) {
      const cx = gs.x;
      const cz = gs.z;
      // Betonboden.
      o.box(cx - 18, cx + 18, 0.02, 0.14, cz - 14, cz + 14, 0x6e6c67);
      // Flaches Tankstellendach (hell) mit rotem Randband.
      o.box(cx - 15, cx + 15, 5.0, 5.6, cz - 11, cz + 11, 0xe4e1da);
      o.box(cx - 15.1, cx + 15.1, 5.42, 5.82, cz - 11.1, cz - 10.7, 0xb23a2e);
      o.box(cx - 15.1, cx + 15.1, 5.42, 5.82, cz + 10.7, cz + 11.1, 0xb23a2e);
      o.box(cx - 15.1, cx - 14.7, 5.42, 5.82, cz - 11.1, cz + 11.1, 0xb23a2e);
      o.box(cx + 14.7, cx + 15.1, 5.42, 5.82, cz - 11.1, cz + 11.1, 0xb23a2e);
      // Leuchtbänder an der Decke (warmweiss, gedeckt).
      n.box(cx - 13, cx + 13, 4.94, 5.0, cz - 6.5, cz - 6.1, 0xf2e6c8);
      n.box(cx - 13, cx + 13, 4.94, 5.0, cz + 6.1, cz + 6.5, 0xf2e6c8);
      // Stützen.
      for (const sx of [-12, 12]) {
        for (const sz of [-8, 8]) {
          o.box(cx + sx - 0.38, cx + sx + 0.38, 0.14, 5.0, cz + sz - 0.38, cz + sz + 0.38, 0xc9ccce);
          o.box(cx + sx - 0.5, cx + sx + 0.5, 0.14, 0.5, cz + sz - 0.5, cz + sz + 0.5, 0x6e6c67);
        }
      }
      // Zapfsäulen-Inseln mit Säulen.
      for (const sx of [-6, 6]) {
        o.box(cx + sx - 1.0, cx + sx + 1.0, 0.14, 0.36, cz - 3.0, cz + 3.0, 0xbdb9b0);
        for (const sz of [-1.8, 1.8]) {
          o.box(cx + sx - 0.45, cx + sx + 0.45, 0.36, 1.9, cz + sz - 0.35, cz + sz + 0.35, 0x2f3439);
          o.box(cx + sx - 0.5, cx + sx + 0.5, 1.9, 2.0, cz + sz - 0.4, cz + sz + 0.4, 0xb23a2e);
          n.box(cx + sx - 0.32, cx + sx + 0.32, 1.28, 1.62, cz + sz + 0.36, cz + sz + 0.39, 0xa9e3b4);
        }
      }
      // Preistafel am Rand.
      const px = cx + 21;
      const pz = cz - 11;
      o.cyl(px, 0.05, pz, 0.12, 0.16, 4.4, 8, 0x34383d);
      o.box(px - 1.6, px + 1.6, 4.2, 6.2, pz - 0.16, pz + 0.16, 0x1c1f23);
      o.box(px - 1.75, px + 1.75, 6.2, 6.32, pz - 0.3, pz + 0.3, 0xb23a2e);
      n.box(px - 1.35, px + 1.35, 5.72, 5.94, pz + 0.17, pz + 0.2, 0xf2e6c8);
      n.box(px - 1.35, px + 1.35, 5.2, 5.42, pz + 0.17, pz + 0.2, 0xf2e6c8);
      n.box(px - 1.35, px + 1.35, 4.68, 4.9, pz + 0.17, pz + 0.2, 0xd7b25a);
    }
  }

  // ------------------------------------------------------------ Flughafen

  private buildAirport(): void {
    const o = this.opaque;
    const g = this.glass;
    const n = this.glow;
    const c: FacadeCtx = { o, g, l: n };
    const AP = AIRPORT;
    const RW = RUNWAY;
    const zc = RW.zCenter;
    const rwZ0 = zc - RW.halfWidth;
    const rwZ1 = zc + RW.halfWidth;

    // Vorfeldplatte des Flughafens (Asphalt).
    o.box(AP.x0, AP.x1, 0.0, 0.14, AP.z0, AP.z1, 0x6c6a66);

    // Start-/Landebahn (Ost-West, 680 m): dunkler Asphalt, weisse Markierung.
    o.box(RW.x0, RW.x1, 0.14, RW.y, rwZ0, rwZ1, 0x24262a);
    // Mittellinie (weisse Striche).
    for (let x = RW.x0 + 40; x < RW.x1 - 40; x += 30) {
      o.box(x, x + 18, RW.y, RW.y + 0.03, zc - 0.45, zc + 0.45, 0xe8e6df);
    }
    // Randlinien.
    o.box(RW.x0 + 6, RW.x1 - 6, RW.y, RW.y + 0.03, rwZ0 + 1.4, rwZ0 + 1.9, 0xe8e6df);
    o.box(RW.x0 + 6, RW.x1 - 6, RW.y, RW.y + 0.03, rwZ1 - 1.9, rwZ1 - 1.4, 0xe8e6df);
    // Schwellenstreifen an beiden Enden.
    for (let i = -5; i <= 5; i++) {
      o.box(RW.x0 + 4, RW.x0 + 16, RW.y, RW.y + 0.03, zc + i * 4 - 0.7, zc + i * 4 + 0.7, 0xe8e6df);
      o.box(RW.x1 - 16, RW.x1 - 4, RW.y, RW.y + 0.03, zc + i * 4 - 0.7, zc + i * 4 + 0.7, 0xe8e6df);
    }
    // Beefeuerung: kleine Randfeuer (warmweiss) und Schwellenfeuer (rot/grün gedeckt).
    for (let x = RW.x0 + 10; x < RW.x1 - 6; x += 34) {
      n.box(x - 0.22, x + 0.22, RW.y + 0.03, RW.y + 0.22, rwZ0 + 0.3, rwZ0 + 0.74, 0xf2e2b8);
      n.box(x - 0.22, x + 0.22, RW.y + 0.03, RW.y + 0.22, rwZ1 - 0.74, rwZ1 - 0.3, 0xf2e2b8);
    }
    for (let i = -5; i <= 5; i++) {
      n.box(RW.x0 + 1.2, RW.x0 + 1.6, RW.y + 0.03, RW.y + 0.2, zc + i * 4 - 0.25, zc + i * 4 + 0.25, 0x3aa85c);
      n.box(RW.x1 - 1.6, RW.x1 - 1.2, RW.y + 0.03, RW.y + 0.2, zc + i * 4 - 0.25, zc + i * 4 + 0.25, 0xc23b2e);
    }
    // Rollweg vom Vorfeld zur Bahn (Asphalt + gelbe Rolllinie).
    o.box(640, 1250, 0.14, 0.3, 446, rwZ0, 0x35383d);
    o.box(640, 1246, 0.3, 0.33, zc - RW.halfWidth - 6.2, zc - RW.halfWidth - 5.6, 0xd7b23a);
    // Vorfeld (Apron) vor dem Terminal mit Standplatz-Markierungen.
    o.box(640, 1120, 0.14, 0.24, 336, 446, 0x3a3d42);
    for (const px of [800, 925, 1025]) {
      o.box(px - 14, px - 13.3, 0.25, 0.28, 352, 440, 0xd7b23a);
      o.box(px + 13.3, px + 14, 0.25, 0.28, 352, 440, 0xd7b23a);
      o.box(px - 14, px + 14, 0.25, 0.28, 352, 352.7, 0xd7b23a);
    }

    // Terminal (Glasfassade, Stahldach, Vordach zum Vorfeld).
    o.box(620, 820, 0, 15, 270, 330, 0xb9b5ac);
    groundFloor(c, 620, 820, 270, 330, 0, 5.4, 501);
    curtainTier(c, 620, 820, 270, 330, 5.4, 14.2, 0x4b5159, 502, 3.0, 3.8, 0.62);
    o.box(615, 825, 14.6, 15.5, 265, 335, 0x8d9399);
    o.box(616, 824, 15.5, 15.72, 266, 334, 0x6d7379);
    // Vordach zum Vorfeld (Südseite).
    o.box(700, 790, 5.0, 5.3, 330, 342, 0x8d9399);
    for (const cx of [704, 746, 786]) o.box(cx - 0.25, cx + 0.25, 0.2, 5.0, 340.6, 341.1, 0x6d7379);
    n.box(702, 788, 4.94, 5.0, 336, 341, 0xf2e6c8);

    // Kontrollturm (Beton, Glaskanzel, rote Befeuerung).
    const tx = 871;
    const tz = 291;
    o.cyl(tx, 0, tz, 4.4, 6.4, 30, 20, 0xb3aea4);
    for (let i = 0; i < 6; i++) o.cyl(tx, 4 + i * 4.6, tz, 4.7, 4.9, 0.3, 20, 0x8d897f);
    g.cyl(tx, 30, tz, 6.6, 5.4, 8, 20, GLASS);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const mx = tx + Math.cos(a) * 6.0;
      const mz = tz + Math.sin(a) * 6.0;
      o.box(mx - 0.14, mx + 0.14, 30, 38, mz - 0.14, mz + 0.14, 0x4b5159);
    }
    // Warmes Licht in der Kanzel.
    n.cyl(tx, 30.4, tz, 5.8, 5.2, 0.5, 20, 0xf2e2b8);
    o.cyl(tx, 38, tz, 7.4, 6.8, 1.5, 20, 0x6d7379);
    o.cyl(tx, 39.5, tz, 3.4, 4.2, 0.8, 20, 0x7f858b);
    o.cyl(tx, 40.3, tz, 0.16, 0.42, 10, 8, 0x8c9299);
    o.box(tx - 0.6, tx + 0.6, 44, 44.16, tz - 0.08, tz + 0.08, 0x8c9299);
    n.box(tx - 0.3, tx + 0.3, 50.2, 50.9, tz - 0.3, tz + 0.3, 0xd2402f);

    // Hangars (Stahl, Wellblechdach, Tor nach Westen zum Vorfeld).
    for (const z0 of [268, 578]) {
      o.box(1175, 1310, 0, 14, z0, z0 + 80, 0x8e959b);
      // Dachrippen.
      for (let rx = 1182; rx < 1310; rx += 12) {
        o.box(rx, rx + 0.7, 14, 14.7, z0 - 0.2, z0 + 80.2, 0x7b8288);
      }
      o.box(1175, 1310, 14, 14.35, z0 - 0.3, z0 + 80.3, 0x6f767c);
      // Toröffnung (dunkel) mit Rahmen und Warnstreifen.
      faceQuad(o, 'w', 1174.94, z0 + 8, z0 + 72, 0.2, 11.4, 0x16181b);
      faceBox(o, 'w', 1175, z0 + 7.4, z0 + 8, 0.2, 12, 0.35, 0x4b5159);
      faceBox(o, 'w', 1175, z0 + 72, z0 + 72.6, 0.2, 12, 0.35, 0x4b5159);
      faceBox(o, 'w', 1175, z0 + 7.4, z0 + 72.6, 11.4, 12, 0.35, 0x4b5159);
      for (let k = 0; k < 5; k++) {
        const col = k % 2 === 0 ? 0xd7b23a : 0x24262a;
        o.box(1174.6, 1174.95, 0.2 + k * 0.7, 0.9 + k * 0.7, z0 + 7.5, z0 + 8.0, col);
        o.box(1174.6, 1174.95, 0.2 + k * 0.7, 0.9 + k * 0.7, z0 + 72.0, z0 + 72.5, col);
      }
      // Kleine Fenster am Hangar.
      for (let k = 0; k < 6; k++) {
        const wz = z0 + 12 + k * 10.5;
        if (wz > z0 + 69) break;
        faceQuad(g, 'w', 1174.96, wz, wz + 6.0, 12.4, 13.4, GLASS);
      }
    }

    // Helipads im Süden des Flughafens.
    for (let i = 0; i < 3; i++) {
      const hx = 600 + i * 40;
      const hz = 694;
      o.cyl(hx, 0.14, hz, 7.5, 7.5, 0.12, 28, 0x6e6e6a);
      o.cyl(hx, 0.26, hz, 6.4, 6.4, 0.04, 28, 0x3b3d40);
      // Weisser Ring (16 Segmente).
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const rx = hx + Math.cos(a) * 6.9;
        const rz = hz + Math.sin(a) * 6.9;
        o.add(new THREE.BoxGeometry(1.4, 0.06, 0.42), 0xe8e6df, rx, 0.32, rz, 0, -a + Math.PI / 2, 0);
      }
      // Weisses „H“.
      o.box(hx - 2.8, hx - 1.9, 0.3, 0.38, hz - 3, hz + 3, 0xe8e6df);
      o.box(hx + 1.9, hx + 2.8, 0.3, 0.38, hz - 3, hz + 3, 0xe8e6df);
      o.box(hx - 1.9, hx + 1.9, 0.3, 0.38, hz - 0.5, hz + 0.5, 0xe8e6df);
    }
  }

  private buildMilitaryBase(): void {
    const o = this.opaque;
    const cx = -500, cz = -500;
    // Große Asphaltplatte (ca. doppelt so groß wie Flughafen).
    o.box(cx - 600, cx + 600, 0.0, 0.14, cz - 400, cz + 400, 0x6c6a66);
    // Landebahn Ost-West.
    o.box(cx - 500, cx + 500, 0.14, 0.28, cz - 20, cz + 20, 0x24262a);
    for (let x = cx - 460; x < cx + 460; x += 30) {
      o.box(x, x + 18, 0.28, 0.31, cz - 0.45, cz + 0.45, 0xe8e6df);
    }
    // Hangars.
    for (const z0 of [cz - 300, cz + 220]) {
      o.box(cx + 420, cx + 560, 0, 12, z0, z0 + 80, 0x8e959b);
    }
    // Kontrollturm.
    o.cyl(cx - 480, 0, cz + 300, 4, 6, 24, 16, 0xb3aea4);
    // Grosse Mauer um die Basis.
    const w = 0x7a7f85;
    o.box(cx - 310, cx - 300, 0, 8, cz - 210, cz + 210, w);
    o.box(cx + 300, cx + 310, 0, 8, cz - 210, cz + 210, w);
    o.box(cx - 310, cx + 310, 0, 8, cz - 210, cz - 200, w);
    // Südwand mit Toröffnung (Gap von 24 m in der Mitte).
    o.box(cx - 310, cx - 12, 0, 8, cz + 200, cz + 210, w);
    o.box(cx + 12, cx + 310, 0, 8, cz + 200, cz + 210, w);
    // Torpfosten.
    o.box(cx - 14, cx - 10, 0, 11, cz + 198, cz + 212, 0x4a4f55);
    o.box(cx + 10, cx + 14, 0, 11, cz + 198, cz + 212, 0x4a4f55);
  }
}
