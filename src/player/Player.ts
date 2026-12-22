// Spielfigur: prozedurales Modell, Lauf-/Sprunganimation und kinematischer
// Controller (Höhenfeld + Kisten). Ab Meilenstein 2/3 übernimmt Rapier Teile davon.

import * as THREE from 'three/webgpu';
import { WORLD } from '../core/config';
import type { TestTerrain } from '../world/TestTerrain';
import { PLAYER_SPAWN } from '../world/cityLayout';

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

const SPAWN_X = PLAYER_SPAWN.x;
const SPAWN_Z = PLAYER_SPAWN.z;

export interface OutfitColors {
  shirt: number;
  pants: number;
  shoes: number;
  hair: number;
  accent: number | null;
}

export const OUTFITS: Record<string, OutfitColors> = {
  default: { shirt: 0x2563eb, pants: 0x1f2937, shoes: 0x111827, hair: 0x3b2f2f, accent: null },
  street: { shirt: 0xff8a3d, pants: 0x2c2a33, shoes: 0xf2f5f7, hair: 0x1c1917, accent: 0xff8a3d },
  neon: { shirt: 0xff3fd0, pants: 0x1c2532, shoes: 0x2fe0ff, hair: 0x3b1d4a, accent: 0xff3fd0 },
  polar: { shirt: 0x22e6ff, pants: 0xdbe7f2, shoes: 0x1e3a8a, hair: 0x7dd3fc, accent: 0x22e6ff },
  formal: { shirt: 0x1c2532, pants: 0x0b1220, shoes: 0x2b2b2b, hair: 0x111111, accent: 0xffd23f },
};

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
  /** Sprung-Faktor durch Club-Getränke. */
  jumpMultiplier = 1;
  /** Seitliches Ausweichen der Schritte (betrunken: 0 = aus, 0.4 = Schwanken). */
  drunkDrift = 0;
  health = 100;
  maxHealth = 100;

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
  private shirtMat!: THREE.MeshStandardMaterial;
  private pantsMat!: THREE.MeshStandardMaterial;
  private shoeMat!: THREE.MeshStandardMaterial;
  private hairMat!: THREE.MeshStandardMaterial;
  private gun!: THREE.Group;
  private punchTimer = 0;
  private outfitId = 'default';

  constructor() {
    this.group.name = 'Player';
    this.buildModel();
    this.group.add(this.body);
  }

  // ---------------------------------------------------------------- Modell

  private buildModel(): void {
    const skin = new THREE.MeshStandardMaterial({ color: 0xf1c9a5, roughness: 0.6, metalness: 0.02 });
    const shirt = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.55, metalness: 0.05 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.6, metalness: 0.05 });
    const shoe = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.7, metalness: 0.1 });
    const hair = new THREE.MeshStandardMaterial({ color: 0x3b2f2f, roughness: 0.8, metalness: 0.0 });
    this.shirtMat = shirt;
    this.pantsMat = pants;
    this.shoeMat = shoe;
    this.hairMat = hair;
    const accent = new THREE.MeshStandardMaterial({ color: 0x16b5a8, roughness: 0.42, metalness: 0.15 });
    this.accentMat = accent;
    const dark = new THREE.MeshStandardMaterial({ color: 0x1c2532, roughness: 0.55, metalness: 0.35 });
    const glow = new THREE.MeshStandardMaterial({
      color: 0x0e2a33,
      emissive: 0x35e6ff,
      emissiveIntensity: 1.2,
      roughness: 0.35,
    });

    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // Rumpf / Shirt
    this.chest = add(this.body, new THREE.CapsuleGeometry(0.22, 0.5, 6, 14), shirt, 0, 1.22, 0);
    add(this.body, new THREE.BoxGeometry(0.34, 0.18, 0.22), shirt, 0, 0.92, 0);

    // Kopf
    add(this.body, new THREE.SphereGeometry(0.17, 20, 14), skin, 0, 1.75, 0);
    add(this.body, new THREE.SphereGeometry(0.18, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), hair, 0, 1.8, 0);

    // Arme
    const armGeo = new THREE.CapsuleGeometry(0.06, 0.42, 4, 10);
    const handGeo = new THREE.SphereGeometry(0.075, 10, 8);
    this.armL = new THREE.Group();
    this.armL.position.set(-0.3, 1.46, 0);
    this.armL.rotation.z = -0.06;
    add(this.armL, armGeo, skin, 0, -0.26, 0);
    add(this.armL, handGeo, skin, 0, -0.52, 0);
    this.armR = new THREE.Group();
    this.armR.position.set(0.3, 1.46, 0);
    this.armR.rotation.z = 0.06;
    add(this.armR, armGeo, skin, 0, -0.26, 0);
    add(this.armR, handGeo, skin, 0, -0.52, 0);
    this.gun = new THREE.Group();
    this.gun.position.set(0, -0.56, 0.12);
    // Griff
    add(this.gun, new THREE.BoxGeometry(0.08, 0.22, 0.12), dark, 0, -0.12, -0.04);
    // Schlitten / Lauf
    add(this.gun, new THREE.BoxGeometry(0.07, 0.09, 0.34), dark, 0, 0.02, 0.16);
    add(this.gun, new THREE.BoxGeometry(0.055, 0.06, 0.26), dark, 0, -0.02, 0.2);
    // Mündungsblitz-Leiste
    add(this.gun, new THREE.BoxGeometry(0.04, 0.03, 0.28), glow, 0, 0.015, 0.18);
    this.gun.visible = false;
    this.armR.add(this.gun);
    this.body.add(this.armL, this.armR);

    // Beine
    const legGeo = new THREE.CapsuleGeometry(0.085, 0.48, 4, 10);
    const shoeGeo = new THREE.BoxGeometry(0.18, 0.14, 0.3);
    for (const side of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(side * 0.11, 0.88, 0);
      add(leg, legGeo, pants, 0, -0.32, 0);
      add(leg, shoeGeo, shoe, 0, -0.78, 0.05);
      this.body.add(leg);
      if (side < 0) this.legL = leg;
      else this.legR = leg;
    }
  }

  // ------------------------------------------------------------ Steuerung

  reset(terrain: TestTerrain): void {
    this.health = this.maxHealth;
    this.position.set(SPAWN_X, terrain.supportHeightAt(SPAWN_X, SPAWN_Z, RADIUS, 100, 0), SPAWN_Z);
    this.velocity.set(0, 0, 0);
    this.yaw = PLAYER_SPAWN.yaw;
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

  /** Kleiderladen: Outfit (Farben) wechseln. */
  setOutfit(id: string): void {
    const o = OUTFITS[id] ?? OUTFITS.default!;
    this.outfitId = OUTFITS[id] ? id : 'default';
    this.shirtMat.color.setHex(o.shirt);
    this.pantsMat.color.setHex(o.pants);
    this.shoeMat.color.setHex(o.shoes);
    this.hairMat.color.setHex(o.hair);
    this.accentMat.color.setHex(o.accent ?? 0x16b5a8);
    this.accentMat.emissive.setHex(o.accent ?? 0x000000);
    this.accentMat.emissiveIntensity = o.accent === null ? 0 : 0.45;
  }

  getOutfit(): string {
    return this.outfitId;
  }

  /** Startet die Schlaganimation. */
  punch(): void {
    this.punchTimer = 0.36;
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

  takeDamage(amount: number): void {
    this.health = Math.max(0, this.health - amount);
    if (this.health <= 0) {
      // Respawn handled by Game.
    }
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
    if (this.drunkDrift > 0 && (Math.abs(wx) > 1e-4 || Math.abs(wz) > 1e-4)) {
      // Betrunken: der Schritt weicht seitlich aus (Schwanken).
      const weave = Math.sin(this.elapsed * 2.6) * this.drunkDrift;
      wx += rx * weave;
      wz += rz * weave;
    }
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
      this.velocity.y = JUMP_SPEED * this.jumpMultiplier;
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

    // Schlaganimation: rechter Arm fährt schnell nach vorn und zurück.
    let twist = 0;
    if (this.punchTimer > 0) {
      this.punchTimer = Math.max(0, this.punchTimer - dt);
      const p = 1 - this.punchTimer / 0.36; // 0..1
      const swing = Math.sin(Math.PI * Math.min(1, p * 1.15));
      armRTarget = -1.75 * swing;
      twist = 0.28 * swing;
    }

    this.legL.rotation.x = damp(this.legL.rotation.x, legLTarget, 14, dt);
    this.legR.rotation.x = damp(this.legR.rotation.x, legRTarget, 14, dt);
    this.armL.rotation.x = damp(this.armL.rotation.x, armLTarget, 14, dt);
    this.armR.rotation.x = damp(this.armR.rotation.x, armRTarget, this.punchTimer > 0 ? 28 : 14, dt);
    this.body.position.y = damp(this.body.position.y, bodyY, 18, dt);
    this.body.rotation.x = damp(this.body.rotation.x, lean, 10, dt);
    this.body.rotation.y = damp(this.body.rotation.y, twist, this.punchTimer > 0 ? 26 : 12, dt);

    // Brustkorb hebt und senkt sich beim Atmen leicht.
    const breathe = 1 + Math.sin(this.elapsed * 1.7) * 0.012;
    this.chest.scale.set(1, breathe, 1);
  }
}
