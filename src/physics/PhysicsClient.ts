// Hauptthread-Seite des Physik-Workers: startet den Worker, sendet Eingaben und
// liefert den interpolierten Fahrzeugzustand für die Darstellung.

import {
  NEUTRAL_INPUT,
  type FromWorkerMsg,
  type SpawnSpec,
  type ToWorkerMsg,
  type BoatClass,
  type VehicleInput,
  type VehicleKind,
  type VehicleMode,
  type VehicleState,
} from './protocol';

export interface PhysicsReadyInfo {
  version: string;
  initMs: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Interpoliert zwei Zustände (Position, Quaternion via nlerp, Räder). */
function blendState(a: VehicleState, b: VehicleState, t: number, out: VehicleState): VehicleState {
  out.seq = b.seq;
  out.time = b.time;
  out.x = lerp(a.x, b.x, t);
  out.y = lerp(a.y, b.y, t);
  out.z = lerp(a.z, b.z, t);
  // Quaternion: kürzester Weg, normalisiert.
  let bx = b.qx;
  let by = b.qy;
  let bz = b.qz;
  let bw = b.qw;
  const dot = a.qx * bx + a.qy * by + a.qz * bz + a.qw * bw;
  if (dot < 0) {
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  const qx = lerp(a.qx, bx, t);
  const qy = lerp(a.qy, by, t);
  const qz = lerp(a.qz, bz, t);
  const qw = lerp(a.qw, bw, t);
  const len = Math.hypot(qx, qy, qz, qw) || 1;
  out.qx = qx / len;
  out.qy = qy / len;
  out.qz = qz / len;
  out.qw = qw / len;
  out.vx = lerp(a.vx, b.vx, t);
  out.vy = lerp(a.vy, b.vy, t);
  out.vz = lerp(a.vz, b.vz, t);
  out.speed = lerp(a.speed, b.speed, t);
  out.speedAbs = lerp(a.speedAbs, b.speedAbs, t);
  out.mode = b.mode;
  out.grounded = b.grounded;
  out.clearance = lerp(a.clearance, b.clearance, t);
  out.thrust = lerp(a.thrust, b.thrust, t);
  for (let i = 0; i < 4; i++) {
    const wa = a.wheels[i]!;
    const wb = b.wheels[i]!;
    const wo = out.wheels[i]!;
    wo.travel = lerp(wa.travel, wb.travel, t);
    wo.steering = lerp(wa.steering, wb.steering, t);
    wo.contact = wb.contact;
  }
  return out;
}

function copyState(a: VehicleState, out: VehicleState): VehicleState {
  out.seq = a.seq;
  out.time = a.time;
  out.x = a.x;
  out.y = a.y;
  out.z = a.z;
  out.qx = a.qx;
  out.qy = a.qy;
  out.qz = a.qz;
  out.qw = a.qw;
  out.vx = a.vx;
  out.vy = a.vy;
  out.vz = a.vz;
  out.speed = a.speed;
  out.speedAbs = a.speedAbs;
  out.mode = a.mode;
  out.grounded = a.grounded;
  out.clearance = a.clearance;
  out.thrust = a.thrust;
  for (let i = 0; i < 4; i++) {
    const wb = a.wheels[i]!;
    const wo = out.wheels[i]!;
    wo.travel = wb.travel;
    wo.steering = wb.steering;
    wo.contact = wb.contact;
  }
  return out;
}

export class PhysicsClient {
  lastError: string | null = null;
  stateCount = 0;

  private worker: Worker | null = null;
  private latest: VehicleState | null = null;
  private previous: VehicleState | null = null;
  private scratch: VehicleState | null = null;
  private pendingInput: VehicleInput = { ...NEUTRAL_INPUT };
  private inputDirty = false;
  private readyResolve: ((info: PhysicsReadyInfo) => void) | null = null;
  private readyReject: ((err: Error) => void) | null = null;
  private timeoutId: ReturnType<typeof setTimeout> | null = null;

  /** Startet den Worker und die Physikwelt. */
  start(spawn: SpawnSpec, timeoutMs = 15000): Promise<PhysicsReadyInfo> {
    return new Promise<PhysicsReadyInfo>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
      this.timeoutId = setTimeout(() => {
        reject(new Error('Physik-Worker hat nicht rechtzeitig geantwortet.'));
      }, timeoutMs);

      try {
        this.worker = new Worker(new URL('./PhysicsWorker.ts', import.meta.url), { type: 'module' });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }

      this.worker.onmessage = (ev: MessageEvent<FromWorkerMsg>) => {
        const msg = ev.data;
        if (msg.type === 'ready') {
          if (this.timeoutId !== null) clearTimeout(this.timeoutId);
          this.timeoutId = null;
          this.readyResolve?.({ version: msg.version, initMs: msg.initMs });
          this.readyResolve = null;
          this.readyReject = null;
        } else if (msg.type === 'state') {
          this.previous = this.latest;
          this.latest = msg.state;
          this.stateCount++;
        } else if (msg.type === 'error') {
          this.lastError = msg.message;
          if (this.timeoutId !== null) clearTimeout(this.timeoutId);
          this.readyReject?.(new Error(msg.message));
          this.readyResolve = null;
          this.readyReject = null;
        }
      };
      this.worker.onerror = (ev: ErrorEvent) => {
        this.lastError = ev.message || 'Fehler im Physik-Worker';
        if (this.timeoutId !== null) clearTimeout(this.timeoutId);
        this.readyReject?.(new Error(this.lastError));
        this.readyResolve = null;
        this.readyReject = null;
      };

      this.post({ type: 'init', spawn });
    });
  }

  /** Sendet die Eingabe (wird nur bei Änderung tatsächlich übertragen). */
  sendInput(input: VehicleInput): void {
    const p = this.pendingInput;
    if (
      p.throttle === input.throttle &&
      p.steer === input.steer &&
      p.handbrake === input.handbrake &&
      p.boost === input.boost &&
      p.lift === input.lift &&
      Math.abs(p.lookYaw - input.lookYaw) < 1e-4 &&
      Math.abs(p.lookPitch - input.lookPitch) < 1e-4
    ) {
      return;
    }
    this.pendingInput = { ...input };
    this.inputDirty = true;
    this.flushInput();
  }

  private flushInput(): void {
    if (!this.inputDirty) return;
    this.inputDirty = false;
    this.post({ type: 'input', input: this.pendingInput });
  }

  setMode(mode: VehicleMode): void {
    this.post({ type: 'setMode', mode });
  }

  /** Tuning-Shop: Motorleistung setzen (1.0 = Serie). */
  setTuning(power: number): void {
    this.post({ type: 'tuning', power });
  }

  /** Fahrzeugtyp im Worker setzen (Auto, Flugauto, Heli, Flugzeuge, Motorrad, Boot, Frachter). */
  setCraft(kind: VehicleKind, boat?: BoatClass): void {
    this.post({ type: 'craft', kind, boat });
  }

  reset(x: number, y: number, z: number, yaw: number): void {
    this.post({ type: 'reset', x, y, z, yaw });
  }

  getLatest(): VehicleState | null {
    return this.latest;
  }

  /** Interpolierter Zustand zum Zeitpunkt nowMs (ein Physikschritt Verzögerung). */
  sample(nowMs: number): VehicleState | null {
    this.flushInput();
    const latest = this.latest;
    if (!latest) return null;
    if (!this.scratch) {
      this.scratch = {
        ...latest,
        wheels: latest.wheels.map((w) => ({ ...w })),
      };
    }
    const out = this.scratch;
    const prev = this.previous;
    if (!prev || prev.mode !== latest.mode) return copyState(latest, out);
    const span = latest.time - prev.time;
    if (span <= 0.01 || span > 500) return copyState(latest, out);
    const renderTime = nowMs - 1000 / 60;
    const alpha = Math.min(1, Math.max(0, (renderTime - prev.time) / span));
    return blendState(prev, latest, alpha, out);
  }

  dispose(): void {
    if (this.worker) this.worker.terminate();
    this.worker = null;
  }

  private post(msg: ToWorkerMsg): void {
    this.worker?.postMessage(msg);
  }
}
