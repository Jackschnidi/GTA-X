// Fussgänger (NPCs) der Stadt: laufen als Instanzen auf den Bürgersteig-Runden
// um die Altstadt-Blöcke, mit Laufanimation und einfacher Trefferprüfung.

import * as THREE from 'three/webgpu';
import { NPC_LOOPS, type LoopDef, type Vec2 } from '../world/cityLayout';
import { mulberry32 } from '../world/noise';

const STUN_MS = 7000;
const BODY_Y = 0.95;
const HIT_RADIUS = 0.65;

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

interface Npc {
  loop: number;
  dir: 1 | -1;
  lane: number;
  speed: number;
  s: number;
  phase: number;
  stunUntil: number;
}

export class NpcSystem {
  readonly group = new THREE.Group();

  private readonly npcs: Npc[] = [];
  private readonly paths: ClosedPath[];
  private readonly torso: THREE.InstancedMesh;
  private readonly head: THREE.InstancedMesh;
  private readonly legs: THREE.InstancedMesh;
  private readonly rng = mulberry32(4711);
  private readonly curX: number[] = [];
  private readonly curZ: number[] = [];

  // Wiederverwendete Matrizen.
  private readonly mBase = new THREE.Matrix4();
  private readonly mPart = new THREE.Matrix4();
  private readonly mLocal = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly vPos = new THREE.Vector3();
  private readonly vOne = new THREE.Vector3(1, 1, 1);
  private readonly s: PathSample = { x: 0, z: 0, tx: 0, tz: 1 };

  constructor(count = 90) {
    this.group.name = 'Npcs';
    this.paths = NPC_LOOPS.map((loop: LoopDef) => new ClosedPath(loop));

    const torsoMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.05 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0.0 });
    const legMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0.0 });

    const torsoGeo = new THREE.CapsuleGeometry(0.22, 0.42, 3, 8);
    const headGeo = new THREE.SphereGeometry(0.17, 10, 8);
    const legGeo = new THREE.CapsuleGeometry(0.09, 0.5, 2, 6);
    legGeo.translate(0, -0.34, 0); // Drehpunkt oben (Hüfte)

    this.torso = new THREE.InstancedMesh(torsoGeo, torsoMat, count);
    this.head = new THREE.InstancedMesh(headGeo, headMat, count);
    this.legs = new THREE.InstancedMesh(legGeo, legMat, count * 2);
    this.torso.name = 'NpcTorsos';
    this.head.name = 'NpcHeads';
    this.legs.name = 'NpcLegs';
    for (const mesh of [this.torso, this.head, this.legs]) {
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }

    const jackets = [0x2fe0d0, 0xff5a7a, 0xffd23f, 0x5fa8ff, 0xb06bff, 0xff8a3d, 0x3ddc84, 0xe8eef2, 0x2b3a4a, 0xff3fd0, 0x56c7ff, 0xa0d468];
    const skins = [0xf2c9a0, 0xe0ac7e, 0xc68a5e, 0x9a6642, 0xf7d7b8, 0x7d5436];
    const pants = [0x1c2532, 0x2c3a4a, 0x3a3330, 0x23303d, 0x4a4f57, 0x2a2f3a];
    const col = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const npc: Npc = {
        loop: 0,
        dir: 1,
        lane: 0.7,
        speed: 1.2,
        s: 0,
        phase: this.rng() * Math.PI * 2,
        stunUntil: 0,
      };
      this.placeNpc(npc);
      this.npcs.push(npc);
      this.curX.push(0);
      this.curZ.push(0);

      this.torso.setColorAt(i, col.setHex(jackets[Math.floor(this.rng() * jackets.length)] ?? 0x2fe0d0).multiplyScalar(0.75 + this.rng() * 0.4));
      this.head.setColorAt(i, col.setHex(skins[Math.floor(this.rng() * skins.length)] ?? 0xf2c9a0));
      const pant = col.setHex(pants[Math.floor(this.rng() * pants.length)] ?? 0x1c2532);
      this.legs.setColorAt(i * 2, pant);
      this.legs.setColorAt(i * 2 + 1, pant);
    }
    if (this.torso.instanceColor) this.torso.instanceColor.needsUpdate = true;
    if (this.head.instanceColor) this.head.instanceColor.needsUpdate = true;
    if (this.legs.instanceColor) this.legs.instanceColor.needsUpdate = true;

    // Anfangs alle sichtbar verstecken, bis update() die Matrizen setzt.
    this.hideAll();
  }

  get count(): number {
    return this.npcs.length;
  }

  private placeNpc(npc: Npc): void {
    if (this.paths.length === 0) return;
    npc.loop = Math.floor(this.rng() * this.paths.length);
    npc.dir = this.rng() < 0.5 ? 1 : -1;
    npc.lane = this.rng() < 0.5 ? 0.65 : -0.65;
    npc.speed = 1.0 + this.rng() * 0.65;
    npc.s = this.rng() * this.paths[npc.loop]!.total;
  }

  private hideAll(): void {
    this.mBase.makeScale(0, 0, 0);
    for (let i = 0; i < this.npcs.length; i++) {
      this.torso.setMatrixAt(i, this.mBase);
      this.head.setMatrixAt(i, this.mBase);
      this.legs.setMatrixAt(i * 2, this.mBase);
      this.legs.setMatrixAt(i * 2 + 1, this.mBase);
    }
    this.torso.instanceMatrix.needsUpdate = true;
    this.head.instanceMatrix.needsUpdate = true;
    this.legs.instanceMatrix.needsUpdate = true;
  }

  update(dt: number, timeMs: number): void {
    const n = this.npcs.length;
    if (n === 0) return;

    for (let i = 0; i < n; i++) {
      const npc = this.npcs[i]!;
      if (npc.stunUntil > 0) {
        if (timeMs < npc.stunUntil) {
          this.mBase.makeScale(0, 0, 0);
          this.torso.setMatrixAt(i, this.mBase);
          this.head.setMatrixAt(i, this.mBase);
          this.legs.setMatrixAt(i * 2, this.mBase);
          this.legs.setMatrixAt(i * 2 + 1, this.mBase);
          continue;
        }
        // Strafzeit vorbei: an anderer Stelle wieder auftauchen.
        npc.stunUntil = 0;
        this.placeNpc(npc);
      }

      const path = this.paths[npc.loop]!;
      npc.s += npc.dir * npc.speed * dt;
      const p = path.sample(npc.s, this.s);
      // Spurversatz quer zur Fahrtrichtung.
      const dx = p.tx * npc.dir;
      const dz = p.tz * npc.dir;
      const x = p.x + -dz * npc.lane;
      const z = p.z + dx * npc.lane;
      this.curX[i] = x;
      this.curZ[i] = z;

      npc.phase += dt * (4.6 + npc.speed * 1.9);
      const swing = Math.sin(npc.phase) * 0.55;
      const bob = Math.abs(Math.sin(npc.phase)) * 0.035;
      const yaw = Math.atan2(dx, dz);

      this.q.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
      this.vPos.set(x, 0, z);
      this.mBase.compose(this.vPos, this.q, this.vOne);

      // Körper und Kopf (leichtes Wippen).
      this.mLocal.makeTranslation(0, 1.15 + bob, 0);
      this.mPart.multiplyMatrices(this.mBase, this.mLocal);
      this.torso.setMatrixAt(i, this.mPart);

      this.mLocal.makeTranslation(0, 1.68 + bob * 1.4, 0);
      this.mPart.multiplyMatrices(this.mBase, this.mLocal);
      this.head.setMatrixAt(i, this.mPart);

      // Beine (Schwung um die Hüfte).
      this.mLocal.makeRotationX(swing);
      this.mLocal.setPosition(-0.11, 0.78, 0);
      this.mPart.multiplyMatrices(this.mBase, this.mLocal);
      this.legs.setMatrixAt(i * 2, this.mPart);

      this.mLocal.makeRotationX(-swing);
      this.mLocal.setPosition(0.11, 0.78, 0);
      this.mPart.multiplyMatrices(this.mBase, this.mLocal);
      this.legs.setMatrixAt(i * 2 + 1, this.mPart);
    }

    this.torso.instanceMatrix.needsUpdate = true;
    this.head.instanceMatrix.needsUpdate = true;
    this.legs.instanceMatrix.needsUpdate = true;
  }

  /** Strahl gegen aktive NPCs; der nächste Treffer wird für 7 s ausgeschaltet. */
  hitTest(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): { x: number; y: number; z: number } | null {
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return null;
    const ux = dx / len;
    const uy = dy / len;
    const uz = dz / len;
    const now = performance.now();

    let bestT = maxDist;
    let best = -1;
    const r2 = HIT_RADIUS * HIT_RADIUS;
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i]!;
      if (npc.stunUntil > 0) continue;
      const cx = this.curX[i]! - ox;
      const cy = BODY_Y - oy;
      const cz = this.curZ[i]! - oz;
      const b = cx * ux + cy * uy + cz * uz;
      const c = cx * cx + cy * cy + cz * cz - r2;
      const disc = b * b - c;
      if (disc < 0) continue;
      const t = -b - Math.sqrt(disc);
      if (t < 0 || t > bestT) continue;
      bestT = t;
      best = i;
    }
    if (best < 0) return null;
    this.npcs[best]!.stunUntil = now + STUN_MS;
    return { x: ox + ux * bestT, y: oy + uy * bestT, z: oz + uz * bestT };
  }
}
