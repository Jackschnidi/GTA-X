// Waffensystem: leuchtende Geschosse (Objekt-Pool) und Einschlag-/Mündungsblitze.
// Die Trefferprüfung delegiert das System an eine hitTest-Funktion des Spiels.

import * as THREE from 'three/webgpu';

const MAX_SHOTS = 24;
const MAX_FLASHES = 10;
const SHOT_LIFETIME = 1.6; // s
const FLASH_LIFETIME = 0.16; // s

interface Shot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  speed: number;
  life: number;
  color: number;
}

interface Flash {
  t: number;
  x: number;
  y: number;
  z: number;
  color: number;
  size: number;
}

export type HitTestFn = (
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
) => boolean;

export class WeaponSystem {
  readonly group = new THREE.Group();

  private readonly shots: Shot[] = [];
  private readonly flashes: Flash[] = [];
  private readonly shotMesh: THREE.InstancedMesh;
  private readonly flashMesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor() {
    this.group.name = 'Weapons';

    const shotGeo = new THREE.SphereGeometry(0.11, 8, 6);
    const shotMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.shotMesh = new THREE.InstancedMesh(shotGeo, shotMat, MAX_SHOTS);
    this.shotMesh.name = 'Shots';
    this.shotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shotMesh.frustumCulled = false;
    this.shotMesh.castShadow = false;
    this.shotMesh.receiveShadow = false;
    for (let i = 0; i < MAX_SHOTS; i++) {
      this.shots.push({ active: false, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, speed: 0, life: 0, color: 0xffffff });
      this.shotMesh.setColorAt(i, this.tmpColor.setHex(0xffffff));
    }
    this.group.add(this.shotMesh);

    const flashGeo = new THREE.SphereGeometry(0.5, 8, 6);
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.flashMesh = new THREE.InstancedMesh(flashGeo, flashMat, MAX_FLASHES);
    this.flashMesh.name = 'ShotFlashes';
    this.flashMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.flashMesh.frustumCulled = false;
    this.flashMesh.castShadow = false;
    this.flashMesh.receiveShadow = false;
    for (let i = 0; i < MAX_FLASHES; i++) {
      this.flashes.push({ t: 0, x: 0, y: 0, z: 0, color: 0xffffff, size: 1 });
      this.flashMesh.setColorAt(i, this.tmpColor.setHex(0xffffff));
    }
    this.group.add(this.flashMesh);

    this.hideAll();
  }

  get activeCount(): number {
    let n = 0;
    for (const s of this.shots) if (s.active) n++;
    return n;
  }

  get flashCount(): number {
    let n = 0;
    for (const f of this.flashes) if (f.t > 0) n++;
    return n;
  }

  /** Startet ein Geschoss von (ox,oy,oz) in Richtung (dx,dy,dz). */
  fire(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, color: number, speed: number): void {
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return;
    const nx = dx / len;
    const ny = dy / len;
    const nz = dz / len;

    // Freien Platz suchen, sonst das älteste Geschoss ersetzen.
    let idx = this.shots.findIndex((s) => !s.active);
    if (idx < 0) {
      let oldest = 0;
      let minLife = Infinity;
      for (let i = 0; i < this.shots.length; i++) {
        const l = this.shots[i]!.life;
        if (l < minLife) {
          minLife = l;
          oldest = i;
        }
      }
      idx = oldest;
    }
    const s = this.shots[idx]!;
    s.active = true;
    s.x = ox + nx * 0.35;
    s.y = oy + ny * 0.35;
    s.z = oz + nz * 0.35;
    s.dx = nx;
    s.dy = ny;
    s.dz = nz;
    s.speed = Math.max(1, speed);
    s.life = SHOT_LIFETIME;
    s.color = color;
    this.shotMesh.setColorAt(idx, this.tmpColor.setHex(color));
    if (this.shotMesh.instanceColor) this.shotMesh.instanceColor.needsUpdate = true;
    this.writeShot(idx);
    this.shotMesh.instanceMatrix.needsUpdate = true;

    // Kleiner Mündungsblitz am Startpunkt.
    this.spawnFlash(s.x, s.y, s.z, color, 0.55);
  }

  /** Bewegt alle Geschosse und prüft Treffer über hitTest. */
  update(dt: number, nowMs: number, hitTest: HitTestFn): void {
    void nowMs;
    let shotsDirty = false;
    let colorsDirty = false;

    for (let i = 0; i < this.shots.length; i++) {
      const s = this.shots[i]!;
      if (!s.active) continue;
      const step = s.speed * dt;
      const hit = hitTest(s.x, s.y, s.z, s.dx, s.dy, s.dz, step);
      if (hit) {
        // Einschlag etwas vor dem Ende der Frame-Strecke.
        this.spawnFlash(s.x + s.dx * step * 0.85, s.y + s.dy * step * 0.85, s.z + s.dz * step * 0.85, s.color, 1.25);
        s.active = false;
        s.life = 0;
        shotsDirty = true;
        this.hideShot(i);
        continue;
      }
      s.x += s.dx * step;
      s.y += s.dy * step;
      s.z += s.dz * step;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        s.life = 0;
        this.hideShot(i);
      } else {
        this.dummy.position.set(s.x, s.y, s.z);
        this.dummy.rotation.set(0, 0, 0);
        // Leicht in Flugrichtung strecken, damit die Spur sichtbar ist.
        this.dummy.scale.set(1, 1, 1 + Math.min(3.5, s.speed * 0.035));
        this.dummy.quaternion.setFromUnitVectors(UP, this.tmpDir.set(s.dx, s.dy, s.dz));
        this.dummy.updateMatrix();
        this.shotMesh.setMatrixAt(i, this.dummy.matrix);
      }
      shotsDirty = true;
    }

    // Blitze altern lassen
    let flashesDirty = false;
    for (let i = 0; i < this.flashes.length; i++) {
      const f = this.flashes[i]!;
      if (f.t <= 0) continue;
      f.t = Math.max(0, f.t - dt);
      if (f.t <= 0) {
        this.dummy.position.set(0, -999, 0);
        this.dummy.quaternion.identity();
        this.dummy.scale.set(0.0001, 0.0001, 0.0001);
        this.dummy.updateMatrix();
        this.flashMesh.setMatrixAt(i, this.dummy.matrix);
      } else {
        const k = f.t / FLASH_LIFETIME;
        const sc = f.size * (1.7 - k * 0.9);
        this.dummy.position.set(f.x, f.y, f.z);
        this.dummy.quaternion.identity();
        this.dummy.scale.set(sc, sc, sc);
        this.dummy.updateMatrix();
        this.flashMesh.setMatrixAt(i, this.dummy.matrix);
        this.flashMesh.setColorAt(i, this.tmpColor.setHex(f.color));
        colorsDirty = true;
      }
      flashesDirty = true;
    }

    if (shotsDirty) this.shotMesh.instanceMatrix.needsUpdate = true;
    if (colorsDirty && this.flashMesh.instanceColor) this.flashMesh.instanceColor.needsUpdate = true;
    if (flashesDirty) this.flashMesh.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------ intern

  private readonly tmpDir = new THREE.Vector3();

  private spawnFlash(x: number, y: number, z: number, color: number, size: number): void {
    let slot = this.flashes.findIndex((f) => f.t <= 0);
    if (slot < 0) {
      // Kürzesten Blitz ersetzen.
      let minT = Infinity;
      for (let i = 0; i < this.flashes.length; i++) {
        const t = this.flashes[i]!.t;
        if (t < minT) {
          minT = t;
          slot = i;
        }
      }
    }
    const f = this.flashes[slot]!;
    f.t = FLASH_LIFETIME;
    f.x = x;
    f.y = y;
    f.z = z;
    f.color = color;
    f.size = size;
  }

  private writeShot(i: number): void {
    const s = this.shots[i]!;
    this.dummy.position.set(s.x, s.y, s.z);
    this.dummy.quaternion.setFromUnitVectors(UP, this.tmpDir.set(s.dx, s.dy, s.dz));
    this.dummy.scale.set(1, 1, 1 + Math.min(3.5, s.speed * 0.035));
    this.dummy.updateMatrix();
    this.shotMesh.setMatrixAt(i, this.dummy.matrix);
  }

  private hideShot(i: number): void {
    this.dummy.position.set(0, -999, 0);
    this.dummy.quaternion.identity();
    this.dummy.scale.set(0.0001, 0.0001, 0.0001);
    this.dummy.updateMatrix();
    this.shotMesh.setMatrixAt(i, this.dummy.matrix);
  }

  private hideAll(): void {
    for (let i = 0; i < MAX_SHOTS; i++) this.hideShot(i);
    this.shotMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < MAX_FLASHES; i++) {
      this.dummy.position.set(0, -999, 0);
      this.dummy.quaternion.identity();
      this.dummy.scale.set(0.0001, 0.0001, 0.0001);
      this.dummy.updateMatrix();
      this.flashMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.flashMesh.instanceMatrix.needsUpdate = true;
  }
}

const UP = new THREE.Vector3(0, 1, 0);
