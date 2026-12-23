// Prozedurale Fahrzeugmodelle (Chassis-Koordinaten: +Z = vorn, +Y = oben).
// Auto/Flugauto = eigenes Fahrzeugmodell. Helikopter und Flugzeug nutzen genau
// die Modelle, die auch am Flughafen geparkt sind (gleiche Geometrie wie im Verkehr).

import * as THREE from 'three/webgpu';
import { VEHICLE_SPEC, type BoatClass, type VehicleState, type VehicleKind } from '../physics/protocol';
import { buildHeliBodyGeometry, buildPlaneGeometry, buildRotorGeometry } from '../actors/TrafficSystem';
import {
  buildBoatGeometry,
  buildCessnaGeometry,
  buildCessnaPropellerGeometry,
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

/** Seitenprofil (z, y) zu einem gerundeten Körper über die Breite (x) extrudieren. */
function extrudeProfile(profile: Array<[number, number]>, width: number, bevel = 0.04, bevelSegments = 2): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  profile.forEach(([z, y], i) => {
    const sx = -z;
    if (i === 0) shape.moveTo(sx, y);
    else shape.lineTo(sx, y);
  });
  shape.closePath();
  const depth = Math.max(0.02, width - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments,
    curveSegments: 6,
    steps: 1,
  });
  // Extrusion läuft entlang +Z → auf die X-Achse legen und in die Mitte rücken.
  geo.rotateY(Math.PI / 2);
  geo.translate(-depth / 2, 0, 0);
  geo.computeVertexNormals();
  return geo;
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
  private cessnaPropeller: THREE.Mesh | null = null;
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
  private motoLean = 0;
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
    const glass = new THREE.MeshStandardMaterial({ color: 0x0d1822, roughness: 0.06, metalness: 0.9 });
    const tire = new THREE.MeshStandardMaterial({ color: 0x12161c, roughness: 0.9, metalness: 0.05 });
    const rim = new THREE.MeshStandardMaterial({ color: 0xb9c4cf, roughness: 0.3, metalness: 0.8 });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0x223344,
      emissive: 0xfff1d6,
      emissiveIntensity: 1.6,
      roughness: 0.3,
    });
    this.tailMat = new THREE.MeshStandardMaterial({
      color: 0x330808,
      emissive: 0xe02a22,
      emissiveIntensity: 1.3,
      roughness: 0.4,
    });
    this.thrusterMat = new THREE.MeshStandardMaterial({
      color: 0x0a2830,
      emissive: 0x3fd8ff,
      emissiveIntensity: 0.4,
      roughness: 0.35,
    });

    const colorMats = new Map<number, THREE.MeshStandardMaterial>();
    const matOf = (mat: THREE.Material | number): THREE.Material => {
      if (typeof mat !== 'number') return mat;
      let mm = colorMats.get(mat);
      if (!mm) {
        mm = new THREE.MeshStandardMaterial({ color: mat, roughness: 0.42, metalness: 0.25 });
        colorMats.set(mat, mm);
      }
      return mm;
    };
    const add = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material | number,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D,
      rx = 0,
      ry = 0,
      rz = 0,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, matOf(mat));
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
    const propMesh = new THREE.Mesh(buildCessnaPropellerGeometry(), mat);
    propMesh.position.y = 1.11;
    propMesh.castShadow = true;
    this.cessnaGroup.add(propMesh);
    this.cessnaPropeller = propMesh;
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
      mat: THREE.Material | number,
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
    add(new THREE.BoxGeometry(1.66, 0.06, 0.3), teal, 0, 0.46, -1.98, low);
    add(new THREE.BoxGeometry(0.07, 0.24, 0.12), dark, 0.55, 0.34, -1.98, low);
    add(new THREE.BoxGeometry(0.07, 0.24, 0.12), dark, -0.55, 0.34, -1.98, low);
    low.visible = false;
    g.add(low);
    this.spoilerLow = low;
    // Spoiler Stufe 2: grosser GT-Flügel.
    const high = new THREE.Group();
    add(new THREE.BoxGeometry(1.92, 0.08, 0.54), dark, 0, 0.66, -2.04, high);
    add(new THREE.BoxGeometry(0.08, 0.36, 0.16), dark, 0.7, 0.46, -2.0, high);
    add(new THREE.BoxGeometry(0.08, 0.36, 0.16), dark, -0.7, 0.46, -2.0, high);
    add(new THREE.BoxGeometry(0.06, 0.28, 0.56), teal, 0.96, 0.66, -2.04, high);
    add(new THREE.BoxGeometry(0.06, 0.28, 0.56), teal, -0.96, 0.66, -2.04, high);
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
    // Lowrider-Hydraulik: vier verchromte Zylinder an den Rädern (kein Neon mehr).
    const lr = new THREE.Group();
    const chrome = new THREE.MeshStandardMaterial({ color: 0xd8dee6, roughness: 0.2, metalness: 0.9 });
    for (const [wx, wz] of [[-0.78, 1.3], [0.78, 1.3], [-0.78, -1.3], [0.78, -1.3]] as Array<[number, number]>) {
      add(new THREE.CylinderGeometry(0.055, 0.055, 0.28, 12), chrome, wx, 0.34, wz, lr);
      add(new THREE.CylinderGeometry(0.062, 0.062, 0.1, 12), dark, wx, 0.44, wz, lr);
    }
    lr.visible = false;
    g.add(lr);
    this.lowriderGroup = lr;
  }

  // ------------------------------------------------------------ Auto / Flugauto

  private buildCar(
    add: (
      geo: THREE.BufferGeometry,
      mat: THREE.Material | number,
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
    const chrome = new THREE.MeshStandardMaterial({ color: 0xd6dce2, roughness: 0.22, metalness: 0.92 });
    const rubberBlack = new THREE.MeshStandardMaterial({ color: 0x101418, roughness: 0.85, metalness: 0.1 });

    // --- Karosserie: untere Schale aus einem gerundeten Seitenprofil (Haube, Kofferraum, Stossfänger).
    add(
      extrudeProfile(
        [[-2.06, -0.34], [2.04, -0.34], [2.15, -0.22], [2.16, -0.06], [2.04, 0.1], [1.02, 0.22], [-1.42, 0.22], [-2.0, 0.15], [-2.13, 0.02], [-2.12, -0.2]],
        1.72, 0.05, 3,
      ),
      pearl, 0, 0, 0, g,
    );
    // Schweller und Radkasten-Innenverkleidungen.
    add(new THREE.BoxGeometry(0.07, 0.13, 2.5), rubberBlack, 0.86, -0.3, 0, g);
    add(new THREE.BoxGeometry(0.07, 0.13, 2.5), rubberBlack, -0.86, -0.3, 0, g);
    for (const sx of [-0.865, 0.865]) {
      for (const sz of [VEHICLE_SPEC.wheelZ, -VEHICLE_SPEC.wheelZ]) {
        add(new THREE.BoxGeometry(0.04, 0.5, 0.98), rubberBlack, sx, -0.08, sz, g);
      }
    }

    // --- Verglasung (Windschutz, Seitenfenster, Heckscheibe), Dach und Säulen.
    add(extrudeProfile([[0.98, 0.2], [0.42, 0.7], [-0.7, 0.71], [-1.48, 0.22]], 1.5, 0.05, 3), glass, 0, 0, 0, g);
    add(extrudeProfile([[0.42, 0.68], [0.34, 0.765], [-0.64, 0.77], [-0.72, 0.68]], 1.46, 0.035, 3), pearl, 0, 0, 0, g);
    for (const sx of [-0.762, 0.762]) {
      add(new THREE.BoxGeometry(0.05, 0.09, 0.78), pearl, sx, 0.455, 0.695, g, 0.73, 0, 0); // A-Säule
      add(new THREE.BoxGeometry(0.045, 0.52, 0.11), dark, sx, 0.46, -0.26, g); // B-Säule
      add(new THREE.BoxGeometry(0.055, 0.09, 0.94), pearl, sx, 0.47, -1.085, g, -0.62, 0, 0); // C-Säule
      add(new THREE.BoxGeometry(0.02, 0.03, 2.32), chrome, sx * 1.02, 0.225, -0.25, g); // Fenster-Zierleiste
      // Türgriffe.
      add(new THREE.BoxGeometry(0.025, 0.035, 0.17), chrome, sx * 1.145, 0.11, 0.24, g);
      add(new THREE.BoxGeometry(0.025, 0.035, 0.17), chrome, sx * 1.145, 0.11, -0.74, g);
      // Türspalt (feine dunkle Linie).
      add(new THREE.BoxGeometry(0.012, 0.36, 0.012), rubberBlack, sx * 1.125, -0.06, 0.52, g);
      add(new THREE.BoxGeometry(0.012, 0.36, 0.012), rubberBlack, sx * 1.125, -0.06, -0.52, g);
      // Aussenspiegel mit Stiel und Glas.
      add(new THREE.BoxGeometry(0.06, 0.03, 0.06), dark, sx * 1.09, 0.27, 0.74, g);
      add(new THREE.BoxGeometry(0.1, 0.08, 0.17), pearl, sx * 1.17, 0.3, 0.72, g);
      add(new THREE.BoxGeometry(0.012, 0.06, 0.13), glass, sx * 1.17, 0.3, 0.63, g);
    }
    // Scheibenwischer und Dachantenne.
    add(new THREE.BoxGeometry(0.02, 0.5, 0.025), rubberBlack, 0.22, 0.47, 0.67, g, 0.73, 0, 0.1);
    add(new THREE.BoxGeometry(0.02, 0.5, 0.025), rubberBlack, -0.2, 0.47, 0.67, g, 0.73, 0, 0.1);
    add(new THREE.BoxGeometry(0.03, 0.1, 0.24), dark, 0, 0.82, -0.42, g, -0.35, 0, 0);

    // --- Front: Grill, Lufteinlass, Lippe, Scheinwerfer mit Tagfahrlicht.
    add(new THREE.BoxGeometry(0.86, 0.13, 0.04), rubberBlack, 0, 0.035, 2.16, g);
    for (let i = 0; i < 3; i++) add(new THREE.BoxGeometry(0.8, 0.02, 0.02), chrome, 0, -0.01 + i * 0.05, 2.185, g);
    add(new THREE.BoxGeometry(1.36, 0.1, 0.05), rubberBlack, 0, -0.24, 2.12, g);
    add(new THREE.BoxGeometry(1.56, 0.05, 0.14), dark, 0, -0.335, 2.08, g);
    for (const sx of [-0.56, 0.56]) {
      add(new THREE.BoxGeometry(0.44, 0.085, 0.06), headMat, sx, 0.0, 2.135, g);
      add(new THREE.BoxGeometry(0.36, 0.022, 0.035), headMat, sx, -0.1, 2.15, g);
      add(new THREE.BoxGeometry(0.05, 0.05, 0.04), 0xffb43a, sx * 1.38, -0.06, 2.05, g, 0, 0.5 * Math.sign(sx), 0); // Blinker
    }

    // --- Heck: Rückleuchten, Kennzeichen, Auspuff, Diffusor.
    for (const sx of [-0.54, 0.54]) {
      add(new THREE.BoxGeometry(0.5, 0.095, 0.05), this.tailMat, sx, 0.14, -2.135, g);
      add(new THREE.BoxGeometry(0.1, 0.05, 0.04), 0xf2f2f2, sx * 0.38, 0.045, -2.15, g); // Rückfahrscheinwerfer
    }
    add(new THREE.BoxGeometry(0.5, 0.035, 0.035), this.tailMat, 0, 0.165, -2.15, g);
    add(new THREE.BoxGeometry(0.52, 0.12, 0.02), 0xdfe3e6, 0, -0.06, -2.16, g);
    add(new THREE.BoxGeometry(1.4, 0.07, 0.12), dark, 0, -0.325, -2.08, g);
    const pipeGeo = new THREE.CylinderGeometry(0.042, 0.046, 0.2, 14);
    pipeGeo.rotateX(Math.PI / 2);
    add(pipeGeo, chrome, 0.5, -0.29, -2.14, g);
    add(pipeGeo, chrome, -0.5, -0.29, -2.14, g);

    // --- Heckflügel (Serie: dezenter Ducktail).
    this.baseWing = add(new THREE.BoxGeometry(1.7, 0.055, 0.3), teal, 0, 0.3, -1.99, g, -0.14, 0, 0);
    add(new THREE.BoxGeometry(0.07, 0.08, 0.14), dark, 0.6, 0.23, -1.98, g);
    add(new THREE.BoxGeometry(0.07, 0.08, 0.14), dark, -0.6, 0.23, -1.98, g);

    // --- Düsen (hinten) für den Flugmodus mit Leuchtfläche und Flamme.
    const nozzleGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.42, 20);
    nozzleGeo.rotateX(Math.PI / 2);
    const discGeo = new THREE.CircleGeometry(0.125, 20);
    const flameGeo = new THREE.ConeGeometry(0.125, 0.9, 14);
    flameGeo.rotateX(-Math.PI / 2);
    flameGeo.translate(0, 0, -0.45);
    for (const sx of [-0.48, 0.48]) {
      add(new THREE.BoxGeometry(0.46, 0.3, 0.16), dark, sx, -0.12, -2.1, g);
      add(nozzleGeo, dark, sx, -0.14, -2.22, g);
      add(discGeo, this.thrusterMat, sx, -0.14, -2.44, g, 0, Math.PI, 0);
      const flame = add(flameGeo, this.thrusterMat, sx, -0.14, -2.44, g);
      flame.castShadow = false;
      this.flames.push(flame);
    }

    // --- Räder: Reifen mit Flanken, Felge, Speichen, Nabe, Bremsscheibe + Sattel.
    const tireGeo = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.28, 28);
    tireGeo.rotateZ(Math.PI / 2);
    const sideGeo = new THREE.CylinderGeometry(WHEEL_RADIUS * 0.9, WHEEL_RADIUS * 0.9, 0.3, 28);
    sideGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.26, 0.26, 0.295, 20);
    rimGeo.rotateZ(Math.PI / 2);
    const rimInGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.302, 20);
    rimInGeo.rotateZ(Math.PI / 2);
    const spokeGeo = new THREE.BoxGeometry(0.305, 0.055, 0.2);
    const hubGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.315, 14);
    hubGeo.rotateZ(Math.PI / 2);
    const discGeoW = new THREE.CylinderGeometry(0.2, 0.2, 0.03, 20);
    discGeoW.rotateZ(Math.PI / 2);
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
      add(sideGeo, rubberBlack, 0, 0, 0, spin);
      add(rimGeo, rim, 0, 0, 0, spin);
      add(rimInGeo, rubberBlack, 0, 0, 0, spin);
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        add(spokeGeo, rim, 0, Math.sin(a) * 0.11, Math.cos(a) * 0.11, spin, -a, 0, 0);
      }
      add(hubGeo, teal, 0, 0, 0, spin);
      // Bremsscheibe und Bremssattel (Sattel lenkt mit, dreht aber nicht mit).
      add(discGeoW, chrome, x > 0 ? 0.02 : -0.02, 0, 0, steer);
      const cal = add(new THREE.BoxGeometry(0.07, 0.16, 0.11), teal, 0, 0.12, -0.14, steer);
      cal.castShadow = false;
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
    // Cessna: Propeller dreht mit dem Motor.
    if (this.cessnaPropeller) {
      this.cessnaPropeller.rotation.z += dt * (24 + Math.abs(state.speed) * 1.8 + state.thrust * 30);
    }

    // Motorrad: in Kurven leicht in die Kurve legen.
    if (this.kind === 'moto') {
      const steer = state.wheels[0]?.steering ?? 0;
      const targetLean = -steer * Math.min(1, Math.abs(state.speed) / 8) * 0.35;
      this.motoLean += (targetLean - this.motoLean) * (1 - Math.exp(-dt * 6));
      this.motoGroup.rotation.z = this.motoLean;
    } else {
      this.motoGroup.rotation.z = 0;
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
