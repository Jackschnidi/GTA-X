// Verkehr der Stadt: Bodenautos auf den Strassen, fliegende Autos, Helikopter
// und Flugzeuge auf festen Schleifen. Alles InstancedMesh (wenige Draw Calls),
// rein dekorativ (keine Physik), mit einfacher Trefferprüfung für Schüsse.

import * as THREE from 'three/webgpu';
import {
  AIR_LOOPS,
  GROUND_LOOPS,
  HELI_LOOPS,
  PARKED_MOTOS,
  PLANE_LOOPS,
  TRAFFIC_LIGHTS,
  trafficLightGreen,
  type AirLoopDef,
  type HeliLoopDef,
  type LoopDef,
  type Vec2,
} from '../world/cityLayout';
import { mulberry32 } from '../world/noise';
import { buildCessnaGeometry, buildJetGeometry, buildMotorcycleGeometry } from '../vehicle/ExtraModels';

export type TrafficKind = 'car' | 'aircar' | 'heli' | 'plane' | 'cessna' | 'jet' | 'moto';

export interface TrafficHit {
  x: number;
  y: number;
  z: number;
  kind: TrafficKind;
}

export interface NearbyVehicle {
  kind: TrafficKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  index: number;
}

interface ParkedVehicle {
  kind: 'heli' | 'plane' | 'cessna' | 'jet';
  x: number;
  y: number;
  z: number;
  yaw: number;
  stunUntil: number;
  mesh: THREE.Mesh;
}

const STUN_MS = 12000;
const CARS_PER_LOOP = 5;
const AIR_CARS_PER_LOOP = 5;
const CAR_LANE = 2.7;
const AIR_LANE = 3.2;

interface PathSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
}

/** Geschlossene Polylinie, Abtastung nach Bogenlänge. */
class ClosedPath {
  readonly points: Vec2[];
  private readonly segLen: number[] = [];
  private readonly cum: number[] = [];
  readonly total: number;

  constructor(points: Vec2[]) {
    this.points = points;
    const n = points.length;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const a = points[i]!;
      const b = points[(i + 1) % n]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      this.segLen.push(len);
      this.cum.push(sum);
      sum += len;
    }
    this.total = Math.max(sum, 0.001);
  }

  sample(s: number, out: PathSample): PathSample {
    let d = s % this.total;
    if (d < 0) d += this.total;
    let i = 0;
    const n = this.segLen.length;
    while (i < n - 1 && d > this.cum[i + 1]!) i++;
    const a = this.points[i]!;
    const b = this.points[(i + 1) % this.points.length]!;
    const len = this.segLen[i] || 1;
    const t = (d - this.cum[i]!) / len;
    out.x = a[0] + (b[0] - a[0]) * t;
    out.z = a[1] + (b[1] - a[1]) * t;
    out.tx = (b[0] - a[0]) / len;
    out.tz = (b[1] - a[1]) / len;
    return out;
  }
}

// ------------------------------------------------------------ Geometrie-Bauer

/** Sammelt Quads mit Flat-Normalen und Vertex-Farben zu einer Geometrie. */
class GeoBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];

  private quad(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    nx: number, ny: number, nz: number,
    r: number, g: number, b: number,
  ): void {
    const P = this.pos;
    const N = this.nor;
    const C = this.col;
    P.push(ax, ay, az, bx, by, bz, cx, cy, cz, ax, ay, az, cx, cy, cz, dx, dy, dz);
    for (let i = 0; i < 6; i++) {
      N.push(nx, ny, nz);
      C.push(r, g, b);
    }
  }

  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: number): void {
    const c = new THREE.Color(color);
    const r = c.r;
    const g = c.g;
    const b = c.b;
    const x0 = cx - sx / 2;
    const x1 = cx + sx / 2;
    const y0 = cy - sy / 2;
    const y1 = cy + sy / 2;
    const z0 = cz - sz / 2;
    const z1 = cz + sz / 2;
    // +X
    this.quad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, 1, 0, 0, r, g, b);
    // -X
    this.quad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, -1, 0, 0, r, g, b);
    // +Y
    this.quad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, 0, 1, 0, r, g, b);
    // -Y
    this.quad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, 0, -1, 0, r, g, b);
    // +Z
    this.quad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, 0, 0, 1, r, g, b);
    // -Z
    this.quad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, 0, 0, -1, r, g, b);
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.computeBoundingSphere();
    return geo;
  }
}

function buildCarGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const BODY = 0xffffff;
  const DARK = 0x1a1f26;
  const GLASS = 0x24303f;
  // Karosserie (Ursprung am Boden, +Z = vorn)
  g.box(0, 0.55, 0, 1.86, 0.5, 4.3, BODY);
  g.box(0, 0.24, 0, 1.9, 0.22, 4.38, DARK);
  g.box(0, 0.72, 1.25, 1.5, 0.12, 1.5, BODY);
  // Kanzel / Dach
  g.box(0, 1.0, -0.25, 1.55, 0.46, 2.0, GLASS);
  g.box(0, 1.26, -0.3, 1.38, 0.08, 1.8, BODY);
  // Räder
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) g.box(sx * 0.9, 0.32, sz * 1.4, 0.26, 0.64, 0.66, DARK);
  }
  // Lichter
  for (const sx of [-0.58, 0.58]) {
    g.box(sx, 0.66, 2.16, 0.42, 0.1, 0.06, 0xfff6d8);
    g.box(sx, 0.7, -2.16, 0.5, 0.08, 0.06, 0xff4040);
  }
  return g.build();
}

function buildAirCarGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const BODY = 0xffffff;
  const DARK = 0x1c232c;
  const GLASS = 0x203042;
  // Fliegendes Auto (Ursprung in der Mitte, +Z = vorn)
  g.box(0, 0.05, 0, 1.9, 0.46, 4.2, BODY);
  g.box(0, 0.0, 1.95, 1.5, 0.3, 0.6, BODY);
  g.box(0, -0.02, -1.95, 1.6, 0.34, 0.5, BODY);
  g.box(0, 0.44, -0.1, 1.4, 0.44, 2.0, GLASS);
  g.box(0, 0.68, -0.15, 0.5, 0.05, 1.7, BODY);
  for (const sx of [-1, 1]) {
    g.box(sx * 0.98, -0.1, -1.3, 0.4, 0.4, 1.3, DARK);
    g.box(sx * 0.5, 0.02, -2.17, 0.5, 0.36, 0.3, DARK);
  }
  g.box(0, 0.03, 2.2, 1.3, 0.09, 0.06, 0xfff2c0);
  g.box(0, 0.25, -2.28, 1.3, 0.08, 0.06, 0xff4a4a);
  return g.build();
}

function buildAirCarGlowGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const GLOW = 0xffffff;
  g.box(0, -0.22, -0.2, 1.15, 0.05, 2.6, GLOW);
  for (const sx of [-1, 1]) g.box(sx * 0.98, -0.33, -1.3, 0.3, 0.05, 1.0, GLOW);
  return g.build();
}

export function buildHeliBodyGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const BODY = 0xffffff;
  const DARK = 0x1a2028;
  const GLASS = 0x223446;
  const ACCENT = 0x18c2b4;
  g.box(0, 0, 0.4, 2.2, 1.9, 3.6, BODY);
  g.box(0, 0.2, 2.15, 1.9, 0.95, 0.5, GLASS);
  for (const sx of [-1, 1]) g.box(sx * 1.07, 0.32, 0.4, 0.08, 0.7, 1.8, GLASS);
  g.box(0, 0.99, 0.2, 1.6, 0.14, 2.2, DARK);
  g.box(0, 1.16, 0, 0.28, 0.3, 0.28, DARK);
  g.box(0, 0.25, -4.4, 0.55, 0.55, 5.6, BODY);
  g.box(0, 1.0, -6.9, 0.16, 1.5, 1.1, ACCENT);
  g.box(0, 0.35, -6.2, 2.0, 0.12, 0.7, DARK);
  for (const sx of [-1, 1]) {
    g.box(sx * 0.95, -1.25, 0.2, 0.12, 0.12, 3.4, DARK);
    g.box(sx * 0.8, -0.95, 0.9, 0.08, 0.5, 0.08, DARK);
    g.box(sx * 0.8, -0.95, -0.6, 0.08, 0.5, 0.08, DARK);
  }
  return g.build();
}

export function buildRotorGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  g.box(0, 0, 0, 0.34, 0.12, 0.34, 0xffffff);
  g.box(0, 0, 0, 11, 0.06, 0.32, 0xffffff);
  g.box(0, 0, 0, 0.32, 0.06, 11, 0xffffff);
  return g.build();
}

export function buildPlaneGeometry(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const BODY = 0xffffff;
  const DARK = 0x5c6b7a;
  const GLASS = 0x1e2c3c;
  const ACCENT = 0x18c2b4;
  // Verkehrsflugzeug, Ursprung in der Mitte, +Z = vorn, Länge ca. 34 m
  g.box(0, 0, 0, 3.6, 3.4, 28, BODY);
  g.box(0, -0.35, 15.5, 2.8, 2.4, 4.0, BODY);
  g.box(0, 1.05, 15.6, 2.2, 0.6, 1.6, GLASS);
  g.box(0, 0.3, -16.5, 2.2, 2.0, 6.0, BODY);
  g.box(0, -0.9, 0.5, 36, 0.55, 5.2, BODY);
  g.box(0, 0.6, -16.8, 12, 0.45, 2.8, BODY);
  g.box(0, 4.2, -16.6, 0.5, 6.4, 3.4, ACCENT);
  for (const sx of [-1, 1]) {
    g.box(sx * 5.8, -1.9, 1.0, 2.3, 2.1, 4.6, DARK);
    g.box(sx * 18.05, 0.1, 0.5, 0.25, 1.6, 2.4, ACCENT);
    g.box(sx * 1.82, 0.7, 2.5, 0.05, 0.4, 17, GLASS);
  }
  // Fahrwerk (Haupt- und Bugrad).
  for (const sx of [-1, 1]) g.box(sx * 5.0, -2.4, -2.0, 1.6, 1.0, 1.6, DARK);
  g.box(0, -2.4, 9.5, 1.2, 0.8, 1.2, DARK);
  return g.build();
}

// ------------------------------------------------------------ Daten

interface GroundCar {
  loop: number;
  s: number;
  lane: number;
  x: number;
  z: number;
  yaw: number;
  stunUntil: number;
}

interface AirCar {
  loop: number;
  s: number;
  speed: number;
  lane: number;
  alt: number;
  phase: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  stunUntil: number;
}

interface Heli {
  loop: HeliLoopDef;
  a: number;
  speed: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  stunUntil: number;
}

interface Plane {
  loop: HeliLoopDef;
  a: number;
  speed: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  roll: number;
  stunUntil: number;
}

interface HitTarget {
  kind: TrafficHit['kind'];
  radius: number;
  pos: () => [number, number, number];
  holder: { stunUntil: number };
}

function ellipseSample(loop: HeliLoopDef, a: number, out: PathSample): PathSample {
  out.x = loop.cx + Math.cos(a) * loop.rx;
  out.z = loop.cz + Math.sin(a) * loop.rz;
  const tx = -Math.sin(a) * loop.rx;
  const tz = Math.cos(a) * loop.rz;
  const l = Math.hypot(tx, tz) || 1;
  out.tx = tx / l;
  out.tz = tz / l;
  return out;
}

export class TrafficSystem {
  readonly group = new THREE.Group();

  private readonly rng = mulberry32(90210);
  private readonly groundPaths: ClosedPath[];
  private readonly airPaths: ClosedPath[];
  private readonly groundSpeeds: number[] = [];
  private readonly cars: GroundCar[] = [];
  private readonly airCars: AirCar[] = [];
  private readonly helis: Heli[] = [];
  private readonly planes: Plane[] = [];
  private readonly parked: ParkedVehicle[] = [];

  private readonly carMesh: THREE.InstancedMesh;
  private readonly airCarMesh: THREE.InstancedMesh;
  private readonly airGlowMesh: THREE.InstancedMesh;
  private readonly heliMesh: THREE.InstancedMesh;
  private readonly rotorMesh: THREE.InstancedMesh;
  private readonly planeMesh: THREE.InstancedMesh;
  private readonly motoMesh: THREE.InstancedMesh;
  private readonly motos: GroundCar[] = [];
  private readonly landingPlane: THREE.Mesh;
  private landingS = 0;
  private readonly landingRoute: Array<[number, number, number]> = [
    [-560, 470, 86], [-100, 470, 52], [250, 470, 28], [470, 470, 13],
    [610, 470, 6.5], [665, 470, 3.0], [1150, 470, 3.0], [1280, 470, 4.0],
    [1430, 470, 24], [1620, 680, 76], [1520, 1080, 116], [900, 1360, 128],
    [200, 1360, 130], [-380, 1160, 122], [-680, 820, 104], [-680, 560, 92],
  ];
  private readonly landingCum: number[] = [];
  private landingTotal = 1;

  private readonly targets: HitTarget[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly s: PathSample = { x: 0, z: 0, tx: 0, tz: 1 };

  constructor() {
    this.group.name = 'Traffic';
    this.groundPaths = GROUND_LOOPS.map((l: LoopDef) => new ClosedPath(l));
    this.airPaths = AIR_LOOPS.map((l: AirLoopDef) => new ClosedPath(l.points));

    const carMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.42, metalness: 0.35 });
    const airMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.35, metalness: 0.45 });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0x5fe6ff });
    const heliMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.45, metalness: 0.3 });
    const rotorMat = new THREE.MeshBasicMaterial({ color: 0x8b98a6 });
    const planeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.4, metalness: 0.3 });

    // --- Bodenautos
    const carTotal = this.groundPaths.length * CARS_PER_LOOP;
    this.carMesh = new THREE.InstancedMesh(buildCarGeometry(), carMat, Math.max(carTotal, 1));
    const carColors = [0x2fe0d0, 0xff5a7a, 0xffd23f, 0x5fa8ff, 0xf2f5f7, 0x9a6bff, 0xff8a3d, 0x3ddc84, 0xcfd8e0, 0x40e0ff, 0xff3fd0, 0x7d8fa0];
    const col = new THREE.Color();
    let ci = 0;
    for (let li = 0; li < this.groundPaths.length; li++) {
      const path = this.groundPaths[li]!;
      const speed = 8.5 + ((li * 37) % 45) / 10; // 8.5 .. 12.9 m/s
      this.groundSpeeds.push(speed);
      for (let k = 0; k < CARS_PER_LOOP; k++) {
        const car: GroundCar = {
          loop: li,
          s: ((k + this.rng() * 0.25) / CARS_PER_LOOP) * path.total,
          lane: CAR_LANE,
          x: 0,
          z: 0,
          yaw: 0,
          stunUntil: 0,
        };
        this.cars.push(car);
        this.targets.push({ kind: 'car', radius: 2.3, pos: () => [car.x, 0.8, car.z], holder: car });
        this.carMesh.setColorAt(ci, col.setHex(carColors[Math.floor(this.rng() * carColors.length)] ?? 0x2fe0d0));
        ci++;
      }
    }

    // --- Flugautos
    const airTotal = this.airPaths.length * AIR_CARS_PER_LOOP;
    this.airCarMesh = new THREE.InstancedMesh(buildAirCarGeometry(), airMat, Math.max(airTotal, 1));
    this.airGlowMesh = new THREE.InstancedMesh(buildAirCarGlowGeometry(), glowMat, Math.max(airTotal, 1));
    const airColors = [0x2fe0d0, 0xf2f5f7, 0xffd23f, 0x5fa8ff, 0xff5a7a, 0x40e0ff, 0xd9e2ea, 0x9a6bff];
    ci = 0;
    for (let li = 0; li < this.airPaths.length; li++) {
      const path = this.airPaths[li]!;
      const loop = AIR_LOOPS[li]!;
      for (let k = 0; k < AIR_CARS_PER_LOOP; k++) {
        const car: AirCar = {
          loop: li,
          s: ((k + this.rng() * 0.3) / AIR_CARS_PER_LOOP) * path.total,
          speed: 22 + ((li * 5 + k * 3) % 12) + this.rng() * 1.5,
          lane: AIR_LANE,
          alt: loop.alt,
          phase: this.rng() * Math.PI * 2,
          x: 0,
          y: loop.alt,
          z: 0,
          yaw: 0,
          stunUntil: 0,
        };
        this.airCars.push(car);
        this.targets.push({ kind: 'aircar', radius: 2.3, pos: () => [car.x, car.y, car.z], holder: car });
        this.airCarMesh.setColorAt(ci, col.setHex(airColors[Math.floor(this.rng() * airColors.length)] ?? 0x2fe0d0));
        ci++;
      }
    }

    // --- Helikopter
    const heliTotal = HELI_LOOPS.length;
    this.heliMesh = new THREE.InstancedMesh(buildHeliBodyGeometry(), heliMat, Math.max(heliTotal, 1));
    this.rotorMesh = new THREE.InstancedMesh(buildRotorGeometry(), rotorMat, Math.max(heliTotal, 1));
    const heliColors = [0xf2f5f7, 0xffd23f, 0xff5a4a, 0x5fa8ff];
    for (let i = 0; i < heliTotal; i++) {
      const loop = HELI_LOOPS[i]!;
      const heli: Heli = {
        loop,
        a: (i / heliTotal) * Math.PI * 2 + 0.4,
        speed: 15 + i * 1.5,
        x: loop.cx,
        y: loop.alt,
        z: loop.cz,
        yaw: 0,
        stunUntil: 0,
      };
      this.helis.push(heli);
      this.targets.push({ kind: 'heli', radius: 4.5, pos: () => [heli.x, heli.y + 0.4, heli.z], holder: heli });
      this.heliMesh.setColorAt(i, col.setHex(heliColors[i % heliColors.length] ?? 0xf2f5f7));
    }

    // --- Flugzeuge
    const planeTotal = PLANE_LOOPS.length;
    this.planeMesh = new THREE.InstancedMesh(buildPlaneGeometry(), planeMat, Math.max(planeTotal, 1));
    for (let i = 0; i < planeTotal; i++) {
      const loop = PLANE_LOOPS[i]!;
      const plane: Plane = {
        loop,
        a: i * Math.PI + 0.7,
        speed: 56 + i * 8,
        x: loop.cx,
        y: loop.alt,
        z: loop.cz,
        yaw: 0,
        roll: 0,
        stunUntil: 0,
      };
      this.planes.push(plane);
      this.targets.push({ kind: 'plane', radius: 9, pos: () => [plane.x, plane.y, plane.z], holder: plane });
      this.planeMesh.setColorAt(i, col.setHex(i === 0 ? 0xffffff : 0xeef2f6));
    }

    // --- Geparkte Helikopter, Flugzeuge, Cessna und Privatjet am Flughafen (zum Einsteigen).
    const parkDefs: Array<{ kind: 'heli' | 'plane' | 'cessna' | 'jet'; x: number; y: number; z: number; yaw: number }> = [
      { kind: 'heli', x: 600, y: 1.4, z: 694, yaw: 0 },
      { kind: 'heli', x: 640, y: 1.4, z: 694, yaw: 0 },
      { kind: 'plane', x: 800, y: 2.3, z: 400, yaw: Math.PI / 2 },
      { kind: 'cessna', x: 925, y: 1.95, z: 396, yaw: Math.PI / 2 },
      { kind: 'jet', x: 1025, y: 2.4, z: 396, yaw: Math.PI / 2 },
      // Steuerbare Militärfahrzeuge auf der Militärbasis (Helikopter und Kampfjet).
      { kind: 'heli', x: -430, y: 1.4, z: -420, yaw: 0 },
      { kind: 'jet', x: -560, y: 2.4, z: -400, yaw: Math.PI / 2 },
    ];
    for (const d of parkDefs) {
      const geo =
        d.kind === 'heli' ? buildHeliBodyGeometry()
          : d.kind === 'plane' ? buildPlaneGeometry()
            : d.kind === 'cessna' ? buildCessnaGeometry()
              : buildJetGeometry();
      const mesh = new THREE.Mesh(geo, d.kind === 'heli' ? heliMat : planeMat);
      mesh.position.set(d.x, d.y, d.z);
      mesh.rotation.y = d.yaw;
      mesh.castShadow = true;
      mesh.name = d.kind === 'heli' ? 'ParkedHeli' : d.kind === 'plane' ? 'ParkedPlane' : d.kind === 'cessna' ? 'ParkedCessna' : 'ParkedJet';
      this.group.add(mesh);
      const holder: ParkedVehicle = { ...d, stunUntil: 0, mesh };
      this.parked.push(holder);
      const radius = d.kind === 'heli' ? 4.5 : d.kind === 'cessna' ? 6.5 : d.kind === 'jet' ? 11 : 9;
      this.targets.push({ kind: d.kind, radius, pos: () => [holder.x, holder.y + 0.4, holder.z], holder });
    }

    // --- Motorräder: ein paar fahren auf den Runden, drei stehen in der Stadt.
    const motoSpeedLoops = [0, 2, 3, 4, 5, 7];
    const motoCap = PARKED_MOTOS.length + motoSpeedLoops.length * 2;
    this.motoMesh = new THREE.InstancedMesh(buildMotorcycleGeometry(), planeMat, motoCap);
    this.motoMesh.name = 'TrafficMotos';
    this.motoMesh.frustumCulled = false;
    this.motoMesh.castShadow = true;
    const motoColors = [0xff3fd0, 0x2fe0ff, 0xffd23f, 0xffffff, 0x7cff6b, 0xff5a4a];
    let mi = 0;
    for (const li of motoSpeedLoops) {
      const path = this.groundPaths[li]!;
      for (let k = 0; k < 2; k++) {
        const m: GroundCar = {
          loop: li,
          s: ((k + this.rng() * 0.3) / 2) * path.total,
          lane: 3.1,
          x: 0,
          z: 0,
          yaw: 0,
          stunUntil: 0,
        };
        this.motos.push(m);
        this.targets.push({ kind: 'moto', radius: 1.6, pos: () => [m.x, 0.8, m.z], holder: m });
        this.motoMesh.setColorAt(mi++, col.setHex(motoColors[Math.floor(this.rng() * motoColors.length)] ?? 0xff3fd0));
      }
    }
    for (const pm of PARKED_MOTOS) {
      const m: GroundCar = { loop: -1, s: 0, lane: 0, x: pm.x, z: pm.z, yaw: pm.yaw, stunUntil: 0 };
      this.motos.push(m);
      this.targets.push({ kind: 'moto', radius: 1.6, pos: () => [m.x, 0.8, m.z], holder: m });
      this.motoMesh.setColorAt(mi++, col.setHex(motoColors[Math.floor(this.rng() * motoColors.length)] ?? 0xff3fd0));
    }
    this.motoMesh.count = this.motos.length;
    if (this.motoMesh.instanceColor) this.motoMesh.instanceColor.needsUpdate = true;
    this.group.add(this.motoMesh);

    // --- Ein Verkehrsflugzeug im Landeanflug: setzt auf der Startbahn auf, rollt aus und startet wieder.
    const landingMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fb, vertexColors: true, roughness: 0.4, metalness: 0.3 });
    this.landingPlane = new THREE.Mesh(buildPlaneGeometry(), landingMat);
    this.landingPlane.name = 'LandingAirliner';
    this.landingPlane.castShadow = true;
    this.landingPlane.rotation.order = 'YXZ';
    this.group.add(this.landingPlane);
    {
      let sum = 0;
      const n = this.landingRoute.length;
      for (let i = 0; i < n; i++) {
        const a = this.landingRoute[i]!;
        const b = this.landingRoute[(i + 1) % n]!;
        this.landingCum.push(sum);
        sum += Math.hypot(b[0] - a[0], b[1] - a[1]);
      }
      this.landingTotal = Math.max(1, sum);
    }

    const meshes: Array<[THREE.InstancedMesh, string]> = [
      [this.carMesh, 'TrafficCars'],
      [this.airCarMesh, 'TrafficAirCars'],
      [this.airGlowMesh, 'TrafficAirGlow'],
      [this.heliMesh, 'TrafficHelis'],
      [this.rotorMesh, 'TrafficRotors'],
      [this.planeMesh, 'TrafficPlanes'],
    ];
    for (const [mesh, name] of meshes) {
      mesh.name = name;
      mesh.frustumCulled = false;
      mesh.castShadow = mesh !== this.airGlowMesh && mesh !== this.rotorMesh;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.group.add(mesh);
    }

    // Anfangspositionen setzen (ohne Zeitfortschritt).
    this.update(0, 0);
  }

  get counts(): { cars: number; airCars: number; helis: number; planes: number; motos: number } {
    return { cars: this.cars.length, airCars: this.airCars.length, helis: this.helis.length, planes: this.planes.length + 1, motos: this.motos.length };
  }

  /** Nächstes beliebiges Fahrzeug (Auto, Flugauto, Heli, Flugzeug) in Reichweite. */
  nearestAny(px: number, py: number, pz: number, maxDist: number): NearbyVehicle | null {
    const now = performance.now();
    let best: NearbyVehicle | null = null;
    let bestD = maxDist;
    const consider = (kind: TrafficKind, index: number, x: number, y: number, z: number, yaw: number, stunUntil: number): void => {
      if (stunUntil > 0 && now < stunUntil) return;
      const d = Math.hypot(x - px, y - py, z - pz);
      if (d < bestD) {
        bestD = d;
        best = { kind, index, x, y, z, yaw };
      }
    };
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i]!;
      consider('car', i, c.x, 0.8, c.z, c.yaw, c.stunUntil);
    }
    for (let i = 0; i < this.airCars.length; i++) {
      const c = this.airCars[i]!;
      consider('aircar', i, c.x, c.y, c.z, c.yaw, c.stunUntil);
    }
    for (let i = 0; i < this.helis.length; i++) {
      const h = this.helis[i]!;
      consider('heli', i, h.x, h.y, h.z, h.yaw, h.stunUntil);
    }
    for (let i = 0; i < this.planes.length; i++) {
      const p = this.planes[i]!;
      consider('plane', i, p.x, p.y, p.z, p.yaw, p.stunUntil);
    }
    for (let i = 0; i < this.parked.length; i++) {
      const p = this.parked[i]!;
      consider(p.kind, i + 1000, p.x, p.y, p.z, p.yaw, p.stunUntil);
    }
    for (let i = 0; i < this.motos.length; i++) {
      const m = this.motos[i]!;
      consider('moto', i, m.x, 0.8, m.z, m.yaw, m.stunUntil);
    }
    return best;
  }

  /** Blendet ein Fahrzeug kurz aus, nachdem der Spieler eingestiegen ist. */
  stunVehicle(kind: TrafficKind, index: number, ms = STUN_MS): void {
    const until = performance.now() + ms;
    if (index >= 1000) {
      const p = this.parked[index - 1000];
      if (p) p.stunUntil = until;
      return;
    }
    if (kind === 'car') {
      const c = this.cars[index];
      if (c) c.stunUntil = until;
    } else if (kind === 'aircar') {
      const c = this.airCars[index];
      if (c) c.stunUntil = until;
    } else if (kind === 'heli') {
      const h = this.helis[index];
      if (h) h.stunUntil = until;
    } else if (kind === 'plane') {
      const p = this.planes[index];
      if (p) p.stunUntil = until;
    } else if (kind === 'moto') {
      const m = this.motos[index];
      if (m) m.stunUntil = until;
    }
  }

  /** Nächstes Bodenauto in Reichweite (für Einsteigen). */
  nearestGroundCar(px: number, pz: number, maxDist: number): { x: number; z: number; yaw: number; index: number } | null {
    let best: { x: number; z: number; yaw: number; index: number } | null = null;
    let bestD = maxDist;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i]!;
      if (c.stunUntil > 0 && performance.now() < c.stunUntil) continue;
      const d = Math.hypot(c.x - px, c.z - pz);
      if (d < bestD) {
        bestD = d;
        best = { x: c.x, z: c.z, yaw: c.yaw, index: i };
      }
    }
    return best;
  }

  /** Stunnt ein Bodenauto (verschwindet kurz, damit nicht doppelt eingestiegen wird). */
  stunGroundCar(index: number, ms = 8000): void {
    const c = this.cars[index];
    if (c) c.stunUntil = performance.now() + ms;
  }

  /** Prüft, ob ein Bodenauto den Spieler anfährt; gibt Schaden zurück. */
  runOverDamage(px: number, pz: number): number {
    let dmg = 0;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i]!;
      const now = performance.now();
      if (c.stunUntil > 0 && now < c.stunUntil) continue;
      const d = Math.hypot(c.x - px, c.z - pz);
      if (d < 2.0) {
        const speed = this.groundSpeeds[c.loop] ?? 10;
        if (speed > 3) dmg += Math.round(speed * 2);
      }
    }
    return dmg;
  }

  private setMatrix(mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, yaw: number, pitch: number, roll: number, visible: boolean): void {
    this.dummy.position.set(x, y, z);
    this.dummy.rotation.set(pitch, yaw, roll, 'YXZ');
    this.dummy.scale.setScalar(visible ? 1 : 0);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(i, this.dummy.matrix);
  }

  update(dt: number, timeMs: number): void {
    const now = performance.now();

    // --- Bodenautos
    let idx = 0;
    for (let li = 0; li < this.groundPaths.length; li++) {
      const path = this.groundPaths[li]!;
      const speed = this.groundSpeeds[li]!;
      for (let k = 0; k < CARS_PER_LOOP; k++) {
        const car = this.cars[idx]!;
        const stunned = car.stunUntil > 0 && now < car.stunUntil;
        if (car.stunUntil > 0 && !stunned) car.stunUntil = 0;
        if (!stunned) {
          // Ampel-Prüfung: bei Rot anhalten.
          let stop = false;
          for (const tl of TRAFFIC_LIGHTS) {
            if (Math.hypot(car.x - tl.x, car.z - tl.z) < 6 && !trafficLightGreen(tl.x, tl.z, timeMs)) {
              stop = true; break;
            }
          }
          if (!stop) {
            car.s += speed * dt;
            const p = path.sample(car.s, this.s);
            // Spurversatz 2.7 m nach rechts der Fahrtrichtung.
            car.x = p.x + -p.tz * car.lane;
            car.z = p.z + p.tx * car.lane;
            car.yaw = Math.atan2(p.tx, p.tz);
          }
        }
        this.setMatrix(this.carMesh, idx, car.x, 0, car.z, car.yaw, 0, 0, !stunned);
        idx++;
      }
    }
    this.carMesh.instanceMatrix.needsUpdate = true;

    // --- Flugautos
    idx = 0;
    for (let li = 0; li < this.airPaths.length; li++) {
      const path = this.airPaths[li]!;
      for (let k = 0; k < AIR_CARS_PER_LOOP; k++) {
        const car = this.airCars[idx]!;
        const stunned = car.stunUntil > 0 && now < car.stunUntil;
        if (car.stunUntil > 0 && !stunned) car.stunUntil = 0;
        if (!stunned) {
          car.s += car.speed * dt;
          const p = path.sample(car.s, this.s);
          car.x = p.x + -p.tz * car.lane;
          car.z = p.z + p.tx * car.lane;
          car.yaw = Math.atan2(p.tx, p.tz);
          car.y = car.alt + Math.sin(timeMs * 0.0007 + car.phase) * 2.6;
        }
        this.dummy.position.set(car.x, car.y, car.z);
        this.dummy.rotation.set(0, car.yaw, 0, 'YXZ');
        this.dummy.scale.setScalar(stunned ? 0 : 1);
        this.dummy.updateMatrix();
        this.airCarMesh.setMatrixAt(idx, this.dummy.matrix);
        this.airGlowMesh.setMatrixAt(idx, this.dummy.matrix);
        idx++;
      }
    }
    this.airCarMesh.instanceMatrix.needsUpdate = true;
    this.airGlowMesh.instanceMatrix.needsUpdate = true;

    // --- Helikopter
    for (let i = 0; i < this.helis.length; i++) {
      const h = this.helis[i]!;
      const stunned = h.stunUntil > 0 && now < h.stunUntil;
      if (h.stunUntil > 0 && !stunned) h.stunUntil = 0;
      if (!stunned) {
        const meanR = (h.loop.rx + h.loop.rz) / 2;
        h.a += (h.speed / meanR) * dt;
        const p = ellipseSample(h.loop, h.a, this.s);
        h.x = p.x;
        h.z = p.z;
        h.y = h.loop.alt + Math.sin(h.a * 2) * 3.5;
        h.yaw = Math.atan2(p.tx, p.tz);
      }
      this.dummy.position.set(h.x, h.y, h.z);
      // Leicht nach vorn geneigt in Flugrichtung.
      this.dummy.rotation.set(0.09, h.yaw, 0, 'YXZ');
      this.dummy.scale.setScalar(stunned ? 0 : 1);
      this.dummy.updateMatrix();
      this.heliMesh.setMatrixAt(i, this.dummy.matrix);

      // Rotor dreht schnell.
      this.dummy.position.set(h.x, h.y + 1.38, h.z);
      this.dummy.rotation.set(0, timeMs * 0.045 + i, 0, 'YXZ');
      this.dummy.updateMatrix();
      this.rotorMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.heliMesh.instanceMatrix.needsUpdate = true;
    this.rotorMesh.instanceMatrix.needsUpdate = true;

    // --- Flugzeuge
    for (let i = 0; i < this.planes.length; i++) {
      const p = this.planes[i]!;
      const stunned = p.stunUntil > 0 && now < p.stunUntil;
      if (p.stunUntil > 0 && !stunned) p.stunUntil = 0;
      if (!stunned) {
        const meanR = (p.loop.rx + p.loop.rz) / 2;
        const da = (p.speed / meanR) * dt;
        p.a += da;
        const e = ellipseSample(p.loop, p.a, this.s);
        p.x = e.x;
        p.z = e.z;
        p.y = p.loop.alt + Math.sin(p.a * 2 + i) * 7;
        const yaw = Math.atan2(e.tx, e.tz);
        // Winkel normalisieren, damit die Kurvenlage nicht springt.
        let dy = yaw - p.yaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        const rate = dt > 1e-6 ? dy / dt : 0;
        const targetRoll = Math.max(-0.55, Math.min(0.55, -rate * 0.85));
        p.roll += (targetRoll - p.roll) * (1 - Math.exp(-dt * 3));
        p.yaw = yaw;
      }
      this.setMatrix(this.planeMesh, i, p.x, p.y, p.z, p.yaw, 0, p.roll, !stunned);
    }
    this.planeMesh.instanceMatrix.needsUpdate = true;

    // --- Motorräder (fahrend und geparkt)
    for (let i = 0; i < this.motos.length; i++) {
      const m = this.motos[i]!;
      const stunned = m.stunUntil > 0 && now < m.stunUntil;
      if (m.stunUntil > 0 && !stunned) m.stunUntil = 0;
      if (!stunned && m.loop >= 0) {
        const path = this.groundPaths[m.loop]!;
        m.s += ((this.groundSpeeds[m.loop] ?? 10) + 4) * dt;
        const p = path.sample(m.s, this.s);
        m.x = p.x + -p.tz * m.lane;
        m.z = p.z + p.tx * m.lane;
        m.yaw = Math.atan2(p.tx, p.tz);
      }
      this.setMatrix(this.motoMesh, i, m.x, 0.4, m.z, m.yaw, 0, 0.06, !stunned);
    }
    this.motoMesh.instanceMatrix.needsUpdate = true;

    // --- Landeanflug: das Verkehrsflugzeug setzt auf der Startbahn auf und startet wieder.
    {
      this.landingS = (this.landingS + 40 * dt) % this.landingTotal;
      const n = this.landingRoute.length;
      let i = 0;
      while (i < n - 1 && this.landingS > this.landingCum[i + 1]!) i++;
      const a = this.landingRoute[i]!;
      const b = this.landingRoute[(i + 1) % n]!;
      const segLen = Math.max(0.001, (this.landingCum[i + 1] ?? this.landingTotal) - this.landingCum[i]!);
      const t = Math.min(1, Math.max(0, (this.landingS - this.landingCum[i]!) / segLen));
      const lx = a[0] + (b[0] - a[0]) * t;
      const lz = a[1] + (b[1] - a[1]) * t;
      const ly = a[2] + (b[2] - a[2]) * t;
      const yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
      const pitch = -Math.atan2(b[2] - a[2], segLen) * 0.6;
      this.landingPlane.position.set(lx, ly, lz);
      this.landingPlane.rotation.set(pitch, yaw, 0);
    }

    // --- Geparkte Flugzeuge/Helikopter.
    for (const p of this.parked) {
      const stunned = p.stunUntil > 0 && now < p.stunUntil;
      if (p.stunUntil > 0 && !stunned) p.stunUntil = 0;
      p.mesh.visible = !stunned;
    }
  }

  /**
   * Kollision des Spielerfahrzeugs mit dem Verkehr (Boden und Luft).
   * Gibt die Aufprallstärke zurück und blendet das getroffene Fahrzeug kurz aus.
   */
  collideAt(x: number, y: number, z: number, speedAbs: number): { impact: number; kind: TrafficKind } | null {
    const now = performance.now();
    let best: { impact: number; kind: TrafficKind } | null = null;
    const check = (kind: TrafficKind, holder: { stunUntil: number }, cx: number, cy: number, cz: number, radius: number): void => {
      if (holder.stunUntil > 0 && now < holder.stunUntil) return;
      if (Math.hypot(cx - x, cy - y, cz - z) > radius) return;
      const impact = speedAbs + 6;
      holder.stunUntil = now + 6000;
      if (!best || impact > best.impact) best = { impact, kind };
    };
    // Bodenautos: nur wenn das Spielerfahrzeug tief genug ist.
    if (y < 4.5) {
      for (const c of this.cars) check('car', c, c.x, 0.8, c.z, 2.45);
      for (const m of this.motos) check('moto', m, m.x, 0.8, m.z, 1.7);
    }
    {
      const lp = this.landingPlane.position;
      check('plane', this.landingPlane.userData as { stunUntil: number }, lp.x, lp.y, lp.z, 7.5);
    }
    // Luftfahrzeuge: Kollision in der Luft.
    for (const c of this.airCars) check('aircar', c, c.x, c.y, c.z, 2.7);
    for (const h of this.helis) check('heli', h, h.x, h.y, h.z, 3.3);
    for (const p of this.planes) check('plane', p, p.x, p.y, p.z, 6.2);
    // Geparkte Helikopter/Flugzeuge am Flughafen.
    for (const p of this.parked) check(p.kind, p, p.x, p.y, p.z, p.kind === 'heli' ? 3.3 : 6.2);
    return best;
  }

  /** Strahl gegen Fahrzeuge; der nächste Treffer wird für 5 s ausgeschaltet. */
  hitTest(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): TrafficHit | null {
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return null;
    const ux = dx / len;
    const uy = dy / len;
    const uz = dz / len;
    const now = performance.now();

    let bestT = maxDist;
    let best: HitTarget | null = null;
    for (const t of this.targets) {
      if (t.holder.stunUntil > 0) continue;
      const [tx, ty, tz] = t.pos();
      const cx = tx - ox;
      const cy = ty - oy;
      const cz = tz - oz;
      const b = cx * ux + cy * uy + cz * uz;
      const r2 = t.radius * t.radius;
      const c = cx * cx + cy * cy + cz * cz - r2;
      const disc = b * b - c;
      if (disc < 0) continue;
      const hit = -b - Math.sqrt(disc);
      if (hit < 0 || hit > bestT) continue;
      bestT = hit;
      best = t;
    }
    if (!best) return null;
    best.holder.stunUntil = now + STUN_MS;
    return { x: ox + ux * bestT, y: oy + uy * bestT, z: oz + uz * bestT, kind: best.kind };
  }
}
