// Prozedurale Fahrzeugmodelle (Chassis-Koordinaten: +Z = vorn, +Y = oben).
// Je nach Fahrzeugtyp wird das passende Modell gezeigt: Auto, fliegendes Auto,
// Helikopter oder Flugzeug. Das Modell wird jeden Frame aus dem interpolierten
// Physikzustand gesetzt.

import * as THREE from 'three/webgpu';
import { VEHICLE_SPEC, type VehicleState } from '../physics/protocol';

const WHEEL_RADIUS = VEHICLE_SPEC.wheelRadius;

export type VehicleModelKind = 'car' | 'aircar' | 'heli' | 'plane';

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
  private readonly rotorMain = new THREE.Group();
  private readonly rotorTail = new THREE.Group();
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
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a222c, roughness: 0.55, metalness: 0.35 });
    const teal = new THREE.MeshStandardMaterial({ color: 0x18c2b4, roughness: 0.4, metalness: 0.25 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x0b1622, roughness: 0.08, metalness: 0.85 });
    const tire = new THREE.MeshStandardMaterial({ color: 0x12161c, roughness: 0.9, metalness: 0.05 });
    const rim = new THREE.MeshStandardMaterial({ color: 0xb9c4cf, roughness: 0.3, metalness: 0.8 });
    const rotorMat = new THREE.MeshStandardMaterial({ color: 0x3a444f, roughness: 0.5, metalness: 0.4 });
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
    this.buildHeli(add, { pearl, dark, teal, glass, headMat, rotorMat });
    this.buildPlane(add, { pearl, dark, teal, glass, headMat });

    this.setKind('car');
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
    add(new THREE.BoxGeometry(1.86, 0.07, 0.46), teal, 0, 0.62, -2.02, g);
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

  // ------------------------------------------------------------ Helikopter

  private buildHeli(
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
      headMat: THREE.Material;
      rotorMat: THREE.Material;
    },
  ): void {
    const g = this.heliGroup;
    const { pearl, dark, teal, glass, headMat, rotorMat } = m;

    // Kabine (Ursprung in der Mitte, +Z = Bug)
    add(new THREE.BoxGeometry(2.15, 1.7, 3.4), pearl, 0, 0.15, 0.3, g);
    add(new THREE.BoxGeometry(1.8, 0.85, 0.8), glass, 0, 0.35, 2.1, g);
    add(new THREE.BoxGeometry(0.08, 0.6, 1.7), glass, 1.08, 0.4, 0.5, g);
    add(new THREE.BoxGeometry(0.08, 0.6, 1.7), glass, -1.08, 0.4, 0.5, g);
    add(new THREE.BoxGeometry(1.6, 0.14, 2.2), dark, 0, 1.05, 0.2, g);
    // Neonstreifen
    add(new THREE.BoxGeometry(0.04, 0.2, 2.9), teal, 1.09, -0.05, 0.3, g);
    add(new THREE.BoxGeometry(0.04, 0.2, 2.9), teal, -1.09, -0.05, 0.3, g);

    // Rotormast und Hauptrotor
    add(new THREE.CylinderGeometry(0.14, 0.18, 0.34, 10), dark, 0, 1.26, 0.1, g);
    this.rotorMain.name = 'HeliRotorMain';
    this.rotorMain.position.set(0, 1.47, 0.1);
    add(new THREE.BoxGeometry(0.34, 0.14, 0.34), dark, 0, 0, 0, this.rotorMain);
    const blade1 = add(new THREE.BoxGeometry(11.5, 0.06, 0.34), rotorMat, 0, 0, 0, this.rotorMain);
    const blade2 = add(new THREE.BoxGeometry(0.34, 0.06, 11.5), rotorMat, 0, 0, 0, this.rotorMain);
    blade1.castShadow = false;
    blade2.castShadow = false;
    g.add(this.rotorMain);

    // Heckausleger
    add(new THREE.BoxGeometry(0.55, 0.55, 5.4), pearl, 0, 0.3, -4.1, g);
    add(new THREE.BoxGeometry(0.14, 1.5, 1.0), teal, 0, 0.95, -6.6, g);
    add(new THREE.BoxGeometry(1.9, 0.12, 0.7), dark, 0, 0.5, -6.2, g);

    // Heckrotor
    this.rotorTail.name = 'HeliRotorTail';
    this.rotorTail.position.set(0.2, 1.0, -6.85);
    const tb1 = add(new THREE.BoxGeometry(0.06, 2.0, 0.18), rotorMat, 0, 0, 0, this.rotorTail);
    const tb2 = add(new THREE.BoxGeometry(0.06, 0.18, 2.0), rotorMat, 0, 0, 0, this.rotorTail);
    tb1.castShadow = false;
    tb2.castShadow = false;
    g.add(this.rotorTail);

    // Kufen
    for (const sx of [-1, 1]) {
      add(new THREE.BoxGeometry(0.12, 0.12, 3.8), dark, sx * 0.95, -0.58, 0.2, g);
      add(new THREE.BoxGeometry(0.08, 0.55, 0.08), dark, sx * 0.82, -0.32, 0.9, g);
      add(new THREE.BoxGeometry(0.08, 0.55, 0.08), dark, sx * 0.82, -0.32, -0.6, g);
    }

    // Lichter
    add(new THREE.BoxGeometry(0.4, 0.12, 0.06), headMat, 0.55, 0.05, 2.52, g);
    add(new THREE.BoxGeometry(0.4, 0.12, 0.06), headMat, -0.55, 0.05, 2.52, g);
    add(new THREE.BoxGeometry(0.24, 0.1, 0.08), this.tailMat, 0, 0.85, -6.75, g);
  }

  // ------------------------------------------------------------ Flugzeug

  private buildPlane(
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
      headMat: THREE.Material;
    },
  ): void {
    const g = this.planeGroup;
    const { pearl, dark, teal, glass, headMat } = m;

    // Rumpf (Jet, ca. 11 m lang, +Z = Bug)
    add(new THREE.BoxGeometry(1.5, 1.4, 8.4), pearl, 0, 0.1, -0.4, g);
    const nose = new THREE.CylinderGeometry(0.1, 0.72, 2.0, 14);
    nose.rotateX(Math.PI / 2);
    add(nose, pearl, 0, 0.1, 4.8, g);
    add(new THREE.BoxGeometry(0.95, 0.34, 2.0), glass, 0, 0.86, 2.5, g);
    add(new THREE.BoxGeometry(0.05, 0.32, 2.2), teal, 0.76, 0.35, -0.6, g);
    add(new THREE.BoxGeometry(0.05, 0.32, 2.2), teal, -0.76, 0.35, -0.6, g);

    // Tragflächen
    add(new THREE.BoxGeometry(9.2, 0.18, 2.0), pearl, 0, -0.08, -0.3, g);
    add(new THREE.BoxGeometry(0.34, 0.55, 1.3), teal, 4.55, 0.02, -0.5, g);
    add(new THREE.BoxGeometry(0.34, 0.55, 1.3), teal, -4.55, 0.02, -0.5, g);

    // Leitwerk
    add(new THREE.BoxGeometry(0.2, 1.9, 1.6), teal, 0, 1.25, -4.3, g);
    add(new THREE.BoxGeometry(1.2, 0.14, 1.2), pearl, 0.8, 0.2, -4.55, g);
    add(new THREE.BoxGeometry(1.2, 0.14, 1.2), pearl, -0.8, 0.2, -4.55, g);

    // Triebwerke
    const engineGeo = new THREE.CylinderGeometry(0.42, 0.42, 1.9, 14);
    engineGeo.rotateX(Math.PI / 2);
    const discGeo = new THREE.CircleGeometry(0.34, 16);
    const flameGeo = new THREE.ConeGeometry(0.3, 1.6, 10);
    flameGeo.rotateX(-Math.PI / 2);
    flameGeo.translate(0, 0, -0.8);
    for (const sx of [-1, 1]) {
      add(engineGeo, dark, sx * 1.15, -0.3, -2.1, g);
      add(discGeo, this.thrusterMat, sx * 1.15, -0.3, -3.06, g, 0, Math.PI, 0);
      const flame = add(flameGeo, this.thrusterMat, sx * 1.15, -0.3, -3.06, g);
      flame.castShadow = false;
      this.flames.push(flame);
    }

    // Lichter
    add(new THREE.BoxGeometry(0.32, 0.12, 0.06), headMat, 0.42, 0.1, 4.95, g);
    add(new THREE.BoxGeometry(0.32, 0.12, 0.06), headMat, -0.42, 0.1, 4.95, g);
    add(new THREE.BoxGeometry(0.24, 0.12, 0.08), this.tailMat, 0, 2.18, -4.35, g);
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

    // Helikopter: Haupt- und Heckrotor drehen immer.
    if (this.kind === 'heli') {
      this.rotorAngle += dt * (8 + 22 + state.thrust * 8);
      this.rotorMain.rotation.y = this.rotorAngle;
      this.rotorTail.rotation.x = this.rotorAngle * 1.7;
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
