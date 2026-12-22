// Stadt-Optik ElDorado (Zürich-inspiriert): Strassen, Brücken, Bürgersteige,
// Häuser (Instanzen in gemergten Meshes), Wahrzeichen (Zürich HB, Grossmünster,
// Fraumünster, St. Peter, Landesmuseum, Prime Tower, ETH, Uetliberg-Turm),
// Gleisfeld, Laternen und Neon. Alle Daten kommen aus cityLayout.ts.

import * as THREE from 'three/webgpu';
import type { QualitySettings } from '../core/config';
import { BLOCKS, ROADS, BUILDINGS, TRAFFIC_LIGHTS, TRAIN_TRACKS, isWater, type Vec2 } from './cityLayout';

type P3 = [number, number, number];
type N3 = [number, number, number];

// ---------------------------------------------------------------- Bausteine

/** Sammelt Geometrien mit Vertex-Farben in einem einzigen Puffer. */
class GeoBuilder {
  private pos: number[] = [];
  private nrm: number[] = [];
  private col: number[] = [];
  private uv: number[] = [];
  private readonly c = new THREE.Color();
  private readonly v = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly nm = new THREE.Matrix3();
  private readonly pv = new THREE.Vector3();
  private readonly sv = new THREE.Vector3();

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  add(geo: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    this.e.set(rx, ry, rz);
    this.q.setFromEuler(this.e);
    this.m.compose(this.pv.set(x, y, z), this.q, this.sv.set(sx, sy, sz));
    this.nm.getNormalMatrix(this.m);
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const t = g.attributes.uv as THREE.BufferAttribute | undefined;
    this.c.setHex(color);
    for (let i = 0; i < p.count; i++) {
      this.v.fromBufferAttribute(p, i).applyMatrix4(this.m);
      this.pos.push(this.v.x, this.v.y, this.v.z);
      this.v.fromBufferAttribute(n, i).applyMatrix3(this.nm).normalize();
      this.nrm.push(this.v.x, this.v.y, this.v.z);
      this.col.push(this.c.r, this.c.g, this.c.b);
      if (t) this.uv.push(t.getX(i), t.getY(i));
      else this.uv.push(0, 0);
    }
    if (g !== geo) g.dispose();
    return this;
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: number): this {
    return this.add(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), color, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  }

  cyl(x: number, y0: number, z: number, rTop: number, rBottom: number, h: number, seg: number, color: number): this {
    return this.add(new THREE.CylinderGeometry(rTop, rBottom, h, seg), color, x, y0 + h / 2, z);
  }

  /** Flaches Viereck; mit wantNormal wird die Windung passend gedreht. */
  quad(p0: P3, p1: P3, p2: P3, p3: P3, color: number, wantNormal?: N3): this {
    let q1 = p1;
    let q3 = p3;
    const ax = p1[0] - p0[0];
    const ay = p1[1] - p0[1];
    const az = p1[2] - p0[2];
    const bx = p2[0] - p0[0];
    const by = p2[1] - p0[1];
    const bz = p2[2] - p0[2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    if (wantNormal && nx * wantNormal[0] + ny * wantNormal[1] + nz * wantNormal[2] < 0) {
      q1 = p3;
      q3 = p1;
    }
    this.tri(p0, q1, p2, color);
    this.tri(p0, p2, q3, color);
    return this;
  }

  tri(p0: P3, p1: P3, p2: P3, color: number): this {
    const ax = p1[0] - p0[0];
    const ay = p1[1] - p0[1];
    const az = p1[2] - p0[2];
    const bx = p2[0] - p0[0];
    const by = p2[1] - p0[1];
    const bz = p2[2] - p0[2];
    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    this.c.setHex(color);
    for (const p of [p0, p1, p2]) {
      this.pos.push(p[0], p[1], p[2]);
      this.nrm.push(nx, ny, nz);
      this.col.push(this.c.r, this.c.g, this.c.b);
      this.uv.push(0, 0);
    }
    return this;
  }

  /** Fassaden-Viereck mit skalierten UV (für Fenstertexturen). */
  faceQuad(p0: P3, p1: P3, p2: P3, p3: P3, color: number, uMax: number, vMax: number): this {
    const ax = p1[0] - p0[0];
    const ay = p1[1] - p0[1];
    const az = p1[2] - p0[2];
    const bx = p2[0] - p0[0];
    const by = p2[1] - p0[1];
    const bz = p2[2] - p0[2];
    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    this.c.setHex(color);
    const pts: P3[] = [p0, p1, p2, p3];
    const uvs: Array<[number, number]> = [[0, 0], [uMax, 0], [uMax, vMax], [0, vMax]];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const p = pts[i]!;
      const t = uvs[i]!;
      this.pos.push(p[0], p[1], p[2]);
      this.nrm.push(nx, ny, nz);
      this.col.push(this.c.r, this.c.g, this.c.b);
      this.uv.push(t[0], t[1]);
    }
    return this;
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nrm), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    geo.computeBoundingSphere();
    return geo;
  }
}

/** Zifferblätter: Sammlung von Vierecken mit Uhr-Textur. */
class ClockBuilder {
  private pos: number[] = [];
  private nrm: number[] = [];
  private uv: number[] = [];

  quad(cx: number, cy: number, cz: number, size: number, facing: 'n' | 's' | 'e' | 'w'): this {
    const h = size / 2;
    let p: P3[];
    let n: N3;
    if (facing === 's') {
      p = [[cx - h, cy - h, cz], [cx + h, cy - h, cz], [cx + h, cy + h, cz], [cx - h, cy + h, cz]];
      n = [0, 0, 1];
    } else if (facing === 'n') {
      p = [[cx + h, cy - h, cz], [cx - h, cy - h, cz], [cx - h, cy + h, cz], [cx + h, cy + h, cz]];
      n = [0, 0, -1];
    } else if (facing === 'e') {
      p = [[cx, cy - h, cz + h], [cx, cy - h, cz - h], [cx, cy + h, cz - h], [cx, cy + h, cz + h]];
      n = [1, 0, 0];
    } else {
      p = [[cx, cy - h, cz - h], [cx, cy - h, cz + h], [cx, cy + h, cz + h], [cx, cy + h, cz - h]];
      n = [-1, 0, 0];
    }
    const uvs: Array<[number, number]> = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const q = p[i]!;
      const t = uvs[i]!;
      this.pos.push(q[0], q[1], q[2]);
      this.nrm.push(n[0], n[1], n[2]);
      this.uv.push(t[0], t[1]);
    }
    return this;
  }

  get empty(): boolean {
    return this.pos.length === 0;
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nrm), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    geo.computeBoundingSphere();
    return geo;
  }
}

// ---------------------------------------------------------------- Texturen

export function makeFacadeTexture(kind: 'old' | 'modern'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    if (kind === 'old') {
      ctx.fillStyle = '#f1eadb';
      ctx.fillRect(0, 0, 128, 128);
      // Putzflecken
      ctx.fillStyle = 'rgba(160,150,130,0.10)';
      ctx.fillRect(0, 96, 128, 32);
      for (let wy = 0; wy < 2; wy++) {
        for (let wx = 0; wx < 2; wx++) {
          const x = 14 + wx * 64;
          const y = 16 + wy * 64;
          ctx.fillStyle = '#c4bcab';
          ctx.fillRect(x - 4, y - 4, 44, 50);
          ctx.fillStyle = '#2f3c4a';
          ctx.fillRect(x, y, 36, 42);
          ctx.fillStyle = '#5f7890';
          ctx.fillRect(x + 3, y + 3, 13, 17);
          ctx.fillStyle = '#e9e1d0';
          ctx.fillRect(x + 17, y, 2, 42);
          ctx.fillRect(x, y + 20, 36, 2);
          // Fenstersims
          ctx.fillStyle = '#d8cfbd';
          ctx.fillRect(x - 6, y + 44, 48, 4);
        }
      }
    } else {
      ctx.fillStyle = '#dde5ea';
      ctx.fillRect(0, 0, 128, 128);
      for (let py = 0; py < 2; py++) {
        for (let px = 0; px < 2; px++) {
          const x = px * 64;
          const y = py * 64;
          ctx.fillStyle = (px + py) % 2 ? '#2a4459' : '#375a75';
          ctx.fillRect(x + 3, y + 3, 58, 58);
          ctx.fillStyle = 'rgba(170,210,240,0.30)';
          ctx.fillRect(x + 4, y + 4, 56, 16);
          ctx.fillStyle = '#9fb2c0';
          ctx.fillRect(x, y, 3, 64);
          ctx.fillRect(x, y, 64, 3);
        }
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeClockTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 128, 128);
    ctx.fillStyle = '#f6f2e6';
    ctx.beginPath();
    ctx.arc(64, 64, 60, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#2b3036';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = '#2b3036';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r0 = i % 3 === 0 ? 42 : 48;
      ctx.lineWidth = i % 3 === 0 ? 6 : 3;
      ctx.beginPath();
      ctx.moveTo(64 + Math.cos(a) * r0, 64 + Math.sin(a) * r0);
      ctx.lineTo(64 + Math.cos(a) * 54, 64 + Math.sin(a) * 54);
      ctx.stroke();
    }
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(64, 64);
    ctx.lineTo(64, 30);
    ctx.stroke();
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(64, 64);
    ctx.lineTo(92, 74);
    ctx.stroke();
    ctx.fillStyle = '#2b3036';
    ctx.beginPath();
    ctx.arc(64, 64, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Satteldach über einem Rechteck. */
export function prismRoof(b: GeoBuilder, x0: number, x1: number, z0: number, z1: number, y0: number, ridge: number, alongX: boolean, color: number): void {
  const yr = y0 + ridge;
  if (alongX) {
    const zc = (z0 + z1) / 2;
    b.quad([x0, y0, z1], [x1, y0, z1], [x1, yr, zc], [x0, yr, zc], color, [0, 1, 0]);
    b.quad([x1, y0, z0], [x0, y0, z0], [x0, yr, zc], [x1, yr, zc], color, [0, 1, 0]);
    b.tri([x0, y0, z0], [x0, y0, z1], [x0, yr, zc], color);
    b.tri([x1, y0, z1], [x1, y0, z0], [x1, yr, zc], color);
  } else {
    const xc = (x0 + x1) / 2;
    b.quad([x0, y0, z0], [x0, y0, z1], [xc, yr, z1], [xc, yr, z0], color, [0, 1, 0]);
    b.quad([x1, y0, z1], [x1, y0, z0], [xc, yr, z0], [xc, yr, z1], color, [0, 1, 0]);
    b.tri([x1, y0, z0], [x0, y0, z0], [xc, yr, z0], color);
    b.tri([x0, y0, z1], [x1, y0, z1], [xc, yr, z1], color);
  }
}

function hash01(i: number): number {
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

// ---------------------------------------------------------------- Farben

export const SAND = 0xcbb392;
export const SAND_L = 0xdbcab0;
export const STONE = 0xd3cab4;
export const STONE_W = 0xe2dac8;
export const ROOF_D = 0x4d5560;
export const COPPER = 0x4f9a7a;
export const CONCRETE = 0xb2b0a8;
export const DARK_OPEN = 0x2c3a48;

// ---------------------------------------------------------------- City

export class City {
  readonly group = new THREE.Group();

  private readonly opaque = new GeoBuilder();
  private readonly glass = new GeoBuilder();
  private readonly glow = new GeoBuilder();
  private readonly clocks = new ClockBuilder();

  private readonly shadowMeshes: THREE.Mesh[] = [];
  private lights: THREE.InstancedMesh | null = null;
  private lightTotal = 0;

  constructor(settings: QualitySettings) {
    this.group.name = 'City';
    this.buildPavement();
    this.buildBuildings();
    this.buildTrafficLights();
    this.buildRoads();
    this.buildRail();
    this.buildTrainRails();
    this.buildTunnels();
    this.buildAirport();
    this.buildMarkers();
    this.buildLights();

    // Wahrzeichen: opak, Glas, Neon, Zifferblätter
    const opaqueMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.04 });
    const opaqueMesh = new THREE.Mesh(this.opaque.build(), opaqueMat);
    opaqueMesh.name = 'LandmarkOpaque';
    opaqueMesh.castShadow = true;
    opaqueMesh.receiveShadow = true;
    this.shadowMeshes.push(opaqueMesh);
    this.group.add(opaqueMesh);

    const glassMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0.3 });
    const glassMesh = new THREE.Mesh(this.glass.build(), glassMat);
    glassMesh.name = 'LandmarkGlass';
    glassMesh.receiveShadow = true;
    this.group.add(glassMesh);

    const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    const glowMesh = new THREE.Mesh(this.glow.build(), glowMat);
    glowMesh.name = 'CityNeon';
    this.group.add(glowMesh);

    if (!this.clocks.empty) {
      const clockMesh = new THREE.Mesh(
        this.clocks.build(),
        new THREE.MeshBasicMaterial({ map: makeClockTexture(), transparent: true, toneMapped: false }),
      );
      clockMesh.name = 'CityClocks';
      this.group.add(clockMesh);
    }

    this.setQuality(settings);
  }

  setQuality(settings: QualitySettings): void {
    for (const m of this.shadowMeshes) m.castShadow = settings.shadows;
    if (this.lights) {
      const cap = settings.level === 'low' ? 110 : settings.level === 'medium' ? 180 : this.lightTotal;
      this.lights.count = Math.min(this.lightTotal, cap);
    }
  }

  // ------------------------------------------------------------ Gebäude

  private buildBuildings(): void {
    const b = this.opaque;
    for (const bd of BUILDINGS) {
      const x0 = bd.x - bd.w / 2;
      const x1 = bd.x + bd.w / 2;
      const z0 = bd.z - bd.d / 2;
      const z1 = bd.z + bd.d / 2;
      const bottom = bd.bottom ?? 0;
      const top = bottom + bd.h;
      // Futuristisch: leicht transparent wirkende Glasfassade über opakem Kern.
      b.box(x0, x1, bottom, bottom + Math.min(2.6, bd.h * 0.12), z0, z1, bd.color);
      b.box(x0 + 0.6, x1 - 0.6, bottom + 2.6, top, z0 + 0.6, z1 - 0.6, bd.color);
      // Dachkante/Neon
      this.glow.box(x0, x1, top - 0.3, top + 0.15, z0, z1, 0x38bdf8);
    }
  }

  // ------------------------------------------------------------ Ampeln

  private buildTrafficLights(): void {
    const b = this.opaque;
    const g = this.glow;
    for (const tl of TRAFFIC_LIGHTS) {
      // Mast
      b.cyl(tl.x, 0, tl.z, 0.12, 0.12, 4.2, 6, 0x2c3a48);
      // Gehäuse
      b.box(tl.x - 0.35, tl.x + 0.35, 3.6, 4.3, tl.z - 0.2, tl.z + 0.2, 0x1c2532);
      // Lichter (rot + grün) als Glow
      g.box(tl.x - 0.22, tl.x + 0.22, 3.75, 3.95, tl.z - 0.12, tl.z + 0.12, 0xff3030);
      g.box(tl.x - 0.22, tl.x + 0.22, 4.0, 4.2, tl.z - 0.12, tl.z + 0.12, 0x30ff60);
    }
  }

  // ------------------------------------------------------------ Bürgersteige

  private buildPavement(): void {
    const b = new GeoBuilder();
    let idx = 0;
    for (const blk of BLOCKS) {
      const shade = 0.9 + hash01(idx++) * 0.14;
      const r = Math.min(255, Math.round(0x8c * shade));
      const g = Math.min(255, Math.round(0x91 * shade));
      const bb = Math.min(255, Math.round(0x97 * shade));
      const color = (r << 16) | (g << 8) | bb;
      b.quad([blk.x0, 0.02, blk.z0], [blk.x0, 0.02, blk.z1], [blk.x1, 0.02, blk.z1], [blk.x1, 0.02, blk.z0], color, [0, 1, 0]);
    }
    // Plätze (Lindenhof, Paradeplatz, Bellevue)
    const plazas: Array<[number, number, number, number, number]> = [
      [13.5, 17.5, 28.5, 32.5, 0xa59c8d],
      [-11, 75, 15, 93, 0x9d968c],
      [62, 132, 96, 158, 0xa39c90],
    ];
    for (const [x0, z0, x1, z1, color] of plazas) {
      b.quad([x0, 0.035, z0], [x0, 0.035, z1], [x1, 0.035, z1], [x1, 0.035, z0], color, [0, 1, 0]);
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

  // ------------------------------------------------------------ Strassen

  /** Band entlang einer Polyline (nach oben schauend). */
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
      dx /= len;
      dz /= len;
      const nx = -dz;
      const nz = dx;
      left.push([p[0] + nx * half, p[1] + nz * half]);
      right.push([p[0] - nx * half, p[1] - nz * half]);
    }
    for (let i = 0; i < n - 1; i++) {
      const l0 = left[i]!;
      const l1 = left[i + 1]!;
      const r0 = right[i]!;
      const r1 = right[i + 1]!;
      b.quad([l0[0], y, l0[1]], [l1[0], y, l1[1]], [r1[0], y, r1[1]], [r0[0], y, r0[1]], color, [0, 1, 0]);
    }
  }

  /** Gestrichelte Mittellinie entlang einer Polyline. */
  private dashes(b: GeoBuilder, pts: Vec2[], y: number, color: number): void {
    let carry = 0; // Restlänge bis zum nächsten Strichbeginn
    const period = 9;
    const dash = 3.2;
    const half = 0.14;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const c = pts[i + 1]!;
      const segLen = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (segLen < 1e-3) continue;
      const dx = (c[0] - a[0]) / segLen;
      const dz = (c[1] - a[1]) / segLen;
      const nx = -dz;
      const nz = dx;
      let s = carry;
      while (s < segLen) {
        const e = Math.min(segLen, s + dash);
        if (e - s > 0.4) {
          const ax = a[0] + dx * s;
          const az = a[1] + dz * s;
          const bx = a[0] + dx * e;
          const bz = a[1] + dz * e;
          b.quad(
            [ax + nx * half, y, az + nz * half],
            [bx + nx * half, y, bz + nz * half],
            [bx - nx * half, y, bz - nz * half],
            [ax - nx * half, y, az - nz * half],
            color,
            [0, 1, 0],
          );
        }
        s += period;
      }
      carry = Math.max(0, s - segLen);
    }
  }

  private buildRoads(): void {
    const b = new GeoBuilder();
    const ASPHALT = 0x424a53;
    const ASPHALT_B = 0x48515a;
    const EDGE = 0xdde3e8;
    const DASH = 0xf1d36b;

    for (const road of ROADS) {
      const hw = road.width / 2;
      const color = road.bridge ? ASPHALT_B : ASPHALT;
      this.ribbon(b, road.points, hw, 0.04, color);
      if (road.width >= 13) {
        // Randlinien
        const off = hw - 0.55;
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
            dx /= len;
            dz /= len;
            edgePts.push([p[0] - dz * off * sign, p[1] + dx * off * sign]);
          }
          this.ribbon(b, edgePts, 0.1, 0.052, EDGE);
        }
      }
      this.dashes(b, road.points, 0.058, DASH);

      if (road.bridge) {
        const a = road.points[0]!;
        const c = road.points[road.points.length - 1]!;
        const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (len > 1) {
          const dx = (c[0] - a[0]) / len;
          const dz = (c[1] - a[1]) / len;
          const nx = -dz;
          const nz = dx;
          const ang = Math.atan2(dx, dz);
          const cx = (a[0] + c[0]) / 2;
          const cz = (a[1] + c[1]) / 2;
          // Brückendeck (Seiten und Unterseite)
          b.add(new THREE.BoxGeometry(road.width + 2.4, 1.3, len + 2.4), 0x7c838b, cx, -0.68, cz, 0, ang, 0);
          // Brüstungen
          for (const sign of [-1, 1]) {
            const ox = nx * (hw + 0.7) * sign;
            const oz = nz * (hw + 0.7) * sign;
            b.add(new THREE.BoxGeometry(0.28, 0.5, len + 2.4), 0x9aa1a8, cx + ox, 0.6, cz + oz, 0, ang, 0);
            b.add(new THREE.BoxGeometry(0.42, 0.14, len + 2.4), 0xc3c9cf, cx + ox, 0.92, cz + oz, 0, ang, 0);
          }
        }
      }
    }

    const mesh = new THREE.Mesh(
      b.build(),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.9,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -6,
      }),
    );
    mesh.name = 'CityRoads';
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  // ------------------------------------------------------------ Gleisfeld

  private buildRail(): void {
    const b = new GeoBuilder();
    // Schotterbett nördlich des HB
    b.quad([-58, 0.025, -400], [-58, 0.025, -150], [12, 0.025, -150], [12, 0.025, -400], 0x5f5c57, [0, 1, 0]);
    // 6 Gleise
    for (let k = 0; k < 6; k++) {
      const xc = -46 + k * 9.6;
      for (const sx of [-0.75, 0.75]) {
        b.box(xc + sx - 0.08, xc + sx + 0.08, 0.02, 0.16, -400, -150, 0x8a9097);
      }
    }
    // Ein paar Signalmasten
    for (let k = 0; k < 6; k++) {
      b.cyl(-46 + k * 9.6 + 4.8, 0, -160, 0.09, 0.12, 5.5, 6, 0x3a4048);
    }
    const mesh = new THREE.Mesh(
      b.build(),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.6,
        metalness: 0.35,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -6,
      }),
    );
    mesh.name = 'CityRails';
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private buildTrainRails(): void {
    const b = new GeoBuilder();
    const RAIL = 0x8a9097;
    const TIE = 0x5f5c57;
    const BED = 0x6b6660;
    for (const track of TRAIN_TRACKS) {
      // Schotterbett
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
        b.add(new THREE.BoxGeometry(3.2, 0.12, len + 0.2), BED, cx, 0.02, cz, 0, ang, 0);
      }
      // Schienen (links/rechts) und Schwellen
      for (let i = 0; i < track.length; i++) {
        const p = track[i]!;
        const next = track[(i + 1) % track.length]!;
        const dx = next[0] - p[0];
        const dz = next[1] - p[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.1) continue;
        const ang = Math.atan2(dx, dz);
        const nx = -dz / len;
        const nz = dx / len;
        for (let s = 0; s < len; s += 2.2) {
          const px = p[0] + (dx / len) * s;
          const pz = p[1] + (dz / len) * s;
          b.add(new THREE.BoxGeometry(3.0, 0.12, 0.35), TIE, px, 0.1, pz, 0, ang, 0);
        }
        // Schienen als durchgehende Boxen pro Segment
        for (const sign of [-1, 1]) {
          const ox = nx * 0.75 * sign;
          const oz = nz * 0.75 * sign;
          const cx = (p[0] + next[0]) / 2 + ox;
          const cz = (p[1] + next[1]) / 2 + oz;
          b.add(new THREE.BoxGeometry(0.14, 0.14, len + 0.2), RAIL, cx, 0.18, cz, 0, ang, 0);
        }
      }
    }
    const mesh = new THREE.Mesh(
      b.build(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.35 }),
    );
    mesh.name = 'TrainRails';
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private buildTunnels(): void {
    // Tunnel an den Streckenenden: Züge verschwinden darin.
    const tracks = [
      { z: -320 },
      { z: -200 },
    ];
    const tunnelMat = new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.95, metalness: 0.05 });
    for (const tr of tracks) {
      for (const x of [-600, 600]) {
        const g = new THREE.BoxGeometry(14, 8, 18);
        const m = new THREE.Mesh(g, tunnelMat);
        m.position.set(x, 4, tr.z);
        m.name = 'Tunnel';
        m.receiveShadow = true;
        this.group.add(m);
        // Portal (heller Ring)
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(6, 0.6, 8, 24),
          new THREE.MeshStandardMaterial({ color: 0x5a6068, roughness: 0.6, metalness: 0.4 }),
        );
        ring.position.set(x, 4, tr.z);
        ring.rotation.y = Math.PI / 2;
        this.group.add(ring);
      }
    }
  }

  private buildAirport(): void {
    const AP = { x0: 260, x1: 560, z0: 180, z1: 460 };
    const concrete = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.9, metalness: 0.05 });
    const terminalMat = new THREE.MeshStandardMaterial({ color: 0xc9d0d8, roughness: 0.6, metalness: 0.2 });
    const hangarMat = new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.7, metalness: 0.3 });
    const markMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });

    // Start-/Landebahn
    const runway = new THREE.Mesh(
      new THREE.BoxGeometry(AP.x1 - AP.x0 - 80, 0.3, AP.z1 - AP.z0 - 120),
      concrete,
    );
    runway.position.set((AP.x0 + AP.x1) / 2, 0.15, (AP.z0 + AP.z1) / 2);
    runway.name = 'Runway';
    runway.receiveShadow = true;
    this.group.add(runway);

    // Mittellinie
    const centerLine = new THREE.Mesh(new THREE.BoxGeometry(2, 0.05, AP.z1 - AP.z0 - 140), markMat);
    centerLine.position.set((AP.x0 + AP.x1) / 2, 0.32, (AP.z0 + AP.z1) / 2);
    this.group.add(centerLine);

    // Terminal
    const terminal = new THREE.Mesh(new THREE.BoxGeometry(60, 14, 120), terminalMat);
    terminal.position.set(AP.x0 + 30, 7, AP.z0 + 160);
    terminal.name = 'Terminal';
    terminal.castShadow = true;
    terminal.receiveShadow = true;
    this.group.add(terminal);

    // Hangars
    for (let i = 0; i < 3; i++) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(60, 12, 80), hangarMat);
      h.position.set(AP.x1 - 50, 6, AP.z0 + 80 + i * 90);
      h.name = 'Hangar';
      h.castShadow = true;
      h.receiveShadow = true;
      this.group.add(h);
    }

    // Rollweg zum Terminal
    const taxi = new THREE.Mesh(new THREE.BoxGeometry(20, 0.25, AP.z1 - AP.z0 - 140), concrete);
    taxi.position.set(AP.x0 + 140, 0.12, (AP.z0 + AP.z1) / 2);
    taxi.name = 'Taxiway';
    taxi.receiveShadow = true;
    this.group.add(taxi);

    // Kontrollturm
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(6, 8, 32, 12), terminalMat);
    tower.position.set(AP.x0 + 100, 16, AP.z0 + 40);
    tower.name = 'ControlTower';
    tower.castShadow = true;
    tower.receiveShadow = true;
    this.group.add(tower);
    const cab = new THREE.Mesh(new THREE.CylinderGeometry(10, 6, 8, 12), terminalMat);
    cab.position.set(AP.x0 + 100, 36, AP.z0 + 40);
    cab.name = 'ControlCab';
    cab.castShadow = true;
    this.group.add(cab);

    // Helikopter-Landeplätze
    for (let i = 0; i < 4; i++) {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(12, 12, 0.3, 24), concrete);
      pad.position.set(AP.x0 + 95 + i * 40, 0.15, AP.z1 - 65);
      pad.name = 'HeliPad';
      pad.receiveShadow = true;
      this.group.add(pad);
      const hMark = new THREE.Mesh(new THREE.BoxGeometry(14, 0.05, 2), markMat);
      hMark.position.set(AP.x0 + 95 + i * 40, 0.32, AP.z1 - 65);
      hMark.rotation.y = Math.PI / 4;
      this.group.add(hMark);
    }
  }

  // ------------------------------------------------------------ Brunnen

  private buildMarkers(): void {
    const b = this.opaque;
    const glow = this.glow;
    const spots: Array<[number, number, number]> = [
      [21, 27, 3.0], // Lindenhof
      [78, 146, 3.4], // Bellevue
      [2, 84, 2.4], // Paradeplatz
    ];
    for (const [x, z, r] of spots) {
      b.cyl(x, 0.03, z, r, r + 0.25, 0.85, 18, 0xa9a69c);
      b.add(new THREE.CircleGeometry(r - 0.35, 18), 0x58b6d6, x, 0.9, z, -Math.PI / 2, 0, 0);
      glow.cyl(x, 0.88, z, r + 0.02, r + 0.02, 0.06, 18, 0x36e6ff);
    }
  }

  // ------------------------------------------------------------ Laternen

  private buildLights(): void {
    const geo = new GeoBuilder();
    geo.cyl(0, 0, 0, 0.09, 0.14, 7.2, 6, 0xffffff);
    geo.box(0, 1.0, 6.95, 7.06, -0.06, 0.06, 0xffffff);
    geo.box(0.7, 1.25, 6.82, 6.96, -0.16, 0.16, 0xffffff);

    const MAX_LIGHTS = 320;
    const mesh = new THREE.InstancedMesh(
      geo.build(),
      new THREE.MeshStandardMaterial({ color: 0x2f363d, roughness: 0.5, metalness: 0.4, emissive: 0x9fd8ff, emissiveIntensity: 0.25 }),
      MAX_LIGHTS,
    );
    mesh.name = 'StreetLights';
    mesh.castShadow = false;
    mesh.receiveShadow = false;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3(1, 1, 1);
    const up = new THREE.Vector3(0, 1, 0);
    let count = 0;

    for (const road of ROADS) {
      if (road.bridge) continue;
      const spacing = 34;
      let side = 1;
      let carry = spacing / 2;
      const off = road.width / 2 + 0.9;
      for (let i = 0; i < road.points.length - 1 && count < MAX_LIGHTS; i++) {
        const a = road.points[i]!;
        const c = road.points[i + 1]!;
        const segLen = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (segLen < 1e-3) continue;
        const dx = (c[0] - a[0]) / segLen;
        const dz = (c[1] - a[1]) / segLen;
        const nx = -dz;
        const nz = dx;
        let t = carry;
        while (t < segLen && count < MAX_LIGHTS) {
          const px = a[0] + dx * t + nx * off * side;
          const pz = a[1] + dz * t + nz * off * side;
          // Lampe zeigt zur Strasse (lokale +X-Achse → -n*side)
          const wx = -nx * side;
          const wz = -nz * side;
          const ry = Math.atan2(-wz, wx);
          if (!isWater(px, pz)) {
            p.set(px, 0, pz);
            q.setFromAxisAngle(up, ry);
            m.compose(p, q, s);
            mesh.setMatrixAt(count, m);
            count++;
          }
          side = -side;
          t += spacing;
        }
        carry = Math.max(0, t - segLen);
      }
    }

    this.lightTotal = count;
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    this.lights = mesh;
    this.group.add(mesh);
  }
}
