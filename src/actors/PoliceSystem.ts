// Polizei und Fahndungsstufe (GTA-Prinzip): 1–5 Sterne, Verbrechen erhöhen die
// Sterne, die Polizei rückt an und verfolgt den Spieler. Wer aus dem Sichtfeld
// verschwindet, baut die Sterne nach einiger Zeit wieder ab.

import * as THREE from 'three/webgpu';
import { WORLD } from '../core/config';
import { PLAYER_SPAWN, allColliders } from '../world/cityLayout';
import { buildHeliBodyGeometry, buildRotorGeometry } from './TrafficSystem';

interface ArmedAir {
  kind: 'police' | 'military';
  active: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  a: number;
  cooldown: number;
  group: THREE.Group;
  rotor: THREE.Mesh;
}

export const MAX_WANTED = 5;
const MAX_OFFICERS = 10;
const OFFICER_HP = 3;
const SPAWN_DIST = 46;
const VISION_RANGE = 85;
const SHOOT_RANGE = 36;
const MELEE_RANGE = 2.1;
const RUN_SPEED = 6.4;
const COP_DEAD_DESPAWN_MS = 6000;
const SHOOT_COOLDOWN_MS = 1100;
const SHOT_DAMAGE = 9;

interface Officer {
  active: boolean;
  x: number;
  z: number;
  yaw: number;
  hp: number;
  dead: boolean;
  deathTime: number;
  lastAttack: number;
  phase: number;
  group: THREE.Group;
  legL: THREE.Mesh;
  legR: THREE.Mesh;
}

export interface PoliceHit {
  index: number;
  point: { x: number; y: number; z: number };
  killed: boolean;
}

export class PoliceSystem {
  readonly group = new THREE.Group();

  private readonly officers: Officer[] = [];
  private readonly air: ArmedAir[] = [];
  private wanted = 0;
  private evadeTimer = 0;
  private seen = false;
  private spawnTimer = 0;
  private shotCrimeUntil = 0;
  private onPlayerDamage: ((dmg: number) => void) | null = null;
  private onShot: ((ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, color: number, speed: number) => void) | null = null;
  private playerInVehicle = false;
  private readonly obstacles: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }>;

  private readonly torsoMat: THREE.MeshStandardMaterial;
  private readonly headMat: THREE.MeshStandardMaterial;
  private readonly capMat: THREE.MeshStandardMaterial;
  private readonly legMat: THREE.MeshStandardMaterial;

  constructor() {
    this.group.name = 'Police';
    this.obstacles = allColliders()
      .filter((c) => c.top > 2 && c.bottom < 2)
      .map((c) => ({ minX: c.minX, maxX: c.maxX, minZ: c.minZ, maxZ: c.maxZ }));
    this.torsoMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.6, metalness: 0.1 });
    this.headMat = new THREE.MeshStandardMaterial({ color: 0xf2c9a0, roughness: 0.65 });
    this.capMat = new THREE.MeshStandardMaterial({ color: 0x101c3a, roughness: 0.6 });
    this.legMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.7 });

    for (let i = 0; i < MAX_OFFICERS; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.23, 0.5, 4, 10), this.torsoMat);
      torso.position.y = 1.2;
      torso.castShadow = true;
      group.add(torso);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), this.headMat);
      head.position.y = 1.73;
      head.castShadow = true;
      group.add(head);

      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.2, 0.12, 12), this.capMat);
      cap.position.y = 1.87;
      group.add(cap);

      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.72, 0.18), this.legMat);
      legL.position.set(-0.12, 0.4, 0);
      legL.castShadow = true;
      group.add(legL);
      const legR = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.72, 0.18), this.legMat);
      legR.position.set(0.12, 0.4, 0);
      legR.castShadow = true;
      group.add(legR);

      // Leuchtendes Polizei-Abzeichen auf der Brust.
      const badge = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.1, 0.05),
        new THREE.MeshBasicMaterial({ color: 0x7dd3fc, toneMapped: false }),
      );
      badge.position.set(0, 1.32, 0.23);
      group.add(badge);

      this.group.add(group);
      this.officers.push({ active: false, x: 0, z: 0, yaw: 0, hp: OFFICER_HP, dead: false, deathTime: 0, lastAttack: 0, phase: 0, group, legL, legR });
    }

    // Bewaffnete Helikopter: 2 Polizei-Helis ab 3 Sternen, 2 Militär-Helis ab 5 Sternen.
    const bodyGeo = buildHeliBodyGeometry();
    const rotorGeo = buildRotorGeometry();
    const policeMat = new THREE.MeshStandardMaterial({ color: 0xe8f1ff, vertexColors: true, roughness: 0.4, metalness: 0.3 });
    const policeStripe = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.5 });
    const milMat = new THREE.MeshStandardMaterial({ color: 0x5c6a3f, vertexColors: true, roughness: 0.6, metalness: 0.25 });
    const milStripe = new THREE.MeshStandardMaterial({ color: 0x2f3a1f, roughness: 0.6 });
    const rotorMat = new THREE.MeshBasicMaterial({ color: 0x8b98a6 });
    for (let i = 0; i < 4; i++) {
      const kind: 'police' | 'military' = i < 2 ? 'police' : 'military';
      const group = new THREE.Group();
      group.visible = false;
      const body = new THREE.Mesh(bodyGeo, kind === 'police' ? policeMat : milMat);
      body.castShadow = true;
      group.add(body);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.34, 2.4), kind === 'police' ? policeStripe : milStripe);
      stripe.position.set(0, 0.1, 0.4);
      group.add(stripe);
      const light = new THREE.Mesh(
        new THREE.BoxGeometry(0.5, 0.22, 0.5),
        new THREE.MeshBasicMaterial({ color: kind === 'police' ? 0x60a5fa : 0xff5533, toneMapped: false }),
      );
      light.position.set(0, 0.72, 0.2);
      group.add(light);
      const rotor = new THREE.Mesh(rotorGeo, rotorMat);
      rotor.position.y = 1.38;
      group.add(rotor);
      this.group.add(group);
      this.air.push({ kind, active: false, x: 0, y: 24, z: 0, yaw: 0, a: 0, cooldown: 0, group, rotor });
    }
  }

  get wantedLevel(): number {
    return this.wanted;
  }

  get isSeen(): boolean {
    return this.wanted > 0 && this.seen;
  }

  get activeCount(): number {
    let n = 0;
    for (const o of this.officers) if (o.active && !o.dead) n++;
    return n;
  }

  setDamageHandler(handler: (dmg: number) => void): void {
    this.onPlayerDamage = handler;
  }

  /** Spieler sitzt im Fahrzeug: Polizei trifft deutlich seltener. */
  setPlayerInVehicle(inVehicle: boolean): void {
    this.playerInVehicle = inVehicle;
  }

  /** Visueller Schuss (kurzer Schweif) für Polizeischüsse. */
  setShotHandler(handler: (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, color: number, speed: number) => void): void {
    this.onShot = handler;
  }

  /**
   * Sichtlinie in der Ebene: prüft, ob ein Gebäude zwischen zwei Punkten liegt.
   * Wird für Schüsse und Nahkampf genutzt (keine Treffer durch Wände).
   */
  private hasLineOfSight(x1: number, z1: number, x2: number, z2: number): boolean {
    const dx = x2 - x1;
    const dz = z2 - z1;
    for (const b of this.obstacles) {
      // Schneller Ausschluss über die Bounding-Box der Strecke.
      if (Math.max(x1, x2) < b.minX || Math.min(x1, x2) > b.maxX) continue;
      if (Math.max(z1, z2) < b.minZ || Math.min(z1, z2) > b.maxZ) continue;
      // Slab-Test (Segment gegen Rechteck).
      let t0 = 0;
      let t1 = 1;
      let hit = true;
      if (Math.abs(dx) < 1e-9) {
        if (x1 < b.minX || x1 > b.maxX) hit = false;
      } else {
        const inv = 1 / dx;
        let ta = (b.minX - x1) * inv;
        let tb = (b.maxX - x1) * inv;
        if (ta > tb) { const t = ta; ta = tb; tb = t; }
        t0 = Math.max(t0, ta);
        t1 = Math.min(t1, tb);
        if (t0 > t1) hit = false;
      }
      if (hit) {
        if (Math.abs(dz) < 1e-9) {
          if (z1 < b.minZ || z1 > b.maxZ) hit = false;
        } else {
          const inv = 1 / dz;
          let ta = (b.minZ - z1) * inv;
          let tb = (b.maxZ - z1) * inv;
          if (ta > tb) { const t = ta; ta = tb; tb = t; }
          t0 = Math.max(t0, ta);
          t1 = Math.min(t1, tb);
          if (t0 > t1) hit = false;
        }
      }
      if (hit) return false;
    }
    return true;
  }

  /** Meldet ein Verbrechen. Sterne sind kumulativ (max. 5). */
  addCrime(stars: number, x: number, z: number, nowMs: number, cooldownMs = 0): boolean {
    if (stars <= 0) return false;
    if (cooldownMs > 0 && nowMs < this.shotCrimeUntil) return false;
    if (cooldownMs > 0) this.shotCrimeUntil = nowMs + cooldownMs;
    this.wanted = Math.min(MAX_WANTED, this.wanted + stars);
    this.evadeTimer = 0;
    this.seen = true;
    this.spawnTimer = 0;
    this.ensureOfficers(x, z);
    return true;
  }

  clearWanted(): void {
    this.wanted = 0;
    this.evadeTimer = 0;
    this.seen = false;
    for (const o of this.officers) {
      if (!o.dead) {
        o.active = false;
        o.group.visible = false;
      }
    }
    for (const h of this.air) {
      h.active = false;
      h.group.visible = false;
    }
  }

  private ensureOfficers(px: number, pz: number): void {
    const target = Math.min(MAX_OFFICERS, 1 + this.wanted * 2);
    let active = 0;
    for (const o of this.officers) if (o.active) active++;
    if (active >= target) return;
    const lim = WORLD.playHalfSize - 20;
    for (const o of this.officers) {
      if (active >= target) break;
      if (o.active) continue;
      const a = Math.random() * Math.PI * 2;
      const dist = SPAWN_DIST + Math.random() * 14;
      let sx = px + Math.cos(a) * dist;
      let sz = pz + Math.sin(a) * dist;
      // Bevorzugt auf der Strasse bleiben (Rasterlinien).
      sx = Math.round(sx / 120) * 120;
      sz = Math.max(-lim, Math.min(lim, sz));
      sx = Math.max(-lim, Math.min(lim, sx));
      o.active = true;
      o.dead = false;
      o.hp = OFFICER_HP;
      o.x = sx;
      o.z = sz;
      o.yaw = Math.atan2(px - sx, pz - sz);
      o.group.visible = true;
      o.group.rotation.set(0, o.yaw, 0);
      o.group.position.set(o.x, 0, o.z);
      active++;
    }
  }

  update(dt: number, nowMs: number, playerX: number, playerZ: number): void {
    this.updateAir(dt, nowMs, playerX, playerZ);
    // Sichtkontakt und Sterne-Abbau (GTA-Prinzip: aus Sichtfeld verschwinden).
    // Sichtkontakt nur, wenn ein Polizist in Reichweite UND Sichtlinie hat
    // (keine Wände/Gebäude dazwischen) – sonst „wissen“ sie nicht, wo man ist.
    let seenNow = false;
    for (const o of this.officers) {
      if (!o.active || o.dead) continue;
      const d = Math.hypot(o.x - playerX, o.z - playerZ);
      if (d < VISION_RANGE && this.hasLineOfSight(o.x, o.z, playerX, playerZ)) {
        seenNow = true;
        break;
      }
    }
    this.seen = this.wanted > 0 && seenNow;
    if (this.wanted > 0) {
      if (this.seen) {
        this.evadeTimer = 0;
      } else {
        this.evadeTimer += dt;
        const needed = 6 + this.wanted * 2;
        if (this.evadeTimer >= needed) {
          this.evadeTimer = 0;
          this.wanted--;
          if (this.wanted === 0) this.clearWanted();
        }
      }
      // Verstärkung nur rufen, wenn man gesehen wird – nicht, wenn man sich versteckt.
      if (this.seen) {
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0 && this.activeCount < Math.min(MAX_OFFICERS, 1 + this.wanted * 2)) {
          this.spawnTimer = 1.6;
          this.ensureOfficers(playerX, playerZ);
        }
      }
    }

    for (const o of this.officers) {
      if (!o.active) continue;
      if (o.dead) {
        o.group.rotation.x = -Math.PI / 2;
        o.group.position.y = 0.25;
        if (nowMs - o.deathTime > COP_DEAD_DESPAWN_MS) {
          o.active = false;
          o.dead = false;
          o.group.visible = false;
          o.group.rotation.x = 0;
        }
        continue;
      }

      const dx = playerX - o.x;
      const dz = playerZ - o.z;
      const d = Math.hypot(dx, dz) || 1;
      const ux = dx / d;
      const uz = dz / d;

      if (this.wanted === 0) {
        o.active = false;
        o.group.visible = false;
        continue;
      }

      // Wenn man nicht gesehen wird, verfolgen sie nicht (und greifen nicht an).
      if (!this.seen) {
        o.legL.rotation.x = 0;
        o.legR.rotation.x = 0;
        o.group.position.set(o.x, 0, o.z);
        o.group.rotation.set(0, o.yaw, 0);
        continue;
      }

      // Verfolgen, bis der Spieler nah genug ist.
      if (d > MELEE_RANGE * 0.8) {
        const step = RUN_SPEED * dt;
        const nx = o.x + ux * step;
        const nz = o.z + uz * step;
        if (!this.blocked(nx, nz)) {
          o.x = nx;
          o.z = nz;
        } else if (!this.blocked(nx, o.z)) {
          o.x = nx;
        } else if (!this.blocked(o.x, nz)) {
          o.z = nz;
        }
        o.phase += dt * 11;
        const swing = Math.sin(o.phase) * 0.55;
        o.legL.rotation.x = swing;
        o.legR.rotation.x = -swing;
      } else {
        o.legL.rotation.x = 0;
        o.legR.rotation.x = 0;
      }
      o.yaw = Math.atan2(ux, uz);
      o.group.position.set(o.x, 0, o.z);
      o.group.rotation.set(0, o.yaw, 0);

      if (this.onPlayerDamage) {
        if (this.wanted >= 2 && d < SHOOT_RANGE) {
          if (nowMs - o.lastAttack > SHOOT_COOLDOWN_MS) {
            o.lastAttack = nowMs;
            // Keine Treffer durch Gebäude.
            if (this.hasLineOfSight(o.x, o.z, playerX, playerZ)) {
              // Kurzer Schuss-Schweif (auch für Polizei).
              if (this.onShot) {
                const dx = playerX - o.x;
                const dz = playerZ - o.z;
                const dy = 1.2 - 1.2;
                const len = Math.hypot(dx, dy, dz) || 1;
                this.onShot(o.x, 1.2, o.z, dx / len, dy / len, dz / len, 0xff5555, 130);
              }
              // Tiefe Trefferchance: nicht jeder Schuss trifft, im Fahrzeug noch seltener.
              const base = Math.min(0.42, 0.2 + this.wanted * 0.04);
              const chance = this.playerInVehicle ? base * 0.3 : base;
              if (Math.random() < chance) {
                this.onPlayerDamage(SHOT_DAMAGE);
              }
            }
          }
        }
        // Nahkampf verursacht keinen Schaden (nur Schüsse zählen).
      }
    }
  }

  /** Polizei- und Militärhelikopter: kreisen, verfolgen und schiessen. */
  private updateAir(dt: number, nowMs: number, px: number, pz: number): void {
    let policeSeen = 0;
    let milSeen = 0;
    for (const h of this.air) {
      const targetCount = h.kind === 'police'
        ? (this.wanted >= 3 ? Math.min(2, this.wanted - 2) : 0)
        : (this.wanted >= 5 ? 2 : 0);
      const use = h.kind === 'police' ? policeSeen++ : milSeen++;
      const shouldBeActive = this.wanted > 0 && use < targetCount;
      if (!shouldBeActive) {
        h.active = false;
        h.group.visible = false;
        continue;
      }
      if (!h.active) {
        h.active = true;
        h.group.visible = true;
        h.a = Math.random() * Math.PI * 2;
        const spawnR = 80 + Math.random() * 20;
        const alt = h.kind === 'police' ? 22 : 28;
        h.x = px + Math.cos(h.a) * spawnR;
        h.z = pz + Math.sin(h.a) * spawnR;
        h.y = alt;
        h.cooldown = 1000 + Math.random() * 800;
      }
      // Kreisen: Polizei etwas enger, Militär weiter oben und weiter weg.
      const orbitR = h.kind === 'police' ? 26 : 34;
      const alt = h.kind === 'police' ? 22 : 28;
      h.a += dt * (h.kind === 'police' ? 0.4 : 0.28);
      const tx = px + Math.cos(h.a) * orbitR;
      const tz = pz + Math.sin(h.a) * orbitR;
      const dx = tx - h.x;
      const dz = tz - h.z;
      const d = Math.hypot(dx, dz);
      const speed = h.kind === 'police' ? 26 : 30;
      if (d > 0.2) {
        const step = Math.min(d, speed * dt);
        h.x += (dx / d) * step;
        h.z += (dz / d) * step;
        h.yaw = Math.atan2(dx, dz);
      }
      h.y += (alt - h.y) * Math.min(1, dt * 1.5);
      h.group.position.set(h.x, h.y, h.z);
      h.group.rotation.set(0.09, h.yaw, 0, 'YXZ');
      h.rotor.rotation.y = nowMs * 0.045;

      // Schüsse Nur wenn der Spieler gesehen wird und der Heli in Reichweite ist.
      h.cooldown -= dt * 1000;
      if (this.seen && h.cooldown <= 0) {
        const dist = Math.hypot(px - h.x, pz - h.z);
        if (dist < 120) {
          h.cooldown = h.kind === 'police' ? 1000 : 1500;
          if (this.onShot) {
            const sy = h.y - 1.0;
            const ox = h.x;
            const oz = h.z;
            const vx = px - ox;
            const vy = 1.2 - sy;
            const vz = pz - oz;
            const len = Math.hypot(vx, vy, vz) || 1;
            this.onShot(ox, sy, oz, vx / len, vy / len, vz / len, h.kind === 'police' ? 0x66aaff : 0xff5533, h.kind === 'police' ? 150 : 70);
          }
          if (this.onPlayerDamage) {
            const base = h.kind === 'police' ? Math.min(0.3, 0.12 + this.wanted * 0.03) : 0.34;
            const chance = this.playerInVehicle ? base * 0.3 : base;
            if (Math.random() < chance) this.onPlayerDamage(h.kind === 'police' ? 8 : 16);
          }
        }
      }
    }
  }

  /** Anzahl aktiver Luftfahrzeuge (für Tests/Anzeige). */
  get airCount(): { police: number; military: number } {
    let police = 0;
    let military = 0;
    for (const h of this.air) {
      if (!h.active) continue;
      if (h.kind === 'police') police++;
      else military++;
    }
    return { police, military };
  }

  private blocked(x: number, z: number): boolean {
    const r = 0.55;
    for (const b of this.obstacles) {
      if (x > b.minX - r && x < b.maxX + r && z > b.minZ - r && z < b.maxZ + r) return true;
    }
    return false;
  }

  /** Strahl gegen Polizisten (Spieler schiesst). */
  hitTest(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): { index: number; point: { x: number; y: number; z: number } } | null {
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return null;
    const ux = dx / len, uy = dy / len, uz = dz / len;
    let bestT = maxDist;
    let best = -1;
    const r = 0.78;
    const r2 = r * r;
    for (let i = 0; i < this.officers.length; i++) {
      const o = this.officers[i]!;
      if (!o.active || o.dead) continue;
      const cx = o.x - ox;
      const cy = 1.15 - oy;
      const cz = o.z - oz;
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
    return { index: best, point: { x: ox + ux * bestT, y: oy + uy * bestT, z: oz + uz * bestT } };
  }

  shotHit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number, damage: number, nowMs: number, playerX: number, playerZ: number): PoliceHit | null {
    const r = this.hitTest(ox, oy, oz, dx, dy, dz, maxDist);
    if (!r) return null;
    const o = this.officers[r.index]!;
    o.hp -= damage;
    let killed = false;
    if (o.hp <= 0) {
      o.dead = true;
      o.deathTime = nowMs;
      killed = true;
    }
    // Auf Polizisten schiessen ist ein schweres Verbrechen.
    this.addCrime(killed ? 2 : 1, playerX, playerZ, nowMs);
    return { ...r, killed };
  }

  resetForRespawn(): void {
    this.clearWanted();
    for (const o of this.officers) {
      o.dead = false;
      o.active = false;
      o.group.visible = false;
      o.group.rotation.x = 0;
    }
    for (const h of this.air) {
      h.active = false;
      h.group.visible = false;
    }
  }

  /** Für Tests: Position des nächsten aktiven Polizisten. */
  nearestOfficer(px: number, pz: number): { x: number; z: number; distance: number } | null {
    let best: { x: number; z: number; distance: number } | null = null;
    for (const o of this.officers) {
      if (!o.active || o.dead) continue;
      const d = Math.hypot(o.x - px, o.z - pz);
      if (!best || d < best.distance) best = { x: o.x, z: o.z, distance: d };
    }
    return best;
  }
}

export const POLICE_SPAWN = { x: PLAYER_SPAWN.x, z: PLAYER_SPAWN.z };
