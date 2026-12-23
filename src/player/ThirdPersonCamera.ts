// Third-Person-Kamera: Orbit um die Spielfigur, geglättet, mit Geländeschutz.

import * as THREE from 'three/webgpu';
import { clamp } from '../world/noise';
import { terrainHeight } from '../world/TestTerrain';

const MIN_PITCH = -0.42;
const MAX_PITCH = 1.15;
const MIN_DISTANCE = 3.6;
const MAX_DISTANCE = 13;

export class ThirdPersonCamera {
  yaw = 0;
  pitch = 0.26;
  distance = 7.5;
  aim = false;

  readonly focusPoint = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();
  private initialised = false;
  private shake = 0;
  private bounds: { minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number } | null = null;

  constructor(readonly camera: THREE.PerspectiveCamera) {}

  /** Hält die Kamera in einem Raum (für Innenräume wie Club/Werkstatt). null = keine Grenzen. */
  setBounds(bounds: { minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number } | null): void {
    this.bounds = bounds;
  }

  addLook(dx: number, dy: number): void {
    const sens = 0.0023;
    this.yaw -= dx * sens;
    this.pitch = clamp(this.pitch + dy * sens, MIN_PITCH, MAX_PITCH);
  }

  addZoom(delta: number): void {
    this.distance = clamp(this.distance + delta * 0.006, MIN_DISTANCE, MAX_DISTANCE);
  }

  /** Kurzer Kamera-Stoss bei harter Landung. */
  addShake(amount: number): void {
    this.shake = Math.min(0.5, Math.max(this.shake, amount));
  }

  clearShake(): void {
    this.shake = 0;
  }

  snap(): void {
    this.initialised = false;
  }

  update(dt: number, focus: THREE.Vector3): void {
    const aiming = this.aim;
    // Beim Zielen leicht über die Schulter schauen (Charakter blockiert nicht).
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const focusX = aiming ? focus.x + rightX * 0.45 : focus.x;
    const focusZ = aiming ? focus.z + rightZ * 0.45 : focus.z;
    const focusY = aiming ? focus.y + 1.4 : focus.y + 1.55;
    this.focusPoint.set(focusX, focusY, focusZ);

    const effDistance = aiming ? Math.min(this.distance, 4.0) : this.distance;
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);

    let desiredX = this.focusPoint.x - fx * cp * effDistance;
    let desiredZ = this.focusPoint.z - fz * cp * effDistance;
    let desiredY = this.focusPoint.y + sp * effDistance;
    const b = this.bounds;
    if (b) {
      desiredX = Math.min(b.maxX, Math.max(b.minX, desiredX));
      desiredZ = Math.min(b.maxZ, Math.max(b.minZ, desiredZ));
      desiredY = Math.min(b.maxY, Math.max(b.minY, desiredY));
    } else {
      const minY = terrainHeight(desiredX, desiredZ) + 0.7;
      if (desiredY < minY) desiredY = minY;
    }

    if (!this.initialised) {
      this.initialised = true;
      this.camPos.set(desiredX, desiredY, desiredZ);
      this.focusPoint.set(focus.x, focus.y + 1.55, focus.z);
    } else {
      const kp = 1 - Math.exp(-dt * 18);
      this.camPos.x += (desiredX - this.camPos.x) * kp;
      this.camPos.y += (desiredY - this.camPos.y) * kp;
      this.camPos.z += (desiredZ - this.camPos.z) * kp;
    }

    if (b) {
      this.camPos.x = Math.min(b.maxX, Math.max(b.minX, this.camPos.x));
      this.camPos.y = Math.min(b.maxY, Math.max(b.minY, this.camPos.y));
      this.camPos.z = Math.min(b.maxZ, Math.max(b.minZ, this.camPos.z));
    } else {
      const groundY = terrainHeight(this.camPos.x, this.camPos.z) + 0.6;
      if (this.camPos.y < groundY) this.camPos.y = groundY;
    }

    this.camera.position.copy(this.camPos);
    if (this.shake > 0.001) {
      this.shake = Math.max(0, this.shake - dt * 2.2);
      const s = this.shake * 0.16;
      this.camera.position.x += Math.sin(this.shake * 91) * s;
      this.camera.position.y += Math.cos(this.shake * 57) * s;
    }
    this.camera.lookAt(this.focusPoint);
  }
}
