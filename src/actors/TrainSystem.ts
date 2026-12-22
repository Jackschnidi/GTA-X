// Züge der Stadt: Züge auf festen Schleifen entlang der Gleisfelder
// nördlich und südlich des HB. Modelle werden aus einer CC0-GLTF-Datei
// geladen (grab3d, CC0 1.0), rein dekorativ (keine Physik), mit Trefferprüfung.

import * as THREE from 'three/webgpu';
import { TRAIN_TRACKS, type LoopDef } from '../world/cityLayout';

export interface TrainHit {
  x: number;
  y: number;
  z: number;
  kind: 'train';
}

const STUN_MS = 5000;
const TRAINS_PER_LOOP = 2;
const TUNNEL_LEN = 0; // Züge bleiben auf der geschlossenen Runde sichtbar
const TRAIN_SPEED = 18;
const CARS_PER_TRAIN = 4;
const CAR_SPACING = 12.0;
const MODEL_URL = './models/high-speed-train.glb';
const MODEL_SCALE = 0.62;

interface PathSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
}

class ClosedPath {
  readonly points: LoopDef;
  private readonly segLen: number[] = [];
  private readonly cum: number[] = [];
  readonly total: number;

  constructor(points: LoopDef) {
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

interface CarHolder {
  mesh: THREE.Object3D;
  offset: number; // Bogenlängen-Offset hinter der Spitze
}

interface TrainHolder {
  cars: CarHolder[];
  x: number;
  y: number;
  z: number;
  yaw: number;
  s: number;
  stunUntil: number;
  inTunnel: boolean;
}

export class TrainSystem {
  readonly group = new THREE.Group();
  private readonly paths: ClosedPath[] = [];
  private readonly trains: TrainHolder[] = [];
  private readonly smp = { x: 0, z: 0, tx: 0, tz: 0 } as PathSample;
  private readonly targets: Array<{ radius: number; pos: () => [number, number, number]; holder: TrainHolder }> = [];
  private template: THREE.Object3D | null = null;
  private loaded = false;

  constructor() {
    this.group.name = 'TrainGroup';
    for (const track of TRAIN_TRACKS) {
      this.paths.push(new ClosedPath(track));
    }
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    let gltf: { scene: THREE.Object3D } | null = null;
    try {
      const { GLTFLoader } = (await import('three/examples/jsm/loaders/GLTFLoader.js')) as {
        GLTFLoader: new () => { loadAsync: (url: string) => Promise<{ scene: THREE.Object3D }> };
      };
      const loader = new GLTFLoader();
      gltf = await loader.loadAsync(MODEL_URL);
    } catch (err) {
      console.warn('[ElDorado] Zug-Modell konnte nicht geladen werden, verwende Quader.', err);
    }
    if (gltf) {
      this.template = gltf.scene;
      this.template.scale.setScalar(MODEL_SCALE);
      this.template.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });
    } else {
      const geo = new THREE.BoxGeometry(2.6, 2.2, 14.0);
      const mat = new THREE.MeshStandardMaterial({ color: 0xd94a3a, roughness: 0.5, metalness: 0.3 });
      this.template = new THREE.Mesh(geo, mat);
      this.template.castShadow = true;
    }
    this.loaded = true;
    this.initTrains();
  }

  private initTrains(): void {
    if (!this.template) return;
    for (let li = 0; li < TRAIN_TRACKS.length; li++) {
      const path = this.paths[li]!;
      for (let k = 0; k < TRAINS_PER_LOOP; k++) {
        const cars: CarHolder[] = [];
        for (let c = 0; c < CARS_PER_TRAIN; c++) {
          const clone = this.template.clone(true);
          clone.name = 'TrainCar';
          const car: CarHolder = { mesh: clone, offset: c * CAR_SPACING };
          cars.push(car);
          this.group.add(clone);
        }
        const train: TrainHolder = {
          cars,
          x: 0,
          y: 0,
          z: 0,
          yaw: 0,
          s: (k / TRAINS_PER_LOOP) * path.total,
          stunUntil: 0,
          inTunnel: false,
        };
        // Anfangspositionen setzen.
        for (const car of cars) {
          const t = path.sample(train.s - car.offset, this.smp);
          car.mesh.position.set(t.x, 0, t.z);
          car.mesh.rotation.y = Math.atan2(t.tx, t.tz);
        }
        const lead = path.sample(train.s, this.smp);
        train.x = lead.x;
        train.z = lead.z;
        train.yaw = Math.atan2(lead.tx, lead.tz);
        this.trains.push(train);
        for (let c = 0; c < CARS_PER_TRAIN; c++) {
          this.targets.push({
            radius: 7,
            pos: () => {
              const tt = path.sample(train.s - c * CAR_SPACING, this.smp);
              return [tt.x, 2.2, tt.z];
            },
            holder: train,
          });
        }
      }
    }
  }

  get count(): number {
    return this.trains.length;
  }

  positions(): Array<{ x: number; y: number; z: number; yaw: number }> {
    return this.trains.map((t) => ({ x: t.x, y: t.y, z: t.z, yaw: t.yaw }));
  }

  update(dt: number, _timeMs: number): void {
    const now = performance.now();
    for (let idx = 0; idx < this.trains.length; idx++) {
      const train = this.trains[idx]!;
      const pathIdx = Math.floor(idx / TRAINS_PER_LOOP);
      const path = this.paths[pathIdx]!;
      const stunned = train.stunUntil > 0 && now < train.stunUntil;
      if (train.stunUntil > 0 && !stunned) train.stunUntil = 0;
      if (!stunned) {
        train.s += TRAIN_SPEED * dt;
        const lead = path.sample(train.s, this.smp);
        train.x = lead.x;
        train.z = lead.z;
        train.yaw = Math.atan2(lead.tx, lead.tz);
      }
      // Tunnel-Sichtbarkeit: Züge verschwinden am Streckenende in den Tunnel.
      let anyVisible = false;
      for (const car of train.cars) {
        const sc = train.s - car.offset;
        const smod = ((sc % path.total) + path.total) % path.total;
        const inTunnel = smod < TUNNEL_LEN || smod > path.total - TUNNEL_LEN;
        const t = path.sample(sc, this.smp);
        car.mesh.position.set(t.x, 0, t.z);
        car.mesh.rotation.y = Math.atan2(t.tx, t.tz);
        car.mesh.visible = !stunned && !inTunnel;
        if (car.mesh.visible) anyVisible = true;
      }
      train.inTunnel = !anyVisible;
    }
  }

  /** Kollision eines Fahrzeugs mit einem Zug (Boden). Gibt die Aufprallstärke zurück. */
  collideAt(x: number, y: number, z: number, speedAbs: number): number | null {
    if (y > 9) return null;
    const now = performance.now();
    for (const train of this.trains) {
      if (train.stunUntil > 0 && now < train.stunUntil) continue;
      if (train.inTunnel) continue;
      for (const car of train.cars) {
        if (!car.mesh.visible) continue;
        const d = Math.hypot(car.mesh.position.x - x, car.mesh.position.z - z);
        if (d < 3.5) {
          train.stunUntil = now + 2500;
          return speedAbs + TRAIN_SPEED * 0.6;
        }
      }
    }
    return null;
  }

  hitTest(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): TrainHit | null {
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return null;
    const ux = dx / len; const uy = dy / len; const uz = dz / len;
    const now = performance.now();

    let bestT = maxDist;
    let best: { radius: number; pos: () => [number, number, number]; holder: TrainHolder } | null = null;
    for (const t of this.targets) {
      if (t.holder.stunUntil > 0) continue;
      if (t.holder.inTunnel) continue;
      const [tx, ty, tz] = t.pos();
      const cx = tx - ox; const cy = ty - oy; const cz = tz - oz;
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
    return { x: ox + ux * bestT, y: oy + uy * bestT, z: oz + uz * bestT, kind: 'train' };
  }
}