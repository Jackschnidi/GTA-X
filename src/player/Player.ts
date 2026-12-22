// Spielfigur: prozedurales Modell, Lauf-/Sprunganimation und kinematischer
// Controller (Höhenfeld + Kisten). Ab Meilenstein 2/3 übernimmt Rapier Teile davon.

import * as THREE from 'three/webgpu';
import { WORLD } from '../core/config';
import type { TestTerrain } from '../world/TestTerrain';

export interface PlayerInput {
  moveX: number;
  moveZ: number;
  sprint: boolean;
  jump: boolean;
}

export const IDLE_INPUT: PlayerInput = { moveX: 0, moveZ: 0, sprint: false, jump: false };

const WALK_SPEED = 4.6;
const RUN_SPEED = 8.8;
const JUMP_SPEED = 8.4;
const GRAVITY = 24;
const RADIUS = 0.42;
const HEIGHT = 1.85;
const STEP_HEIGHT = 0.65;
const GROUND_ACCEL = 55;
const AIR_ACCEL = 14;
const COYOTE_TIME = 0.12;
const JUMP_BUFFER = 0.12;

const SPAWN_X = -2;
const SPAWN_Z = 46;

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

export class Player {
  readonly group = new THREE.Group();
  readonly position = new THREE.Vector3(SPAWN_X, 0, SPAWN_Z);
  readonly velocity = new THREE.Vector3();
  /** Blickrichtung um die Hochachse; Modell schaut in Richtung (sin yaw, 0, cos yaw). */
  yaw = Math.PI;
  onGround = true;
  horizontalSpeed = 0;
  landImpact = 0;
  /** Tempo-Faktor durch Energydrink/Essen aus den Läden. */
  speedMultiplier = 1;

  private coyote = 0;
  private jumpBuffer = 0;
  private animPhase = 0;
  private elapsed = 0;

  private body = new THREE.Group();
  private legL!: THREE.Group;
  private legR!: THREE.Group;
  private armL!: THREE.Group;
  private armR!: THREE.Group;
  private chest!: THREE.Mesh;
  private accentMat!: THREE.MeshStandardMaterial;
  private gun!: THREE.Group;

  constructor() {
    this.group.name = 'Player';
    this.buildModel();
    this.group.add(this.body);
  }

  // ---------------------------------------------------------------- Modell

  private buildModel(): void {
    const suit = new THREE.MeshStandardMaterial({ color: 0xe9edf2, roughness: 0.5, metalness: 0.08 });
    const accent = new THREE.MeshStandardMaterial({ color: 0x16b5a8, roughness: 0.42, metalness: 0.15 });
    this.accentMat = accent;
    const dark = new THREE.MeshStandardMaterial({ color: 0x1c2532, roughness: 0.55, metalness: 0.35 });
    const glow = new THREE.MeshStandardMaterial({
      color: 0x0e2a33,
      emissive: 0x35e6ff,
      emissiveIntensity: 2.2,
      roughness: 0.35,
    });

    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // Rumpf
    add(this.body, new THREE.BoxGeometry(0.38, 0.2, 0.27), dark, 0, 0.88, 0);
    this.chest = add(this.body, new THREE.CapsuleGeometry(0.25, 0.44, 6, 14), suit, 0, 1.2, 0);
    add(this.body, new THREE.BoxGeometry(0.16, 0.055, 0.05), glow, 0, 1.37, 0.232);

    // Kopf mit Visier
    add(this.body, new THREE.CylinderGeometry(0.09, 0.1, 0.12, 10), dark, 0, 1.62, 0);
    add(this.body, new THREE.SphereGeometry(0.185, 20, 14), suit, 0, 1.77, 0);
    add(this.body, new THREE.BoxGeometry(0.27, 0.085, 0.1), glow, 0, 1.79, 0.135);
    const podGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.07, 10);
    podGeo.rotateZ(Math.PI / 2);
    add(this.body, podGeo, accent, 0.185, 1.77, 0);
    add(this.body, podGeo, accent, -0.185, 1.77, 0);

    // Jetpack-Rucksack
    add(this.body, new THREE.BoxGeometry(0.36, 0.46, 0.2), dark, 0, 1.22, -0.3);
    add(this.body, new THREE.BoxGeometry(0.05, 0.28, 0.03), glow, 0.09, 1.24, -0.41);
    add(this.body, new THREE.BoxGeometry(0.05, 0.28, 0.03), glow, -0.09, 1.24, -0.41);
    const nozzleGeo = new THREE.CylinderGeometry(0.06, 0.085, 0.2, 10);
    const flameGeo = new THREE.ConeGeometry(0.055, 0.24, 8);
    flameGeo.rotateX(Math.PI);
    for (const sx of [-0.1, 0.1]) {
      add(this.body, nozzleGeo, dark, sx, 0.95, -0.31);
      add(this.body, flameGeo, glow, sx, 0.74, -0.31);
    }

    // Schulterpolster
    const padGeo = new THREE.SphereGeometry(0.115, 12, 10);
    add(this.body, padGeo, accent, 0.33, 1.47, 0);
    add(this.body, padGeo, accent, -0.33, 1.47, 0);

    // Arme
    const armGeo = new THREE.CapsuleGeometry(0.075, 0.4, 4, 10);
    const handGeo = new THREE.SphereGeometry(0.09, 10, 8);
    this.armL = new THREE.Group();
    this.armL.position.set(-0.34, 1.46, 0);
    this.armL.rotation.z = -0.09;
    add(this.armL, armGeo, suit, 0, -0.26, 0);
    add(this.armL, handGeo, dark, 0, -0.52, 0);
    this.armR = new THREE.Group();
    this.armR.position.set(0.34, 1.46, 0);
    this.armR.rotation.z = 0.09;
    add(this.armR, armGeo, suit, 0, -0.26, 0);
    add(this.armR, handGeo, dark, 0, -0.52, 0);
    // Plasmawaffe in der rechten Hand (nur sichtbar, wenn im Laden gekauft).
    this.gun = new THREE.Group();
    this.gun.position.set(0, -0.56, 0.12);
    add(this.gun, new THREE.BoxGeometry(0.09, 0.11, 0.34), dark, 0, 0, 0.1);
    add(this.gun, new THREE.BoxGeometry(0.06, 0.05, 0.22), glow, 0, 0.012, 0.32);
    this.gun.visible = false;
    this.armR.add(this.gun);
    this.body.add(this.armL, this.armR);

    // Beine
    const legGeo = new THREE.CapsuleGeometry(0.1, 0.46, 4, 10);
    const bootGeo = new THREE.BoxGeometry(0.2, 0.17, 0.34);
    const kneeGeo = new THREE.SphereGeometry(0.085, 10, 8);
    for (const side of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(side * 0.13, 0.86, 0);
      add(leg, legGeo, suit, 0, -0.32, 0);
      add(leg, kneeGeo, accent, 0, -0.33, 0.075);
      add(leg, bootGeo, dark, 0, -0.77, 0.05);
      this.body.add(leg);
      if (side < 0) this.legL = leg;
      else this.legR = leg;
    }
  }

  // ------------------------------------------------------------ Steuerung

  reset(terrain: TestTerrain): void {
    this.position.set(SPAWN_X, terrain.supportHeightAt(SPAWN_X, SPAWN_Z, RADIUS, 100, 0), SPAWN_Z);
    this.velocity.set(0, 0, 0);
    this.yaw = Math.PI;
    this.onGround = true;
    this.horizontalSpeed = 0;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.syncTransform();
  }

  /** Akzentfarbe des Anzugs (null = Standard-Türkis). */
  setAccent(color: number | null): void {
    this.accentMat.color.setHex(color ?? 0x16b5a8);
    this.accentMat.emissive.setHex(color ?? 0x000000);
    this.accentMat.emissiveIntensity = color === null ? 0 : 0.45;
  }

  /** Zeigt oder verbirgt die Waffe in der rechten Hand. */
  setGunVisible(visible: boolean): void {
    this.gun.visible = visible;
  }

  /** Setzt die Spielfigur direkt an eine Position (z. B. neben das Auto). */
  placeAt(x: number, y: number, z: number): void {
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
    this.onGround = false;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.syncTransform();
  }

  teleport(x: number, z: number, terrain: TestTerrain, y?: number): void {
    this.position.set(x, y ?? terrain.supportHeightAt(x, z, RADIUS, 100, 0), z);
    this.velocity.set(0, 0, 0);
    this.onGround = true;
    this.syncTransform();
  }

  update(dt: number, input: PlayerInput, terrain: TestTerrain, cameraYaw: number): void {
    this.elapsed += dt;

    // --- Wunschrichtung relativ zur Kamera
    const fx = -Math.sin(cameraYaw);
    const fz = -Math.cos(cameraYaw);
    const rx = Math.cos(cameraYaw);
    const rz = -Math.sin(cameraYaw);
    let wx = fx * input.moveZ + rx * input.moveX;
    let wz = fz * input.moveZ + rz * input.moveX;
    const wl = Math.hypot(wx, wz);
    if (wl > 1) {
      wx /= wl;
      wz /= wl;
    }

    const maxSpeed = (input.sprint ? RUN_SPEED : WALK_SPEED) * this.speedMultiplier;
    const targetVx = wx * maxSpeed;
    const targetVz = wz * maxSpeed;

    // --- Beschleunigung / Abbremsen
    const accel = this.onGround ? GROUND_ACCEL : AIR_ACCEL;
    const dvx = targetVx - this.velocity.x;
    const dvz = targetVz - this.velocity.z;
    const dlen = Math.hypot(dvx, dvz);
    if (dlen > 1e-6) {
      const k = Math.min(1, (accel * dt) / dlen);
      this.velocity.x += dvx * k;
      this.velocity.z += dvz * k;
    }

    // --- Springen mit Coyote-Zeit und Eingabepuffer
    if (input.jump) this.jumpBuffer = JUMP_BUFFER;
    else this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    this.coyote = this.onGround ? COYOTE_TIME : Math.max(0, this.coyote - dt);
    if (this.jumpBuffer > 0 && this.coyote > 0) {
      this.velocity.y = JUMP_SPEED;
      this.onGround = false;
      this.coyote = 0;
      this.jumpBuffer = 0;
    }

    // --- Horizontale Bewegung und Kollision
    const prevFeetY = this.position.y;
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    terrain.resolveHorizontal(this.position, RADIUS, HEIGHT, STEP_HEIGHT);

    const lim = WORLD.playHalfSize;
    if (this.position.x > lim) {
      this.position.x = lim;
      if (this.velocity.x > 0) this.velocity.x = 0;
    } else if (this.position.x < -lim) {
      this.position.x = -lim;
      if (this.velocity.x < 0) this.velocity.x = 0;
    }
    if (this.position.z > lim) {
      this.position.z = lim;
      if (this.velocity.z > 0) this.velocity.z = 0;
    } else if (this.position.z < -lim) {
      this.position.z = -lim;
      if (this.velocity.z < 0) this.velocity.z = 0;
    }

    // --- Vertikale Bewegung
    if (this.onGround) this.velocity.y = -2;
    else this.velocity.y -= GRAVITY * dt;
    this.position.y += this.velocity.y * dt;

    const support = terrain.supportHeightAt(
      this.position.x,
      this.position.z,
      RADIUS,
      Math.max(prevFeetY, this.position.y),
      STEP_HEIGHT,
    );
    if (this.position.y <= support) {
      if (!this.onGround && this.velocity.y < -9) {
        this.landImpact = Math.min(1, -this.velocity.y / 22);
      }
      this.position.y = support;
      this.velocity.y = 0;
      this.onGround = true;
    } else {
      this.onGround = false;
    }

    // Sicherheitsnetz: unter der Welt wieder aufsetzen.
    if (this.position.y < -40) this.reset(terrain);

    // --- Blickrichtung folgt der Bewegung
    this.horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.horizontalSpeed > 0.6) {
      const targetYaw = Math.atan2(this.velocity.x, this.velocity.z);
      const diff = wrapAngle(targetYaw - this.yaw);
      this.yaw += diff * (1 - Math.exp(-dt * 11));
    }

    this.animate(dt);
    this.syncTransform();
  }

  private syncTransform(): void {
    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
  }

  // ------------------------------------------------------------- Animation

  private animate(dt: number): void {
    const sp = this.horizontalSpeed;
    const move = Math.min(1, sp / WALK_SPEED);
    const run = sp > WALK_SPEED * 1.05 ? 1 : 0;

    let legLTarget: number;
    let legRTarget: number;
    let armLTarget: number;
    let armRTarget: number;
    let bodyY: number;
    let lean: number;

    if (this.onGround) {
      this.animPhase += dt * (6.2 + sp * 1.05);
      const amp = (0.62 + 0.3 * run) * move;
      const s = Math.sin(this.animPhase) * amp;
      legLTarget = s;
      legRTarget = -s;
      armLTarget = -s * 0.85;
      armRTarget = s * 0.85;
      bodyY = Math.abs(Math.sin(this.animPhase)) * (0.045 + 0.025 * run) * move + Math.sin(this.elapsed * 1.7) * 0.008;
      lean = 0.04 * move + 0.07 * run * move;
    } else {
      legLTarget = 0.62;
      legRTarget = -0.32;
      armLTarget = -0.55;
      armRTarget = 0.4;
      bodyY = 0;
      lean = 0.05;
    }

    const k = 14;
    this.legL.rotation.x = damp(this.legL.rotation.x, legLTarget, k, dt);
    this.legR.rotation.x = damp(this.legR.rotation.x, legRTarget, k, dt);
    this.armL.rotation.x = damp(this.armL.rotation.x, armLTarget, k, dt);
    this.armR.rotation.x = damp(this.armR.rotation.x, armRTarget, k, dt);
    this.body.position.y = damp(this.body.position.y, bodyY, 18, dt);
    this.body.rotation.x = damp(this.body.rotation.x, lean, 10, dt);

    // Brustkorb hebt und senkt sich beim Atmen leicht.
    const breathe = 1 + Math.sin(this.elapsed * 1.7) * 0.012;
    this.chest.scale.set(1, breathe, 1);
  }
}
