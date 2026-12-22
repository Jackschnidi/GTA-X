// Stadt-Optik El Dorado 2090: farbige futuristische Grossstadt mit Rasterstrassen,
// Neon-Gebäuden, Plätzen, Parks, Flughafen, Gleisrunde und Wahrzeichen.
// Alle Daten kommen aus cityLayout.ts. Alles wird in wenige Puffer gemerged.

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

const NEON = [0x2fe0ff, 0xff3fd0, 0xffd23f, 0x7cff6b, 0xff8a3d, 0xb06bff];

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
    this.buildGasStations();

    const opaqueMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.12 });
    const opaqueMesh = new THREE.Mesh(this.opaque.build(), opaqueMat);
    opaqueMesh.name = 'CityOpaque';
    opaqueMesh.castShadow = true;
    opaqueMesh.receiveShadow = true;
    this.shadowMeshes.push(opaqueMesh);
    this.group.add(opaqueMesh);

    const glassMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.16, metalness: 0.55, transparent: true, opacity: 0.82 });
    const glassMesh = new THREE.Mesh(this.glass.build(), glassMat);
    glassMesh.name = 'CityGlass';
    glassMesh.receiveShadow = true;
    this.group.add(glassMesh);

    const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    const glowMesh = new THREE.Mesh(this.glow.build(), glowMat);
    glowMesh.name = 'CityNeon';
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
      if (blk.kind === 'plaza') color = 0x4a3d6b;
      else if (blk.kind === 'park') color = 0x1f6b4f;
      else if (blk.kind === 'tower') color = 0x31345c;
      else color = 0x3a4470;
      color = lighten(color, 0.9 + t * 0.2);
      b.quad(
        [blk.x0, 0.02, blk.z0],
        [blk.x0, 0.02, blk.z1],
        [blk.x1, 0.02, blk.z1],
        [blk.x1, 0.02, blk.z0],
        color,
      );
      // Leuchtende Gehsteigkante rund um den Block.
      const edge = lighten(NEON[idx % NEON.length]!, 1.0);
      const y = 0.03;
      const w = 0.28;
      b.quad([blk.x0, y, blk.z0], [blk.x1, y, blk.z0], [blk.x1, y, blk.z0 + w], [blk.x0, y, blk.z0 + w], edge);
      b.quad([blk.x0, y, blk.z1 - w], [blk.x1, y, blk.z1 - w], [blk.x1, y, blk.z1], [blk.x0, y, blk.z1], edge);
      b.quad([blk.x0, y, blk.z0], [blk.x0 + w, y, blk.z0], [blk.x0 + w, y, blk.z1], [blk.x0, y, blk.z1], edge);
      b.quad([blk.x1 - w, y, blk.z0], [blk.x1, y, blk.z0], [blk.x1, y, blk.z1], [blk.x1 - w, y, blk.z1], edge);
    }
    const mesh = new THREE.Mesh(
      b.build(),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.9,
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
    const g = this.glass;
    const n = this.glow;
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
      const neon = NEON[bi % NEON.length]!;
      const body = lighten(bd.color, 0.72);
      const trim = lighten(bd.color, 1.15);
      bi++;

      if (bd.kind === 'tower') {
        const tier1 = bottom + bd.h * 0.62;
        o.box(x0, x1, bottom, tier1, z0, z1, body);
        const ix = (x1 - x0) * 0.16;
        const iz = (z1 - z0) * 0.16;
        // Gläserne Aussenhaut.
        g.box(x0 + 0.25, x1 - 0.25, bottom + 1.0, tier1 - 0.4, z0 + 0.25, z1 - 0.25, body);
        o.box(x0 + ix, x1 - ix, tier1, top, z0 + iz, z1 - iz, trim);
        g.box(x0 + ix + 0.2, x1 - ix - 0.2, tier1 + 0.5, top - 0.3, z0 + iz + 0.2, z1 - iz - 0.2, trim);
        // Neonbänder.
        for (let yy = bottom + 10; yy < top - 3; yy += 14) {
          n.box(x0 - 0.08, x1 + 0.08, yy, yy + 0.45, z0 - 0.08, z1 + 0.08, neon);
        }
        n.box(x0 + ix - 0.1, x1 - ix + 0.1, top - 0.2, top + 0.5, z0 + iz - 0.1, z1 - iz + 0.1, neon);
        // Antenne/Spitze.
        o.cyl(bd.x, top, bd.z, 0.18, 0.34, 14, 6, trim);
        n.box(bd.x - 0.35, bd.x + 0.35, top + 13.4, top + 14.6, bd.z - 0.35, bd.z + 0.35, neon);
      } else if (bd.kind === 'modern') {
        o.box(x0, x1, bottom, top, z0, z1, body);
        g.box(x0 + 0.7, x1 - 0.7, bottom + 2.0, top - 1.0, z0 + 0.7, z1 - 0.7, lighten(bd.color, 0.95));
        // Dachkante.
        n.box(x0, x1, top - 0.25, top + 0.25, z0, z1, neon);
        // Senkrechte Lichtstreifen an den Ecken.
        for (const sx of [x0, x1]) {
          for (const sz of [z0, z1]) {
            n.box(sx - 0.22, sx + 0.22, bottom + 3, top - 2, sz - 0.22, sz + 0.22, trim);
          }
        }
        // Horizontale Fensterbänder.
        for (let yy = bottom + 7; yy < top - 3; yy += 9) {
          n.box(x0 - 0.05, x0 + 0.06, yy, yy + 0.4, z0, z1, neon);
          n.box(x1 - 0.06, x1 + 0.05, yy, yy + 0.4, z0, z1, neon);
        }
        // Dachgarten/Aufbau.
        o.box(bd.x - (x1 - x0) * 0.16, bd.x + (x1 - x0) * 0.16, top, top + 2.2, bd.z - (z1 - z0) * 0.16, bd.z + (z1 - z0) * 0.16, trim);
      } else {
        // Farbige Wohn-/Kulturblöcke.
        o.box(x0, x1, bottom, top, z0, z1, body);
        g.box(x0 + 0.8, x1 - 0.8, bottom + 2.4, top - 1.2, z0 - 0.06, z1 + 0.06, lighten(bd.color, 0.9));
        // Farbige Dachkrone.
        o.box(x0 - 0.3, x1 + 0.3, top, top + 0.9, z0 - 0.3, z1 + 0.3, trim);
        n.box(x0 - 0.35, x1 + 0.35, top + 0.7, top + 1.15, z0 - 0.35, z1 + 0.35, neon);
        // Warme Fensterreihen.
        for (let yy = bottom + 5.5; yy < top - 2; yy += 6.5) {
          n.box(x0 - 0.04, x0 + 0.05, yy, yy + 0.5, z0 + 1.2, z1 - 1.2, 0xfff2b0);
          n.box(x1 - 0.05, x1 + 0.04, yy, yy + 0.5, z0 + 1.2, z1 - 1.2, 0xfff2b0);
          n.box(x0 + 1.2, x1 - 1.2, yy, yy + 0.5, z0 - 0.04, z0 + 0.05, 0xfff2b0);
          n.box(x0 + 1.2, x1 - 1.2, yy, yy + 0.5, z1 - 0.05, z1 + 0.04, 0xfff2b0);
        }
      }
    }
  }

  // ------------------------------------------------------------ Wahrzeichen

  private buildLandmarks(): void {
    const o = this.opaque;
    const g = this.glass;
    const n = this.glow;
    const { x, z } = LANDMARKS.nexus;
    // Nexus-Spire: mehrstufiger Leuchtturm in der Stadtmitte.
    o.box(x - 14, x + 14, 0, 10, z - 14, z + 14, 0x252a55);
    o.box(x - 11, x + 11, 10, 42, z - 11, z + 11, 0x3b3f8a);
    g.box(x - 10.2, x + 10.2, 11, 41, z - 10.2, z + 10.2, 0x4e55b8);
    o.box(x - 8, x + 8, 42, 92, z - 8, z + 8, 0x5a47b0);
    g.box(x - 7.2, x + 7.2, 43, 91, z - 7.2, z + 7.2, 0x7f66e0);
    o.box(x - 5, x + 5, 92, 140, z - 5, z + 5, 0x8a3fb5);
    g.box(x - 4.2, x + 4.2, 93, 139, z - 4.2, z + 4.2, 0xc46bf0);
    o.cyl(x, 140, z, 0.5, 2.2, 28, 8, 0xff6bd6);
    n.cyl(x, 167, z, 0.1, 1.0, 4, 8, 0xff9df0);
    for (const yy of [42, 92, 140]) {
      n.box(x - 12, x + 12, yy - 0.6, yy + 0.6, z - 12, z + 12, yy === 140 ? 0xff5ad6 : 0x39e6ff);
    }
    for (let yy = 20; yy < 138; yy += 16) {
      n.box(x - 8.3, x + 8.3, yy, yy + 0.6, z - 8.3, z + 8.3, 0x35d8ff);
    }

    // Markt-Platz: Holo-Brunnen.
    const m = { x: 60, z: 60 };
    o.cyl(m.x, 0.02, m.z, 5.2, 5.8, 0.8, 20, 0x3d356b);
    n.cyl(m.x, 0.8, m.z, 4.0, 4.6, 0.25, 20, 0x39e6ff);
    o.cyl(m.x, 0.9, m.z, 0.7, 1.1, 2.4, 12, 0x4b3f86);
    n.cyl(m.x, 3.4, m.z, 2.4, 2.4, 0.35, 20, 0xff4fd8);

    // Hologramm-Ringe über den Parks.
    const parkCenters: Array<[number, number]> = [
      [-420, 420], [420, -420], [-180, -420], [420, 420],
    ];
    for (const [px, pz] of parkCenters) {
      o.cyl(px, 0, pz, 1.0, 1.6, 3.5, 10, 0x2b6b5a);
      n.cyl(px, 3.6, pz, 2.8, 2.8, 0.4, 18, 0x7cffb2);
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

  private dashes(b: GeoBuilder, pts: Vec2[], y: number, color: number): void {
    const period = 10;
    const dash = 4;
    const half = 0.18;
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
    const ASPHALT = 0x1c2142;
    const EDGE = 0x39e6ff;
    const DASH = 0xffd23f;
    let ri = 0;
    for (const road of ROADS) {
      const hw = road.width / 2;
      this.ribbon(b, road.points, hw, 0.04, ASPHALT);
      // Neon-Randlinien.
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
          edgePts.push([p[0] - dz * (hw - 0.5) * sign, p[1] + dx * (hw - 0.5) * sign]);
        }
        this.ribbon(b, edgePts, 0.12, 0.052, ri % 2 === 0 ? EDGE : 0xff4fd8);
      }
      this.dashes(b, road.points, 0.058, DASH);
      ri++;
    }

    // Zebrastreifen an den Ampeln.
    for (const tl of TRAFFIC_LIGHTS) {
      const white = 0xeaf6ff;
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
        roughness: 0.86,
        metalness: 0.08,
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
        o.cyl(x, 0, z, 0.11, 0.14, 4.6, 6, 0x20243a);
        o.box(x - 0.3, x + 0.3, 4.2, 5.2, z - 0.18, z + 0.18, 0x14182a);
        n.box(x - 0.2, x + 0.2, 4.35, 4.65, z - 0.22, z + 0.22, 0xff3b5c);
        n.box(x - 0.2, x + 0.2, 4.75, 5.05, z - 0.22, z + 0.22, 0x4dff88);
      }
    }
  }

  // ------------------------------------------------------------ Zug-Gleise

  private buildTrainRails(): void {
    const o = this.opaque;
    const n = this.glow;
    const RAIL = 0xa8b6d8;
    const TIE = 0x40395f;
    const BED = 0x2a2548;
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
        o.add(new THREE.BoxGeometry(3.6, 0.14, len + 0.3), BED, cx, 0.02, cz, 0, ang, 0);
        // Schwellen.
        const count = Math.max(1, Math.floor(len / 3));
        for (let k = 0; k < count; k++) {
          const t = (k + 0.5) / count;
          const px = a[0] + dx * t;
          const pz = a[1] + dz * t;
          o.add(new THREE.BoxGeometry(3.2, 0.12, 0.36), TIE, px, 0.1, pz, 0, ang, 0);
        }
        const nx = -dz / len;
        const nz = dx / len;
        for (const sign of [-1, 1]) {
          const ox = nx * 0.8 * sign;
          const oz = nz * 0.8 * sign;
          o.add(new THREE.BoxGeometry(0.16, 0.16, len + 0.3), RAIL, cx + ox, 0.2, cz + oz, 0, ang, 0);
        }
        // Leuchtstreifen neben dem Gleis.
        n.add(new THREE.BoxGeometry(0.1, 0.05, len + 0.2), 0x35e6ff, cx + nx * 1.9, 0.1, cz + nz * 1.9, 0, ang, 0);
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
      // Bodenplatte.
      o.box(cx - 18, cx + 18, 0.02, 0.14, cz - 14, cz + 14, 0x2b3055);
      // Flaches Tankstellendach mit Neonrand.
      o.box(cx - 15, cx + 15, 4.9, 5.5, cz - 11, cz + 11, 0xff5a7a);
      n.box(cx - 15.2, cx + 15.2, 5.5, 5.9, cz - 11.2, cz + 11.2, 0x39e6ff);
      n.box(cx - 13, cx + 13, 4.82, 4.95, cz - 9, cz + 9, 0xfff0a0);
      // Stützen.
      for (const sx of [-12, 12]) {
        for (const sz of [-8, 8]) {
          o.box(cx + sx - 0.4, cx + sx + 0.4, 0, 4.9, cz + sz - 0.4, cz + sz + 0.4, 0xd8dee8);
        }
      }
      // Zapfsäulen-Inseln mit Säulen.
      for (const sx of [-6, 6]) {
        o.box(cx + sx - 1.0, cx + sx + 1.0, 0.14, 0.34, cz - 3.0, cz + 3.0, 0xdfe6ee);
        for (const sz of [-1.8, 1.8]) {
          o.box(cx + sx - 0.45, cx + sx + 0.45, 0.34, 1.85, cz + sz - 0.35, cz + sz + 0.35, 0x1c2532);
          n.box(cx + sx - 0.35, cx + sx + 0.35, 1.2, 1.6, cz + sz + 0.36, cz + sz + 0.42, 0x7cff6b);
        }
      }
      // Preisschild am Rand.
      const px = cx + 21;
      const pz = cz - 11;
      o.cyl(px, 0, pz, 0.12, 0.16, 4.4, 6, 0x20243a);
      o.box(px - 1.6, px + 1.6, 4.2, 6.2, pz - 0.16, pz + 0.16, 0x14182a);
      n.box(px - 1.35, px + 1.35, 4.45, 4.75, pz + 0.17, pz + 0.23, 0xffd23f);
      n.box(px - 1.35, px + 1.35, 4.95, 5.25, pz + 0.17, pz + 0.23, 0x39e6ff);
      n.box(px - 1.35, px + 1.35, 5.45, 5.75, pz + 0.17, pz + 0.23, 0xff4fd8);
    }
  }

  // ------------------------------------------------------------ Flughafen

  private buildAirport(): void {
    const o = this.opaque;
    const g = this.glass;
    const n = this.glow;
    const AP = AIRPORT;
    const RW = RUNWAY;
    const zc = RW.zCenter;
    const rwZ0 = zc - RW.halfWidth;
    const rwZ1 = zc + RW.halfWidth;

    // Bodenplatte des Flughafens.
    o.box(AP.x0, AP.x1, 0.0, 0.16, AP.z0, AP.z1, 0x242b55);

    // Start-/Landebahn (Ost-West, 680 m) mit Neonmarkierung.
    o.box(RW.x0, RW.x1, 0.16, RW.y, rwZ0, rwZ1, 0x151a36);
    for (let x = RW.x0 + 14; x < RW.x1 - 14; x += 16) {
      n.box(x, x + 7, RW.y + 0.01, RW.y + 0.06, zc - 0.45, zc + 0.45, 0x9ff6ff);
    }
    for (let x = RW.x0 + 3; x < RW.x1 - 3; x += 10) {
      n.box(x, x + 3.4, RW.y + 0.01, RW.y + 0.08, rwZ0 + 1.5, rwZ0 + 2.5, 0xff4fd8);
      n.box(x, x + 3.4, RW.y + 0.01, RW.y + 0.08, rwZ1 - 2.5, rwZ1 - 1.5, 0xff4fd8);
    }
    // Schwellenstreifen an beiden Enden.
    for (let i = -5; i <= 5; i++) {
      n.box(RW.x0 + 3, RW.x0 + 8, RW.y + 0.01, RW.y + 0.05, zc + i * 4 - 0.6, zc + i * 4 + 0.6, 0xffffff);
      n.box(RW.x1 - 8, RW.x1 - 3, RW.y + 0.01, RW.y + 0.05, zc + i * 4 - 0.6, zc + i * 4 + 0.6, 0xffffff);
    }
    // Rollweg vom Vorfeld zur Bahn.
    o.box(640, 1250, 0.16, 0.3, 440, rwZ0, 0x20264a);
    n.box(640, 1250, 0.31, 0.36, zc - RW.halfWidth - 6, zc - RW.halfWidth - 5.2, 0xffd23f);
    // Vorfeld (Apron) vor dem Terminal.
    o.box(640, 1120, 0.16, 0.24, 336, 440, 0x262e58);
    for (const px of [800, 925, 1025]) {
      n.box(px - 14, px - 13.2, 0.25, 0.3, 356, 436, 0xffd23f);
      n.box(px + 13.2, px + 14, 0.25, 0.3, 356, 436, 0xffd23f);
    }

    // Terminal (Glasfassade, farbiges Dach).
    o.box(620, 820, 0, 15, 270, 330, 0x3a3f7c);
    g.box(621, 819, 1.5, 13.5, 270.6, 329.6, 0x4f7fe0);
    n.box(619, 821, 14.6, 16.0, 269, 331, 0x39e6ff);
    for (let x = 640; x < 800; x += 26) {
      n.box(x, x + 12, 3, 10, 330, 331, 0xfff0a0);
    }
    // Terminal-Anbau mit Neonrahmen.
    o.box(680, 760, 0, 8, 336, 344, 0x2b3068);
    n.box(679, 761, 7.6, 8.2, 344, 344.8, 0x2fe0ff);

    // Kontrollturm.
    const tx = 871;
    const tz = 291;
    o.cyl(tx, 0, tz, 4.6, 6.2, 30, 12, 0x3b3a78);
    g.cyl(tx, 30, tz, 6.4, 5.2, 8, 12, 0x4f8fe8);
    o.cyl(tx, 38, tz, 7.4, 7.4, 1.6, 12, 0x23274d);
    n.cyl(tx, 39.6, tz, 6.6, 6.6, 1.2, 12, 0x35e6ff);
    o.cyl(tx, 40.8, tz, 0.2, 0.5, 11, 6, 0xff5ad6);

    // Hangars mit leuchtenden Toren (Tore nach Westen zum Vorfeld).
    for (const z0 of [268, 578]) {
      o.box(1175, 1310, 0, 14, z0, z0 + 80, 0x30336a);
      n.box(1174, 1176, 2, 12, z0 + 10, z0 + 70, 0xffd23f);
      o.box(1175, 1310, 14, 15, z0, z0 + 80, 0x5050a0);
      n.box(1175, 1310, 14.8, 15.4, z0, z0 + 0.8, 0x39e6ff);
    }

    // Helipads im Süden des Flughafens.
    for (let i = 0; i < 3; i++) {
      const hx = 600 + i * 40;
      const hz = 694;
      n.cyl(hx, 0.17, hz, 7.5, 7.5, 0.12, 24, 0x2fe0ff);
      o.cyl(hx, 0.29, hz, 6.6, 6.6, 0.05, 24, 0x1b2045);
      n.box(hx - 2.8, hx - 1.9, 0.35, 0.42, hz - 3, hz + 3, 0xffffff);
      n.box(hx + 1.9, hx + 2.8, 0.35, 0.42, hz - 3, hz + 3, 0xffffff);
      n.box(hx - 1.9, hx + 1.9, 0.35, 0.42, hz - 0.5, hz + 0.5, 0xffffff);
    }
  }
}
