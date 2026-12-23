// Physik-Worker: Rapier 3D (WASM) mit festen 60-Hz-Schritten.
// Enthält die statische Kollisionswelt (Gelände, Kisten, Schanzen, Weltgrenzen)
// und das Fahrzeug: Starrer Körper + Raycast-Fahrwerk (Auto) bzw. Flugmodell.

import RAPIER from '@dimforge/rapier3d-compat';
import { WORLD } from '../core/config';
import { SEA_Y, terrainHeight } from '../world/terrainHeight';
import { allColliders } from '../world/cityLayout';
import {
  NEUTRAL_INPUT,
  VEHICLE_SPEC,
  isBoatKind,
  isPlaneKind,
  type BoatClass,
  type FromWorkerMsg,
  type SpawnSpec,
  type ToWorkerMsg,
  type VehicleInput,
  type VehicleKind,
  type VehicleMode,
  type VehicleState,
  type WheelState,
} from './protocol';

const FIXED_DT = 1 / 60;
const FIXED_MS = 1000 / 60;

// --- Fahrwerk / Chassis (Maße aus VEHICLE_SPEC, damit Modell und Physik gleich sind)
const CHASSIS_HALF = VEHICLE_SPEC.chassisHalf;
const CHASSIS_DENSITY = 150; // ≈ 860 kg
const WHEEL_RADIUS = VEHICLE_SPEC.wheelRadius;
const WHEEL_X = VEHICLE_SPEC.wheelX;
const WHEEL_Z = VEHICLE_SPEC.wheelZ;
const WHEEL_Y = VEHICLE_SPEC.wheelY;
const SUSPENSION_REST = VEHICLE_SPEC.suspensionRest;
const SUSPENSION_TRAVEL = 0.22;

// --- Abstimmung Auto
const ENGINE_FORCE = 4300; // N pro Hinterrad
const REVERSE_FACTOR = 0.6;
const BRAKE_FORCE = 55;
const HAND_BRAKE_FORCE = 30;
const MAX_STEER = 0.42;
const STEER_SPEED_FALLOFF = 0.085;
const TOP_SPEED = 41; // m/s (≈ 148 km/h)
const BOOST_TOP_SPEED = 54;
const BOOST_FACTOR = 1.45;
const DOWNFORCE = 1.6; // N pro (m/s)²
const GRAVITY = -12.5;

// --- Abstimmung Flug
const FLIGHT_THRUST = 30; // m/s²
const FLIGHT_BOOST = 1.5;
const FLIGHT_REVERSE = 0.55;
const FLIGHT_TOP_SPEED = 64; // m/s (≈ 230 km/h)
const FLIGHT_BOOST_TOP_SPEED = 88;
const FLIGHT_DRAG = 0.32;
const FLIGHT_GRIP = 3.2;
const FLIGHT_MAX_PITCH_UP = 0.85;
const FLIGHT_MAX_PITCH_DOWN = -0.95;
const TAKEOFF_KICK = 7.5; // m/s nach oben beim Abheben
const TAKEOFF_ASSIST = 1.6; // s sanftes Schweben nach dem Start

const WORLD_LIMIT = WORLD.playHalfSize + 6;

// --- Wasserfahrzeuge: Höchsttempo (m/s) und Wendigkeit (rad/s) je Bootsklasse
const BOAT_SPECS: Record<BoatClass | 'freighter', { maxSpeed: number; turn: number; accel: number; draft: number }> = {
  sailboat: { maxSpeed: 11, turn: 0.65, accel: 0.45, draft: 0.7 },
  motorboat: { maxSpeed: 24, turn: 1.05, accel: 1.5, draft: 0.6 },
  'yacht-s': { maxSpeed: 18, turn: 0.8, accel: 0.9, draft: 0.9 },
  'yacht-l': { maxSpeed: 15, turn: 0.55, accel: 0.7, draft: 1.4 },
  freighter: { maxSpeed: 8, turn: 0.22, accel: 0.28, draft: 2.4 },
};

interface Vec3 {
  x: number;
  y: number;
  z: number;
}
interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

const post = (msg: FromWorkerMsg): void => {
  (self as unknown as { postMessage(m: FromWorkerMsg): void }).postMessage(msg);
};

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function yawQuat(yaw: number): Quat {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

function wrapPi(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function quatMul(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

/** Rotiert den Vektor (vx, vy, vz) mit dem Quaternion q. */
function rotate(q: Quat, vx: number, vy: number, vz: number, out: Vec3): Vec3 {
  const tx = 2 * (q.y * vz - q.z * vy);
  const ty = 2 * (q.z * vx - q.x * vz);
  const tz = 2 * (q.x * vy - q.y * vx);
  out.x = vx + q.w * tx + (q.y * tz - q.z * ty);
  out.y = vy + q.w * ty + (q.z * tx - q.x * tz);
  out.z = vz + q.w * tz + (q.x * ty - q.y * tx);
  return out;
}

function slerp(a: Quat, b: Quat, t: number): Quat {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let cos = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (cos < 0) {
    cos = -cos;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (cos > 0.9995) {
    const x = a.x + (bx - a.x) * t;
    const y = a.y + (by - a.y) * t;
    const z = a.z + (bz - a.z) * t;
    const w = a.w + (bw - a.w) * t;
    const len = Math.hypot(x, y, z, w) || 1;
    return { x: x / len, y: y / len, z: z / len, w: w / len };
  }
  const theta = Math.acos(cos);
  const sinTheta = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sinTheta;
  const wb = Math.sin(t * theta) / sinTheta;
  return {
    x: a.x * wa + bx * wb,
    y: a.y * wa + by * wb,
    z: a.z * wa + bz * wb,
    w: a.w * wa + bw * wb,
  };
}

// ------------------------------------------------------------------ Zustand

let world: RAPIER.World | null = null;
let chassis: RAPIER.RigidBody | null = null;
let chassisCollider: RAPIER.Collider | null = null;
let vehicle: RAPIER.DynamicRayCastVehicleController | null = null;

let spawnSpec: SpawnSpec = { x: 0, y: 1.2, z: 0, yaw: 0 };
let input: VehicleInput = { ...NEUTRAL_INPUT };
let mode: VehicleMode = 'car';

let steer = 0;
let flightYaw = 0;
let flightPitch = 0;
let flightRoll = 0;
let lastFlightYaw = 0;
let thrustVisual = 0;
let takeoffAssist = 0;
let tunePower = 1; // Tuning-Shop: Motorleistung (1.0 = Serie)
let craftKind: VehicleKind = 'car';
let boatClass: BoatClass = 'motorboat';
let boatYaw = 0;
let boatSpeed = 0;

let seq = 0;
let acc = 0;
let lastTick = 0;
let timer: ReturnType<typeof setInterval> | null = null;

const fwd: Vec3 = { x: 0, y: 0, z: 1 };
const up: Vec3 = { x: 0, y: 1, z: 0 };
const wheelsOut: WheelState[] = [
  { travel: SUSPENSION_REST, steering: 0, contact: false },
  { travel: SUSPENSION_REST, steering: 0, contact: false },
  { travel: SUSPENSION_REST, steering: 0, contact: false },
  { travel: SUSPENSION_REST, steering: 0, contact: false },
];

// ------------------------------------------------------------------ Aufbau

function buildTerrainCollider(w: RAPIER.World): void {
  const half = WORLD.halfSize;
  const cells = 220; // ca. 25 m Raster über die ganze Insel und das Meer
  const step = (half * 2) / cells;
  const verts = new Float32Array((cells + 1) * (cells + 1) * 3);
  let vi = 0;
  for (let iz = 0; iz <= cells; iz++) {
    for (let ix = 0; ix <= cells; ix++) {
      const x = -half + ix * step;
      const z = -half + iz * step;
      verts[vi++] = x;
      verts[vi++] = terrainHeight(x, z);
      verts[vi++] = z;
    }
  }
  const idx = new Uint32Array(cells * cells * 6);
  let ii = 0;
  for (let iz = 0; iz < cells; iz++) {
    for (let ix = 0; ix < cells; ix++) {
      const a = iz * (cells + 1) + ix;
      const b = a + 1;
      const c = a + cells + 1;
      const d = c + 1;
      idx[ii++] = a;
      idx[ii++] = c;
      idx[ii++] = b;
      idx[ii++] = b;
      idx[ii++] = c;
      idx[ii++] = d;
    }
  }
  w.createCollider(RAPIER.ColliderDesc.trimesh(verts, idx).setFriction(0.95).setRestitution(0.0));
}

function buildStaticWorld(w: RAPIER.World): void {
  buildTerrainCollider(w);

  // Stadt: Gebäude, Wahrzeichen und Kioske als statische Quader.
  for (const c of allColliders()) {
    w.createCollider(
      RAPIER.ColliderDesc.cuboid((c.maxX - c.minX) / 2, (c.top - c.bottom) / 2, (c.maxZ - c.minZ) / 2)
        .setTranslation((c.minX + c.maxX) / 2, (c.bottom + c.top) / 2, (c.minZ + c.maxZ) / 2)
        .setFriction(0.5)
        .setRestitution(0.05),
    );
  }

  // Unsichtbare Weltgrenzen an den Kanten der Spielfläche (hoch genug auch für Flüge).
  const lim = WORLD_LIMIT;
  const wallH = 320;
  const walls: Array<[number, number, number, number, number]> = [
    [lim, 0, 2, wallH, lim], // +X
    [-lim, 0, 2, wallH, lim], // -X
    [0, lim, lim, wallH, 2], // +Z
    [0, -lim, lim, wallH, 2], // -Z
  ];
  for (const [wx, wz, ww, wh, wd] of walls) {
    w.createCollider(RAPIER.ColliderDesc.cuboid(ww / 2, wh / 2, wd / 2).setTranslation(wx, wh / 2, wz).setFriction(0.1));
  }
}

function buildVehicle(w: RAPIER.World, spawn: SpawnSpec): void {
  chassis = w.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawn.x, spawn.y, spawn.z)
      .setRotation(yawQuat(spawn.yaw))
      .setLinearDamping(0.02)
      .setAngularDamping(0.9)
      .setCcdEnabled(true)
      .setCanSleep(false),
  );
  chassisCollider = w.createCollider(
    RAPIER.ColliderDesc.cuboid(CHASSIS_HALF.x, CHASSIS_HALF.y, CHASSIS_HALF.z)
      .setDensity(CHASSIS_DENSITY)
      .setFriction(0.3)
      .setRestitution(0.1),
    chassis,
  );
  // Im Automodus: Gieren (Y) und Nicken (X) erlaubt, damit das Auto sich
  // an Steigungen/Hängen anpasst; Rollen (Z) gesperrt.
  chassis.setEnabledRotations(true, true, false, true);

  vehicle = w.createVehicleController(chassis);
  vehicle.indexUpAxis = 1;

  // Räder: 0 = vorne links, 1 = vorne rechts, 2 = hinten links, 3 = hinten rechts
  const positions: Array<[number, number]> = [
    [-WHEEL_X, WHEEL_Z],
    [WHEEL_X, WHEEL_Z],
    [-WHEEL_X, -WHEEL_Z],
    [WHEEL_X, -WHEEL_Z],
  ];
  for (const [wx, wz] of positions) {
    vehicle.addWheel(
      { x: wx, y: WHEEL_Y, z: wz },
      { x: 0, y: -1, z: 0 },
      { x: -1, y: 0, z: 0 },
      SUSPENSION_REST,
      WHEEL_RADIUS,
    );
    const i = vehicle.numWheels() - 1;
    vehicle.setWheelSuspensionStiffness(i, 42);
    vehicle.setWheelSuspensionCompression(i, 0.5);
    vehicle.setWheelSuspensionRelaxation(i, 0.85);
    vehicle.setWheelMaxSuspensionTravel(i, SUSPENSION_TRAVEL);
    vehicle.setWheelMaxSuspensionForce(i, 30000);
    vehicle.setWheelFrictionSlip(i, 2.4);
    vehicle.setWheelSideFrictionStiffness(i, 1.1);
  }
}

async function init(spawn: SpawnSpec): Promise<void> {
  const t0 = performance.now();
  try {
    await RAPIER.init();
    spawnSpec = spawn;
    world = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });
    world.timestep = FIXED_DT;
    buildStaticWorld(world);
    buildVehicle(world, spawn);
    mode = 'car';
    input = { ...NEUTRAL_INPUT };
    steer = 0;
    flightRoll = 0;
    seq = 0;
    acc = 0;
    lastTick = performance.now();
    postState();
    if (timer === null) timer = setInterval(tick, 4);
    post({ type: 'ready', version: RAPIER.version(), initMs: Math.round(performance.now() - t0) });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
}

// ------------------------------------------------------------------ Modi

function enterFlight(): void {
  if (!chassis || !vehicle || mode === 'flight') return;
  mode = 'flight';
  const r = chassis.rotation();
  rotate(r, 0, 0, 1, fwd);
  flightYaw = Math.atan2(fwd.x, fwd.z);
  flightPitch = clamp(Math.asin(clamp(fwd.y, -1, 1)), FLIGHT_MAX_PITCH_DOWN, FLIGHT_MAX_PITCH_UP);
  flightRoll = 0;
  lastFlightYaw = flightYaw;
  thrustVisual = 0;

  chassis.setGravityScale(0, true);
  chassis.setEnabledRotations(true, true, true, true);
  chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);
  for (let i = 0; i < 4; i++) {
    vehicle.setWheelEngineForce(i, 0);
    vehicle.setWheelBrake(i, 0);
    vehicle.setWheelSteering(i, 0);
  }
  // Flugauto: sanfter Schub nach oben und kurze Schwebehilfe.
  // Helikopter und Flugzeug heben aus eigener Kraft ab (Q bzw. Gas + Nase hoch).
  if (craftKind === 'car' || craftKind === 'aircar') {
    const lv = chassis.linvel();
    chassis.setLinvel({ x: lv.x, y: Math.max(lv.y, 0) + TAKEOFF_KICK, z: lv.z }, true);
    takeoffAssist = TAKEOFF_ASSIST;
  } else {
    takeoffAssist = 0;
  }
}

function enterCar(): void {
  if (!chassis || !vehicle || mode === 'car') return;
  mode = 'car';
  const r = chassis.rotation();
  rotate(r, 0, 0, 1, fwd);
  const yaw = Math.atan2(fwd.x, fwd.z);
  chassis.setRotation(yawQuat(yaw), true);
  chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);
  chassis.setGravityScale(1, true);
  chassis.setEnabledRotations(true, true, false, true);
  const lv = chassis.linvel();
  chassis.setLinvel({ x: lv.x, y: Math.min(lv.y, 0), z: lv.z }, true);
  steer = 0;
  thrustVisual = 0;
  takeoffAssist = 0;
  for (let i = 0; i < 4; i++) {
    vehicle.setWheelSteering(i, 0);
    vehicle.setWheelEngineForce(i, 0);
  }
}

function resetVehicle(x: number, y: number, z: number, yaw: number): void {
  if (!chassis || !vehicle) return;
  const boat = isBoatKind(craftKind);
  spawnSpec = { x, y, z, yaw };
  chassis.setTranslation({ x, y, z }, true);
  chassis.setRotation(yawQuat(yaw), true);
  chassis.setLinvel({ x: 0, y: 0, z: 0 }, true);
  chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);
  if (boat) {
    // Boote schwimmen: keine Schwerkraft, keine Räder.
    mode = 'car';
    chassis.setGravityScale(0, true);
    boatYaw = yaw;
    boatSpeed = 0;
    for (let i = 0; i < 4; i++) {
      vehicle.setWheelEngineForce(i, 0);
      vehicle.setWheelBrake(i, 0);
      vehicle.setWheelSteering(i, 0);
    }
    steer = 0;
    thrustVisual = 0.12;
    lastFlightYaw = yaw;
    return;
  }
  if (craftKind === 'heli' || isPlaneKind(craftKind)) {
    // Fluggeräte starten immer im Flugmodus (Flugzeuge rollen dort am Boden).
    enterCar();
    enterFlight();
    flightYaw = yaw;
    lastFlightYaw = yaw;
    flightPitch = 0;
    flightRoll = 0;
    takeoffAssist = 0;
    thrustVisual = 0;
    steer = 0;
    boatSpeed = 0;
    return;
  }
  if (mode === 'flight') enterCar();
  chassis.setGravityScale(1, true);
  steer = 0;
  lastFlightYaw = yaw;
  boatSpeed = 0;
}

// ------------------------------------------------------------------ Schritte

function stepCar(dt: number): void {
  if (!chassis || !vehicle) return;
  const r = chassis.rotation();
  rotate(r, 0, 0, 1, fwd);
  const lv = chassis.linvel();
  const fwdSpeed = lv.x * fwd.x + lv.y * fwd.y + lv.z * fwd.z;
  const absSpeed = Math.abs(fwdSpeed);
  const throttle = clamp(input.throttle, -1, 1);
  const steerIn = clamp(input.steer, -1, 1);
  const boosting = input.boost && throttle > 0.01;
  // Motorrad: etwas spritziger und wendiger als das Auto.
  const moto = craftKind === 'moto';
  const top = (boosting ? BOOST_TOP_SPEED : TOP_SPEED) * (1 + (tunePower - 1) * 0.6) * (moto ? 1.08 : 1);

  // Lenkung: bei hoher Geschwindigkeit weniger Einschlag.
  const steerLimit = (MAX_STEER / (1 + absSpeed * STEER_SPEED_FALLOFF)) * (moto ? 1.15 : 1);
  steer += (steerIn * steerLimit - steer) * (1 - Math.exp(-dt * 7.5));
  // Die Fahrzeugnase zeigt nach +Z; ein positiver Einschlag dreht die Räder nach +X (links).
  // Eingabe +1 = rechts, darum negativ auf die Räder geben.
  vehicle.setWheelSteering(0, -steer);
  vehicle.setWheelSteering(1, -steer);
  vehicle.setWheelSteering(2, 0);
  vehicle.setWheelSteering(3, 0);

  // Antrieb, Bremse, Rückwärtsgang.
  let engine = 0;
  let brake = 0;
  if (throttle > 0.01) {
    if (fwdSpeed < -1.0) brake = BRAKE_FORCE * throttle;
    else engine = throttle * ENGINE_FORCE * tunePower * (moto ? 1.25 : 1) * (boosting ? BOOST_FACTOR : 1) * clamp(1 - fwdSpeed / top, 0, 1);
  } else if (throttle < -0.01) {
    if (fwdSpeed > 1.0) brake = BRAKE_FORCE * -throttle;
    else engine = throttle * ENGINE_FORCE * REVERSE_FACTOR * clamp(1 + fwdSpeed / 14, 0, 1);
  } else {
    brake = 2.5; // Motorbremsung
  }

  let rearGrip = 2.4;
  const frontGrip = 2.6;
  let frontSide = 1.15;
  let rearSide = 1.15;
  const handbrake = input.handbrake;
  if (handbrake) {
    brake = Math.max(brake, HAND_BRAKE_FORCE);
    rearGrip = 1.25;
    rearSide = 0.72;
    frontSide = 1.05;
  }

  // Heckantrieb: Vorderräder treiben nicht, bremsen mit.
  vehicle.setWheelEngineForce(0, 0);
  vehicle.setWheelEngineForce(1, 0);
  vehicle.setWheelEngineForce(2, engine);
  vehicle.setWheelEngineForce(3, engine);
  vehicle.setWheelBrake(0, brake * (handbrake ? 0.15 : 0.8));
  vehicle.setWheelBrake(1, brake * (handbrake ? 0.15 : 0.8));
  vehicle.setWheelBrake(2, brake);
  vehicle.setWheelBrake(3, brake);
  vehicle.setWheelFrictionSlip(0, frontGrip);
  vehicle.setWheelFrictionSlip(1, frontGrip);
  vehicle.setWheelFrictionSlip(2, rearGrip);
  vehicle.setWheelFrictionSlip(3, rearGrip);
  vehicle.setWheelSideFrictionStiffness(0, frontSide);
  vehicle.setWheelSideFrictionStiffness(1, frontSide);
  vehicle.setWheelSideFrictionStiffness(2, rearSide);
  vehicle.setWheelSideFrictionStiffness(3, rearSide);

  // Abtrieb: drückt das Auto bei Tempo auf die Strasse.
  const down = DOWNFORCE * fwdSpeed * fwdSpeed * dt;
  if (down > 0.001) {
    rotate(r, 0, 1, 0, up);
    chassis.applyImpulse({ x: -up.x * down, y: -up.y * down, z: -up.z * down }, true);
  }

  vehicle.updateVehicle(dt);
  thrustVisual = 0;

  // Am Boden nie in Schräglage hängen bleiben: Rolle/Nicken sanft auf die
  // reine Fahrtrichtung ausrichten, sobald ein Rad Bodenkontakt hat.
  let grounded = false;
  for (let i = 0; i < 4; i++) {
    if (vehicle.wheelIsInContact(i)) {
      grounded = true;
      break;
    }
  }
  if (grounded) {
    const r2 = chassis.rotation();
    rotate(r2, 0, 0, 1, fwd);
    const yawNow = Math.atan2(fwd.x, fwd.z);
    const target = yawQuat(yawNow);
    const curQ: Quat = { x: r2.x, y: r2.y, z: r2.z, w: r2.w };
    chassis.setRotation(slerp(curQ, target, 1 - Math.exp(-dt * 10)), true);
    const av = chassis.angvel();
    chassis.setAngvel({ x: 0, y: av.y, z: 0 }, true);
  }
}

function stepFlight(dt: number): void {
  if (!chassis || !vehicle) return;

  // Zielorientierung: Kurs/Nicken von der Kamera (Maus lenkt), Rollen von A/D bzw. Kurvenlage.
  const targetYaw = input.lookYaw;
  const targetPitch = clamp(input.lookPitch, FLIGHT_MAX_PITCH_DOWN, FLIGHT_MAX_PITCH_UP);
  const yawRate = wrapPi(targetYaw - lastFlightYaw) / dt;
  lastFlightYaw = targetYaw;
  const rollTarget = clamp(-clamp(input.steer, -1, 1) * 0.55 - yawRate * 0.55, -0.95, 0.95);
  flightRoll += (rollTarget - flightRoll) * (1 - Math.exp(-dt * 5));
  flightPitch = targetPitch;
  flightYaw = targetYaw;

  const isPlane = isPlaneKind(craftKind);
  const isCessna = craftKind === 'cessna';
  const isJet = craftKind === 'jet';
  const isHeli = craftKind === 'heli';
  // Am Rollfeld rollt ein Flugzeug eben; Nase/Querlage sanft in die Waagrechte ziehen.
  // Mit genug Fahrt und gezogener Nase hebt es ab.
  const liftSpeed = 42; // ≈ 150 km/h Mindestgeschwindigkeit zum Abheben
  const clearance = isPlane ? measureClearance() : 99;
  const lv0 = chassis.linvel();
  const speedNow = Math.hypot(lv0.x, lv0.y, lv0.z);
  const pullingUp = targetPitch > 0.12 && speedNow > liftSpeed + 4;
  const rolling = isPlane && clearance < 1.0 && !pullingUp;
  const rollUsed = rolling ? flightRoll * 0.15 : flightRoll;
  const pitchUsed = rolling ? clamp(flightPitch, -0.02, 0.34) : flightPitch;

  const qYaw = yawQuat(flightYaw);
  const qPitch: Quat = { x: Math.sin(-pitchUsed / 2), y: 0, z: 0, w: Math.cos(-pitchUsed / 2) };
  const qRoll: Quat = { x: 0, y: 0, z: Math.sin(rollUsed / 2), w: Math.cos(rollUsed / 2) };
  const desired = quatMul(quatMul(qYaw, qPitch), qRoll);
  const cur = chassis.rotation();
  const next = slerp(cur, desired, 1 - Math.exp(-dt * (rolling ? 4 : 7)));
  chassis.setRotation(next, true);
  chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);

  rotate(next, 0, 0, 1, fwd);

  // Schub, Luftwiderstand und Ausrichtung der Geschwindigkeit an die Nase.
  const lv = chassis.linvel();
  let vx = lv.x;
  let vy = lv.y;
  let vz = lv.z;
  let speed = Math.hypot(vx, vy, vz);
  const throttle = clamp(input.throttle, -1, 1);
  const boosting = input.boost && throttle > 0.01;
  const top = (boosting ? FLIGHT_BOOST_TOP_SPEED : FLIGHT_TOP_SPEED) * (isPlane ? (isJet ? 3.0 : isCessna ? 0.82 : 1.15) : 1) * (1 + (tunePower - 1) * 0.6);
  const thrustMul = isJet ? 1.3 : isCessna ? 0.72 : 1;

  let thrustAccel = 0;
  let airBrake = 0;
  if (throttle > 0.01) thrustAccel = throttle * FLIGHT_THRUST * (isPlane ? thrustMul : 1) * tunePower * (boosting ? FLIGHT_BOOST : 1) * Math.max(0.12, 1 - speed / top);
  else if (throttle < -0.01) {
    // Flugzeuge fliegen nie rückwärts: negative Eingabe ist nur eine Luftbremse.
    if (isPlane) airBrake = -throttle;
    else thrustAccel = throttle * FLIGHT_THRUST * (isHeli ? 0.6 : FLIGHT_REVERSE);
  }

  vx += fwd.x * thrustAccel * dt;
  vy += fwd.y * thrustAccel * dt;
  vz += fwd.z * thrustAccel * dt;
  thrustVisual = throttle > 0.01 ? throttle * (boosting ? 1.5 : 1) : throttle < -0.01 ? (isPlane ? 0.08 : 0.25) : 0.12;

  speed = Math.hypot(vx, vy, vz);
  const drag = Math.min(0.92, FLIGHT_DRAG + airBrake * (rolling ? 1.2 : 0.4) + (speed > top ? (speed - top) * 0.3 : 0)) * dt;
  vx -= vx * drag;
  vy -= vy * drag;
  vz -= vz * drag;

  const along = vx * fwd.x + vy * fwd.y + vz * fwd.z;
  const k = 1 - Math.exp(-dt * (rolling ? 9 : FLIGHT_GRIP));
  vx -= (vx - fwd.x * along) * k;
  vy -= (vy - fwd.y * along) * k;
  vz -= (vz - fwd.z * along) * k;

  if (isPlane) {
    // Flugzeug: kein Schweben. Erst mit genug Fahrt erzeugt der Flügel Auftrieb,
    // Nase hoch (Maus) lässt es steigen. Zu langsam = Strömungsabriss (sinkt).
    vy += GRAVITY * 0.3 * dt + Math.max(0, fwd.y) * speed * 0.55 * dt;
    const lift = Math.max(0, speed - liftSpeed) * 0.42 + Math.max(0, speed - liftSpeed - 14) * 0.12;
    vy += Math.min(lift, 15) * dt;
    if (speed < liftSpeed - 2) vy -= 3.5 * dt;
    if (rolling) {
      // Am Rollfeld: Bodenreibung bremst, ohne Gas steht das Flugzeug schnell.
      if (vy > 0) vy = 0;
      const roll = Math.exp(-dt * (throttle > 0.01 ? 0.05 : 0.25));
      vx *= roll;
      vz *= roll;
      // Bugrad/Rudern am Boden: A/D lenkt das rollende Flugzeug.
      const steerYaw = clamp(input.steer, -1, 1) * 0.7 * clamp(speed / 10, 0, 1) * dt;
      if (steerYaw !== 0) {
        const cs = Math.cos(steerYaw);
        const sn = Math.sin(steerYaw);
        const rx = vx * cs + vz * sn;
        const rz = -vx * sn + vz * cs;
        vx = rx;
        vz = rz;
      }
      if (speed < 0.6 && throttle <= 0.01) { vx = 0; vz = 0; }
    }
    // Rückwärtsflug unmöglich: Geschwindigkeitsanteil gegen die Nase wird entfernt.
    const back = vx * fwd.x + vy * fwd.y + vz * fwd.z;
    if (back < 0) {
      vx -= fwd.x * back;
      vy -= fwd.y * back;
      vz -= fwd.z * back;
    }
  } else if (isHeli) {
    // Helikopter: schwebt. Q hebt senkrecht, E senkt senkrecht.
    if (input.lift !== 0) vy += clamp(input.lift, -1, 1) * 11 * dt;
    else vy *= Math.exp(-dt * 2.2);
  } else {
    // Flugauto: hält im Waagrechtflug die Höhe; Q/E heben und senken zusätzlich.
    const hover = Math.abs(fwd.y) < 0.16 ? 1 : 0;
    if (takeoffAssist > 0) {
      takeoffAssist = Math.max(0, takeoffAssist - dt);
      vy += 9.5 * dt;
    }
    vy += (GRAVITY * 0.35 + Math.max(0, fwd.y) * speed * 0.45) * dt;
    if (hover && takeoffAssist <= 0) {
      vy += 4.375 * dt;
      if (Math.abs(throttle) < 0.05) vy *= Math.exp(-dt * 1.8);
    }
    if (input.lift !== 0) vy += clamp(input.lift, -1, 1) * 9 * dt;
  }

  chassis.setLinvel({ x: vx, y: vy, z: vz }, true);
}

/** Boote und Frachter: schwimmen auf dem Meeresspiegel und fahren nur auf Wasser. */
function stepBoat(dt: number): void {
  if (!chassis) return;
  const spec = craftKind === 'freighter' ? BOAT_SPECS.freighter : BOAT_SPECS[boatClass];
  const throttle = clamp(input.throttle, -1, 1);
  const steerIn = clamp(input.steer, -1, 1);
  const target = throttle >= 0 ? throttle * spec.maxSpeed : throttle * spec.maxSpeed * 0.3;
  boatSpeed += (target - boatSpeed) * (1 - Math.exp(-dt * spec.accel * 1.6));
  if (Math.abs(throttle) < 0.02) boatSpeed *= Math.exp(-dt * 0.35);
  if (Math.abs(boatSpeed) < 0.03) boatSpeed = 0;
  // Lenkung wirkt erst mit Fahrt; ein Frachter dreht nur langsam.
  const turnFactor = clamp(Math.abs(boatSpeed) / 6, 0.15, 1) * (boatSpeed < 0 ? -1 : 1);
  boatYaw += steerIn * spec.turn * turnFactor * dt;
  const t = chassis.translation();
  const fx = Math.sin(boatYaw);
  const fz = Math.cos(boatYaw);
  const nx = t.x + fx * boatSpeed * dt;
  const nz = t.z + fz * boatSpeed * dt;
  // Auf Land auflaufen verhindern (Strand, Stege, Flachwasser).
  const canGo = terrainHeight(nx, nz) < SEA_Y - spec.draft;
  const px = canGo ? nx : t.x;
  const pz = canGo ? nz : t.z;
  if (!canGo) boatSpeed *= 0.4;
  const bob = Math.sin(performance.now() * 0.0016) * (craftKind === 'freighter' ? 0.06 : 0.09);
  chassis.setTranslation({ x: px, y: SEA_Y + bob, z: pz }, true);
  chassis.setRotation(yawQuat(boatYaw), true);
  chassis.setLinvel({ x: fx * boatSpeed, y: 0, z: fz * boatSpeed }, true);
  chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);
  thrustVisual = Math.abs(boatSpeed) / spec.maxSpeed;
}

function measureClearance(): number {
  if (!world || !chassis || !chassisCollider) return 99;
  const t = chassis.translation();
  const ray = new RAPIER.Ray({ x: t.x, y: t.y, z: t.z }, { x: 0, y: -1, z: 0 });
  const hit = world.castRay(ray, 300, true, undefined, undefined, chassisCollider);
  if (!hit) return 99;
  return Math.max(0, hit.timeOfImpact - CHASSIS_HALF.y);
}

function step(): void {
  if (!world || !chassis || !vehicle || !chassisCollider) return;

  const t = chassis.translation();
  if (t.y < -40 || Math.abs(t.x) > WORLD.halfSize + 60 || Math.abs(t.z) > WORLD.halfSize + 60) {
    resetVehicle(spawnSpec.x, spawnSpec.y, spawnSpec.z, spawnSpec.yaw);
  }

  if (isBoatKind(craftKind)) stepBoat(FIXED_DT);
  else if (mode === 'car') stepCar(FIXED_DT);
  else stepFlight(FIXED_DT);

  world.step();
  seq++;
}

function postState(): void {
  if (!chassis || !vehicle) return;
  const t = chassis.translation();
  const r = chassis.rotation();
  const lv = chassis.linvel();
  rotate(r, 0, 0, 1, fwd);
  const speed = lv.x * fwd.x + lv.y * fwd.y + lv.z * fwd.z;
  const speedAbs = Math.hypot(lv.x, lv.y, lv.z);

  const boat = isBoatKind(craftKind);
  let grounded = false;
  for (let i = 0; i < 4; i++) {
    const w = wheelsOut[i]!;
    const travel = vehicle.wheelSuspensionLength(i);
    w.travel = travel === null ? SUSPENSION_REST : travel;
    w.steering = vehicle.wheelSteering(i) ?? 0;
    // Im Flugmodus und auf Booten ist das Fahrwerk inaktiv (keine Radkontakte).
    w.contact = mode === 'car' && !boat ? vehicle.wheelIsInContact(i) : false;
    if (w.contact) grounded = true;
  }

  const state: VehicleState = {
    seq,
    time: performance.now(),
    x: t.x,
    y: t.y,
    z: t.z,
    qx: r.x,
    qy: r.y,
    qz: r.z,
    qw: r.w,
    vx: lv.x,
    vy: lv.y,
    vz: lv.z,
    speed,
    speedAbs,
    mode,
    grounded,
    wheels: wheelsOut.map((w) => ({ ...w })),
    clearance: boat ? 0 : measureClearance(),
    thrust: thrustVisual,
  };
  post({ type: 'state', state });
}

function tick(): void {
  if (!world) return;
  const now = performance.now();
  acc += now - lastTick;
  lastTick = now;
  if (acc > 250) acc = 250; // Nachzügler begrenzen (max. 15 Schritte)
  let steps = 0;
  while (acc >= FIXED_MS && steps < 6) {
    step();
    acc -= FIXED_MS;
    steps++;
  }
  if (steps > 0) postState();
}

// ------------------------------------------------------------------ Nachrichten

self.onmessage = (ev: MessageEvent<ToWorkerMsg>): void => {
  const msg = ev.data;
  if (msg.type === 'init') {
    void init(msg.spawn);
    return;
  }
  if (!world) return;
  switch (msg.type) {
    case 'input':
      input = msg.input;
      break;
    case 'setMode':
      if (msg.mode === 'flight') enterFlight();
      else enterCar();
      break;
    case 'craft':
      craftKind = msg.kind;
      if (msg.boat) boatClass = msg.boat;
      break;
    case 'tuning':
      tunePower = clamp(msg.power, 1, 2);
      break;
    case 'reset':
      resetVehicle(msg.x, msg.y, msg.z, msg.yaw);
      break;
  }
};
