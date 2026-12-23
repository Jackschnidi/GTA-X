// Fussgänger (NPCs) der Stadt: laufen als Instanzen auf den Bürgersteig-Runden
// um die Altstadt-Blöcke, mit Laufanimation und einfacher Trefferprüfung.

import * as THREE from 'three/webgpu';
import { NPC_LOOPS, type LoopDef, type Vec2 } from '../world/cityLayout';
import { mulberry32 } from '../world/noise';

const STUN_MS = 200;
const BODY_Y = 0.95;
const HIT_RADIUS = 0.65;
const NPC_MAX_HP = 3;
const DEAD_DESPAWN_MS = 5000;
const FLEE_DURATION_MS = 4000;
const FIGHT_RANGE = 1.6;
const NPC_ATTACK_DAMAGE = 8;
const NPC_ATTACK_COOLDOWN_MS = 900;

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
  hp: number;
  state: 'walk' | 'flee' | 'fight' | 'dead';
  stateUntil: number;
  deathTime: number;
  lastAttack: number;
  fleeDirX: number;
  fleeDirZ: number;
}

export class NpcSystem {
  readonly group = new THREE.Group();

  private readonly npcs: Npc[] = [];
  private readonly paths: ClosedPath[];
  private readonly torso: THREE.InstancedMesh;
  private readonly pelvis: THREE.InstancedMesh;
  private readonly head: THREE.InstancedMesh;
  private readonly hair: THREE.InstancedMesh;
  private readonly legs: THREE.InstancedMesh;
  private readonly arms: THREE.InstancedMesh;
  private readonly shoes: THREE.InstancedMesh;
  private readonly rng = mulberry32(4711);
  private readonly curX: number[] = [];
  private readonly curZ: number[] = [];

  // Wiederverwendete Matrizen.
  private readonly mBase = new THREE.Matrix4();
  private readonly mPart = new THREE.Matrix4();
  private readonly mLocal = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly vPos = new THREE.Vector3();
  private readonly vOne = new THREE.Vector3(1, 1, 1);
  private readonly s: PathSample = { x: 0, z: 0, tx: 0, tz: 1 };

  constructor(count = 90) {
    this.group.name = 'Npcs';
    this.paths = NPC_LOOPS.map((loop: LoopDef) => new ClosedPath(loop));

    const instMat = (roughness: number, metalness: number): THREE.MeshStandardMaterial =>
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness, metalness });
    const torsoMat = instMat(0.82, 0.03);
    const headMat = instMat(0.68, 0.02);
    const legMat = instMat(0.86, 0.02);
    const armMat = instMat(0.82, 0.03);
    const hairMat = instMat(0.9, 0.0);
    const shoeMat = instMat(0.7, 0.05);

    // --- Geometrien (höhere Auflösung, realistische Proportionen; Ursprung = Füsse)
    // Brustkorb / Jacke
    const torsoGeo = new THREE.CapsuleGeometry(0.19, 0.34, 8, 18);
    torsoGeo.scale(1.1, 1, 0.8);
    torsoGeo.translate(0, 1.18, 0);
    // Becken / Hose
    const pelvisGeo = new THREE.CylinderGeometry(0.176, 0.162, 0.24, 18);
    pelvisGeo.scale(1.04, 1, 0.82);
    pelvisGeo.translate(0, 0.92, 0);
    // Kopf
    const headGeo = new THREE.SphereGeometry(0.112, 20, 16);
    headGeo.scale(0.94, 1.12, 1.0);
    headGeo.translate(0, 1.68, 0);
    // Haare (Kappe)
    const hairGeo = new THREE.SphereGeometry(0.118, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.58);
    hairGeo.scale(0.97, 1.12, 1.03);
    hairGeo.translate(0, 1.69, 0);
    // Bein (Drehpunkt oben an der Hüfte)
    const legGeo = new THREE.CapsuleGeometry(0.08, 0.42, 6, 12);
    legGeo.translate(0, -0.32, 0);
    // Arm (Drehpunkt oben an der Schulter)
    const armGeo = new THREE.CapsuleGeometry(0.055, 0.34, 6, 12);
    armGeo.translate(0, -0.2, 0);
    // Schuh
    const shoeGeo = new THREE.BoxGeometry(0.115, 0.09, 0.28);
    shoeGeo.translate(0, -0.67, 0.045);

    this.torso = new THREE.InstancedMesh(torsoGeo, torsoMat, count);
    this.pelvis = new THREE.InstancedMesh(pelvisGeo, legMat, count);
    this.head = new THREE.InstancedMesh(headGeo, headMat, count);
    this.hair = new THREE.InstancedMesh(hairGeo, hairMat, count);
    this.legs = new THREE.InstancedMesh(legGeo, legMat, count * 2);
    this.arms = new THREE.InstancedMesh(armGeo, armMat, count * 2);
    this.shoes = new THREE.InstancedMesh(shoeGeo, shoeMat, count * 2);
    this.torso.name = 'NpcTorsos';
    this.pelvis.name = 'NpcPelvis';
    this.head.name = 'NpcHeads';
    this.hair.name = 'NpcHair';
    this.legs.name = 'NpcLegs';
    this.arms.name = 'NpcArms';
    this.shoes.name = 'NpcShoes';
    for (const mesh of [this.torso, this.pelvis, this.head, this.hair, this.legs, this.arms, this.shoes]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }

    // Gedeckte Alltagsfarben für Jacken, Hosen und Haare.
    const jackets = [
      0x3d5a80, 0x7a4a3a, 0x4f6b4a, 0x8a8f96, 0xb0a48a, 0x5c3d4a,
      0x2f4858, 0xc46a3a, 0xd9d6cf, 0x394b3f, 0x6b5b4a, 0x8c3b3b,
    ];
    const skins = [0xf2c9a0, 0xe0ac7e, 0xc68a5e, 0x9a6642, 0xf7d7b8, 0x7d5436];
    const pants = [0x1c2532, 0x2c3a4a, 0x3a3330, 0x23303d, 0x4a4f57, 0x2a2f3a];
    const hairs = [0x1c1917, 0x2e2018, 0x4a3626, 0x6b5a48, 0x8a8a8a, 0x0f0f10, 0x5a3a28];
    const shoes = [0x15171c, 0x2b2b2e, 0x3a3029, 0xd8d5cd, 0x1f2a3a];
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
        hp: NPC_MAX_HP,
        state: 'walk',
        stateUntil: 0,
        deathTime: 0,
        lastAttack: 0,
        fleeDirX: 0,
        fleeDirZ: 1,
      };
      this.placeNpc(npc);
      this.npcs.push(npc);
      this.curX.push(0);
      this.curZ.push(0);

      const jacket = col.setHex(jackets[Math.floor(this.rng() * jackets.length)] ?? 0x3d5a80).multiplyScalar(0.82 + this.rng() * 0.3).clone();
      this.torso.setColorAt(i, jacket);
      this.arms.setColorAt(i * 2, jacket);
      this.arms.setColorAt(i * 2 + 1, jacket);
      this.head.setColorAt(i, col.setHex(skins[Math.floor(this.rng() * skins.length)] ?? 0xf2c9a0));
      this.hair.setColorAt(i, col.setHex(hairs[Math.floor(this.rng() * hairs.length)] ?? 0x1c1917));
      const pant = col.setHex(pants[Math.floor(this.rng() * pants.length)] ?? 0x1c2532);
      this.pelvis.setColorAt(i, pant);
      this.legs.setColorAt(i * 2, pant);
      this.legs.setColorAt(i * 2 + 1, pant);
      const shoeCol = col.setHex(shoes[Math.floor(this.rng() * shoes.length)] ?? 0x15171c);
      this.shoes.setColorAt(i * 2, shoeCol);
      this.shoes.setColorAt(i * 2 + 1, shoeCol);
    }
    for (const mesh of [this.torso, this.pelvis, this.head, this.hair, this.legs, this.arms, this.shoes]) {
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }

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
    npc.hp = NPC_MAX_HP;
    npc.state = 'walk';
    npc.stateUntil = 0;
    npc.deathTime = 0;
    npc.lastAttack = 0;
  }

  private hideAll(): void {
    this.mBase.makeScale(0, 0, 0);
    for (let i = 0; i < this.npcs.length; i++) {
      this.torso.setMatrixAt(i, this.mBase);
      this.pelvis.setMatrixAt(i, this.mBase);
      this.head.setMatrixAt(i, this.mBase);
      this.hair.setMatrixAt(i, this.mBase);
      this.legs.setMatrixAt(i * 2, this.mBase);
      this.legs.setMatrixAt(i * 2 + 1, this.mBase);
      this.arms.setMatrixAt(i * 2, this.mBase);
      this.arms.setMatrixAt(i * 2 + 1, this.mBase);
      this.shoes.setMatrixAt(i * 2, this.mBase);
      this.shoes.setMatrixAt(i * 2 + 1, this.mBase);
    }
    for (const mesh of [this.torso, this.pelvis, this.head, this.hair, this.legs, this.arms, this.shoes]) {
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  update(dt: number, timeMs: number, playerX = 0, playerZ = 0, onPlayerDamage?: (dmg: number) => void): void {
    const n = this.npcs.length;
    if (n === 0) return;

    for (let i = 0; i < n; i++) {
      const npc = this.npcs[i]!;

      // Toter NPC: liegt auf dem Boden, dann despawnen und neu spawnen.
      if (npc.state === 'dead') {
        if (timeMs - npc.deathTime > DEAD_DESPAWN_MS) {
          this.placeNpc(npc);
          continue;
        }
        const x = this.curX[i]!;
        const z = this.curZ[i]!;
        this.e.set(-Math.PI / 2, 0, 0);
        this.q.setFromEuler(this.e);
        this.vPos.set(x, 0.16, z);
        this.mBase.compose(this.vPos, this.q, this.vOne);
        // Teile mit bereits eingebauter Höhe (Rumpf, Becken, Kopf, Haare).
        this.torso.setMatrixAt(i, this.mBase);
        this.pelvis.setMatrixAt(i, this.mBase);
        this.head.setMatrixAt(i, this.mBase);
        this.hair.setMatrixAt(i, this.mBase);
        // Gliedmassen: Ursprung an Hüfte/Schulter, daher lokal versetzt.
        for (let side = 0; side < 2; side++) {
          const sx = side === 0 ? -1 : 1;
          this.mLocal.makeTranslation(sx * 0.1, 0.82, 0);
          this.mPart.multiplyMatrices(this.mBase, this.mLocal);
          this.legs.setMatrixAt(i * 2 + side, this.mPart);
          this.shoes.setMatrixAt(i * 2 + side, this.mPart);
          this.mLocal.makeTranslation(sx * 0.245, 1.45, 0);
          this.mPart.multiplyMatrices(this.mBase, this.mLocal);
          this.arms.setMatrixAt(i * 2 + side, this.mPart);
        }
        continue;
      }

      // Zustand zurücksetzen, wenn Zeit abgelaufen.
      if (npc.state !== 'walk' && timeMs > npc.stateUntil) {
        npc.state = 'walk';
        npc.speed = 1.0 + this.rng() * 0.65;
      }

      if (npc.stunUntil > 0 && timeMs >= npc.stunUntil) npc.stunUntil = 0;

      const path = this.paths[npc.loop]!;
      let x = 0, z = 0, dx = 0, dz = 1;
      if (npc.state === 'flee') {
        // Weglaufen vom Spieler.
        x = this.curX[i]! + npc.fleeDirX * npc.speed * dt;
        z = this.curZ[i]! + npc.fleeDirZ * npc.speed * dt;
        dx = npc.fleeDirX; dz = npc.fleeDirZ;
      } else if (npc.state === 'fight') {
        // Auf Spieler zugehen.
        const vx = playerX - this.curX[i]!;
        const vz = playerZ - this.curZ[i]!;
        const l = Math.hypot(vx, vz) || 1;
        dx = vx / l; dz = vz / l;
        x = this.curX[i]! + dx * npc.speed * dt;
        z = this.curZ[i]! + dz * npc.speed * dt;
        // Schaden zufügen, wenn nah.
        const d = Math.hypot(x - playerX, z - playerZ);
        if (d < FIGHT_RANGE && onPlayerDamage) {
          if (timeMs - npc.lastAttack > NPC_ATTACK_COOLDOWN_MS) {
            npc.lastAttack = timeMs;
            onPlayerDamage(NPC_ATTACK_DAMAGE);
          }
        }
      } else {
        npc.s += npc.dir * npc.speed * dt;
        const p = path.sample(npc.s, this.s);
        dx = p.tx * npc.dir;
        dz = p.tz * npc.dir;
        x = p.x + -dz * npc.lane;
        z = p.z + dx * npc.lane;
      }
      this.curX[i] = x;
      this.curZ[i] = z;

      npc.phase += dt * (4.6 + npc.speed * 1.9);
      const swing = Math.sin(npc.phase) * 0.55;
      const bob = Math.abs(Math.sin(npc.phase)) * 0.035;
      const yaw = Math.atan2(dx, dz);

      this.q.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
      this.vPos.set(x, 0, z);
      this.mBase.compose(this.vPos, this.q, this.vOne);

      // Rumpf, Becken, Kopf und Haare (leichtes Wippen).
      this.mLocal.makeTranslation(0, bob, 0);
      this.mPart.multiplyMatrices(this.mBase, this.mLocal);
      this.torso.setMatrixAt(i, this.mPart);
      this.pelvis.setMatrixAt(i, this.mPart);
      this.head.setMatrixAt(i, this.mPart);
      this.hair.setMatrixAt(i, this.mPart);

      // Arme (Schwung um die Schulter, gegenläufig zu den Beinen) und Beine (um die Hüfte).
      const armSwing = swing * 0.8;
      for (let side = 0; side < 2; side++) {
        const sx = side === 0 ? -1 : 1;
        this.mLocal.makeRotationX(sx * armSwing);
        this.mLocal.setPosition(sx * 0.245, 1.45 + bob, 0);
        this.mPart.multiplyMatrices(this.mBase, this.mLocal);
        this.arms.setMatrixAt(i * 2 + side, this.mPart);

        this.mLocal.makeRotationX(sx * swing);
        this.mLocal.setPosition(sx * 0.1, 0.82, 0);
        this.mPart.multiplyMatrices(this.mBase, this.mLocal);
        this.legs.setMatrixAt(i * 2 + side, this.mPart);
        this.shoes.setMatrixAt(i * 2 + side, this.mPart);
      }
    }

    for (const mesh of [this.torso, this.pelvis, this.head, this.hair, this.legs, this.arms, this.shoes]) {
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** Strahl gegen aktive NPCs; der nächste Treffer wird für 7 s ausgeschaltet. */
  hitTest(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): { index: number; point: { x: number; y: number; z: number } } | null {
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
      if (npc.state === 'dead') continue;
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
    return { index: best, point: { x: ox + ux * bestT, y: oy + uy * bestT, z: oz + uz * bestT } };
  }

  /** Wendet Schaden auf einen NPC an. Gibt true zurück, wenn er stirbt. */
  damageNpc(index: number, amount: number, nowMs: number, playerX: number, playerZ: number): boolean {
    const npc = this.npcs[index];
    if (!npc || npc.state === 'dead') return false;
    npc.hp -= amount;
    if (npc.hp <= 0) {
      npc.state = 'dead';
      npc.deathTime = nowMs;
      npc.stunUntil = 0;
      return true;
    }
    // Wehren oder abhauen (zufällig).
    if (Math.random() < 0.5) {
      npc.state = 'flee';
      npc.stateUntil = nowMs + FLEE_DURATION_MS;
      const dx = this.curX[index]! - playerX;
      const dz = this.curZ[index]! - playerZ;
      const l = Math.hypot(dx, dz) || 1;
      npc.fleeDirX = dx / l;
      npc.fleeDirZ = dz / l;
      npc.speed = 2.6;
    } else {
      npc.state = 'fight';
      npc.stateUntil = nowMs + FLEE_DURATION_MS;
      npc.speed = 1.6;
    }
    npc.stunUntil = nowMs + STUN_MS;
    return false;
  }

  /** Schusstreffer: findet NPC und wendet Schaden an. */
  shotHit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number, damage: number, nowMs: number, playerX: number, playerZ: number): { index: number; point: { x: number; y: number; z: number }; killed: boolean } | null {
    const r = this.hitTest(ox, oy, oz, dx, dy, dz, maxDist);
    if (!r) return null;
    const killed = this.damageNpc(r.index, damage, nowMs, playerX, playerZ);
    return { ...r, killed };
  }

  /** Überfahren: tötet NPCs im Radius. */
  runOver(px: number, pz: number, radius: number, nowMs: number): number {
    let killed = 0;
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i]!;
      if (npc.state === 'dead') continue;
      const d = Math.hypot(this.curX[i]! - px, this.curZ[i]! - pz);
      if (d < radius) {
        this.damageNpc(i, 999, nowMs, px, pz);
        killed++;
      }
    }
    return killed;
  }

  /** Nahkampf: trifft den nächsten NPC in Reichweite. */
  meleeHit(px: number, pz: number, nowMs: number, damage: number): { index: number; killed: boolean } | null {
    let best = -1;
    let bestD = 1.9;
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i]!;
      if (npc.state === 'dead') continue;
      const d = Math.hypot(this.curX[i]! - px, this.curZ[i]! - pz);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best < 0) return null;
    const killed = this.damageNpc(best, damage, nowMs, px, pz);
    return { index: best, killed };
  }

  /** Gibt true zurück, wenn irgendein NPC in Kampfreichweite dem Spieler Schaden zufügt. */
  fightDamageToPlayer(px: number, pz: number, nowMs: number): number {
    let dmg = 0;
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i]!;
      if (npc.state !== 'fight') continue;
      if (nowMs - npc.lastAttack < NPC_ATTACK_COOLDOWN_MS) continue;
      const d = Math.hypot(this.curX[i]! - px, this.curZ[i]! - pz);
      if (d < FIGHT_RANGE) {
        npc.lastAttack = nowMs;
        dmg += NPC_ATTACK_DAMAGE;
      }
    }
    return dmg;
  }
}
