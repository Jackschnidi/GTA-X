// Nachrichtenformat zwischen Hauptthread und Physik-Worker.

export type VehicleMode = 'car' | 'flight';
export type VehicleKind = 'car' | 'aircar' | 'heli' | 'plane' | 'cessna' | 'jet' | 'moto' | 'boat' | 'freighter';
export type BoatClass = 'sailboat' | 'motorboat' | 'yacht-s' | 'yacht-l';

/** Helikopter und alle Flugzeuge (Flugmodus, kein Fahren). */
export function isAircraftKind(kind: VehicleKind): boolean {
  return kind === 'heli' || kind === 'plane' || kind === 'cessna' || kind === 'jet';
}

/** Flächenflugzeuge (Startbahn, kein Schweben, kein Rückwärtsfliegen). */
export function isPlaneKind(kind: VehicleKind): boolean {
  return kind === 'plane' || kind === 'cessna' || kind === 'jet';
}

/** Wasserfahrzeuge (Schwimmen auf dem Meeresspiegel). */
export function isBoatKind(kind: VehicleKind): boolean {
  return kind === 'boat' || kind === 'freighter';
}

export interface VehicleInput {
  /** Gas/Bremse: -1 (rückwärts) bis 1 (vorwärts). Im Flug: Schub vor/zurück. */
  throttle: number;
  /** Lenkung: -1 (links) bis 1 (rechts). Im Flug: Rollen. */
  steer: number;
  handbrake: boolean;
  boost: boolean;
  /** Kurs der Flugrichtung (Bogenmass), im Flugmodus von der Kamera geführt. */
  lookYaw: number;
  /** Nickwinkel im Flug: positiv = Nase hoch (Bogenmass). */
  lookPitch: number;
  /** Senkrecht steuern: +1 = hoch (Q), -1 = runter (E), 0 = halten. */
  lift: number;
}

export const NEUTRAL_INPUT: VehicleInput = {
  throttle: 0,
  steer: 0,
  handbrake: false,
  boost: false,
  lookYaw: 0,
  lookPitch: 0,
  lift: 0,
};

export interface SpawnSpec {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** Gemeinsame Maße von Fahrwerk und Modell (Worker und Hauptthread). */
export const VEHICLE_SPEC = {
  wheelX: 0.9,
  wheelY: -0.12,
  wheelZ: 1.38,
  wheelRadius: 0.38,
  suspensionRest: 0.34,
  /** Ungefähre Ruhehöhe des Chassis-Mittelpunkts über dem Boden (m). */
  restHeight: 0.38 + 0.26 - -0.12,
  chassisHalf: { x: 0.95, y: 0.36, z: 2.1 },
} as const;

export interface WheelState {
  /** Aktuelle Federlänge (m). */
  travel: number;
  /** Lenkwinkel des Rads (rad). */
  steering: number;
  contact: boolean;
}

export interface VehicleState {
  seq: number;
  /** Zeitstempel im Worker (ms, gleiche Zeitbasis wie performance.now im Hauptthread). */
  time: number;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  vx: number;
  vy: number;
  vz: number;
  /** Vorwärtsgeschwindigkeit (m/s, negativ = rückwärts). */
  speed: number;
  speedAbs: number;
  mode: VehicleMode;
  /** Mindestens ein Rad hat Bodenkontakt. */
  grounded: boolean;
  wheels: WheelState[];
  /** Abstand der Chassis-Unterkante zum Boden senkrecht darunter (m). */
  clearance: number;
  /** Schubanzeige 0..1.5 für die Düsen (Flug). */
  thrust: number;
}

export type ToWorkerMsg =
  | { type: 'init'; spawn: SpawnSpec }
  | { type: 'input'; input: VehicleInput }
  | { type: 'setMode'; mode: VehicleMode }
  | { type: 'craft'; kind: VehicleKind; boat?: BoatClass }
  | { type: 'tuning'; power: number }
  | { type: 'reset'; x: number; y: number; z: number; yaw: number };

export type FromWorkerMsg =
  | { type: 'ready'; version: string; initMs: number }
  | { type: 'state'; state: VehicleState }
  | { type: 'error'; message: string };
