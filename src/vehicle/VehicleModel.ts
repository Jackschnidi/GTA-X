// Prozedurale Fahrzeugmodelle (Chassis-Koordinaten: +Z = vorn, +Y = oben).
// Auto/Flugauto = eigenes Fahrzeugmodell. Helikopter und Flugzeug nutzen genau
// die Modelle, die auch am Flughafen geparkt sind (gleiche Geometrie wie im Verkehr).

import * as THREE from 'three/webgpu';
import { VEHICLE_SPEC, type BoatClass, type VehicleState, type VehicleKind } from '../physics/protocol';
import { buildHeliBodyGeometry, buildPlaneGeometry, buildRotorGeometry } from '../actors/TrafficSystem';
import {
  buildBoatGeometry,
  buildCessnaGeometry,
  buildFreighterGeometry,
  buildJetGeometry,
  buildMotorcycleGeometry,
} from './ExtraModels';

const WHEEL_RADIUS = VEHICLE_SPEC.wheelRadius;

export type VehicleModelKind = VehicleKind;

/** Werkstatt-Personalisierung des persönlichen Autos. */
export interface CarCustomization {
  color: number;
  spoiler: number; // 0 = Serie, 1 = Dezent, 2 = GT-Flügel
  bodyKit: boolean; // Breitbau-Karosserie
  engine: number; // Motorstufe 0..3
  turbo: number; // Turbostufe 0..3
  lowrider: boolean; // Hydraulik-Fahrwerk eingebaut
  rideHeight: number; // Höhe der Karosserie in Metern (negativ = tiefer)
}

export type LowriderJump = 'front' | 'back' | 'left' | 'right' | 'all';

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
  color: 0xe9eef3, spoiler: 0, bodyKit: false, engine: 0, turbo: 0, lowrider: false, rideHeight: 0,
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
  private readonly motoGroup = new THREE.Group();
  private readonly cessnaGroup = new THREE.Group();
  private readonly jetGroup = new THREE.Group();
  private readonly boatGroups: Record<BoatClass, THREE.Group> = {
    sailboat: new THREE.Group(),
    motorboat: new THREE.Group(),
    'yacht-s': new THREE.Group(),
    'yacht-l': new THREE.Group(),
  };
  private readonly freighterGroup = new THREE.Group();
  private kind: VehicleModelKind = 'car';
  private boatStyle: BoatClass = 'motorboat';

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
  private lowriderGroup: THREE.Group | null = null;
  private rideHeight = 0;
  private lowrider = false;
  private readonly lrCorner = { fl: 0, fr: 0, rl: 0, rr: 0 };
  private readonly lrVel = { fl: 0, fr: 0, rl: 0, rr: 0 };
  private wheelSpin = 0;
  private rotorAngle = 0;
  private glow = 0;
  private flameScale = 0.2;

  constructor() {
    this.group.name = 'Vehicle';
    this.carGroup.name = 'VehicleCar';
    this.heliGroup.name = 'VehicleHeli';
    this.planeGroup.name = 'VehiclePlane';
    this.motoGroup.name = 'VehicleMoto';
    this.cessnaGroup.name = 'VehicleCessna';
    this.jetGroup.name = 'VehicleJet';
    this.freighterGroup.name = 'VehicleFreighter';
    this.group.add(
      this.carGroup, this.heliGroup, this.planeGroup, this.motoGroup, this.cessnaGroup, this.jetGroup,
      this.boatGroups.sailboat, this.boatGroups.motorboat, this.boatGroups['yacht-s'], this.boatGroups['yacht-l'],
      this.freighterGroup,
    );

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
    this.buildExtraModels();

    this.setKind('car');
  }

  /** Motorrad, Cessna, Privatjet, Boote und Frachter aus den prozeduralen Geometrien. */
  private buildExtraModels(): void {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.42, metalness: 0.3 });
    const hullMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.35, metalness: 0.35 });
    const addMesh = (geo: THREE.BufferGeometry, parent: THREE.Group, y: number): void => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = y;
      mesh.castShadow = true;
      parent.add(mesh);
    };
    // Motorrad: Räder unten bei -0.38 → um -0.46 absenken, damit sie wie beim Auto auf dem Boden stehen.
    addMesh(buildMotorcycleGeometry(), this.motoGroup, -0.46);
    // Flugzeuge: Fahrwerksräder auf die Fahrwerkshöhe des Physik-Chassis bringen.
    addMesh(buildCessnaGeometry(), this.cessnaGroup, 1.11);
    addMesh(buildJetGeometry(), this.jetGroup, 1.56);
    // Boote: Ursprung liegt auf der Wasserlinie.
    for (const style of ['sailboat', 'motorboat', 'yacht-s', 'yacht-l'] as const) {
      const mesh = new THREE.Mesh(buildBoatGeometry(style), hullMat);
      mesh.castShadow = true;
      this.boatGroups[style].add(mesh);
    }
    // Frachter: Ursprung auf der Wasserlinie.
    const freighter = new THREE.Mesh(buildFreighterGeometry(), hullMat);
    freighter.castShadow = true;
    this.freighterGroup.add(freighter);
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
    // Lowrider-Hydraulik: vier Zylinder an den Rädern und Neon-Unterboden.
    const lr = new THREE.Group();
    const chrome = new THREE.MeshStandardMaterial({ color: 0xd8dee6, roughness: 0.2, metalness: 0.9 });
    const neon = new THREE.MeshBasicMaterial({ color: 0xff3fd0, toneMapped: false });
    for (const [wx, wz] of [[-0.78, 1.3], [0.78, 1.3], [-0.78, -1.3], [0.78, -1.3]] as Array<[number, number]>) {
      add(new THREE.CylinderGeometry(0.055, 0.055, 0.28, 8), chrome, wx, 0.34, wz, lr);
    }
    add(new THREE.BoxGeometry(1.5, 0.04, 3.4), neon, 0, -0.36, 0, lr);
    lr.visible = false;
    g.add(lr);
    this.lowriderGroup = lr;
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

  /** Wählt das sichtbare Modell passend zum Fahrzeugtyp (und bei Booten zur Bootsklasse). */
  setKind(kind: VehicleModelKind, boat?: BoatClass): void {
    this.kind = kind;
    if (boat) this.boatStyle = boat;
    this.carGroup.visible = kind === 'car' || kind === 'aircar';
    this.heliGroup.visible = kind === 'heli';
    this.planeGroup.visible = kind === 'plane';
    this.motoGroup.visible = kind === 'moto';
    this.cessnaGroup.visible = kind === 'cessna';
    this.jetGroup.visible = kind === 'jet';
    for (const style of ['sailboat', 'motorboat', 'yacht-s', 'yacht-l'] as const) {
      this.boatGroups[style].visible = kind === 'boat' && this.boatStyle === style;
    }
    this.freighterGroup.visible = kind === 'freighter';
  }

  getBoatStyle(): BoatClass {
    return this.boatStyle;
  }

  getKind(): VehicleModelKind {
    return this.kind;
  }

  /** Werkstatt: Farbe, Spoiler, Karosserie und Lowrider anwenden. */
  applyCustomization(c: CarCustomization): void {
    this.pearlMat.color.setHex(c.color);
    if (this.baseWing) this.baseWing.visible = c.spoiler === 0;
    if (this.spoilerLow) this.spoilerLow.visible = c.spoiler === 1;
    if (this.spoilerHigh) this.spoilerHigh.visible = c.spoiler === 2;
    if (this.bodyKitGroup) this.bodyKitGroup.visible = c.bodyKit;
    this.lowrider = c.lowrider;
    this.rideHeight = c.lowrider ? c.rideHeight : 0;
    if (this.lowriderGroup) this.lowriderGroup.visible = c.lowrider;
    if (!c.lowrider) {
      for (const k of ['fl', 'fr', 'rl', 'rr'] as const) {
        this.lrCorner[k] = 0;
        this.lrVel[k] = 0;
      }
      this.carGroup.position.y = 0;
      this.carGroup.rotation.set(0, 0, 0);
    }
  }

  /** Lowrider: Vorne, hinten, links, rechts oder überall springen lassen. */
  lowriderJump(mode: LowriderJump): void {
    if (!this.lowrider) return;
    const kick = (k: 'fl' | 'fr' | 'rl' | 'rr'): void => {
      this.lrVel[k] = Math.min(5.2, this.lrVel[k] + 3.1);
    };
    if (mode === 'front' || mode === 'all') { kick('fl'); kick('fr'); }
    if (mode === 'back' || mode === 'all') { kick('rl'); kick('rr'); }
    if (mode === 'left' || mode === 'all') { kick('fl'); kick('rl'); }
    if (mode === 'right' || mode === 'all') { kick('fr'); kick('rr'); }
  }

  /** Feder-Dämpfer der Hydraulik rechnen und die Karosserie neigen/heben. */
  updateLowrider(dt: number): void {
    if (!this.lowrider) return;
    const k = 130;
    const d = 6.5;
    const step = Math.min(dt, 0.05);
    for (const key of ['fl', 'fr', 'rl', 'rr'] as const) {
      const a = -k * this.lrCorner[key] - d * this.lrVel[key];
      this.lrVel[key] += a * step;
      this.lrCorner[key] += this.lrVel[key] * step;
      if (this.lrCorner[key] < -0.1) { this.lrCorner[key] = -0.1; this.lrVel[key] = 0; }
      if (this.lrCorner[key] > 0.6) { this.lrCorner[key] = 0.6; this.lrVel[key] = 0; }
    }
    const c = this.lrCorner;
    const avg = (c.fl + c.fr + c.rl + c.rr) / 4;
    const front = (c.fl + c.fr) / 2;
    const rear = (c.rl + c.rr) / 2;
    const right = (c.fr + c.rr) / 2;
    const left = (c.fl + c.rl) / 2;
    this.carGroup.position.y = this.rideHeight + avg;
    // +Z ist vorne: Nase hoch = negative Drehung um X; rechte Seite hoch = positive Drehung um Z.
    this.carGroup.rotation.x = Math.max(-0.3, Math.min(0.3, -(front - rear) / 2.6));
    this.carGroup.rotation.z = Math.max(-0.3, Math.min(0.3, (right - left) / 1.8));
  }

  /** Setzt Position, Räder/Rotoren und Düsen aus dem Physikzustand. */
  applyState(state: VehicleState, dt: number): void {
    this.group.position.set(state.x, state.y, state.z);
    this.group.quaternion.set(state.qx, state.qy, state.qz, state.qw);

    const groundKind = this.kind === 'car' || this.kind === 'aircar' || this.kind === 'moto';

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

    // Lowrider-Hydraulik (Höhe und Sprungbewegung der Karosserie).
    this.updateLowrider(dt);
  }
}
