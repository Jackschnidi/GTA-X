// Fahrzeug-System: verbindet Physik-Worker, Modell, Ein-/Aussteigen, Flugmodus,
// Kamera-Führung und HUD-Daten.

import * as THREE from 'three/webgpu';
import { WORLD } from '../core/config';
import type { Input } from '../core/Input';
import type { ThirdPersonCamera } from '../player/ThirdPersonCamera';
import type { Player } from '../player/Player';
import type { TestTerrain } from '../world/TestTerrain';
import { terrainHeight } from '../world/terrainHeight';
import { CAR_SPAWN } from '../world/trackLayout';
import { PhysicsClient, type PhysicsReadyInfo } from '../physics/PhysicsClient';
import {
  VEHICLE_SPEC,
  isAircraftKind,
  isBoatKind,
  isPlaneKind,
  type BoatClass,
  type VehicleInput,
  type VehicleMode,
  type VehicleState,
} from '../physics/protocol';
import { HARBOR } from '../world/cityLayout';
import { VehicleModel, type VehicleModelKind } from './VehicleModel';

const ENTER_RADIUS = 4.9;
const TAKEOFF_MIN_KMH = 80;
const LANDED_CLEARANCE = 1.4;
const VEHICLE_MAX_HEALTH = 100;
const EXIT_OFFSET = 2.15;
const EXIT_CLEARANCE = 2.8;
const FLIGHT_NEUTRAL_PITCH = 0.2;
const FLIGHT_PITCH_GAIN = 1.15;
const SPAWN_Y = CAR_SPAWN.y + VEHICLE_SPEC.restHeight + 0.12;
const SPAWN = { x: CAR_SPAWN.x, y: SPAWN_Y, z: CAR_SPAWN.z, yaw: CAR_SPAWN.yaw };

export interface VehicleHudState {
  occupied: boolean;
  kmh: number;
  mode: VehicleMode;
  altitude: number;
  prompt: string;
}

export interface VehicleDebug {
  ready: boolean;
  version: string;
  initMs: number;
  occupied: boolean;
  mode: VehicleMode;
  model: VehicleModelKind;
  health: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  speedAbs: number;
  grounded: boolean;
  clearance: number;
  thrust: number;
  wheelsContact: number;
  stateCount: number;
  workerError: string | null;
  camera: { yaw: number; pitch: number; distance: number };
}

export interface VehicleDeps {
  input: Input;
  camCtl: ThirdPersonCamera;
  player: Player;
  terrain: TestTerrain;
  /** Wird beim Aussteigen gerufen (z. B. um Boot/Frachter am Hafen wieder einzublenden). */
  onExit?: (kind: VehicleModelKind, boat: BoatClass | null) => void;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Gierwinkel aus einem Quaternion (Nase = lokale +Z-Achse). */
export function yawFromQuat(qx: number, qy: number, qz: number, qw: number): number {
  const fx = 2 * (qw * qy + qx * qz);
  const fz = 1 - 2 * (qx * qx + qy * qy);
  return Math.atan2(fx, fz);
}

export class VehicleSystem {
  readonly client = new PhysicsClient();
  readonly model = new VehicleModel();

  occupied = false;
  /** Fahrzeugzustand: 100 = heil, 0 = Explosion. */
  health = VEHICLE_MAX_HEALTH;

  private readonly deps: VehicleDeps;
  private noteText = '';
  private current: VehicleState | null = null;
  private orbitYaw = 0;
  private noteTimer = 0;
  private justEnteredUntil = 0;
  private forced: Partial<VehicleInput> | null = null;
  private ready = false;
  private readyInfo: PhysicsReadyInfo = { version: '', initMs: 0 };
  private hud: VehicleHudState = { occupied: false, kmh: 0, mode: 'car', altitude: 0, prompt: '' };
  private boatStyle: BoatClass = 'motorboat';

  constructor(deps: VehicleDeps) {
    this.deps = deps;
  }

  /** Startet den Physik-Worker und wartet auf die Einsatzbereitschaft. */
  async init(): Promise<PhysicsReadyInfo> {
    const info = await this.client.start(SPAWN);
    this.readyInfo = info;
    this.ready = true;
    return info;
  }

  /**
   * Kamerawinkel hinter dem Fahrzeug. Die Kamera schaut in Richtung
   * (-sin yaw, -cos yaw), die Fahrzeugnase zeigt in Richtung (sin yaw, cos yaw);
   * darum liegt der Kamerawinkel um π versetzt zur Fahrzeugrichtung.
   */
  private static camYawBehind(yaw: number): number {
    return wrapAngle(yaw + Math.PI);
  }

  /** Kameraabstand im Flug/Boot: grosse Fahrzeuge deutlich weiter weg als das Auto. */
  private flightDistance(kind: VehicleModelKind, boat: BoatClass = this.boatStyle): number {
    if (kind === 'plane') return 34;
    if (kind === 'cessna') return 24;
    if (kind === 'jet') return 42;
    if (kind === 'heli') return 19;
    if (kind === 'boat') return boat === 'sailboat' ? 20 : boat === 'motorboat' ? 15 : boat === 'yacht-s' ? 24 : 34;
    if (kind === 'freighter') return 78;
    return 13;
  }

  /** Mausblick: im Auto schwenkt sie um das Auto, im Flug steuert sie die Flugrichtung. */
  handleLook(dx: number, dy: number): void {
    const camCtl = this.deps.camCtl;
    if (this.occupied && this.current?.mode === 'car') {
      this.orbitYaw = clamp(this.orbitYaw - dx * 0.0023, -2.6, 2.6);
      camCtl.pitch = clamp(camCtl.pitch + dy * 0.0023, 0.02, 0.9);
    } else {
      camCtl.addLook(dx, dy);
    }
  }

  private isPlayerNear(st: VehicleState): boolean {
    const p = this.deps.player.position;
    const dist = Math.hypot(p.x - st.x, p.z - st.z);
    return dist <= ENTER_RADIUS && Math.abs(p.y - (st.y - VEHICLE_SPEC.restHeight)) < 3.2;
  }

  update(dt: number, nowMs: number, active: boolean): void {
    const { input, camCtl } = this.deps;

    const st = this.client.sample(nowMs);
    if (st) {
      this.model.applyState(st, dt);
      this.current = st;
    }
    const cur = this.current;
    if (this.noteTimer > 0) {
      this.noteTimer = Math.max(0, this.noteTimer - dt);
      if (this.noteTimer === 0) this.noteText = '';
    }
    const note = this.noteTimer > 0 ? this.noteText : '';

    if (cur) {
      let justEntered = false;
      let nearCar = false;

      if (!this.occupied) {
        nearCar = this.isPlayerNear(cur);
        if (nearCar && active && input.wasPressed('interact')) {
          this.enter();
          justEntered = true;
        }
      }

      if (this.occupied && !justEntered) {
        const yaw = yawFromQuat(cur.qx, cur.qy, cur.qz, cur.qw);
        const kind = this.model.getKind();
        const isAircraft = isAircraftKind(kind);
        const isPlane = isPlaneKind(kind);
        const isBoat = isBoatKind(kind);

        // Flugmodus umschalten (F): Autos brauchen mindestens 80 km/h zum Abheben.
        // Helikopter, Flugzeuge und Boote haben keinen Fahrmodus.
        if (active && input.wasPressed('flight') && !isBoat) {
          if (isAircraft) {
            this.noteText = isPlane
              ? 'Flugzeug: W gibt Gas – Nase hoch zum Abheben'
              : 'Helikopter: Q hoch, E runter';
            this.noteTimer = 2.2;
          } else if (cur.mode === 'car') {
            const kmh = Math.abs(cur.speed) * 3.6;
            if (kmh < TAKEOFF_MIN_KMH) {
              this.noteText = `Mindestens ${TAKEOFF_MIN_KMH} km/h zum Abheben`;
              this.noteTimer = 2.0;
            } else {
              camCtl.yaw = VehicleSystem.camYawBehind(yaw);
              camCtl.pitch = FLIGHT_NEUTRAL_PITCH;
              camCtl.distance = this.flightDistance(kind);
              this.orbitYaw = 0;
              this.client.setMode('flight');
            }
          } else if (cur.clearance <= EXIT_CLEARANCE) {
            this.client.setMode('car');
            this.noteTimer = 0;
            this.noteText = '';
          } else {
            this.noteText = 'Zu hoch zum Landen – erst sinken';
            this.noteTimer = 1.8;
          }
        }

        // E: aussteigen, wenn das Fahrzeug steht (Auto-Modus oder gelandet).
        // Im Flug ist E bei Auto (Flugmodus) und Helikopter die Sink-Taste.
        const canExit = cur.mode === 'car' || cur.clearance <= LANDED_CLEARANCE;
        if (active && input.wasPressed('interact') && nowMs > this.justEnteredUntil && canExit) {
          this.exit();
        } else {
          // Eingaben für den Worker sammeln
          const pad = input.getMoveAxes();
          let throttle = clamp((input.isDown('forward') ? 1 : 0) - (input.isDown('back') ? 1 : 0) + pad.z, -1, 1);
          let steer = clamp((input.isDown('right') ? 1 : 0) - (input.isDown('left') ? 1 : 0) + pad.x, -1, 1);
          let handbrake = input.isDown('jump');
          let boost = input.isDown('sprint') || input.isSprintHeld();
          const flight = cur.mode === 'flight';
          const boat = isBoatKind(kind);
          // Schiffe und fliegende Fahrzeuge: A/D nicht vertauscht.
          if (flight || boat) steer = -steer;
          // Q = hoch, E = runter (Auto im Flugmodus und Helikopter; Flugzeug nutzt Gas).
          let lift = flight && !isPlane
            ? (input.isDown('ascend') ? 1 : 0) - (input.isDown('descend') ? 1 : 0)
            : 0;
          if (!active) {
            throttle = 0;
            steer = 0;
            boost = false;
            lift = 0;
            handbrake = cur.mode === 'car';
          }
          if (this.forced) {
            if (this.forced.throttle !== undefined) throttle = this.forced.throttle;
            if (this.forced.steer !== undefined) steer = this.forced.steer;
            if (this.forced.handbrake !== undefined) handbrake = this.forced.handbrake;
            if (this.forced.boost !== undefined) boost = this.forced.boost;
            if (this.forced.lift !== undefined) lift = this.forced.lift;
          }
          // Flugrichtung = Blickrichtung der Kamera, umgerechnet in die Nase-Richtung des Fahrzeugs.
          let lookYaw = wrapAngle(camCtl.yaw + Math.PI);
          let lookPitch = flight ? clamp(-(camCtl.pitch - FLIGHT_NEUTRAL_PITCH) * FLIGHT_PITCH_GAIN, -0.95, 0.85) : 0;
          if (this.forced) {
            if (this.forced.lookYaw !== undefined) lookYaw = this.forced.lookYaw;
            if (this.forced.lookPitch !== undefined) lookPitch = this.forced.lookPitch;
          }
          this.client.sendInput({ throttle, steer, handbrake, boost, lookYaw, lookPitch, lift });

          // Kamera im Automodus hinter dem Auto führen; Maus schwenkt um das Auto.
          // Im Flug bleibt die Kamera frei und lenkt das Fahrzeug über die Blickrichtung.
          if (cur.mode === 'car') {
            if (cur.speedAbs > 2.5) this.orbitYaw *= Math.exp(-dt * 2.2);
            const target = VehicleSystem.camYawBehind(yaw + this.orbitYaw);
            camCtl.yaw += wrapAngle(target - camCtl.yaw) * (1 - Math.exp(-dt * 5.5));
          }

          const kmh = Math.abs(cur.speed) * 3.6;
          const altitude = Math.max(0, cur.y - terrainHeight(cur.x, cur.z));
          const landed = cur.clearance <= LANDED_CLEARANCE;
          let prompt: string;
          if (isBoat) {
            prompt = kind === 'freighter'
              ? 'W/S – Gas · A/D – Rudern · E – Aussteigen'
              : 'W/S – Gas · A/D – Lenken · E – Aussteigen';
          } else if (kind === 'moto') {
            prompt = 'W/S – Gas · A/D – Lenken · Leertaste – Bremse · E – Aussteigen';
          } else if (cur.mode === 'car') {
            prompt = 'F – Abheben (ab 80 km/h) · E – Aussteigen';
          } else if (isPlane) {
            prompt = cur.clearance <= LANDED_CLEARANCE
              ? 'W – Gas zum Abheben · A/D – Rollen · E – Aussteigen'
              : 'W – Schub · S – Luftbremse · Maus – Steuern · Landen zum Aussteigen';
          } else if (kind === 'heli') {
            prompt = landed
              ? 'Q – Abheben · W – Vorwärts · E – Aussteigen'
              : 'Q – Hoch · E – Runter · W – Vorwärts · Maus – Steuern';
          } else {
            prompt = landed
              ? 'F – Landen · E – Aussteigen'
              : 'Q – Hoch · E – Runter · Maus – Steuern · F – Landen';
          }
          this.hud = {
            occupied: true,
            kmh,
            mode: cur.mode,
            altitude,
            prompt: note || prompt,
          };
          return;
        }
      }

      // Zu Fuss
      if (!this.occupied) {
        const prompt = note || (nearCar ? (active ? 'E – Einsteigen' : 'Auto in der Nähe') : '');
        this.hud = { occupied: false, kmh: 0, mode: cur.mode, altitude: 0, prompt };
        if (!justEntered) {
          // Kein Gas mehr; Handbremse hält das verlassene Auto an.
          this.client.sendInput({
            throttle: 0,
            steer: 0,
            handbrake: !cur || cur.mode === 'car',
            boost: false,
            lookYaw: camCtl.yaw,
            lookPitch: 0,
            lift: 0,
          });
        }
        return;
      }
    }

    this.hud = {
      occupied: false,
      kmh: 0,
      mode: 'car',
      altitude: 0,
      prompt: this.client.lastError ? 'Physik-Worker nicht verfügbar' : '',
    };
  }

  private enter(): void {
    const camCtl = this.deps.camCtl;
    const st = this.current;
    this.occupied = true;
    this.justEnteredUntil = performance.now() + 300;
    const kind = this.model.getKind();
    this.deps.player.group.visible = kind === 'moto';
    this.deps.player.velocity.set(0, 0, 0);
    if (kind === 'moto') {
      camCtl.distance = 6.0;
      camCtl.pitch = 0.32;
    } else {
      camCtl.distance = 9.5;
      camCtl.pitch = 0.24;
    }
    this.orbitYaw = 0;
    if (st) camCtl.yaw = VehicleSystem.camYawBehind(yawFromQuat(st.qx, st.qy, st.qz, st.qw));
    camCtl.snap();
    this.noteTimer = 0;
  }

  private exit(): void {
    const st = this.current;
    if (!st) return;
    const { camCtl, player, terrain } = this.deps;
    const kind = this.model.getKind();
    const boatKind = isBoatKind(kind);
    this.occupied = false;
    const yaw = yawFromQuat(st.qx, st.qy, st.qz, st.qw);
    let px: number;
    let pz: number;
    let py: number;
    if (boatKind) {
      // Boote und Frachter: du gehst am Hafen an Land.
      px = HARBOR.spawn.x;
      pz = HARBOR.spawn.z;
      py = Math.max(terrain.supportHeightAt(px, pz, 0.42, 100, 0), 0);
    } else {
      // Rechte Fahrzeugseite
      const rx = Math.cos(yaw);
      const rz = -Math.sin(yaw);
      const lim = WORLD.playHalfSize;
      px = clamp(st.x + rx * EXIT_OFFSET, -lim, lim);
      pz = clamp(st.z + rz * EXIT_OFFSET, -lim, lim);
      const ground = terrain.supportHeightAt(px, pz, 0.42, 100, 0);
      py = Math.max(ground, st.y - 0.75);
    }
    player.placeAt(px, py, pz);
    player.yaw = yaw;
    player.group.visible = true;
    camCtl.distance = 7.5;
    camCtl.pitch = clamp(camCtl.pitch, 0.12, 0.6);
    this.noteTimer = 0;
    this.client.sendInput({
      throttle: 0,
      steer: 0,
      handbrake: st.mode === 'car',
      boost: false,
      lookYaw: camCtl.yaw,
      lookPitch: 0,
      lift: 0,
    });
    this.deps.onExit?.(kind, kind === 'boat' ? this.boatStyle : null);
  }

  /** Tuning-Shop: Motorleistung an den Physik-Worker melden. */
  setTuning(power: number): void {
    this.client.setTuning(power);
  }

  /** Werkstatt: Optik (Farbe, Spoiler, Karosserie, Lowrider) und Leistung (Motor/Turbo) anwenden. */
  applyCustomization(c: import('./VehicleModel').CarCustomization): void {
    this.model.applyCustomization(c);
    this.client.setTuning(1 + c.engine * 0.08 + c.turbo * 0.07 + (c.lowrider ? 0.04 : 0));
  }

  /** Lowrider-Hydraulik auslösen (vorne, hinten, links, rechts oder überall). */
  lowriderJump(mode: import('./VehicleModel').LowriderJump): void {
    this.model.lowriderJump(mode);
  }

  /** Schaden am Fahrzeug. Gibt true zurück, wenn es explodiert (Gesundheit 0). */
  applyDamage(amount: number): boolean {
    if (amount <= 0) return false;
    this.health = Math.max(0, this.health - amount);
    return this.health <= 0;
  }

  resetHealth(): void {
    this.health = VEHICLE_MAX_HEALTH;
  }

  /** Fokuspunkt für Kamera und Schattenbereich. */
  getCameraFocus(out: THREE.Vector3): THREE.Vector3 {
    const st = this.current;
    if (!st) return out.set(CAR_SPAWN.x, 1, CAR_SPAWN.z);
    return out.set(st.x, st.y + (st.mode === 'flight' ? 0.4 : 1.0), st.z);
  }

  getHud(): VehicleHudState {
    return this.hud;
  }

  // ------------------------------------------------------------ Test-API

  /** Überschreibt einzelne Fahrzeug-Eingaben dauerhaft (für Tests); null hebt auf. */
  forceInput(partial: Partial<VehicleInput> | null): void {
    this.forced = partial;
  }

  enterFromApi(): boolean {
    if (this.occupied || !this.current) return false;
    this.enter();
    return true;
  }

  /** Steigt in ein beliebiges Fahrzeug ein (Auto, Flugauto, Heli, Flugzeuge, Motorrad, Boot, Frachter). */
  enterAt(
    x: number,
    y: number,
    z: number,
    yaw: number,
    flight = false,
    kind: VehicleModelKind = flight ? 'aircar' : 'car',
    boat?: BoatClass,
  ): void {
    const boatKind = isBoatKind(kind);
    if (boat) this.boatStyle = boat;
    // Passendes Modell und Fahrverhalten.
    this.model.setKind(kind, boat);
    this.client.setCraft(kind, boat);
    this.client.reset(x, y, z, yaw);
    if (!boatKind) {
      this.client.setMode('car');
      if (flight) this.client.setMode('flight');
    }
    // occupied direkt setzen; die Kamera wird passend zum Modus ausgerichtet.
    this.occupied = true;
    this.justEnteredUntil = performance.now() + 300;
    this.deps.player.group.visible = false;
    this.deps.player.velocity.set(0, 0, 0);
    const camCtl = this.deps.camCtl;
    camCtl.distance = flight || boatKind ? this.flightDistance(kind, boat) : 9.5;
    camCtl.pitch = flight ? FLIGHT_NEUTRAL_PITCH : boatKind ? 0.22 : 0.24;
    this.orbitYaw = 0;
    camCtl.yaw = VehicleSystem.camYawBehind(yaw);
    camCtl.snap();
    this.noteTimer = 0;
  }

  exitFromApi(): boolean {
    if (!this.occupied || !this.current) return false;
    this.exit();
    return true;
  }

  setModeFromApi(mode: VehicleMode, force = false): boolean {
    const st = this.current;
    if (!st) return false;
    const camCtl = this.deps.camCtl;
    const yaw = yawFromQuat(st.qx, st.qy, st.qz, st.qw);
    if (isBoatKind(this.model.getKind())) return false;
    if (mode === 'flight') {
      if (st.mode === 'flight' || !this.occupied) return false;
      const kind = this.model.getKind();
      if (!force && (kind === 'car' || kind === 'aircar') && Math.abs(st.speed) * 3.6 < TAKEOFF_MIN_KMH) {
        this.noteText = `Mindestens ${TAKEOFF_MIN_KMH} km/h zum Abheben`;
        this.noteTimer = 2.0;
        return false;
      }
      camCtl.yaw = VehicleSystem.camYawBehind(yaw);
      camCtl.pitch = FLIGHT_NEUTRAL_PITCH;
      camCtl.distance = this.flightDistance(kind);
      this.orbitYaw = 0;
      this.client.setMode('flight');
      return true;
    }
    if (st.mode === 'car') return false;
    if (!force && st.clearance > EXIT_CLEARANCE) return false;
    this.client.setMode('car');
    return true;
  }

  teleportCar(x: number, y: number, z: number, yaw: number): void {
    this.client.reset(x, y, z, yaw);
    if (this.occupied) {
      this.deps.camCtl.yaw = VehicleSystem.camYawBehind(yaw);
      this.orbitYaw = 0;
      this.deps.camCtl.snap();
    }
  }

  resetCar(): void {
    this.client.reset(SPAWN.x, SPAWN.y, SPAWN.z, SPAWN.yaw);
  }

  /** Nach einer Explosion: Fahrzeug verschwindet und das Startauto steht wieder am Start. */
  resetToSpawnCar(): void {
    this.model.setKind('car');
    this.client.setCraft('car');
    this.client.reset(SPAWN.x, SPAWN.y, SPAWN.z, SPAWN.yaw);
    this.resetHealth();
  }

  debug(): VehicleDebug {
    const st = this.current;
    const camCtl = this.deps.camCtl;
    return {
      ready: this.ready,
      version: this.readyInfo.version,
      initMs: this.readyInfo.initMs,
      occupied: this.occupied,
      mode: st?.mode ?? 'car',
      model: this.model.getKind(),
      health: this.health,
      x: st?.x ?? 0,
      y: st?.y ?? 0,
      z: st?.z ?? 0,
      yaw: st ? yawFromQuat(st.qx, st.qy, st.qz, st.qw) : 0,
      speed: st?.speed ?? 0,
      speedAbs: st?.speedAbs ?? 0,
      grounded: st?.grounded ?? false,
      clearance: st?.clearance ?? 0,
      thrust: st?.thrust ?? 0,
      wheelsContact: st ? st.wheels.filter((w) => w.contact).length : 0,
      stateCount: this.client.stateCount,
      workerError: this.client.lastError,
      camera: { yaw: camCtl.yaw, pitch: camCtl.pitch, distance: camCtl.distance },
    };
  }
}
