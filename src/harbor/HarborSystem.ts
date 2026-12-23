// Hafen „El Dorado“: Plattform über dem Meer, Stege, Bootshändler mit kaufbaren
// Booten und der Frachter „TITAN“ – er sieht aus wie Deko, hat aber einen
// versteckten Eingang in der Rumpfseite, der auf die Brücke führt.

import * as THREE from 'three/webgpu';
import type { BoxCollider } from '../world/TestTerrain';
import { BOATS, FREIGHTER, HARBOR, SEA_Y, type BoatStyle } from '../world/cityLayout';
import { buildBoatGeometry, buildFreighterGeometry } from '../vehicle/ExtraModels';

export interface HarborCallbacks {
  getMoney: () => number;
  spend: (n: number) => boolean;
  teleport: (x: number, z: number, y?: number) => void;
  getBoxes: () => BoxCollider[];
  /** true = Spieler ist im Frachter-Innenraum. */
  onInsideChange: (inside: boolean) => void;
  /** Spieler übernimmt am Helm das Ruder: Game blendet den Frachter-Prop aus und lässt ihn fahren. */
  boardFreighter: () => void;
}

/** Innenraum-Chunk des Frachters (weit ausserhalb der Stadt, y = 300). */
export const FREIGHTER_INTERIOR = { x: 600, y: 300, z: 0, halfX: 7, halfZ: 6, height: 4.2 } as const;
/** Steuerstand im Innenraum (lokal). */
export const HELM = { x: -4.5, z: -3.8 } as const;

const SAVE_KEY = 'eldorado-boats';
const O = FREIGHTER_INTERIOR;
const DECK = HARBOR.pad.y;

/** Kleiner Geometrie-Sammler für Boxen mit Vertex-Farben. */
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
  private triFace(
    ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number,
    nx: number, ny: number, nz: number, r: number, g: number, b: number,
  ): void {
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(r, g, b, r, g, b, r, g, b);
  }
  /** Freie Flaeche (Viereck) mit automatischer Normale; a-b-c-d von aussen gesehen im Uhrzeigersinn. */
  poly(
    a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number],
    color: number,
  ): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const col = new THREE.Color(color);
    this.triFace(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], nx, ny, nz, col.r, col.g, col.b);
    this.triFace(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], nx, ny, nz, col.r, col.g, col.b);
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

const BOAT_STYLES: readonly BoatStyle[] = ['sailboat', 'motorboat', 'yacht-s', 'yacht-l'];
const DEALER_SPOT = { x: HARBOR.dealer.x, z: HARBOR.dealer.z + 1.0 };

export class HarborSystem {
  private readonly cb: HarborCallbacks;
  readonly group = new THREE.Group();
  readonly exteriorGroup = new THREE.Group();
  readonly interiorGroup = new THREE.Group();
  readonly freighterProp = new THREE.Group();
  readonly entrance = { x: HARBOR.freighterDoor.x, z: HARBOR.freighterDoor.z };

  private readonly boats = new Map<BoatStyle, THREE.Group>();
  private readonly sailing: Record<BoatStyle, boolean> = {
    sailboat: false, motorboat: false, 'yacht-s': false, 'yacht-l': false,
  };
  private readonly owned: Record<BoatStyle, boolean> = {
    sailboat: false, motorboat: false, 'yacht-s': false, 'yacht-l': false,
  };

  private inside = false;
  private panelOpen = false;
  private px = 0; private py = 0; private pz = 0;
  private prompt = '';
  private terrainBoxes: BoxCollider[] | null = null;
  private staticBoxesAdded = false;
  private readonly interiorBoxes: BoxCollider[] = [];

  private readonly panel: HTMLDivElement;
  private readonly panelMoney: HTMLDivElement;
  private readonly panelList: HTMLDivElement;
  private readonly panelMsg: HTMLDivElement;

  constructor(cb: HarborCallbacks) {
    this.cb = cb;
    this.group.name = 'Harbor';
    this.exteriorGroup.name = 'HarborExterior';
    this.interiorGroup.name = 'FreighterInterior';
    this.load();
    this.buildExterior();
    this.buildInterior();
    this.interiorGroup.position.set(O.x, O.y, O.z);
    this.interiorGroup.visible = false;
    this.group.add(this.exteriorGroup, this.interiorGroup);

    // --- DOM-Panel des Bootshändlers
    const panel = document.createElement('div');
    panel.id = 'harbor-panel';
    panel.style.cssText = [
      'position:fixed', 'right:24px', 'top:50%', 'transform:translateY(-50%)', 'width:380px',
      'max-width:calc(100vw - 32px)', 'max-height:82vh', 'overflow-y:auto',
      'background:rgba(8,20,30,0.95)', 'border:1px solid rgba(47,224,255,0.45)', 'border-radius:12px',
      'padding:16px 18px 14px', 'color:#eaf2f8', 'font-family:"Segoe UI","Helvetica Neue",Arial,sans-serif',
      'font-size:13px', 'line-height:1.45', 'z-index:30', 'pointer-events:auto',
      'box-shadow:0 12px 44px rgba(0,0,0,0.6)', 'backdrop-filter:blur(8px)', 'display:none', 'user-select:none',
    ].join(';');
    panel.addEventListener('mousedown', (e) => e.stopPropagation());
    const title = document.createElement('div');
    title.style.cssText = 'font-size:18px;font-weight:800;letter-spacing:0.04em;color:#2fe0ff;margin-bottom:2px';
    title.textContent = 'Bootshaus · Hafen';
    const money = document.createElement('div');
    money.style.cssText = 'font-size:13px;margin-bottom:8px;font-variant-numeric:tabular-nums';
    const list = document.createElement('div');
    const msg = document.createElement('div');
    msg.style.cssText = 'min-height:20px;margin-top:8px;font-size:12px;font-weight:600;color:#7cff6b';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Schliessen (Esc)';
    close.style.cssText =
      'margin-top:10px;width:100%;padding:9px 12px;border-radius:8px;border:1px solid rgba(47,224,255,0.4);' +
      'background:rgba(47,224,255,0.12);color:#eaf2f8;font:600 13px "Segoe UI",Arial,sans-serif;cursor:pointer';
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

  // ------------------------------------------------------------ Speichern

  private load(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const d = JSON.parse(raw) as Partial<Record<BoatStyle, boolean>>;
      for (const s of BOAT_STYLES) if (d[s] === true) this.owned[s] = true;
    } catch {
      // Speichern optional
    }
  }

  private persist(): void {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(SAVE_KEY, JSON.stringify(this.owned));
    } catch {
      // Speichern optional
    }
  }

  // ------------------------------------------------------------ Aussenansicht

  private buildExterior(): void {
    const gx = this.exteriorGroup;
    // o = matte Flaechen (Holz, Beton, Stahl, Ziegel, Dach); g = warmes Licht.
    const o = new Buf();
    const g = new Buf();
    const P = HARBOR.pad;
    const BR = HARBOR.bridge;
    const WOOD = [0x7a5f45, 0x84694d, 0x6f5640] as const;
    const STEEL = 0x3a424d;
    const DARK = 0x232830;
    const RAIL = 0x7d858e;
    const CONCRETE = 0x8a8c8e;
    const SLATE = 0x3d4248;

    // --- Plattform: Stahlrahmen + Holzplanken (drei Holztoene, leichte Variation).
    o.box(P.x0, P.x1, DECK - 0.3, DECK - 0.12, P.z0, P.z1, STEEL);
    let plank = 0;
    for (let z = P.z0; z < P.z1; z += 2.6) {
      o.box(P.x0 + 0.5, P.x1 - 0.5, DECK - 0.12, DECK, z, Math.min(P.z1, z + 2.3), WOOD[plank % 3]!);
      plank++;
    }
    // Stuetzen in den Meeresgrund + Laengsstreben.
    for (let x = 42; x <= 344; x += 30) {
      for (const z of [P.z0 + 4, P.z1 - 5]) {
        o.box(x - 0.45, x + 0.45, -14, DECK - 0.3, z - 0.45, z + 0.45, DARK);
      }
      o.box(x - 0.25, x + 0.25, DECK - 1.7, DECK - 1.2, P.z0 + 4, P.z1 - 5, STEEL);
    }

    // Gelaender: Pfosten, Handlauf, Mittelholm.
    const railAlongZ = (x: number, z0: number, z1: number): void => {
      o.box(x - 0.06, x + 0.06, DECK + 1.02, DECK + 1.1, z0, z1, RAIL);
      o.box(x - 0.04, x + 0.04, DECK + 0.54, DECK + 0.6, z0, z1, RAIL);
      for (let z = Math.ceil((z0 + 0.3) / 2.6) * 2.6; z < z1; z += 2.6) {
        o.box(x - 0.05, x + 0.05, DECK, DECK + 1.02, z - 0.05, z + 0.05, RAIL);
      }
    };
    const railAlongX = (z: number, x0: number, x1: number): void => {
      o.box(x0, x1, DECK + 1.02, DECK + 1.1, z - 0.06, z + 0.06, RAIL);
      o.box(x0, x1, DECK + 0.54, DECK + 0.6, z - 0.04, z + 0.04, RAIL);
      for (let x = Math.ceil((x0 + 0.3) / 2.6) * 2.6; x < x1; x += 2.6) {
        o.box(x - 0.05, x + 0.05, DECK, DECK + 1.02, z - 0.05, z + 0.05, RAIL);
      }
    };
    railAlongZ(P.x0 + 0.2, P.z0, P.z1);
    railAlongZ(P.x1 - 0.2, P.z0, P.z1);
    // Nordkante mit Oeffnung fuer die Bruecke (x = BR.x0..BR.x1).
    railAlongX(P.z0 + 0.16, P.x0 + 0.1, BR.x0 - 0.25);
    railAlongX(P.z0 + 0.16, BR.x1 + 0.25, P.x1 - 0.1);

    // Poller entlang der Suedkante (vor der Frachter-Nische ausgespart).
    for (let x = 36; x <= 350; x += 22) {
      if (Math.abs(x - FREIGHTER.door.x) < 3.2) continue;
      o.box(x - 0.24, x + 0.24, DECK, DECK + 0.6, P.z1 - 0.95, P.z1 - 0.47, 0x2c3138);
      o.box(x - 0.3, x + 0.3, DECK + 0.6, DECK + 0.68, P.z1 - 1.0, P.z1 - 0.42, 0x3a4048);
    }
    // Laternen mit warmweissem Licht.
    const lamp = (lx: number, lz: number): void => {
      o.box(lx - 0.1, lx + 0.1, DECK, DECK + 5.2, lz - 0.1, lz + 0.1, 0x2a2f36);
      o.box(lx - 0.34, lx + 0.34, DECK + 5.2, DECK + 5.32, lz - 0.34, lz + 0.34, 0x2a2f36);
      o.box(lx - 0.28, lx + 0.28, DECK + 4.9, DECK + 5.2, lz - 0.28, lz + 0.28, 0xfff0d2);
      g.box(lx - 0.2, lx + 0.2, DECK + 4.96, DECK + 5.14, lz - 0.2, lz + 0.2, 0xffe2b0);
    };
    for (const lx of [40, 112, 190, 266, 346]) lamp(lx, P.z1 - 2.4);
    for (const lx of [52, 100, 238, 330]) lamp(lx, P.z0 + 2.4);

    // --- Stege (Finger) aus Holz.
    for (const pier of HARBOR.piers) {
      o.box(pier.x0, pier.x1, DECK - 0.22, DECK, pier.z0, pier.z1, 0x7a5f45);
      o.box(pier.x0, pier.x1, DECK - 0.27, DECK - 0.22, pier.z1 - 0.45, pier.z1, 0x55412f);
      for (const px of [pier.x0 + 0.7, pier.x1 - 0.7]) {
        o.box(px - 0.16, px + 0.16, DECK, DECK + 0.55, pier.z1 - 1.25, pier.z1 - 0.93, 0x2c3138);
      }
    }
    // Laufstege vom Plattformrand zu den Booten.
    for (const b of BOATS) {
      const mx = b.mooring.x;
      const wz = b.mooring.z - 3.2;
      o.box(mx - 1.5, mx + 1.5, DECK - 0.2, DECK, P.z1, wz, 0x84694d);
      o.box(mx - 1.64, mx - 1.5, DECK - 0.2, DECK + 0.05, P.z1, wz, 0x55412f);
      o.box(mx + 1.5, mx + 1.64, DECK - 0.2, DECK + 0.05, P.z1, wz, 0x55412f);
      for (const px of [mx - 1.55, mx + 1.25]) {
        o.box(px, px + 0.3, -10, DECK - 0.2, b.mooring.z - 4, b.mooring.z - 3.5, DARK);
      }
    }

    // --- Bruecke vom Ufer zur Plattform: Rampe (z0 -> rampEnd) und Deck (rampEnd -> z1).
    const ASPHALT = 0x34373d;
    const yRamp = (z: number): number => (z <= BR.rampEnd ? DECK * Math.max(0, (z - BR.z0) / (BR.rampEnd - BR.z0)) : DECK);
    const rampY0 = yRamp(BR.z0);
    const rampY1 = yRamp(BR.rampEnd);
    o.poly([BR.x0, rampY0, BR.z0], [BR.x0, rampY1, BR.rampEnd], [BR.x1, rampY1, BR.rampEnd], [BR.x1, rampY0, BR.z0], ASPHALT);
    o.poly([BR.x0, rampY0 - 0.32, BR.z0], [BR.x0, rampY1 - 0.32, BR.rampEnd], [BR.x0, rampY1, BR.rampEnd], [BR.x0, rampY0, BR.z0], STEEL);
    o.poly([BR.x1, rampY0 - 0.32, BR.z0], [BR.x1, rampY0, BR.z0], [BR.x1, rampY1, BR.rampEnd], [BR.x1, rampY1 - 0.32, BR.rampEnd], STEEL);
    o.poly([BR.x0, rampY0 - 0.32, BR.z0], [BR.x1, rampY0 - 0.32, BR.z0], [BR.x1, rampY1 - 0.32, BR.rampEnd], [BR.x0, rampY1 - 0.32, BR.rampEnd], STEEL);
    // Deck.
    o.box(BR.x0, BR.x1, DECK - 0.34, DECK - 0.02, BR.rampEnd, BR.z1, STEEL);
    o.box(BR.x0 + 0.35, BR.x1 - 0.35, DECK - 0.02, DECK + 0.01, BR.rampEnd, BR.z1, ASPHALT);
    // Randsteine auf dem Deck.
    o.box(BR.x0, BR.x0 + 0.35, DECK - 0.02, DECK + 0.24, BR.rampEnd, BR.z1, CONCRETE);
    o.box(BR.x1 - 0.35, BR.x1, DECK - 0.02, DECK + 0.24, BR.rampEnd, BR.z1, CONCRETE);
    // Mittellinie auf dem Deck (helle Striche).
    for (let z = BR.rampEnd + 2; z < BR.z1 - 1; z += 5) {
      o.box(149.75, 150.25, DECK + 0.01, DECK + 0.025, z, Math.min(BR.z1 - 1, z + 2.4), 0xd9d9d2);
    }
    // Pfeiler und Querbalken der Bruecke.
    for (const z of [1062, 1082, 1098, 1112, 1132, 1152, 1172]) {
      const top = yRamp(z) - 0.34;
      o.box(BR.x0 + 1.6, BR.x0 + 2.3, -14, top, z - 0.35, z + 0.35, DARK);
      o.box(BR.x1 - 2.3, BR.x1 - 1.6, -14, top, z - 0.35, z + 0.35, DARK);
      o.box(BR.x0 + 1.6, BR.x1 - 1.6, top - 0.45, top - 0.05, z - 0.22, z + 0.22, STEEL);
    }
    // Gelaender der Bruecke (Pfosten + schraege Handlaeufe).
    for (let z = BR.z0 + 1; z <= BR.z1; z += 4) {
      const by = yRamp(z);
      o.box(BR.x0 + 0.1, BR.x0 + 0.22, by, by + 1.0, z - 0.06, z + 0.06, RAIL);
      o.box(BR.x1 - 0.22, BR.x1 - 0.1, by, by + 1.0, z - 0.06, z + 0.06, RAIL);
    }
    const rz = [BR.z0, BR.rampEnd, BR.z1];
    const ry = [yRamp(BR.z0) + 0.92, yRamp(BR.rampEnd) + 0.92, yRamp(BR.z1) + 0.92];
    for (let i = 0; i < 2; i++) {
      const z0 = rz[i]!, z1 = rz[i + 1]!, y0 = ry[i]!, y1 = ry[i + 1]!;
      o.poly([BR.x0 + 0.16, y0, z0], [BR.x0 + 0.16, y0 + 0.12, z0], [BR.x0 + 0.16, y1 + 0.12, z1], [BR.x0 + 0.16, y1, z1], RAIL);
      o.poly([BR.x1 - 0.16, y0, z0], [BR.x1 - 0.16, y1, z1], [BR.x1 - 0.16, y1 + 0.12, z1], [BR.x1 - 0.16, y0 + 0.12, z0], RAIL);
      o.poly([BR.x0 + 0.16, y0 - 0.42, z0], [BR.x0 + 0.16, y0 - 0.36, z0], [BR.x0 + 0.16, y1 - 0.36, z1], [BR.x0 + 0.16, y1 - 0.42, z1], RAIL);
      o.poly([BR.x1 - 0.16, y0 - 0.42, z0], [BR.x1 - 0.16, y1 - 0.42, z1], [BR.x1 - 0.16, y1 - 0.36, z1], [BR.x1 - 0.16, y0 - 0.36, z0], RAIL);
    }

    // --- Lagerhuetten (Wellblech, Sockel, Rolltor, Dachueberstand).
    const shed = (x0: number, x1: number, z0: number, z1: number, h: number, wall: number, roof: number): void => {
      o.box(x0 - 0.15, x1 + 0.15, DECK, DECK + 0.35, z0 - 0.15, z1 + 0.15, 0x77797b);
      o.box(x0, x1, DECK + 0.35, DECK + h, z0, z1, wall);
      for (let x = x0 + 1.2; x < x1 - 0.4; x += 1.6) {
        o.box(x, x + 0.12, DECK + 0.35, DECK + h, z1, z1 + 0.07, 0x4f5a60);
        o.box(x, x + 0.12, DECK + 0.35, DECK + h, z0 - 0.07, z0, 0x4f5a60);
      }
      o.box(x0 - 0.5, x1 + 0.5, DECK + h, DECK + h + 0.28, z0 - 0.5, z1 + 0.5, roof);
      o.box(x0 - 0.5, x1 + 0.5, DECK + h + 0.22, DECK + h + 0.4, z1 + 0.38, z1 + 0.5, 0x2f353b);
      // Rolltor an der Suedseite.
      const dx = (x0 + x1) / 2;
      const doorTop = DECK + Math.min(3.9, h - 0.6);
      o.box(dx - 3.2, dx + 3.2, DECK + 0.05, DECK + 0.32, z1, z1 + 0.1, 0x50565c);
      o.box(dx - 3.0, dx + 3.0, DECK + 0.32, doorTop, z1, z1 + 0.08, 0x9aa0a6);
      for (let y = DECK + 0.7; y < doorTop; y += 0.55) {
        o.box(dx - 3.0, dx + 3.0, y, y + 0.06, z1 + 0.08, z1 + 0.12, 0x747a80);
      }
      if (h > 5) g.box(x0 + 1.6, x0 + 3.2, DECK + 2.4, DECK + 3.3, z1 + 0.02, z1 + 0.06, 0xd9c08c);
    };
    shed(36, 62, 1188, 1204, 4.6, 0x6a7a74, SLATE);
    shed(296, 344, 1190, 1222, 6.2, 0x707a82, SLATE);

    // Kisten und Faesser am Rand.
    const crate = (cx: number, cz: number, sz: number, color: number): void => {
      o.box(cx - sz / 2, cx + sz / 2, DECK, DECK + sz, cz - sz / 2, cz + sz / 2, color);
      for (const ex of [cx - sz / 2, cx + sz / 2 - 0.1]) {
        o.box(ex, ex + 0.1, DECK, DECK + sz, cz - sz / 2 - 0.02, cz + sz / 2 + 0.02, 0x5a4632);
      }
      o.box(cx - sz / 2, cx + sz / 2, DECK + sz - 0.12, DECK + sz, cz - sz / 2 - 0.02, cz + sz / 2 + 0.02, 0x5a4632);
    };
    const barrel = (cx: number, cz: number, color: number): void => {
      o.box(cx - 0.4, cx + 0.4, DECK, DECK + 1.05, cz - 0.4, cz + 0.4, color);
      o.box(cx - 0.44, cx + 0.44, DECK + 0.3, DECK + 0.4, cz - 0.44, cz + 0.44, 0x2c3138);
      o.box(cx - 0.44, cx + 0.44, DECK + 0.75, DECK + 0.85, cz - 0.44, cz + 0.44, 0x2c3138);
    };
    crate(96, 1190, 2.2, 0x8a6a44);
    crate(99.6, 1192, 1.7, 0x6d7f8c);
    crate(102, 1188.6, 1.9, 0x8a7a5a);
    crate(285, 1240, 2.0, 0x8a6a44);
    crate(288.4, 1241.6, 1.5, 0x6d7f8c);
    crate(40, 1250, 1.8, 0x8a7a5a);
    barrel(45, 1251, 0x3f5568);
    barrel(47, 1250, 0x5a4a3e);
    barrel(300, 1244, 0x4a5a48);

    // --- Bootshaus (Bootshandel): kleines Hafengebaeude mit Schaufenstern, Tuer und Schild.
    const BX0 = 58, BX1 = 82, BZ0 = 1222, BZ1 = 1233, BH = 5.4;
    const FR = 0xded6c4;
    // Sockel und Ziegelwaende.
    o.box(BX0 - 0.08, BX1 + 0.08, DECK, DECK + 0.55, BZ0 - 0.08, BZ1 + 0.08, 0x6f7072);
    o.box(BX0, BX1, DECK + 0.55, DECK + BH, BZ0, BZ1, 0x8c5a46);
    // Eckpfeiler (heller Putz) und Sturz ueber den Fenstern.
    for (const px of [BX0, BX1 - 0.7]) {
      o.box(px, px + 0.7, DECK + 0.55, DECK + BH, BZ1 - 0.1, BZ1 + 0.04, 0xd6cdb8);
    }
    o.box(BX0, BX1, DECK + 4.0, DECK + BH, BZ1, BZ1 + 0.06, 0x7a4c3a);
    // Dach (flach, dunkler Schiefer) mit Ueberstand und Attika.
    o.box(BX0 - 0.45, BX1 + 0.45, DECK + BH, DECK + BH + 0.32, BZ0 - 0.45, BZ1 + 0.95, SLATE);
    o.box(BX0 - 0.45, BX1 + 0.45, DECK + BH + 0.32, DECK + BH + 0.5, BZ1 + 0.83, BZ1 + 0.95, 0x2b3036);
    o.box(BX0 - 0.45, BX0 - 0.33, DECK + BH + 0.32, DECK + BH + 0.5, BZ0 - 0.45, BZ1 + 0.95, 0x2b3036);
    o.box(BX1 + 0.33, BX1 + 0.45, DECK + BH + 0.32, DECK + BH + 0.5, BZ0 - 0.45, BZ1 + 0.95, 0x2b3036);
    o.box(BX0 + 4, BX0 + 5, DECK + BH + 0.32, DECK + BH + 1.5, BZ0 + 4, BZ0 + 5, 0x5a5f66);
    // Schaufenster links und rechts der Tuer (warm beleuchteter Innenraum + Silhouetten).
    const winY0 = DECK + 1.25, winY1 = DECK + 3.7;
    g.box(BX0 + 0.95, 68.7, winY0, winY1, BZ1 + 0.01, BZ1 + 0.03, 0xc9a26a);
    g.box(71.3, BX1 - 0.95, winY0, winY1, BZ1 + 0.01, BZ1 + 0.03, 0xc9a26a);
    o.box(BX0 + 2.0, BX0 + 6.0, winY0, winY0 + 1.1, BZ1 + 0.03, BZ1 + 0.06, 0x4a3a2c);
    o.box(BX0 + 8.0, BX0 + 9.6, winY0, winY0 + 1.7, BZ1 + 0.03, BZ1 + 0.06, 0x4a3a2c);
    o.box(73.6, 77.4, winY0, winY0 + 1.3, BZ1 + 0.03, BZ1 + 0.06, 0x4a3a2c);
    o.box(78.6, 80.8, winY0, winY0 + 1.9, BZ1 + 0.03, BZ1 + 0.06, 0x4a3a2c);
    // Fensterrahmen.
    o.box(BX0 + 0.86, 68.74, winY0 - 0.12, winY0, BZ1, BZ1 + 0.1, FR);
    o.box(BX0 + 0.86, 68.74, winY1, winY1 + 0.12, BZ1, BZ1 + 0.1, FR);
    o.box(BX0 + 0.86, BX0 + 0.98, winY0, winY1, BZ1, BZ1 + 0.1, FR);
    o.box(68.62, 68.74, winY0, winY1, BZ1, BZ1 + 0.1, FR);
    for (const mx of [BX0 + 3.4, BX0 + 6.0]) o.box(mx - 0.06, mx + 0.06, winY0, winY1, BZ1 + 0.01, BZ1 + 0.09, FR);
    o.box(71.26, 71.38, winY0 - 0.12, winY1 + 0.12, BZ1, BZ1 + 0.1, FR);
    o.box(71.26, BX1 - 0.86, winY0 - 0.12, winY0, BZ1, BZ1 + 0.1, FR);
    o.box(71.26, BX1 - 0.86, winY1, winY1 + 0.12, BZ1, BZ1 + 0.1, FR);
    o.box(BX1 - 0.98, BX1 - 0.86, winY0, winY1, BZ1, BZ1 + 0.1, FR);
    for (const mx of [73.9, 76.4]) o.box(mx - 0.06, mx + 0.06, winY0, winY1, BZ1 + 0.01, BZ1 + 0.09, FR);
    // Tuer in der Mitte (x 68.8..71.2).
    o.box(68.8, 71.2, DECK + 0.55, DECK + 3.45, BZ1 - 0.04, BZ1 + 0.08, 0x3c2c22);
    o.box(68.9, 71.1, DECK + 1.45, DECK + 2.9, BZ1 + 0.08, BZ1 + 0.11, 0x5d8a94);
    o.box(68.8, 68.92, DECK + 0.55, DECK + 3.45, BZ1, BZ1 + 0.12, FR);
    o.box(71.08, 71.2, DECK + 0.55, DECK + 3.45, BZ1, BZ1 + 0.12, FR);
    o.box(68.8, 71.2, DECK + 3.45, DECK + 3.57, BZ1, BZ1 + 0.12, FR);
    o.box(70.9, 71.04, DECK + 1.9, DECK + 2.08, BZ1 + 0.08, BZ1 + 0.16, 0xc9b37a);
    // Vordach ueber der Tuer.
    o.box(67.4, 72.6, DECK + 3.5, DECK + 3.64, BZ1, BZ1 + 1.4, 0x2f4438);
    o.box(67.5, 67.62, DECK + 3.1, DECK + 3.5, BZ1, BZ1 + 1.25, 0x2a2f36);
    o.box(72.38, 72.5, DECK + 3.1, DECK + 3.5, BZ1, BZ1 + 1.25, 0x2a2f36);
    // Fenster an der West- und Ostseite (dunkles Glas mit Rahmen).
    for (const sx of [BX0 - 0.03, BX1 - 0.02]) {
      o.box(sx, sx + 0.05, winY0, winY1, BZ0 + 2.2, BZ1 - 2.2, 0x3a5a62);
      o.box(sx - 0.02, sx + 0.07, winY0 - 0.1, winY0, BZ0 + 2.1, BZ1 - 2.1, FR);
      o.box(sx - 0.02, sx + 0.07, winY1, winY1 + 0.1, BZ0 + 2.1, BZ1 - 2.1, FR);
    }

    const opaque = new THREE.Mesh(o.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.06 }));
    opaque.name = 'HarborOpaque';
    opaque.castShadow = true;
    opaque.receiveShadow = true;
    const glow = new THREE.Mesh(g.build(), new THREE.MeshBasicMaterial({ vertexColors: true }));
    glow.name = 'HarborLights';
    gx.add(opaque, glow);

    // Leuchtschild "BOOTSHANDEL" (kein Neon: dunkles Schild mit heller Schrift, leicht selbstleuchtend).
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 192;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#1c2a26';
      ctx.fillRect(0, 0, 1024, 192);
      ctx.strokeStyle = '#c9b98a';
      ctx.lineWidth = 6;
      ctx.strokeRect(8, 8, 1008, 176);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '800 92px Georgia, "Times New Roman", serif';
      ctx.fillStyle = '#f1e7cf';
      ctx.fillText('BOOTSHANDEL', 512, 82, 960);
      ctx.fillStyle = '#c9b98a';
      ctx.font = '600 30px "Segoe UI", Arial, sans-serif';
      ctx.fillText('SEGELBOOTE · MOTORBOOTE · JACHTEN', 512, 150, 940);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(8.2, 1.54),
      new THREE.MeshStandardMaterial({
        map: tex, roughness: 0.62, metalness: 0.08, side: THREE.DoubleSide,
        emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.5,
      }),
    );
    sign.name = 'BoatDealerSign';
    sign.position.set(70, DECK + 4.62, BZ1 + 0.1);
    gx.add(sign);

    // --- Schwimmende Boote an den Moorings (gekaufte und Demo-Boote).
    const boatMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.2 });
    for (const b of BOATS) {
      const grp = new THREE.Group();
      grp.name = `Boat-${b.style}`;
      const mesh = new THREE.Mesh(buildBoatGeometry(b.style), boatMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      grp.add(mesh);
      grp.position.set(b.mooring.x, SEA_Y, b.mooring.z);
      grp.rotation.y = b.mooring.yaw;
      gx.add(grp);
      this.boats.set(b.style, grp);
    }

    // --- Frachter "TITAN": liegt am Steg, sieht aus wie nicht fahrbare Deko.
    // rotation.y = -PI/2: lokale Luke an Backbord (x = -10) zeigt nach Norden zur Plattform,
    // das Deckshaus achtern (lokal -Z) liegt im Osten. Position um 9 m versetzt,
    // damit die Luke genau vor der Nische (x = 290) liegt.
    const F = FREIGHTER;
    const dirtyMat = new THREE.MeshStandardMaterial({ color: 0xb9b2a8, vertexColors: true, roughness: 0.94, metalness: 0.06 });
    const hull = new THREE.Mesh(buildFreighterGeometry(), dirtyMat);
    hull.name = 'FreighterHull';
    hull.castShadow = true;
    hull.receiveShadow = true;
    this.freighterProp.name = 'FreighterProp';
    this.freighterProp.position.set(F.x - 9, SEA_Y, F.z);
    this.freighterProp.rotation.y = -Math.PI / 2;
    this.freighterProp.add(hull);
    // Gangway / dunkle Planke vom Steg in die Luke.
    const gw = new Buf();
    gw.box(F.x - 1.6, F.x + 1.6, DECK - 0.12, DECK, P.z1 - 0.5, P.z1 + 5.5, 0x2a1c18);
    gw.box(F.x - 1.75, F.x - 1.5, DECK, DECK + 0.08, P.z1 - 0.5, P.z1 + 5.5, 0x0e0c0c);
    gw.box(F.x + 1.5, F.x + 1.75, DECK, DECK + 0.08, P.z1 - 0.5, P.z1 + 5.5, 0x0e0c0c);
    const gangway = new THREE.Mesh(gw.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.05 }));
    gangway.name = 'FreighterGangway';
    this.freighterProp.add(gangway);

    gx.add(this.freighterProp);
  }

  // ------------------------------------------------------------ Frachter-Innenraum

  private buildInterior(): void {
    const g = this.interiorGroup;
    const o = new Buf();
    const gl = new Buf();
    const hx = O.halfX;
    const hz = O.halfZ;
    const h = O.height;
    const WALL = 0x39424f;
    const FLOOR = 0x1d2530;
    const STEEL = 0x4a5563;
    const CYAN = 0x8ea3b4; // dezente Stahlblau-Markierung statt Neon
    const AMBER = 0xc9b27a; // warmes Messing/Gelb

    const coll = (x0: number, x1: number, z0: number, z1: number, y0: number, y1: number): void => {
      this.interiorBoxes.push({
        minX: x0 + O.x, maxX: x1 + O.x,
        minZ: z0 + O.z, maxZ: z1 + O.z,
        bottom: y0 + O.y, top: y1 + O.y,
      });
    };

    // Boden + Decke.
    o.box(-hx, hx, -0.4, 0, -hz, hz, FLOOR);
    coll(-hx, hx, -hz, hz, -2, 0);
    o.box(-hx, hx, h - 0.3, h, -hz, hz, 0x2a323d);
    // Wände (Südwand mit Portal |x| < 1.7).
    o.box(-hx, hx, 0, h, -hz - 0.4, -hz, WALL);
    o.box(-hx, -1.7, 0, h, hz, hz + 0.4, WALL);
    o.box(1.7, hx, 0, h, hz, hz + 0.4, WALL);
    o.box(-hx - 0.4, -hx, 0, h, -hz - 0.4, hz + 0.4, WALL);
    o.box(hx, hx + 0.4, 0, h, -hz - 0.4, hz + 0.4, WALL);
    coll(-hx, hx, -hz - 0.4, -hz, 0, h);
    coll(-hx, -1.7, hz, hz + 0.4, 0, h);
    coll(1.7, hx, hz, hz + 0.4, 0, h);
    coll(-hx - 0.4, -hx, -hz - 0.4, hz + 0.4, 0, h);
    coll(hx, hx + 0.4, -hz - 0.4, hz + 0.4, 0, h);
    // Rippen / Wandstreben.
    for (let z = -4.5; z <= 4.5; z += 3) {
      o.box(-hx, -hx + 0.25, 0, h, z - 0.2, z + 0.2, STEEL);
      o.box(hx - 0.25, hx, 0, h, z - 0.2, z + 0.2, STEEL);
    }
    // Decken-Leuchtstreifen + Portalrahmen.
    for (const lz of [-3.2, 0, 3.2]) gl.box(-hx + 1, hx - 1, h - 0.36, h - 0.3, lz - 0.16, lz + 0.16, 0xfff0d0);
    gl.box(-1.85, -1.62, 0, 3.4, hz - 0.06, hz + 0.06, CYAN);
    gl.box(1.62, 1.85, 0, 3.4, hz - 0.06, hz + 0.06, CYAN);
    gl.box(-1.85, 1.85, 3.4, 3.66, hz - 0.06, hz + 0.06, AMBER);
    gl.box(-hx + 0.02, hx - 0.02, 0.8, 0.95, -hz + 0.02, -hz + 0.1, CYAN);
    // Bodenmarkierung zum Steuerstand.
    gl.box(-0.12, 0.12, 0.02, 0.05, -hz + 1, hz - 0.6, AMBER);

    // Container-Kisten an der Steuerbordwand.
    o.box(2.2, 6.2, 0, 2.1, -4.8, -0.6, 0x8a3b2a);
    o.box(2.4, 6.0, 2.1, 4.0 - 0.3, -4.6, -0.9, 0x2f5f8a);
    o.box(2.2, 6.2, 0, 1.8, 0.4, 4.6, 0x3f8a5b);
    o.box(2.1, 2.6, 0, h, -hz + 0.4, hz - 0.8, STEEL);
    coll(2.2, 6.2, -4.8, -0.6, 0, 4.0);
    coll(2.2, 6.2, 0.4, 4.6, 0, 2.4);

    // Podest + Steuerstand („Brücke“) an der Backbord-Nordwand.
    o.box(-6.4, -2.6, 0, 0.35, -hz + 0.3, -2.4, 0x2f3a47);
    gl.box(-6.4, -2.6, 0.35, 0.41, -2.52, -2.4, AMBER);
    coll(-6.4, -2.6, -hz + 0.3, -2.4, 0, 0.36);
    // Pult.
    o.box(HELM.x - 1.3, HELM.x + 1.3, 0.35, 1.55, HELM.z - 0.9, HELM.z - 0.1, 0x26313e);
    o.box(HELM.x - 1.4, HELM.x + 1.4, 1.55, 1.68, HELM.z - 1.0, HELM.z, 0x4a5563);
    gl.box(HELM.x - 1.15, HELM.x - 0.35, 1.68, 1.98, HELM.z - 0.75, HELM.z - 0.68, CYAN);
    gl.box(HELM.x - 0.2, HELM.x + 0.6, 1.68, 1.98, HELM.z - 0.75, HELM.z - 0.68, 0x7cff6b);
    gl.box(HELM.x + 0.75, HELM.x + 1.2, 1.68, 1.98, HELM.z - 0.75, HELM.z - 0.68, AMBER);
    coll(HELM.x - 1.4, HELM.x + 1.4, HELM.z - 1.0, HELM.z, 0.35, 1.7);
    // Ruderrad.
    gl.box(HELM.x - 0.5, HELM.x + 0.5, 1.7, 1.78, HELM.z - 0.02, HELM.z + 0.06, 0xd8dee6);
    gl.box(HELM.x - 0.04, HELM.x + 0.04, 1.7, 2.1, HELM.z - 0.02, HELM.z + 0.06, 0xd8dee6);
    gl.box(HELM.x - 0.35, HELM.x - 0.28, 1.55, 1.7, HELM.z - 0.02, HELM.z + 0.06, 0xd8dee6);
    gl.box(HELM.x + 0.28, HELM.x + 0.35, 1.55, 1.7, HELM.z - 0.02, HELM.z + 0.06, 0xd8dee6);
    // Schild „BRÜCKE“.
    gl.box(-6.2, -2.8, 3.2, 3.34, -hz + 0.02, -hz + 0.12, AMBER);

    const opaque = new THREE.Mesh(o.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.25 }));
    opaque.name = 'FreighterInteriorOpaque';
    opaque.castShadow = true;
    opaque.receiveShadow = true;
    const glow = new THREE.Mesh(gl.build(), new THREE.MeshBasicMaterial({ vertexColors: true }));
    glow.name = 'FreighterInteriorGlow';
    g.add(opaque, glow);

    const l1 = new THREE.PointLight(0xffe2c0, 34, 22, 1.5);
    l1.position.set(0, 3.8, 0.5);
    const l2 = new THREE.PointLight(0xffd9a8, 14, 16, 1.6);
    l2.position.set(-4.5, 3.2, -3.5);
    g.add(l1, l2, new THREE.HemisphereLight(0xffe8d0, 0x33302a, 1.2));
  }

  // ------------------------------------------------------------ Kollisionen für den Spieler

  setTerrainBoxes(boxes: BoxCollider[]): void {
    this.terrainBoxes = boxes;
    if (this.staticBoxesAdded) return;
    this.staticBoxesAdded = true;
    const P = HARBOR.pad;
    const add = (minX: number, maxX: number, minZ: number, maxZ: number, bottom: number, top: number): void => {
      boxes.push({ minX, maxX, minZ, maxZ, bottom, top });
    };
    // Bootshaus (Bootshandel) und Lagerhütten.
    add(58, 82, 1222, 1233, DECK, DECK + 7.0);
    add(296, 344, 1190, 1222, DECK, DECK + 6.8);
    add(36, 62, 1188, 1204, DECK, DECK + 5.2);
    // Brückengeländer (dünne Wände an beiden Seiten der Brücke).
    add(HARBOR.bridge.x0 - 0.1, HARBOR.bridge.x0 + 0.25, HARBOR.bridge.z0, HARBOR.bridge.z1, DECK, DECK + 1.15);
    add(HARBOR.bridge.x1 - 0.25, HARBOR.bridge.x1 + 0.1, HARBOR.bridge.z0, HARBOR.bridge.z1, DECK, DECK + 1.15);
    // Laufstege zu den Booten (begehbar).
    for (const b of BOATS) {
      add(b.mooring.x - 1.5, b.mooring.x + 1.5, P.z1 - 0.2, b.mooring.z - 3.1, DECK - 0.2, DECK);
    }
    // Boden der Frachter-Nische (Gangway).
    add(FREIGHTER.door.x - 1.7, FREIGHTER.door.x + 1.7, P.z1 - 0.6, P.z1 + FREIGHTER.door.depth + 0.6, -2, DECK);
  }

  private attachInterior(on: boolean): void {
    const boxes = this.terrainBoxes;
    if (!boxes) return;
    if (on) {
      for (const b of this.interiorBoxes) boxes.push(b);
    } else {
      const set = new Set(this.interiorBoxes);
      for (let i = boxes.length - 1; i >= 0; i--) {
        if (set.has(boxes[i]!)) boxes.splice(i, 1);
      }
    }
  }

  // ------------------------------------------------------------ Betreten / Verlassen

  private enter(): void {
    if (this.inside) return;
    this.inside = true;
    this.interiorGroup.visible = true;
    this.attachInterior(true);
    this.cb.onInsideChange(true);
    this.cb.teleport(O.x, O.z + 3.8, O.y + 0.1);
    this.prompt = '';
  }

  exit(silent = false): void {
    if (!this.inside) return;
    this.closePanel();
    this.inside = false;
    this.interiorGroup.visible = false;
    this.attachInterior(false);
    this.cb.onInsideChange(false);
    if (!silent) this.cb.teleport(HARBOR.freighterDoor.x, HARBOR.freighterDoor.z - 2, DECK + 0.05);
    this.prompt = '';
  }

  forceExit(): void {
    this.exit(true);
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

  /** Nächstes gekauftes Boot, das der Spieler an der Mooring betreten kann. */
  nearestOwnedBoat(px: number, pz: number): { style: BoatStyle; x: number; z: number; yaw: number } | null {
    let best: { style: BoatStyle; x: number; z: number; yaw: number } | null = null;
    let bestD = 7.5;
    for (const b of BOATS) {
      if (!this.owned[b.style] || this.sailing[b.style]) continue;
      const d = Math.hypot(px - b.mooring.x, pz - b.mooring.z);
      if (d < bestD) {
        bestD = d;
        best = { style: b.style, x: b.mooring.x, z: b.mooring.z, yaw: b.mooring.yaw };
      }
    }
    return best;
  }

  /** Blendet das Boot an der Mooring aus/ein, während der Spieler es fährt. */
  setSailing(style: BoatStyle, sailing: boolean): void {
    this.sailing[style] = sailing;
    const grp = this.boats.get(style);
    if (grp) grp.visible = !sailing;
  }

  /** Blendet den Frachter-Prop aus/ein, während der Spieler ihn fährt. */
  setFreighterSailing(sailing: boolean): void {
    this.freighterProp.visible = !sailing;
  }

  // ------------------------------------------------------------ Interaktion

  interact(): boolean {
    if (this.panelOpen) {
      this.closePanel();
      return true;
    }
    if (this.inside) {
      const lx = this.px - O.x;
      const lz = this.pz - O.z;
      if (Math.hypot(lx - HELM.x, lz - HELM.z) < 2.6) {
        this.cb.boardFreighter();
        return true;
      }
      return false;
    }
    const dDealer = Math.hypot(this.px - DEALER_SPOT.x, this.pz - DEALER_SPOT.z);
    if (Math.abs(this.py - DECK) < 3 && dDealer < 5.5) {
      this.openPanel();
      return true;
    }
    return false;
  }

  private openPanel(): void {
    this.panelOpen = true;
    this.panel.style.display = 'block';
    this.setMsg('Willkommen am Steg! Wähle dein Boot.');
    this.render();
  }

  private closePanel(): void {
    this.panelOpen = false;
    this.panel.style.display = 'none';
  }

  private setMsg(text: string, bad = false): void {
    this.panelMsg.textContent = text;
    this.panelMsg.style.color = bad ? '#ff6b6b' : '#7cff6b';
  }

  private render(): void {
    this.panelMoney.textContent = `Geld: ${this.cb.getMoney()} CHF`;
    this.panelList.textContent = '';
    for (const b of BOATS) {
      const owned = this.owned[b.style];
      const row = document.createElement('div');
      row.style.cssText =
        'margin:8px 0;padding:10px 12px;border-radius:9px;background:rgba(47,224,255,0.07);' +
        'border:1px solid rgba(47,224,255,0.22)';
      const name = document.createElement('div');
      name.style.cssText = 'font-weight:700;font-size:14px;color:#eaf2f8';
      name.textContent = `${b.name} · ${b.price} CHF`;
      const desc = document.createElement('div');
      desc.style.cssText = 'font-size:12px;opacity:0.8;margin:2px 0 7px';
      desc.textContent = b.desc;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `buy-${b.style}`;
      btn.textContent = owned ? 'Gekauft – zum Steg gehen' : 'Kaufen';
      btn.style.cssText = owned
        ? 'width:100%;padding:7px 10px;border-radius:7px;border:1px solid rgba(124,255,107,0.4);' +
          'background:rgba(124,255,107,0.1);color:#7cff6b;font:600 12px "Segoe UI",Arial,sans-serif;cursor:default'
        : 'width:100%;padding:7px 10px;border-radius:7px;border:1px solid rgba(47,224,255,0.5);' +
          'background:rgba(47,224,255,0.16);color:#eaf2f8;font:600 12px "Segoe UI",Arial,sans-serif;cursor:pointer';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        this.buy(b.style);
      });
      row.append(name, desc, btn);
      this.panelList.appendChild(row);
    }
  }

  /** Kauft ein Boot; true bei Erfolg. */
  buy(style: BoatStyle): boolean {
    const def = BOATS.find((b) => b.style === style);
    if (!def) return false;
    if (this.owned[style]) {
      this.setMsg('Hast du schon – geh an den Steg und steige ein.', true);
      this.render();
      return false;
    }
    if (!this.cb.spend(def.price)) {
      this.setMsg('Zu wenig Geld', true);
      this.render();
      return false;
    }
    this.owned[style] = true;
    this.persist();
    this.setMsg(`Gekauft: ${def.name} – gehe an den Steg und steige ein.`);
    this.render();
    return true;
  }

  /** Test-API: Panel direkt öffnen (nur draussen). */
  openPanelForTest(): boolean {
    if (this.inside) return false;
    this.openPanel();
    return true;
  }

  /** Test-API: Boot direkt kaufen. */
  buyForTest(style: BoatStyle): boolean {
    return this.buy(style);
  }

  // ------------------------------------------------------------ Update

  update(_dt: number, timeMs: number, px: number, py: number, pz: number): void {
    this.px = px; this.py = py; this.pz = pz;

    // Boote schaukeln sanft im Wasser.
    const t = timeMs / 1000;
    let bi = 0;
    for (const b of BOATS) {
      const grp = this.boats.get(b.style);
      if (grp) {
        const ph = bi * 1.7 + b.mooring.x * 0.05;
        grp.position.y = SEA_Y + Math.sin(t * 1.25 + ph) * 0.08;
        grp.rotation.z = Math.sin(t * 0.95 + ph) * 0.035;
        grp.rotation.x = Math.sin(t * 1.4 + ph * 1.3) * 0.018;
      }
      bi++;
    }

    if (!this.inside) {
      if (this.panelOpen) {
        this.prompt = 'Esc – Bootshändler schliessen';
        return;
      }
      const onDeck = Math.abs(py - DECK) < 3;
      // Versteckter Eingang in der Frachter-Rumpfseite.
      const inNiche =
        onDeck &&
        Math.abs(px - FREIGHTER.door.x) < 1.6 &&
        pz > HARBOR.pad.z1 &&
        pz < HARBOR.pad.z1 + 11;
      if (inNiche) {
        this.enter();
        this.prompt = '';
        return;
      }
      if (onDeck && Math.hypot(px - FREIGHTER.door.x, pz - (HARBOR.pad.z1 + 1.5)) < 5.5) {
        this.prompt = 'Versteckter Eingang – gehe hinein';
        return;
      }
      if (onDeck && Math.hypot(px - DEALER_SPOT.x, pz - DEALER_SPOT.z) < 5.5) {
        this.prompt = 'E – Bootshaus (Bootshandel)';
        return;
      }
      // Boote an den Moorings.
      let nearUnowned = false;
      for (const b of BOATS) {
        if (this.sailing[b.style]) continue;
        if (Math.hypot(px - b.mooring.x, pz - b.mooring.z) > 6.2) continue;
        if (this.owned[b.style]) {
          this.prompt = `E – Ins Boot einsteigen (${b.name})`;
          return;
        }
        nearUnowned = true;
      }
      this.prompt = nearUnowned ? 'Nicht dein Boot – Bootshändler fragen' : '';
      return;
    }

    // Drinnen im Frachter.
    const lx = px - O.x;
    const ly = py - O.y;
    const lz = pz - O.z;
    if (Math.abs(ly) < 1.6 && Math.abs(lx) < 1.7 && lz > 6.3) {
      this.exit();
      this.prompt = '';
      return;
    }
    if (this.panelOpen) {
      this.prompt = 'Esc – schliessen';
      return;
    }
    if (Math.hypot(lx - HELM.x, lz - HELM.z) < 2.6) {
      this.prompt = 'E – Ruder übernehmen (Frachter fahren)';
      return;
    }
    this.prompt = '';
  }

  debug(): { inside: boolean; panelOpen: boolean; owned: Record<BoatStyle, boolean>; money: number } {
    return { inside: this.inside, panelOpen: this.panelOpen, owned: { ...this.owned }, money: this.cb.getMoney() };
  }
}
