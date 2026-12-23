// Eingabe: Tastatur, Maus (Pointer Lock) und Spielpads.
// Aktionen sind über Key-Codes belegt und lassen sich später frei umbelegen.

export type Action = 'forward' | 'back' | 'left' | 'right' | 'sprint' | 'jump' | 'interact' | 'flight' | 'ascend' | 'descend';

export const DEFAULT_BINDINGS: Record<Action, string[]> = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  jump: ['Space'],
  // Ein-/Aussteigen; im Fahrzeug schaltet "flight" zwischen Auto und Flugmodus um.
  interact: ['KeyE'],
  flight: ['KeyF'],
  // Im Flug: Q = senkrecht hoch, E = senkrecht runter (Auto im Flugmodus und Helikopter).
  ascend: ['KeyQ'],
  descend: ['KeyE'],
};

const PREVENT_DEFAULT = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Tab',
]);

export class Input {
  pointerLocked = false;
  onLockChange: ((locked: boolean) => void) | null = null;

  private bindings: Record<Action, string[]> = { ...DEFAULT_BINDINGS };
  private down = new Set<string>();
  private edges = new Set<string>();
  private lookX = 0;
  private lookY = 0;
  private wheel = 0;
  private fireQueued = false;
  private punchQueued = false;
  private rightDown = false;

  // Gamepad (Standardbelegung, wird ab Meilenstein 5 frei belegbar).
  private padPrev: boolean[] = [];
  private padLookX = 0;
  private padLookY = 0;
  private padMoveX = 0;
  private padMoveZ = 0;
  private padSprint = false;
  private padJump = false;
  private padJumpEdge = false;
  private padActive = false;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('mousedown', this.onMouseDown);
    document.addEventListener('mouseup', this.onMouseUp);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get locked(): boolean {
    return this.pointerLocked;
  }

  requestPointerLock(): void {
    try {
      const result = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (result && typeof result.catch === 'function') result.catch(() => undefined);
    } catch {
      // Pointer Lock nicht verfügbar (z. B. Headless-Browser) – Tastatur geht trotzdem.
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  isDown(action: Action): boolean {
    for (const code of this.bindings[action]) if (this.down.has(code)) return true;
    return false;
  }

  wasPressed(action: Action): boolean {
    for (const code of this.bindings[action]) if (this.edges.has(code)) return true;
    return false;
  }

  /** Randedruck eines rohen Key-Codes (z. B. für Tastenkürzel ohne Aktion). */
  wasCodePressed(code: string): boolean {
    return this.edges.has(code);
  }

  /** Direktes Setzen einer Taste (für Tests und spätere Makros). */
  setKey(code: string, isDown: boolean): void {
    if (isDown) {
      if (!this.down.has(code)) this.edges.add(code);
      this.down.add(code);
    } else {
      this.down.delete(code);
    }
  }

  consumeLook(): { x: number; y: number } {
    const x = this.lookX + this.padLookX;
    const y = this.lookY + this.padLookY;
    this.lookX = 0;
    this.lookY = 0;
    return { x, y };
  }

  consumeWheel(): number {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }

  /** Linke Maustaste wurde geklickt (nur mit Pointer Lock, also im Spiel). */
  consumeFire(): boolean {
    const f = this.fireQueued;
    this.fireQueued = false;
    return f;
  }

  consumePunch(): boolean {
    const p = this.punchQueued;
    this.punchQueued = false;
    return p;
  }

  /** Rechte Maustaste gehalten (Zielen mit Waffe). */
  isAiming(): boolean {
    return this.rightDown;
  }

  /** Achsen des linken Analogsticks (x = rechts, z = vor). */
  getMoveAxes(): { x: number; z: number; active: boolean } {
    return { x: this.padMoveX, z: this.padMoveZ, active: this.padActive };
  }

  isSprintHeld(): boolean {
    return this.padSprint;
  }

  wasJumpPressed(): boolean {
    return this.padJumpEdge;
  }

  /** Muss am Ende jedes Frames aufgerufen werden. */
  endFrame(): void {
    this.edges.clear();
    this.wheel = 0;
    this.padJumpEdge = false;
  }

  /** Liest den Zustand eines angeschlossenen Gamepads (Standardbelegung). */
  pollGamepad(): void {
    this.padActive = false;
    this.padSprint = false;
    this.padJump = false;
    this.padLookX = 0;
    this.padLookY = 0;
    this.padMoveX = 0;
    this.padMoveZ = 0;

    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    let pad: Gamepad | null = null;
    for (const p of pads) {
      if (p && p.connected) {
        pad = p;
        break;
      }
    }
    if (!pad) return;

    const dead = 0.18;
    const axis = (i: number): number => {
      const v = pad!.axes[i] ?? 0;
      return Math.abs(v) < dead ? 0 : (v - Math.sign(v) * dead) / (1 - dead);
    };
    const button = (i: number): boolean => pad!.buttons[i]?.pressed === true;

    this.padMoveX = axis(0);
    this.padMoveZ = -axis(1);
    this.padLookX = axis(2);
    this.padLookY = axis(3);

    const jumpNow = button(0);
    const prev = this.padPrev[0] === true;
    if (jumpNow && !prev) this.padJumpEdge = true;
    this.padJump = jumpNow;
    this.padSprint = button(10) || button(7) || button(4);
    this.padPrev = pad.buttons.map((b) => b.pressed);
    this.padActive =
      this.padMoveX !== 0 ||
      this.padMoveZ !== 0 ||
      this.padLookX !== 0 ||
      this.padLookY !== 0 ||
      this.padSprint ||
      this.padJump;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (PREVENT_DEFAULT.has(e.code)) e.preventDefault();
    if (!this.down.has(e.code)) this.edges.add(e.code);
    this.down.add(e.code);
    if (e.code === 'KeyQ') this.punchQueued = true;
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
  };

  private onBlur = (): void => {
    this.down.clear();
    this.rightDown = false;
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.pointerLocked) return;
    this.lookX += e.movementX;
    this.lookY += e.movementY;
    // Rechte Maustaste kann während Pointer-Lock in mousedown verloren gehen.
    if (typeof e.buttons === 'number') this.rightDown = (e.buttons & 2) !== 0;
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.pointerLocked && e.button === 0) this.fireQueued = true;
    if (e.button === 2) this.rightDown = true;
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 2) this.rightDown = false;
  };

  private onPointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.canvas;
    if (locked === this.pointerLocked) return;
    this.pointerLocked = locked;
    if (!locked) { this.down.clear(); this.rightDown = false; }
    this.onLockChange?.(locked);
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.wheel += e.deltaY;
  };
}
