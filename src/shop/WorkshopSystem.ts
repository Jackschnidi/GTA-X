// Begehbare Tuning-Werkstatt „Turbo-Schmiede": eigener Innenraum (Chunk), der
// erst beim Betreten geladen wird. Drinnen steht das persönliche Auto auf der
// Bühne und kann an der Werkbank personalisiert werden (Farbe, Spoiler,
// Karosserie, Motor, Turbo).

import * as THREE from 'three/webgpu';
import type { BoxCollider } from '../world/TestTerrain';
import { WORKSHOP_SITE } from '../world/cityLayout';
import { CAR_COLORS, DEFAULT_CAR_CUSTOMIZATION, VehicleModel, type CarCustomization, type LowriderJump } from '../vehicle/VehicleModel';

export const WORKSHOP = {
  origin: { x: 200, y: 300, z: 0 },
  hx: 9,
  hz: 7,
  hy: 6,
} as const;

export interface WorkshopCallbacks {
  getMoney(): number;
  spend(amount: number): boolean;
  teleport(x: number, z: number, y?: number): void;
  onInsideChange(inside: boolean): void;
  applyCustomization(c: CarCustomization): void;
  lowriderJump(mode: LowriderJump): void;
}

interface WorkshopSave {
  c: CarCustomization;
  colors: number[];
  spoilers: number[];
  kitOwned: boolean;
  lowriderOwned: boolean;
}

const SAVE_KEY = 'eldorado-workshop';
const COLOR_PRICE = 60;
const SPOILER_PRICE: Record<number, number> = { 1: 140, 2: 260 };
const SPOILER_NAME: Record<number, string> = { 0: 'Serie', 1: 'Dezent', 2: 'GT-Flügel' };
const KIT_PRICE = 320;
const LOWRIDER_PRICE = 450;
const RIDE_MIN = -0.22;
const RIDE_MAX = 0.1;
const RIDE_STEP = 0.04;
const ENGINE_PRICE: Record<number, number> = { 1: 180, 2: 220, 3: 280 };
const TURBO_PRICE: Record<number, number> = { 1: 200, 2: 240, 3: 300 };

class Buf {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private quad(
    ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number, dx: number, dy: number, dz: number,
    nx: number, ny: number, nz: number, r: number, g: number, b: number,
  ): void {
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, ax, ay, az, cx, cy, cz, dx, dy, dz);
    for (let i = 0; i < 6; i++) {
      this.nor.push(nx, ny, nz);
      this.col.push(r, g, b);
    }
  }
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: number): void {
    if (x1 <= x0 || y1 <= y0 || z1 <= z0) return;
    const c = new THREE.Color(color);
    const r = c.r, g = c.g, b = c.b;
    this.quad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, 1, 0, 0, r, g, b);
    this.quad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, -1, 0, 0, r, g, b);
    this.quad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, 0, 1, 0, r, g, b);
    this.quad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, 0, -1, 0, r, g, b);
    this.quad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, 0, 0, 1, r, g, b);
    this.quad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, 0, 0, -1, r, g, b);
  }
  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.computeBoundingSphere();
    return geo;
  }
}

export class WorkshopSystem {
  private readonly cb: WorkshopCallbacks;
  readonly entrance: { x: number; z: number };

  readonly group = new THREE.Group();
  readonly exteriorGroup = new THREE.Group();
  private built = false;
  private boxes: BoxCollider[] = [];
  private attached = false;
  private inside = false;
  private panelOpen = false;
  private px = 0; private pz = 0;
  private prompt = '';
  private turntable: THREE.Mesh | null = null;
  private lamp: THREE.PointLight | null = null;
  private preview: VehicleModel | null = null;

  private save: WorkshopSave = { c: { ...DEFAULT_CAR_CUSTOMIZATION }, colors: [DEFAULT_CAR_CUSTOMIZATION.color], spoilers: [0], kitOwned: false, lowriderOwned: false };

  private readonly panel: HTMLDivElement;
  private readonly panelMoney: HTMLDivElement;
  private readonly panelList: HTMLDivElement;
  private readonly panelMsg: HTMLDivElement;

  constructor(cb: WorkshopCallbacks) {
    this.cb = cb;
    this.entrance = { x: WORKSHOP_SITE.doorX, z: WORKSHOP_SITE.z0 - 2.4 };
    this.group.name = 'WorkshopInterior';
    this.group.position.set(WORKSHOP.origin.x, WORKSHOP.origin.y, WORKSHOP.origin.z);
    this.group.visible = false;
    this.exteriorGroup.name = 'WorkshopExterior';
    this.buildExterior();
    this.load();

    const panel = document.createElement('div');
    panel.id = 'workshop-panel';
    panel.style.cssText = [
      'position:fixed', 'right:24px', 'top:50%', 'transform:translateY(-50%)', 'width:380px',
      'max-width:calc(100vw - 32px)', 'max-height:82vh', 'overflow-y:auto',
      'background:rgba(10,16,26,0.95)', 'border:1px solid rgba(255,160,60,0.45)', 'border-radius:12px',
      'padding:16px 18px 14px', 'color:#eaf2f8', 'font-family:"Segoe UI","Helvetica Neue",Arial,sans-serif',
      'font-size:13px', 'line-height:1.45', 'z-index:30', 'pointer-events:auto',
      'box-shadow:0 12px 44px rgba(0,0,0,0.6)', 'backdrop-filter:blur(8px)', 'display:none', 'user-select:none',
    ].join(';');
    panel.addEventListener('mousedown', (e) => e.stopPropagation());
    const title = document.createElement('div');
    title.style.cssText = 'font-size:18px;font-weight:800;letter-spacing:0.04em;color:#ffb454;margin-bottom:2px';
    title.textContent = 'Turbo-Schmiede · Werkstatt';
    const money = document.createElement('div');
    money.style.cssText = 'font-size:13px;margin-bottom:8px;font-variant-numeric:tabular-nums';
    const list = document.createElement('div');
    const msg = document.createElement('div');
    msg.style.cssText = 'min-height:20px;margin-top:8px;font-size:12px;font-weight:600;color:#2fe0d0';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Schliessen (Esc)';
    close.style.cssText =
      'margin-top:10px;width:100%;padding:9px 12px;border-radius:8px;border:1px solid rgba(255,160,60,0.4);' +
      'background:rgba(255,160,60,0.12);color:#eaf2f8;font:600 13px "Segoe UI",Arial,sans-serif;cursor:pointer';
    close.addEventListener('click', (e) => {
      e.preventDefault();
      this.closePanel();
    });
    panel.append(title, money, list, msg, close);
    document.body.appendChild(panel);
    this.panel = panel;
    this.panelMoney = money;
    this.panelList = list;
    this.panelMsg = msg;
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.panelOpen) this.closePanel();
    });
  }

  get isInside(): boolean {
    return this.inside;
  }

  get blocksMovement(): boolean {
    return this.panelOpen;
  }

  getPrompt(): string {
    return this.prompt;
  }

  customization(): CarCustomization {
    return { ...this.save.c };
  }

  setTerrainBoxes(boxes: BoxCollider[]): void {
    this.terrainBoxes = boxes;
  }
  private terrainBoxes: BoxCollider[] | null = null;

  // ------------------------------------------------------------ Speichern

  private load(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const d = JSON.parse(raw) as Partial<WorkshopSave>;
      if (d.c) this.save.c = { ...DEFAULT_CAR_CUSTOMIZATION, ...d.c };
      if (Array.isArray(d.colors) && d.colors.length > 0) this.save.colors = d.colors;
      if (Array.isArray(d.spoilers) && d.spoilers.length > 0) this.save.spoilers = d.spoilers;
      if (typeof d.kitOwned === 'boolean') this.save.kitOwned = d.kitOwned;
      if (typeof d.lowriderOwned === 'boolean') this.save.lowriderOwned = d.lowriderOwned;
      if (this.save.lowriderOwned) this.save.c.lowrider = true;
    } catch {
      // Speichern optional
    }
  }

  private persist(): void {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(SAVE_KEY, JSON.stringify(this.save));
    } catch {
      // Speichern optional
    }
  }

  // ------------------------------------------------------------ Innenraum (lazy)

  private build(): void {
    if (this.built) return;
    this.built = true;
    const grp = this.group;

    const o = new Buf();
    const g = new Buf();
    const C: BoxCollider[] = [];
    const coll = (x0: number, x1: number, z0: number, z1: number, y0: number, y1: number): void => {
      C.push({
        minX: x0 + WORKSHOP.origin.x,
        maxX: x1 + WORKSHOP.origin.x,
        minZ: z0 + WORKSHOP.origin.z,
        maxZ: z1 + WORKSHOP.origin.z,
        bottom: y0 + WORKSHOP.origin.y,
        top: y1 + WORKSHOP.origin.y,
      });
    };

    // Boden + Wände (Südwand mit Türöffnung x -1.5..1.5).
    o.box(-9, 9, -0.4, 0, -7, 7, 0x1a2030);
    coll(-9, 9, -7, 7, -2, 0);
    o.box(-9, 9, 0, 6, -7.4, -7, 0x232c3c);
    o.box(-9, -1.5, 0, 6, 7, 7.4, 0x232c3c);
    o.box(1.5, 9, 0, 6, 7, 7.4, 0x232c3c);
    o.box(-9.4, -9, 0, 6, -7.4, 7.4, 0x232c3c);
    o.box(9, 9.4, 0, 6, -7.4, 7.4, 0x232c3c);
    o.box(-9, 9, 5.7, 6, -7.4, 7.4, 0x141a26);
    coll(-9, 9, -7.4, -7, 0, 6);
    coll(-9, -1.5, 7, 7.4, 0, 6);
    coll(1.5, 9, 7, 7.4, 0, 6);
    coll(-9.4, -9, -7.4, 7.4, 0, 6);
    coll(9, 9.4, -7.4, 7.4, 0, 6);

    // Neon-Akzente (Türkis/Orange) und Bodenmarkierung.
    g.box(-1.6, -1.4, 0, 3.4, 6.98, 7.06, 0x2fe0ff);
    g.box(1.4, 1.6, 0, 3.4, 6.98, 7.06, 0x2fe0ff);
    g.box(-1.6, 1.6, 3.4, 3.65, 6.98, 7.06, 0xffb454);
    g.box(-8.9, 8.9, 4.9, 5.05, -6.93, -6.86, 0x2fe0ff);
    for (const sx of [-8.93, 8.93]) g.box(sx, sx + 0.06, 0.15, 4.7, -6.5, 6.5, 0xffb454);
    g.box(-9, 9, 0.01, 0.04, -0.05, 0.05, 0xffb454);
    g.box(-3.4, 3.4, 0.01, 0.05, -4.6, -4.5, 0x2fe0ff);
    g.box(-3.4, 3.4, 0.01, 0.05, 1.5, 1.6, 0x2fe0ff);
    // Werkzeugregal an der Nordwand.
    o.box(-8.8, -4.4, 1.2, 1.32, -6.95, -6.5, 0x2c3648);
    o.box(-8.8, -4.4, 2.4, 2.52, -6.95, -6.5, 0x2c3648);
    for (let i = 0; i < 7; i++) g.box(-8.6 + i * 0.6, -8.3 + i * 0.6, 1.34, 1.7, -6.9, -6.6, i % 2 === 0 ? 0x2fe0ff : 0xffb454);

    // Werkbank (Interaktion).
    o.box(-8.2, -5.2, 0, 1.0, -5.2, -3.8, 0x2a3346);
    g.box(-8.2, -5.2, 1.0, 1.06, -5.2, -3.8, 0xffb454);
    g.box(-7.0, -6.4, 1.06, 1.35, -4.7, -4.3, 0x2fe0ff);
    coll(-8.2, -5.2, -5.2, -3.8, 0, 1.0);

    // Fahrzeugbühne.
    o.box(-3.4, 3.4, 0, 0.18, -4.6, 1.6, 0x2a3346);
    g.box(-3.4, 3.4, 0.18, 0.22, -4.6, -4.5, 0x2fe0ff);
    g.box(-3.4, 3.4, 0.18, 0.22, 1.5, 1.6, 0xffb454);
    coll(-3.4, 3.4, -4.6, 1.6, 0, 0.2);

    const opaque = new THREE.Mesh(o.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.2 }));
    opaque.name = 'WorkshopOpaque';
    opaque.receiveShadow = true;
    opaque.castShadow = true;
    const glow = new THREE.Mesh(g.build(), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    glow.name = 'WorkshopNeon';
    grp.add(opaque, glow);

    // Drei echte Lichtquellen reichen für die Werkstatt.
    const l1 = new THREE.PointLight(0xffe2c0, 42, 20, 1.5);
    l1.position.set(0, 5, -1.5);
    const l2 = new THREE.PointLight(0x2fe0ff, 22, 16, 1.6);
    l2.position.set(-6, 4, 3);
    const l3 = new THREE.PointLight(0xffb454, 22, 16, 1.6);
    l3.position.set(6, 4, -4);
    grp.add(l1, l2, l3);
    // Grundhelligkeit, damit die Werkstatt auch ohne Schattenwurf klar sichtbar ist.
    grp.add(new THREE.HemisphereLight(0xffe8d0, 0x33302a, 1.4));
    this.lamp = l1;

    // Vorschau-Auto (zeigt die aktuelle Personalisierung).
    const preview = new VehicleModel();
    preview.group.position.set(0, 0.56, -1.5);
    preview.group.rotation.y = Math.PI * 0.72;
    preview.applyCustomization(this.save.c);
    grp.add(preview.group);
    this.preview = preview;

    // Drehteller-Markierung.
    const tt = new THREE.Mesh(
      new THREE.RingGeometry(2.6, 2.85, 36),
      new THREE.MeshBasicMaterial({ color: 0xffb454, transparent: true, opacity: 0.5, side: THREE.DoubleSide, toneMapped: false }),
    );
    tt.rotation.x = -Math.PI / 2;
    tt.position.set(0, 0.23, -1.5);
    grp.add(tt);
    this.turntable = tt;

    this.boxes = C;
  }

  private attach(on: boolean): void {
    if (on === this.attached || !this.terrainBoxes) return;
    this.attached = on;
    const boxes = this.terrainBoxes;
    if (on) {
      for (const b of this.boxes) boxes.push(b);
    } else {
      const set = new Set(this.boxes);
      for (let i = boxes.length - 1; i >= 0; i--) {
        if (set.has(boxes[i]!)) boxes.splice(i, 1);
      }
    }
  }

  // ------------------------------------------------------------ Betreten / Verlassen

  private enter(): void {
    if (this.inside) return;
    if (!this.built) this.build();
    this.attach(true);
    this.inside = true;
    this.group.visible = true;
    this.cb.onInsideChange(true);
    this.cb.teleport(WORKSHOP.origin.x, WORKSHOP.origin.z + 3.8, WORKSHOP.origin.y + 0.1);
  }

  exit(silent = false): void {
    if (!this.inside) return;
    this.closePanel();
    this.inside = false;
    this.attach(false);
    this.group.visible = false;
    this.cb.onInsideChange(false);
    if (!silent) this.cb.teleport(this.entrance.x, this.entrance.z);
  }

  forceExit(): void {
    this.exit(true);
  }

  // ------------------------------------------------------------ Interaktion

  /** E-Taste: Panel schliessen oder an der Werkbank das Auto personalisieren. */
  interact(): boolean {
    if (this.panelOpen) {
      this.closePanel();
      return true;
    }
    if (!this.inside) return false;
    const lx = this.px - WORKSHOP.origin.x;
    const lz = this.pz - WORKSHOP.origin.z;
    if (Math.hypot(lx + 6.7, lz + 4.5) < 2.8) {
      this.openPanel();
      return true;
    }
    return false;
  }

  /** Test-API: Panel direkt öffnen. */
  openPanelForTest(): boolean {
    if (!this.inside) return false;
    this.openPanel();
    return true;
  }

  private openPanel(): void {
    this.panelOpen = true;
    this.panel.style.display = 'block';
    this.setMsg('');
    this.render();
  }

  private closePanel(): void {
    if (!this.panelOpen) return;
    this.panelOpen = false;
    this.panel.style.display = 'none';
  }

  private setMsg(text: string, warn = false): void {
    this.panelMsg.textContent = text;
    this.panelMsg.style.color = warn ? '#ffb454' : '#2fe0d0';
  }

  private section(title: string): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin-top:10px;padding-top:8px;border-top:1px solid rgba(255,160,60,0.18)';
    const h = document.createElement('div');
    h.textContent = title;
    h.style.cssText = 'font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#ffb454;margin-bottom:6px;font-weight:700';
    wrap.appendChild(h);
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px';
    wrap.appendChild(row);
    return wrap;
  }

  private chip(label: string, active: boolean, disabled: boolean, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = [
      'flex:1 1 auto', 'min-width:84px', 'padding:7px 9px', 'border-radius:8px', 'font:700 12px "Segoe UI",Arial,sans-serif',
      'cursor:pointer', 'white-space:nowrap',
      active
        ? 'border:1px solid #ffb454;background:rgba(255,180,84,0.28);color:#fff3e0'
        : 'border:1px solid rgba(47,224,208,0.4);background:rgba(47,224,208,0.1);color:#2fe0d0',
      disabled ? 'opacity:0.45;cursor:default' : '',
    ].join(';');
    b.disabled = disabled;
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  private render(): void {
    const c = this.save.c;
    this.panelMoney.textContent = `Geld: ${this.cb.getMoney()} CHF · Motorleistung: +${Math.round((c.engine * 8 + c.turbo * 7))} %`;
    this.panelList.textContent = '';

    // Farbe
    const secColor = this.section('Lackierung');
    const colorRow = secColor.lastElementChild as HTMLDivElement;
    CAR_COLORS.forEach((col, i) => {
      const owned = this.save.colors.includes(col.color);
      const active = c.color === col.color;
      const b = this.chip(owned ? col.name : `${col.name} · ${COLOR_PRICE}`, active, active, () => this.buyColor(i));
      b.id = `ws-color-${i}`;
      b.style.borderLeft = `6px solid #${col.color.toString(16).padStart(6, '0')}`;
      colorRow.appendChild(b);
    });
    this.panelList.appendChild(secColor);

    // Spoiler
    const secSpoiler = this.section('Spoiler');
    const spoilerRow = secSpoiler.lastElementChild as HTMLDivElement;
    for (const n of [0, 1, 2]) {
      const owned = this.save.spoilers.includes(n);
      const active = c.spoiler === n;
      const label = owned ? SPOILER_NAME[n]! : `${SPOILER_NAME[n]} · ${SPOILER_PRICE[n] ?? 0}`;
      const b = this.chip(label, active, active, () => this.buySpoiler(n));
      b.id = `ws-spoiler-${n}`;
      spoilerRow.appendChild(b);
    }
    this.panelList.appendChild(secSpoiler);

    // Karosserie
    const secKit = this.section('Karosserie');
    const kitRow = secKit.lastElementChild as HTMLDivElement;
    const kitLabel = this.save.kitOwned ? 'Breitbau (eingebaut)' : `Breitbau · ${KIT_PRICE}`;
    const kb = this.chip(kitLabel, this.save.kitOwned, this.save.kitOwned, () => this.buyKit());
    kb.id = 'ws-kit';
    kitRow.appendChild(kb);
    this.panelList.appendChild(secKit);

    // Lowrider (Höhe verstellen + springen lassen)
    const secLr = this.section('Lowrider');
    const lrWrap = secLr;
    const lrRow = secLr.lastElementChild as HTMLDivElement;
    if (!this.save.lowriderOwned) {
      const lb = this.chip(`Lowrider-Hydraulik · ${LOWRIDER_PRICE}`, false, false, () => this.buyLowrider());
      lb.id = 'ws-lowrider';
      lrRow.appendChild(lb);
    } else {
      // Höhe verstellen.
      const down = this.chip('Tiefer', false, false, () => this.changeRideHeight(-RIDE_STEP));
      down.id = 'ws-height-down';
      const val = document.createElement('span');
      val.id = 'ws-height-val';
      val.textContent = `Höhe ${c.rideHeight >= 0 ? '+' : ''}${c.rideHeight.toFixed(2)} m`;
      val.style.cssText = 'flex:1 1 auto;text-align:center;font:700 12px "Segoe UI",Arial,sans-serif;color:#ffd23f;line-height:32px;white-space:nowrap';
      const up = this.chip('Höher', false, false, () => this.changeRideHeight(RIDE_STEP));
      up.id = 'ws-height-up';
      lrRow.append(down, val, up);
      // Sprung-Richtungen.
      const jumpRow = document.createElement('div');
      jumpRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-top:6px';
      const jumps: Array<[LowriderJump, string]> = [
        ['front', 'Vorne'], ['back', 'Hinten'], ['left', 'Links'], ['right', 'Rechts'], ['all', 'Überall'],
      ];
      for (const [mode, label] of jumps) {
        const jb = this.chip(`Springen: ${label}`, false, false, () => this.jumpLowrider(mode));
        jb.id = `ws-jump-${mode}`;
        jb.style.minWidth = '96px';
        jumpRow.appendChild(jb);
      }
      lrWrap.appendChild(jumpRow);
      const hint = document.createElement('div');
      hint.textContent = 'Höhe verstellt den Stand; Springen lässt das Vorschau-Auto hüpfen.';
      hint.style.cssText = 'margin-top:5px;font-size:11px;color:#9fb3c6';
      lrWrap.appendChild(hint);
    }
    this.panelList.appendChild(lrWrap);

    // Motor
    const secEngine = this.section('Motor');
    const engRow = secEngine.lastElementChild as HTMLDivElement;
    for (let n = 0; n <= 3; n++) {
      const active = c.engine === n;
      const next = n === c.engine + 1;
      const label = n === 0 ? 'Serie' : `Stufe ${n}${next ? ` · ${ENGINE_PRICE[n]}` : ''}`;
      const b = this.chip(label, active, !(active || next), () => this.buyEngine(n));
      b.id = `ws-engine-${n}`;
      engRow.appendChild(b);
    }
    this.panelList.appendChild(secEngine);

    // Turbo
    const secTurbo = this.section('Turbo');
    const turboRow = secTurbo.lastElementChild as HTMLDivElement;
    for (let n = 0; n <= 3; n++) {
      const active = c.turbo === n;
      const next = n === c.turbo + 1;
      const label = n === 0 ? 'Serie' : `Stufe ${n}${next ? ` · ${TURBO_PRICE[n]}` : ''}`;
      const b = this.chip(label, active, !(active || next), () => this.buyTurbo(n));
      b.id = `ws-turbo-${n}`;
      turboRow.appendChild(b);
    }
    this.panelList.appendChild(secTurbo);
  }

  private pay(price: number): boolean {
    if (this.cb.getMoney() < price) {
      this.setMsg('Zu wenig Geld', true);
      return false;
    }
    if (!this.cb.spend(price)) {
      this.setMsg('Zu wenig Geld', true);
      return false;
    }
    return true;
  }

  private applied(msg: string): void {
    this.cb.applyCustomization(this.customization());
    this.preview?.applyCustomization(this.customization());
    this.persist();
    this.setMsg(msg);
    this.render();
  }

  private buyColor(i: number): void {
    const col = CAR_COLORS[i];
    if (!col) return;
    const owned = this.save.colors.includes(col.color);
    if (!owned && !this.pay(COLOR_PRICE)) return;
    if (!owned) this.save.colors.push(col.color);
    this.save.c.color = col.color;
    this.applied(owned ? `Lackierung: ${col.name}` : `Gekauft: ${col.name} für ${COLOR_PRICE} CHF`);
  }

  private buySpoiler(n: number): void {
    const owned = this.save.spoilers.includes(n);
    if (!owned) {
      const price = SPOILER_PRICE[n] ?? 0;
      if (!this.pay(price)) return;
      this.save.spoilers.push(n);
    }
    this.save.c.spoiler = n;
    this.applied(`Spoiler: ${SPOILER_NAME[n]}`);
  }

  private buyKit(): void {
    if (this.save.kitOwned) {
      this.setMsg('Breitbau ist schon eingebaut', true);
      return;
    }
    if (!this.pay(KIT_PRICE)) return;
    this.save.kitOwned = true;
    this.save.c.bodyKit = true;
    this.applied(`Breitbau-Karosserie eingebaut für ${KIT_PRICE} CHF`);
  }

  private buyLowrider(): void {
    if (this.save.lowriderOwned) return;
    if (!this.pay(LOWRIDER_PRICE)) return;
    this.save.lowriderOwned = true;
    this.save.c.lowrider = true;
    this.save.c.rideHeight = -0.04;
    this.preview?.applyCustomization(this.customization());
    this.applied(`Lowrider-Hydraulik eingebaut für ${LOWRIDER_PRICE} CHF`);
  }

  private changeRideHeight(delta: number): void {
    if (!this.save.lowriderOwned) return;
    this.save.c.rideHeight = Math.max(RIDE_MIN, Math.min(RIDE_MAX, +(this.save.c.rideHeight + delta).toFixed(2)));
    this.applied(`Höhe: ${this.save.c.rideHeight >= 0 ? '+' : ''}${this.save.c.rideHeight.toFixed(2)} m`);
  }

  private jumpLowrider(mode: LowriderJump): void {
    if (!this.save.lowriderOwned) return;
    this.preview?.lowriderJump(mode);
    this.cb.lowriderJump(mode);
  }

  private buyEngine(n: number): void {
    if (n !== this.save.c.engine + 1) return;
    const price = ENGINE_PRICE[n] ?? 0;
    if (!this.pay(price)) return;
    this.save.c.engine = n;
    this.applied(`Motor Stufe ${n} eingebaut (+${n * 8} % Leistung)`);
  }

  private buyTurbo(n: number): void {
    if (n !== this.save.c.turbo + 1) return;
    const price = TURBO_PRICE[n] ?? 0;
    if (!this.pay(price)) return;
    this.save.c.turbo = n;
    this.applied(`Turbo Stufe ${n} eingebaut (+${n * 7} % Leistung)`);
  }

  // ------------------------------------------------------------ Update

  update(dt: number, nowMs: number, px: number, py: number, pz: number): void {
    this.px = px; this.pz = pz;
    if (this.group.visible) {
      if (this.turntable) this.turntable.rotation.z += dt * 0.4;
      if (this.lamp) this.lamp.intensity = 40 + Math.sin(nowMs * 0.003) * 4;
      this.preview?.updateLowrider(dt);
    }
    if (!this.inside) {
      // Hineinlaufen in die Türnische betritt die Werkstatt (wie beim Nachtclub).
      const S = WORKSHOP_SITE;
      const inDoorway =
        Math.abs(py) < 2.5 &&
        Math.abs(px - S.doorX) <= S.doorHalf + 0.15 &&
        pz > S.z0 - 1.2 && pz < S.z0 + S.recess + 0.5;
      if (inDoorway) {
        this.enter();
        this.prompt = '';
        return;
      }
      const near = Math.abs(py) < 3 && Math.hypot(px - this.entrance.x, pz - this.entrance.z) < 5.6;
      this.prompt = near ? 'Eingang – gehe hinein' : '';
      return;
    }
    const lx = px - WORKSHOP.origin.x;
    const lz = pz - WORKSHOP.origin.z;
    const ly = py - WORKSHOP.origin.y;
    // Hinauslaufen durch das Ausgangsportal im Süden.
    if (Math.abs(ly) < 1.6 && Math.abs(lx) < 1.7 && lz > 6.3) {
      this.exit();
      this.prompt = '';
      return;
    }
    if (this.panelOpen) {
      this.prompt = 'Esc – Werkstatt-Panel schliessen';
      return;
    }
    this.prompt = Math.hypot(lx + 6.7, lz + 4.5) < 2.8 ? 'E – Auto personalisieren' : '';
  }

  /** Aussenansicht: bestehendes Stadthaus mit Garage-Tor, Neonrahmen und Schild. */
  private buildExterior(): void {
    const S = WORKSHOP_SITE;
    const gx = this.exteriorGroup;
    const o = new Buf();
    const g = new Buf();
    const { x0, x1, z0, z1, h, doorX, doorHalf, recess } = S;
    const wall = 0x4a5568;
    const steel = 0x232b38;
    const accent = 0xffb454;
    const cyan = 0x2fe0ff;

    // Gebäudekörper mit offener Türnische an der Nordseite.
    o.box(x0, doorX - doorHalf, 0, h, z0, z1, wall);
    o.box(doorX + doorHalf, x1, 0, h, z0, z1, wall);
    o.box(doorX - doorHalf, doorX + doorHalf, 3.8, h, z0, z1, wall);
    o.box(x0, x1, 0, h, z0 + recess, z1, wall);
    // Flachdach mit Technik-Aufsatz.
    o.box(x0 - 0.4, x1 + 0.4, h, h + 0.8, z0 - 0.4, z1 + 0.4, steel);
    o.box(doorX - 3, doorX + 3, h + 0.8, h + 2.0, z0 + 4, z0 + 9, 0x2c3648);
    // Stahlbänder an der Front.
    for (const by of [4.6, 9.0, 13.4]) {
      if (by < h) o.box(x0, x1, by - 0.2, by + 0.2, z0 - 0.16, z0, steel);
    }
    // Fenster (Werkstatt-Atmosphäre, warmes Licht).
    for (let wy = 6.4; wy < h - 2.6; wy += 4.4) {
      for (const fx of [x0 + S.building.w * 0.2, x0 + S.building.w * 0.8]) {
        if (Math.abs(fx - doorX) < 4.2) continue;
        g.box(fx - 1.2, fx + 1.2, wy - 0.9, wy + 0.9, z0 - 0.1, z0 + 0.02, 0xffd9a0);
        o.box(fx - 1.34, fx + 1.34, wy - 1.05, wy - 0.9, z0 - 0.16, z0 + 0.02, steel);
      }
      g.box(x0 - 0.04, x0 + 0.04, wy - 0.7, wy + 0.7, S.building.z - 1.6, S.building.z + 1.6, 0xffd9a0);
      g.box(x1 - 0.04, x1 + 0.04, wy - 0.7, wy + 0.7, S.building.z - 1.6, S.building.z + 1.6, 0xffd9a0);
    }
    // Garagen-Tor: Türnische mit Neonrahmen und orangem Licht im Inneren.
    const dz0 = z0 + recess;
    o.box(doorX - doorHalf, doorX - doorHalf + 0.16, 0, 3.8, z0, dz0, 0x191f2a);
    o.box(doorX + doorHalf - 0.16, doorX + doorHalf, 0, 3.8, z0, dz0, 0x191f2a);
    o.box(doorX - doorHalf, doorX + doorHalf, 3.65, 3.8, z0, dz0, 0x191f2a);
    o.box(doorX - doorHalf + 0.16, doorX + doorHalf - 0.16, 0, 3.65, dz0 - 0.12, dz0, 0x141a24);
    // Gerolltes Tor (halb offen) über der Nische.
    o.box(doorX - doorHalf + 0.2, doorX + doorHalf - 0.2, 3.1, 3.6, z0 + 0.15, z0 + 0.35, 0x39465a);
    g.box(doorX - 0.1, doorX + 0.1, 0, 3.6, dz0 - 0.2, dz0 - 0.12, accent);
    g.box(doorX - doorHalf + 0.2, doorX + doorHalf - 0.2, 0.02, 0.08, z0 - 0.05, dz0, accent);
    g.box(doorX - doorHalf - 0.2, doorX - doorHalf - 0.04, 0, 4.0, z0 - 0.2, z0 - 0.05, cyan);
    g.box(doorX + doorHalf + 0.04, doorX + doorHalf + 0.2, 0, 4.0, z0 - 0.2, z0 - 0.05, cyan);
    g.box(doorX - doorHalf - 0.2, doorX + doorHalf + 0.2, 3.85, 4.15, z0 - 0.2, z0 - 0.05, accent);
    // Warnstreifen neben dem Tor.
    for (let i = 0; i < 4; i++) {
      g.box(doorX - doorHalf - 0.75, doorX - doorHalf - 0.3, 0.4 + i * 0.6, 0.7 + i * 0.6, z0 - 0.12, z0, i % 2 === 0 ? 0xffd23f : 0x1c2532);
      g.box(doorX + doorHalf + 0.3, doorX + doorHalf + 0.75, 0.4 + i * 0.6, 0.7 + i * 0.6, z0 - 0.12, z0, i % 2 === 0 ? 0xffd23f : 0x1c2532);
    }
    // Reifenstapel und Werkzeugkisten vor der Garage (nur Deko, ausserhalb der Fahrbahn).
    for (let i = 0; i < 3; i++) {
      o.box(x0 + 1.6, x0 + 2.6, i * 0.3, i * 0.3 + 0.28, z0 - 1.1, z0 - 0.1, 0x15181d);
    }
    o.box(x1 - 2.8, x1 - 1.2, 0, 0.8, z0 - 1.2, z0 - 0.2, 0x9a3b2a);
    g.box(x1 - 2.85, x1 - 1.15, 0.55, 0.62, z0 - 1.25, z0 - 0.18, accent);

    const opaque = new THREE.Mesh(o.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.2 }));
    opaque.name = 'WorkshopFacade';
    opaque.castShadow = true;
    opaque.receiveShadow = true;
    const glow = new THREE.Mesh(g.build(), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    glow.name = 'WorkshopFacadeNeon';
    gx.add(opaque, glow);

    // Leuchtschild „TURBO-SCHMIEDE“ über dem Tor.
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0d141f';
      ctx.fillRect(0, 0, 512, 128);
      ctx.strokeStyle = '#ffb454';
      ctx.lineWidth = 6;
      ctx.strokeRect(4, 4, 504, 120);
      ctx.font = '800 58px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = '#ffb454';
      ctx.shadowBlur = 16;
      ctx.fillStyle = '#fff3e0';
      ctx.fillText('TURBO-SCHMIEDE', 256, 56, 480);
      ctx.shadowColor = '#2fe0ff';
      ctx.fillStyle = '#2fe0ff';
      ctx.font = '700 26px "Segoe UI", Arial, sans-serif';
      ctx.fillText('WERKSTATT · TUNING · LOWRIDER', 256, 100, 480);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const signW = Math.min(10, S.building.w * 0.8);
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(signW, signW * 0.25),
      new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.DoubleSide }),
    );
    sign.name = 'WorkshopSign';
    sign.position.set(doorX, Math.min(h - 1.4, 6.2), z0 - 0.22);
    sign.rotation.y = Math.PI;
    gx.add(sign);
  }

  debug(): { inside: boolean; panelOpen: boolean; customization: CarCustomization; money: number } {
    return { inside: this.inside, panelOpen: this.panelOpen, customization: this.customization(), money: this.cb.getMoney() };
  }
}
