// Spielfigur: prozedurales Modell (detaillierte Figur mit Kleidung, Gesicht und
// Schuhen), Lauf-/Sprunganimation und kinematischer Controller (Höhenfeld + Kisten).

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
  default: { shirt: 0x2f5d8c, pants: 0x232a36, shoes: 0x2b2b2e, hair: 0x3b2f2f, accent: null },
  street: { shirt: 0xc4622c, pants: 0x2c2e36, shoes: 0xe2e2de, hair: 0x1c1917, accent: 0xff8a3d },
  neon: { shirt: 0x7e2c6e, pants: 0x1c2532, shoes: 0x2e6f7d, hair: 0x3b1d4a, accent: 0xff3fd0 },
  polar: { shirt: 0x3f8fb0, pants: 0xd3dbe3, shoes: 0x1e3a8a, hair: 0xa9bcc8, accent: 0x22e6ff },
  formal: { shirt: 0x1c2532, pants: 0x0e1118, shoes: 0x1f1f1f, hair: 0x111111, accent: 0xc9a23f },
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
  /** Sitzt in einem Fahrzeug (Motorrad). */
  seated = false;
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
    const std = (color: number, roughness: number, metalness: number): THREE.MeshStandardMaterial =>
      new THREE.MeshStandardMaterial({ color, roughness, metalness });

    const skin = std(0xe8b890, 0.62, 0.02);
    const shirt = std(0x2f5d8c, 0.78, 0.03);
    const shirtTrim = std(0x243f5e, 0.8, 0.03);
    shirtTrim.side = THREE.DoubleSide;
    const pants = std(0x232a36, 0.82, 0.03);
    const shoe = std(0x2b2b2e, 0.68, 0.06);
    const sole = std(0xb9b6ae, 0.85, 0.02);
    const hair = std(0x3b2f2f, 0.85, 0.0);
    this.shirtMat = shirt;
    this.pantsMat = pants;
    this.shoeMat = shoe;
    this.hairMat = hair;
    const accent = std(0x9aa4ad, 0.38, 0.55);
    this.accentMat = accent;
    const dark = std(0x20252d, 0.55, 0.45);
    const eyeWhite = std(0xe9e4dc, 0.4, 0.0);
    const eyeDark = std(0x1b1512, 0.35, 0.0);
    const lip = std(0xa86a5a, 0.7, 0.0);
    const glow = new THREE.MeshStandardMaterial({
      color: 0x0e2a33,
      emissive: 0x35e6ff,
      emissiveIntensity: 1.1,
      roughness: 0.35,
    });

    const add = (
      parent: THREE.Object3D,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      sx = 1,
      sy = 1,
      sz = 1,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      if (sx !== 1 || sy !== 1 || sz !== 1) mesh.scale.set(sx, sy, sz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // --- Becken, Gürtel
    add(this.body, new THREE.CylinderGeometry(0.182, 0.168, 0.22, 22), pants, 0, 0.95, 0, 1.04, 1, 0.78);
    add(this.body, new THREE.CylinderGeometry(0.186, 0.184, 0.05, 22), dark, 0, 1.06, 0, 1.04, 1, 0.79);
    add(this.body, new THREE.BoxGeometry(0.055, 0.048, 0.02), accent, 0, 1.06, 0.148);
    // Hosentaschen-Andeutung
    for (const sx of [-1, 1]) {
      add(this.body, new THREE.BoxGeometry(0.012, 0.1, 0.06), shirtTrim, sx * 0.185, 0.95, 0.02);
    }

    // --- Bauch / Jacke unten
    const abdomenGeo = new THREE.CapsuleGeometry(0.172, 0.14, 8, 22);
    abdomenGeo.scale(1.06, 1, 0.78);
    add(this.body, abdomenGeo, shirt, 0, 1.15, 0);
    // Jackensaum
    add(this.body, new THREE.CylinderGeometry(0.188, 0.19, 0.06, 22), shirtTrim, 0, 1.07, 0, 1.05, 1, 0.79);

    // --- Brustkorb (wird beim Atmen leicht skaliert)
    const chestGeo = new THREE.CapsuleGeometry(0.2, 0.18, 10, 26);
    chestGeo.scale(1.1, 1, 0.8);
    this.chest = add(this.body, chestGeo, shirt, 0, 1.36, 0);
    // Reissverschluss + Bund
    add(this.body, new THREE.BoxGeometry(0.018, 0.42, 0.014), accent, 0, 1.3, 0.158);
    add(this.body, new THREE.BoxGeometry(0.026, 0.03, 0.02), dark, 0, 1.505, 0.15);
    // Jackentaschen
    for (const sx of [-1, 1]) {
      add(this.body, new THREE.BoxGeometry(0.085, 0.022, 0.014), shirtTrim, sx * 0.1, 1.13, 0.142);
      add(this.body, new THREE.BoxGeometry(0.085, 0.018, 0.014), shirtTrim, sx * 0.105, 1.4, 0.152);
    }
    // Schultern
    for (const sx of [-1, 1]) {
      add(this.body, new THREE.SphereGeometry(0.1, 20, 16), shirt, sx * 0.238, 1.46, 0, 1.05, 0.92, 0.9);
    }
    // Kragen (offener Stehkragen)
    const collarGeo = new THREE.CylinderGeometry(0.088, 0.118, 0.085, 22, 1, true);
    add(this.body, collarGeo, shirtTrim, 0, 1.625, 0);
    // Kragen-Revers
    for (const sx of [-1, 1]) {
      add(this.body, new THREE.BoxGeometry(0.05, 0.13, 0.02), shirtTrim, sx * 0.068, 1.555, 0.132, 1, 1, 1);
    }

    // --- Hals
    add(this.body, new THREE.CylinderGeometry(0.05, 0.06, 0.11, 18), skin, 0, 1.65, 0);

    // --- Kopf
    const headGeo = new THREE.SphereGeometry(0.108, 30, 22);
    headGeo.scale(0.94, 1.12, 1.0);
    add(this.body, headGeo, skin, 0, 1.765, 0);
    // Kinn / Kiefer
    add(this.body, new THREE.SphereGeometry(0.072, 20, 14), skin, 0, 1.712, 0.036, 1.0, 0.86, 0.92);
    // Wangenknochen
    for (const sx of [-1, 1]) {
      add(this.body, new THREE.SphereGeometry(0.04, 14, 10), skin, sx * 0.055, 1.752, 0.062, 1, 0.8, 0.8);
    }
    // Nase
    add(this.body, new THREE.BoxGeometry(0.026, 0.05, 0.036), skin, 0, 1.752, 0.108);
    add(this.body, new THREE.SphereGeometry(0.017, 12, 10), skin, 0, 1.732, 0.116);
    // Ohren
    for (const sx of [-1, 1]) {
      add(this.body, new THREE.SphereGeometry(0.024, 14, 12), skin, sx * 0.103, 1.762, 0.004, 0.55, 1.15, 0.85);
    }
    // Augen, Brauen
    for (const sx of [-1, 1]) {
      add(this.body, new THREE.SphereGeometry(0.017, 16, 12), eyeWhite, sx * 0.04, 1.785, 0.09, 1.15, 0.72, 0.6);
      add(this.body, new THREE.SphereGeometry(0.009, 12, 10), eyeDark, sx * 0.04, 1.785, 0.099);
      add(this.body, new THREE.BoxGeometry(0.042, 0.009, 0.014), hair, sx * 0.042, 1.812, 0.094, 1, 1, 1).rotation.z = sx * -0.12;
    }
    // Mund
    add(this.body, new THREE.BoxGeometry(0.044, 0.009, 0.012), lip, 0, 1.7, 0.1);
    add(this.body, new THREE.BoxGeometry(0.05, 0.006, 0.01), lip, 0, 1.71, 0.099);

    // --- Haare (Kappe, Hinterkopf, Seiten)
    const hairCap = new THREE.SphereGeometry(0.114, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.58);
    hairCap.scale(0.97, 1.12, 1.03);
    add(this.body, hairCap, hair, 0, 1.772, 0);
    add(this.body, new THREE.SphereGeometry(0.098, 20, 14), hair, 0, 1.752, -0.035, 0.95, 1.0, 0.75);
    for (const sx of [-1, 1]) {
      add(this.body, new THREE.BoxGeometry(0.018, 0.075, 0.075), hair, sx * 0.1, 1.762, -0.005);
    }
    // Pony / Haarlinie
    add(this.body, new THREE.BoxGeometry(0.16, 0.03, 0.035), hair, 0, 1.858, 0.065, 1, 1, 1).rotation.x = 0.35;

    // --- Arme (Schultergelenk -> Oberarm -> Ellbogen -> Unterarm -> Hand)
    const buildArm = (side: number): THREE.Group => {
      const arm = new THREE.Group();
      arm.position.set(side * 0.256, 1.462, 0);
      arm.rotation.z = side * 0.085;
      // Schulterkappe
      add(arm, new THREE.SphereGeometry(0.078, 18, 14), shirt, 0, -0.005, 0);
      // Oberarm
      add(arm, new THREE.CapsuleGeometry(0.06, 0.2, 8, 16), shirt, 0, -0.15, 0);
      // Ellbogen
      add(arm, new THREE.SphereGeometry(0.058, 16, 12), shirt, 0, -0.295, 0);
      // Unterarm
      add(arm, new THREE.CapsuleGeometry(0.05, 0.19, 8, 16), shirt, 0, -0.42, 0);
      // Manschette
      add(arm, new THREE.CylinderGeometry(0.052, 0.05, 0.045, 16), shirtTrim, 0, -0.53, 0);
      // Hand (Handfläche, Finger, Daumen)
      add(arm, new THREE.SphereGeometry(0.046, 16, 12), skin, 0, -0.585, 0.004, 0.82, 1.1, 0.62);
      add(arm, new THREE.BoxGeometry(0.06, 0.07, 0.036), skin, 0, -0.625, 0.012);
      add(arm, new THREE.CapsuleGeometry(0.015, 0.035, 4, 10), skin, -side * 0.036, -0.59, 0.03).rotation.z = side * 0.5;
      return arm;
    };
    this.armL = buildArm(-1);
    this.armR = buildArm(1);

    // --- Waffe in der rechten Hand
    this.gun = new THREE.Group();
    this.gun.position.set(0, -0.605, 0.085);
    // Griff
    add(this.gun, new THREE.BoxGeometry(0.058, 0.19, 0.085), dark, 0, -0.1, -0.03).rotation.x = -0.18;
    add(this.gun, new THREE.BoxGeometry(0.062, 0.03, 0.1), dark, 0, -0.19, -0.045);
    // Schlitten / Rahmen
    add(this.gun, new THREE.BoxGeometry(0.058, 0.07, 0.3), dark, 0, 0.025, 0.11);
    add(this.gun, new THREE.BoxGeometry(0.05, 0.028, 0.34), dark, 0, 0.065, 0.13);
    // Lauf
    add(this.gun, new THREE.CylinderGeometry(0.02, 0.02, 0.14, 14), dark, 0, 0.03, 0.3).rotation.x = Math.PI / 2;
    // Mündungsblitz-Leiste
    add(this.gun, new THREE.BoxGeometry(0.03, 0.02, 0.22), glow, 0, 0.055, 0.14);
    // Abzugsbügel
    add(this.gun, new THREE.BoxGeometry(0.02, 0.045, 0.05), dark, 0, -0.035, 0.035);
    this.gun.visible = false;
    this.armR.add(this.gun);
    this.body.add(this.armL, this.armR);

    // --- Beine (Hüftgelenk -> Oberschenkel -> Knie -> Unterschenkel -> Schuh)
    const buildLeg = (side: number): THREE.Group => {
      const leg = new THREE.Group();
      leg.position.set(side * 0.108, 0.93, 0);
      // Hüftkugel
      add(leg, new THREE.SphereGeometry(0.094, 18, 14), pants, 0, 0, 0, 1.0, 1.0, 0.92);
      // Oberschenkel
      add(leg, new THREE.CapsuleGeometry(0.088, 0.21, 8, 18), pants, 0, -0.2, 0);
      // Knie
      add(leg, new THREE.SphereGeometry(0.078, 16, 12), pants, 0, -0.42, 0.004);
      // Unterschenkel
      add(leg, new THREE.CapsuleGeometry(0.072, 0.225, 8, 18), pants, 0, -0.565, 0);
      // Hosenaufschlag
      add(leg, new THREE.CylinderGeometry(0.076, 0.08, 0.05, 18), pants, 0, -0.765, 0);
      // Schuh: Oberteil, Zehenkappe, Ferse, Sohle, Schnürung
      add(leg, new THREE.BoxGeometry(0.102, 0.085, 0.21), shoe, 0, -0.835, 0.035);
      add(leg, new THREE.SphereGeometry(0.056, 18, 14), shoe, 0, -0.842, 0.152, 0.93, 0.78, 1.05);
      add(leg, new THREE.SphereGeometry(0.05, 14, 12), shoe, 0, -0.828, -0.062, 0.95, 0.95, 0.8);
      add(leg, new THREE.BoxGeometry(0.112, 0.03, 0.3), sole, 0, -0.885, 0.052);
      add(leg, new THREE.BoxGeometry(0.07, 0.012, 0.1), shirtTrim, 0, -0.79, 0.05);
      return leg;
    };
    this.legL = buildLeg(-1);
    this.legR = buildLeg(1);
    this.body.add(this.legL, this.legR);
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

  /** Akzentfarbe des Anzugs (null = Standard-Stahl). */
  setAccent(color: number | null): void {
    this.accentMat.color.setHex(color ?? 0x9aa4ad);
    this.accentMat.emissive.setHex(color ?? 0x000000);
    this.accentMat.emissiveIntensity = color === null ? 0 : 0.35;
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
    this.accentMat.color.setHex(o.accent ?? 0x9aa4ad);
    this.accentMat.emissive.setHex(o.accent ?? 0x000000);
    this.accentMat.emissiveIntensity = o.accent === null ? 0 : 0.35;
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
    if (this.seated) {
      this.velocity.set(0, 0, 0);
      // Sitzhaltung: Beine angewinkelt, Arme vorn am Lenker.
      this.legL.rotation.x = damp(this.legL.rotation.x, -1.25, 14, dt);
      this.legR.rotation.x = damp(this.legR.rotation.x, -1.25, 14, dt);
      this.armL.rotation.x = damp(this.armL.rotation.x, -0.9, 14, dt);
      this.armR.rotation.x = damp(this.armR.rotation.x, -0.9, 14, dt);
      this.body.position.y = damp(this.body.position.y, 0, 18, dt);
      this.body.rotation.x = damp(this.body.rotation.x, 0.15, 10, dt);
      return;
    }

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
