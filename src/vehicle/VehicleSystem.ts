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
import { VEHICLE_SPEC, type VehicleInput, type VehicleMode, type VehicleState } from '../physics/protocol';
import { VehicleModel, type VehicleModelKind } from './VehicleModel';

const ENTER_RADIUS = 4.9;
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

  private readonly deps: VehicleDeps;
  private current: VehicleState | null = null;
  private orbitYaw = 0;
  private noteTimer = 0;
  private justEnteredUntil = 0;
  private forced: Partial<VehicleInput> | null = null;
  private ready = false;
  private readyInfo: PhysicsReadyInfo = { version: '', initMs: 0 };
  private hud: VehicleHudState = { occupied: false, kmh: 0, mode: 'car', altitude: 0, prompt: '' };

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
    if (this.noteTimer > 0) this.noteTimer = Math.max(0, this.noteTimer - dt);
    const note = this.noteTimer > 0 ? 'Zu hoch zum Landen – erst sinken' : '';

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

        // Flugmodus umschalten (F)
        if (active && input.wasPressed('flight')) {
          if (cur.mode === 'car') {
            camCtl.yaw = VehicleSystem.camYawBehind(yaw);
            camCtl.pitch = FLIGHT_NEUTRAL_PITCH;
            camCtl.distance = 12;
            this.orbitYaw = 0;
            this.client.setMode('flight');
          } else if (cur.clearance <= EXIT_CLEARANCE) {
            this.client.setMode('car');
            this.noteTimer = 0;
          } else {
            this.noteTimer = 1.8;
          }
        }

        if (active && input.wasPressed('interact') && nowMs > this.justEnteredUntil) {
          this.exit();
        } else {
          // Eingaben für den Worker sammeln
          const pad = input.getMoveAxes();
          let throttle = clamp((input.isDown('forward') ? 1 : 0) - (input.isDown('back') ? 1 : 0) + pad.z, -1, 1);
          let steer = clamp((input.isDown('right') ? 1 : 0) - (input.isDown('left') ? 1 : 0) + pad.x, -1, 1);
          let handbrake = input.isDown('jump');
          let boost = input.isDown('sprint') || input.isSprintHeld();
          if (!active) {
            throttle = 0;
            steer = 0;
            boost = false;
            handbrake = cur.mode === 'car';
          }
          if (this.forced) {
            if (this.forced.throttle !== undefined) throttle = this.forced.throttle;
            if (this.forced.steer !== undefined) steer = this.forced.steer;
            if (this.forced.handbrake !== undefined) handbrake = this.forced.handbrake;
            if (this.forced.boost !== undefined) boost = this.forced.boost;
          }
          const flight = cur.mode === 'flight';
          // Flugrichtung = Blickrichtung der Kamera, umgerechnet in die Nase-Richtung des Fahrzeugs.
          let lookYaw = wrapAngle(camCtl.yaw + Math.PI);
          let lookPitch = flight ? clamp(-(camCtl.pitch - FLIGHT_NEUTRAL_PITCH) * FLIGHT_PITCH_GAIN, -0.95, 0.85) : 0;
          if (this.forced) {
            if (this.forced.lookYaw !== undefined) lookYaw = this.forced.lookYaw;
            if (this.forced.lookPitch !== undefined) lookPitch = this.forced.lookPitch;
          }
          this.client.sendInput({ throttle, steer, handbrake, boost, lookYaw, lookPitch });

          // Kamera im Automodus hinter dem Auto führen; Maus schwenkt um das Auto.
          if (cur.mode === 'car') {
            if (cur.speedAbs > 2.5) this.orbitYaw *= Math.exp(-dt * 2.2);
            const target = VehicleSystem.camYawBehind(yaw + this.orbitYaw);
            camCtl.yaw += wrapAngle(target - camCtl.yaw) * (1 - Math.exp(-dt * 5.5));
          }

          const kmh = Math.abs(cur.speed) * 3.6;
          const altitude = Math.max(0, cur.y - terrainHeight(cur.x, cur.z));
          this.hud = {
            occupied: true,
            kmh,
            mode: cur.mode,
            altitude,
            prompt:
              note ||
              (cur.mode === 'car'
                ? 'F – Flugmodus · E – Aussteigen'
                : cur.clearance <= EXIT_CLEARANCE
                  ? 'F – Landen · E – Aussteigen'
                  : 'Sinken zum Landen · E – Aussteigen'),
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
    this.deps.player.group.visible = false;
    this.deps.player.velocity.set(0, 0, 0);
    camCtl.distance = 9.5;
    camCtl.pitch = 0.24;
    this.orbitYaw = 0;
    if (st) camCtl.yaw = VehicleSystem.camYawBehind(yawFromQuat(st.qx, st.qy, st.qz, st.qw));
    camCtl.snap();
    this.noteTimer = 0;
  }

  private exit(): void {
    const st = this.current;
    if (!st) return;
    const { camCtl, player, terrain } = this.deps;
    this.occupied = false;
    const yaw = yawFromQuat(st.qx, st.qy, st.qz, st.qw);
    // Rechte Fahrzeugseite
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const lim = WORLD.playHalfSize;
    const px = clamp(st.x + rx * EXIT_OFFSET, -lim, lim);
    const pz = clamp(st.z + rz * EXIT_OFFSET, -lim, lim);
    const ground = terrain.supportHeightAt(px, pz, 0.42, 100, 0);
    const py = Math.max(ground, st.y - 0.75);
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
    });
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

  /** Steigt in ein beliebiges Fahrzeug ein (Auto, Flugauto, Heli, Flugzeug). */
  enterAt(x: number, y: number, z: number, yaw: number, flight = false, kind: VehicleModelKind = flight ? 'aircar' : 'car'): void {
    this.client.reset(x, y, z, yaw);
    if (flight) this.client.setMode('flight');
    // Passendes Modell laden: Auto, Helikopter oder Flugzeug.
    this.model.setKind(kind);
    // occupied direkt setzen; die Kamera wird passend zum Modus ausgerichtet.
    this.occupied = true;
    this.justEnteredUntil = performance.now() + 300;
    this.deps.player.group.visible = false;
    this.deps.player.velocity.set(0, 0, 0);
    const camCtl = this.deps.camCtl;
    camCtl.distance = flight ? 13 : 9.5;
    camCtl.pitch = flight ? FLIGHT_NEUTRAL_PITCH : 0.24;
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
    if (mode === 'flight') {
      if (st.mode === 'flight' || !this.occupied) return false;
      camCtl.yaw = VehicleSystem.camYawBehind(yaw);
      camCtl.pitch = FLIGHT_NEUTRAL_PITCH;
      camCtl.distance = 12;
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
