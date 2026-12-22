// Prozedurales Modell des fliegenden Autos (Chassis-Koordinaten: +Z = vorn, +Y = oben).
// Das Modell wird jeden Frame aus dem interpolierten Physikzustand gesetzt.

import * as THREE from 'three/webgpu';
import { VEHICLE_SPEC, type VehicleState } from '../physics/protocol';

const WHEEL_RADIUS = VEHICLE_SPEC.wheelRadius;

interface WheelVisual {
  steer: THREE.Group;
  spin: THREE.Group;
  x: number;
  z: number;
  isFront: boolean;
}

export class VehicleModel {
  readonly group = new THREE.Group();

  private readonly wheels: WheelVisual[] = [];
  private readonly thrusterMat: THREE.MeshStandardMaterial;
  private readonly tailMat: THREE.MeshStandardMaterial;
  private readonly flames: THREE.Mesh[] = [];
  private wheelSpin = 0;
  private glow = 0;
  private flameScale = 0.2;

  constructor() {
    this.group.name = 'Vehicle';

    const pearl = new THREE.MeshStandardMaterial({ color: 0xe9eef3, roughness: 0.32, metalness: 0.45 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a222c, roughness: 0.55, metalness: 0.35 });
    const teal = new THREE.MeshStandardMaterial({ color: 0x18c2b4, roughness: 0.4, metalness: 0.25 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x0b1622, roughness: 0.08, metalness: 0.85 });
    const tire = new THREE.MeshStandardMaterial({ color: 0x12161c, roughness: 0.9, metalness: 0.05 });
    const rim = new THREE.MeshStandardMaterial({ color: 0xb9c4cf, roughness: 0.3, metalness: 0.8 });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0x223344,
      emissive: 0xdff2ff,
      emissiveIntensity: 1.7,
      roughness: 0.3,
    });
    this.tailMat = new THREE.MeshStandardMaterial({
      color: 0x330808,
      emissive: 0xff3b30,
      emissiveIntensity: 1.3,
      roughness: 0.4,
    });
    this.thrusterMat = new THREE.MeshStandardMaterial({
      color: 0x0a2830,
      emissive: 0x3fd8ff,
      emissiveIntensity: 0.4,
      roughness: 0.35,
    });

    const add = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D = this.group,
      rx = 0,
      ry = 0,
      rz = 0,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // --- Karosserie
    add(new THREE.BoxGeometry(1.64, 0.46, 4.25), pearl, 0, 0.0, 0);
    add(new THREE.BoxGeometry(1.5, 0.2, 1.3), pearl, 0, 0.3, 1.35);
    add(new THREE.BoxGeometry(1.42, 0.42, 2.0), glass, 0, 0.48, -0.25);
    add(new THREE.BoxGeometry(0.46, 0.06, 1.9), teal, 0, 0.71, -0.25);
    add(new THREE.BoxGeometry(0.08, 0.22, 3.4), dark, 0.83, -0.2, 0);
    add(new THREE.BoxGeometry(0.08, 0.22, 3.4), dark, -0.83, -0.2, 0);
    add(new THREE.BoxGeometry(1.66, 0.26, 0.24), dark, 0, -0.12, 2.14);
    add(new THREE.BoxGeometry(1.66, 0.3, 0.2), dark, 0, -0.05, -2.14);

    // --- Heckflügel
    add(new THREE.BoxGeometry(1.86, 0.07, 0.46), teal, 0, 0.62, -2.02);
    add(new THREE.BoxGeometry(0.08, 0.3, 0.2), dark, 0.6, 0.45, -2.02);
    add(new THREE.BoxGeometry(0.08, 0.3, 0.2), dark, -0.6, 0.45, -2.02);

    // --- Lichter
    add(new THREE.BoxGeometry(0.42, 0.08, 0.06), headMat, 0.55, 0.1, 2.265);
    add(new THREE.BoxGeometry(0.42, 0.08, 0.06), headMat, -0.55, 0.1, 2.265);
    add(new THREE.BoxGeometry(1.4, 0.07, 0.05), this.tailMat, 0, 0.24, -2.245);

    // --- Düsen (hinten) mit Leuchtfläche und Flamme
    const nozzleGeo = new THREE.CylinderGeometry(0.2, 0.24, 0.5, 14);
    nozzleGeo.rotateX(Math.PI / 2);
    const discGeo = new THREE.CircleGeometry(0.15, 16);
    const flameGeo = new THREE.ConeGeometry(0.15, 0.9, 10);
    flameGeo.rotateX(-Math.PI / 2);
    flameGeo.translate(0, 0, -0.45);
    for (const sx of [-0.5, 0.5]) {
      add(nozzleGeo, dark, sx, 0.02, -2.3);
      add(discGeo, this.thrusterMat, sx, 0.02, -2.56, this.group, 0, Math.PI, 0);
      const flame = add(flameGeo, this.thrusterMat, sx, 0.02, -2.56);
      flame.castShadow = false;
      this.flames.push(flame);
    }

    // --- Räder
    const tireGeo = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.3, 18);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.32, 10);
    rimGeo.rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.34, 8);
    hubGeo.rotateZ(Math.PI / 2);
    const layout: Array<[number, number, boolean]> = [
      [-VEHICLE_SPEC.wheelX, VEHICLE_SPEC.wheelZ, true],
      [VEHICLE_SPEC.wheelX, VEHICLE_SPEC.wheelZ, true],
      [-VEHICLE_SPEC.wheelX, -VEHICLE_SPEC.wheelZ, false],
      [VEHICLE_SPEC.wheelX, -VEHICLE_SPEC.wheelZ, false],
    ];
    for (const [x, z, isFront] of layout) {
      const steer = new THREE.Group();
      steer.position.set(x, VEHICLE_SPEC.wheelY - VEHICLE_SPEC.suspensionRest, z);
      const spin = new THREE.Group();
      steer.add(spin);
      add(tireGeo, tire, 0, 0, 0, spin);
      add(rimGeo, rim, 0, 0, 0, spin);
      add(hubGeo, teal, 0, 0, 0, spin);
      this.group.add(steer);
      this.wheels.push({ steer, spin, x, z, isFront });
    }
  }

  /** Setzt Position, Räder und Düsen aus dem Physikzustand. */
  applyState(state: VehicleState, dt: number): void {
    this.group.position.set(state.x, state.y, state.z);
    this.group.quaternion.set(state.qx, state.qy, state.qz, state.qw);

    // Raddrehung aus Vorwärtsgeschwindigkeit (im Flug langsam auslaufend).
    const spinRate = state.mode === 'car' ? state.speed / WHEEL_RADIUS : state.speed / WHEEL_RADIUS * 0.15;
    this.wheelSpin += spinRate * dt;
    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i]!;
      const ws = state.wheels[i]!;
      w.steer.position.y = VEHICLE_SPEC.wheelY - ws.travel;
      w.steer.rotation.y = w.isFront ? ws.steering : 0;
      w.spin.rotation.x = this.wheelSpin;
    }

    // Düsen: im Flug sichtbar, Leuchten pulsieren mit dem Schub.
    const targetGlow = state.mode === 'flight' ? 0.55 + state.thrust * 2.2 : 0.18;
    this.glow += (targetGlow - this.glow) * (1 - Math.exp(-dt * 6));
    this.thrusterMat.emissiveIntensity = this.glow;
    this.tailMat.emissiveIntensity = state.mode === 'flight' ? 1.3 : state.speed < -0.5 ? 2.6 : 1.3;

    const targetFlame = state.mode === 'flight' ? 0.25 + state.thrust * 1.15 : 0.12;
    this.flameScale += (targetFlame - this.flameScale) * (1 - Math.exp(-dt * 8));
    for (const f of this.flames) f.scale.set(1, 1, this.flameScale);
  }
}
