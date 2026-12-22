// Prozedurale Fahrzeugmodelle (Chassis-Koordinaten: +Z = vorn, +Y = oben).
// Auto/Flugauto = eigenes Fahrzeugmodell. Helikopter und Flugzeug nutzen genau
// die Modelle, die auch am Flughafen geparkt sind (gleiche Geometrie wie im Verkehr).

import * as THREE from 'three/webgpu';
import { VEHICLE_SPEC, type VehicleState, type VehicleKind } from '../physics/protocol';
import { buildHeliBodyGeometry, buildPlaneGeometry, buildRotorGeometry } from '../actors/TrafficSystem';

const WHEEL_RADIUS = VEHICLE_SPEC.wheelRadius;

export type VehicleModelKind = VehicleKind;

/** Werkstatt-Personalisierung des persönlichen Autos. */
export interface CarCustomization {
  color: number;
  spoiler: number; // 0 = Serie, 1 = Dezent, 2 = GT-Flügel
  bodyKit: boolean; // Breitbau-Karosserie
  engine: number; // Motorstufe 0..3
  turbo: number; // Turbostufe 0..3
}

export const CAR_COLORS: ReadonlyArray<{ name: string; color: number }> = [
  { name: 'Perlweiss', color: 0xe9eef3 },
  { name: 'Neon-Türkis', color: 0x18c2b4 },
  { name: 'Synth-Rosa', color: 0xff3fd0 },
  { name: 'Violett', color: 0x7a3cff },
  { name: 'Glut-Orange', color: 0xff6a2a },
  { name: 'Cyan', color: 0x39e6ff },
  { name: 'Gelb', color: 0xffd23f },
  { name: 'Mitternacht', color: 0x1c2532 },
];

export const DEFAULT_CAR_CUSTOMIZATION: CarCustomization = {
  color: 0xe9eef3, spoiler: 0, bodyKit: false, engine: 0, turbo: 0,
};

// Höhe des Modell-Ursprungs über dem Chassis-Mittelpunkt, damit die geparkten
// Modelle (Heli y = 1.4, Flugzeug y = 2.3) auf dem Boden gleich hoch stehen.
const HELI_Y_OFFSET = 0.76;
const PLANE_Y_OFFSET = 1.66;

interface WheelVisual {
  steer: THREE.Group;
  spin: THREE.Group;
  x: number;
  z: number;
  isFront: boolean;
}

export class VehicleModel {
  readonly group = new THREE.Group();

  private readonly carGroup = new THREE.Group();
  private readonly heliGroup = new THREE.Group();
  private readonly planeGroup = new THREE.Group();
  private kind: VehicleModelKind = 'car';

  private readonly wheels: WheelVisual[] = [];
  private readonly thrusterMat: THREE.MeshStandardMaterial;
  private readonly tailMat: THREE.MeshStandardMaterial;
  private readonly flames: THREE.Mesh[] = [];
  private rotorMain: THREE.Mesh | null = null;
  private pearlMat!: THREE.MeshStandardMaterial;
  private baseWing: THREE.Mesh | null = null;
  private spoilerLow: THREE.Group | null = null;
  private spoilerHigh: THREE.Group | null = null;
  private bodyKitGroup: THREE.Group | null = null;
  private wheelSpin = 0;
  private rotorAngle = 0;
  private glow = 0;
  private flameScale = 0.2;

  constructor() {
    this.group.name = 'Vehicle';
    this.carGroup.name = 'VehicleCar';
    this.heliGroup.name = 'VehicleHeli';
    this.planeGroup.name = 'VehiclePlane';
    this.group.add(this.carGroup, this.heliGroup, this.planeGroup);

    const pearl = new THREE.MeshStandardMaterial({ color: 0xe9eef3, roughness: 0.32, metalness: 0.45 });
    this.pearlMat = pearl;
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
      parent: THREE.Object3D,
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

    this.buildCar(add, { pearl, dark, teal, glass, tire, rim, headMat });
    this.buildCarExtras(add, dark, teal);
    this.buildHeli();
    this.buildPlane();

    this.setKind('car');
  }

  /** Zusatzteile für die Werkstatt: Spoiler und Breitbau-Karosserie. */
  private buildCarExtras(
    add: (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D,
      rx?: number,
      ry?: number,
      rz?: number,
    ) => THREE.Mesh,
    dark: THREE.Material,
    teal: THREE.Material,
  ): void {
    const g = this.carGroup;
    // Spoiler Stufe 1: dezenter Flügel.
    const low = new THREE.Group();
    add(new THREE.BoxGeometry(1.7, 0.07, 0.32), teal, 0, 0.9, -1.95, low);
    add(new THREE.BoxGeometry(0.07, 0.24, 0.14), dark, 0.55, 0.76, -1.95, low);
    add(new THREE.BoxGeometry(0.07, 0.24, 0.14), dark, -0.55, 0.76, -1.95, low);
    low.visible = false;
    g.add(low);
    this.spoilerLow = low;
    // Spoiler Stufe 2: grosser GT-Flügel.
    const high = new THREE.Group();
    add(new THREE.BoxGeometry(2.0, 0.09, 0.56), dark, 0, 1.08, -2.05, high);
    add(new THREE.BoxGeometry(0.08, 0.36, 0.16), dark, 0.7, 0.88, -2.02, high);
    add(new THREE.BoxGeometry(0.08, 0.36, 0.16), dark, -0.7, 0.88, -2.02, high);
    add(new THREE.BoxGeometry(0.07, 0.3, 0.58), teal, 1.0, 1.08, -2.05, high);
    add(new THREE.BoxGeometry(0.07, 0.3, 0.58), teal, -1.0, 1.08, -2.05, high);
    high.visible = false;
    g.add(high);
    this.spoilerHigh = high;
    // Breitbau-Karosserie: Schweller, Radkästen, Frontlippe, Diffusor.
    const kit = new THREE.Group();
    add(new THREE.BoxGeometry(0.14, 0.18, 2.95), dark, 0.9, -0.27, 0, kit);
    add(new THREE.BoxGeometry(0.14, 0.18, 2.95), dark, -0.9, -0.27, 0, kit);
    add(new THREE.BoxGeometry(0.16, 0.22, 1.0), dark, 0.92, -0.04, 1.3, kit);
    add(new THREE.BoxGeometry(0.16, 0.22, 1.0), dark, -0.92, -0.04, 1.3, kit);
    add(new THREE.BoxGeometry(0.16, 0.22, 1.0), dark, 0.92, -0.04, -1.3, kit);
    add(new THREE.BoxGeometry(0.16, 0.22, 1.0), dark, -0.92, -0.04, -1.3, kit);
    add(new THREE.BoxGeometry(1.8, 0.07, 0.32), teal, 0, -0.33, 2.2, kit);
    add(new THREE.BoxGeometry(1.62, 0.12, 0.22), dark, 0, -0.3, -2.2, kit);
    kit.visible = false;
    g.add(kit);
    this.bodyKitGroup = kit;
  }

  // ------------------------------------------------------------ Auto / Flugauto

  private buildCar(
    add: (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D,
      rx?: number,
      ry?: number,
      rz?: number,
    ) => THREE.Mesh,
    m: {
      pearl: THREE.Material;
      dark: THREE.Material;
      teal: THREE.Material;
      glass: THREE.Material;
      tire: THREE.Material;
      rim: THREE.Material;
      headMat: THREE.Material;
    },
  ): void {
    const g = this.carGroup;
    const { pearl, dark, teal, glass, tire, rim, headMat } = m;

    // --- Karosserie
    add(new THREE.BoxGeometry(1.64, 0.46, 4.25), pearl, 0, 0.0, 0, g);
    add(new THREE.BoxGeometry(1.5, 0.2, 1.3), pearl, 0, 0.3, 1.35, g);
    add(new THREE.BoxGeometry(1.42, 0.42, 2.0), glass, 0, 0.48, -0.25, g);
    add(new THREE.BoxGeometry(0.46, 0.06, 1.9), teal, 0, 0.71, -0.25, g);
    add(new THREE.BoxGeometry(0.08, 0.22, 3.4), dark, 0.83, -0.2, 0, g);
    add(new THREE.BoxGeometry(0.08, 0.22, 3.4), dark, -0.83, -0.2, 0, g);
    add(new THREE.BoxGeometry(1.66, 0.24, 0.26), dark, 0, -0.12, 2.14, g);
    add(new THREE.BoxGeometry(1.66, 0.3, 0.2), dark, 0, -0.05, -2.14, g);

    // --- Heckflügel
    this.baseWing = add(new THREE.BoxGeometry(1.86, 0.07, 0.46), teal, 0, 0.62, -2.02, g);
    add(new THREE.BoxGeometry(0.08, 0.3, 0.2), dark, 0.6, 0.45, -2.02, g);
    add(new THREE.BoxGeometry(0.08, 0.3, 0.2), dark, -0.6, 0.45, -2.02, g);

    // --- Lichter
    add(new THREE.BoxGeometry(0.42, 0.08, 0.06), headMat, 0.55, 0.1, 2.265, g);
    add(new THREE.BoxGeometry(0.42, 0.08, 0.06), headMat, -0.55, 0.1, 2.265, g);
    add(new THREE.BoxGeometry(1.4, 0.07, 0.05), this.tailMat, 0, 0.24, -2.245, g);

    // --- Düsen (hinten) mit Leuchtfläche und Flamme
    const nozzleGeo = new THREE.CylinderGeometry(0.2, 0.24, 0.5, 14);
    nozzleGeo.rotateX(Math.PI / 2);
    const discGeo = new THREE.CircleGeometry(0.15, 16);
    const flameGeo = new THREE.ConeGeometry(0.15, 0.9, 10);
    flameGeo.rotateX(-Math.PI / 2);
    flameGeo.translate(0, 0, -0.45);
    for (const sx of [-0.5, 0.5]) {
      add(nozzleGeo, dark, sx, 0.02, -2.3, g);
      add(discGeo, this.thrusterMat, sx, 0.02, -2.56, g, 0, Math.PI, 0);
      const flame = add(flameGeo, this.thrusterMat, sx, 0.02, -2.56, g);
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
      g.add(steer);
      this.wheels.push({ steer, spin, x, z, isFront });
    }
  }

  // ------------------------------------------------------------ Helikopter / Flugzeug
  // Gleiche Geometrie wie die geparkten Modelle am Flughafen (TrafficSystem).

  private buildHeli(): void {
    const g = this.heliGroup;
    g.position.y = HELI_Y_OFFSET;
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.45, metalness: 0.3 });

    const body = new THREE.Mesh(buildHeliBodyGeometry(), mat);
    body.castShadow = true;
    g.add(body);

    const rotorMat = new THREE.MeshBasicMaterial({ color: 0x8b98a6 });
    const rotor = new THREE.Mesh(buildRotorGeometry(), rotorMat);
    rotor.position.set(0, 1.38, 0);
    rotor.castShadow = false;
    g.add(rotor);
    this.rotorMain = rotor;
  }

  private buildPlane(): void {
    const g = this.planeGroup;
    g.position.y = PLANE_Y_OFFSET;
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.4, metalness: 0.3 });
    // Exakt das Flugzeugmodell, das am Flughafen geparkt ist.
    const plane = new THREE.Mesh(buildPlaneGeometry(), mat);
    plane.castShadow = true;
    g.add(plane);
  }

  // ------------------------------------------------------------ Typwahl

  /** Wählt das sichtbare Modell passend zum Fahrzeugtyp. */
  setKind(kind: VehicleModelKind): void {
    this.kind = kind;
    this.carGroup.visible = kind === 'car' || kind === 'aircar';
    this.heliGroup.visible = kind === 'heli';
    this.planeGroup.visible = kind === 'plane';
  }

  getKind(): VehicleModelKind {
    return this.kind;
  }

  /** Werkstatt: Farbe, Spoiler und Karosserie anwenden. */
  applyCustomization(c: CarCustomization): void {
    this.pearlMat.color.setHex(c.color);
    if (this.baseWing) this.baseWing.visible = c.spoiler === 0;
    if (this.spoilerLow) this.spoilerLow.visible = c.spoiler === 1;
    if (this.spoilerHigh) this.spoilerHigh.visible = c.spoiler === 2;
    if (this.bodyKitGroup) this.bodyKitGroup.visible = c.bodyKit;
  }

  /** Setzt Position, Räder/Rotoren und Düsen aus dem Physikzustand. */
  applyState(state: VehicleState, dt: number): void {
    this.group.position.set(state.x, state.y, state.z);
    this.group.quaternion.set(state.qx, state.qy, state.qz, state.qw);

    const groundKind = this.kind === 'car' || this.kind === 'aircar';

    // Raddrehung aus Vorwärtsgeschwindigkeit (im Flug langsam auslaufend).
    if (groundKind) {
      const spinRate = state.mode === 'car' ? state.speed / WHEEL_RADIUS : state.speed / WHEEL_RADIUS * 0.15;
      this.wheelSpin += spinRate * dt;
      for (let i = 0; i < this.wheels.length; i++) {
        const w = this.wheels[i]!;
        const ws = state.wheels[i]!;
        w.steer.position.y = VEHICLE_SPEC.wheelY - ws.travel;
        w.steer.rotation.y = w.isFront ? ws.steering : 0;
        w.spin.rotation.x = this.wheelSpin;
      }
    }

    // Helikopter: Hauptrotor dreht immer.
    if (this.rotorMain) {
      this.rotorAngle += dt * (12 + state.thrust * 26);
      this.rotorMain.rotation.y = this.rotorAngle;
    }

    // Auto-Düsen: im Flug sichtbar, Leuchten pulsieren mit dem Schub.
    const targetGlow = state.mode === 'flight' ? 0.55 + state.thrust * 2.2 : 0.18;
    this.glow += (targetGlow - this.glow) * (1 - Math.exp(-dt * 6));
    this.thrusterMat.emissiveIntensity = this.glow;
    this.tailMat.emissiveIntensity = state.mode === 'flight' ? 1.3 : state.speed < -0.5 ? 2.6 : 1.3;

    const targetFlame = state.mode === 'flight' ? 0.25 + state.thrust * 1.15 : 0.12;
    this.flameScale += (targetFlame - this.flameScale) * (1 - Math.exp(-dt * 8));
    for (const f of this.flames) f.scale.set(1, 1, this.flameScale);
  }
}
