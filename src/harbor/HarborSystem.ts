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
    title.textContent = 'Bootshändler · Hafen';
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
    const o = new Buf();
    const g = new Buf();
    const P = HARBOR.pad;
    const WOOD = 0x7a6448;
    const WOOD2 = 0x8a7254;
    const STEEL = 0x2c3648;
    const DARK = 0x1c2432;
    const CYAN = 0x2fe0ff;
    const AMBER = 0xffb454;

    // --- Plattform: Stahlrahmen + Holzplanken.
    o.box(P.x0, P.x1, DECK - 0.28, DECK - 0.12, P.z0, P.z1, STEEL);
    for (let z = P.z0; z < P.z1; z += 2.6) {
      o.box(P.x0 + 0.4, P.x1 - 0.4, DECK - 0.12, DECK, z, Math.min(P.z1, z + 2.3), ((z / 2.6) | 0) % 2 === 0 ? WOOD : WOOD2);
    }
    // Stützen in den Boden/Meeresgrund.
    for (let x = 40; x <= 340; x += 30) {
      o.box(x - 0.5, x + 0.5, -12, DECK - 0.28, P.z0 + 4, P.z0 + 5, DARK);
      o.box(x - 0.5, x + 0.5, -12, DECK - 0.28, P.z1 - 5, P.z1 - 4, DARK);
    }
    // Geländer an West-, Ost- und Nordkante.
    const rail = (x0: number, z0: number, x1: number, z1: number): void => {
      o.box(x0, x1, DECK + 0.95, DECK + 1.05, z0, z1, 0x9aa6b8);
      o.box(x0, x1, DECK + 0.45, DECK + 0.5, z0, z1, 0x6b7688);
    };
    rail(P.x0 + 0.1, P.z0, P.x0 + 0.25, P.z1);
    rail(P.x1 - 0.25, P.z0, P.x1 - 0.1, P.z1);
    rail(P.x0 + 0.1, P.z0, P.x1 - 0.1, P.z0 + 0.15);
    for (let x = P.x0 + 4; x < P.x1; x += 10) {
      o.box(x - 0.12, x + 0.12, DECK, DECK + 1.0, P.z0 + 0.02, P.z0 + 0.22, 0x9aa6b8);
    }
    // Poller entlang der Südkante.
    for (let x = 34; x <= 352; x += 22) {
      o.box(x - 0.28, x + 0.28, DECK, DECK + 0.55, P.z1 - 0.9, P.z1 - 0.34, DARK);
      g.box(x - 0.32, x + 0.32, DECK + 0.55, DECK + 0.64, P.z1 - 0.94, P.z1 - 0.3, AMBER);
    }
    // Laternen an der Südkante.
    for (const lx of [40, 112, 190, 266, 346]) {
      o.box(lx - 0.12, lx + 0.12, DECK, DECK + 6.4, P.z1 - 2.4, P.z1 - 2.16, STEEL);
      o.box(lx - 0.5, lx + 0.5, DECK + 6.4, DECK + 6.6, P.z1 - 2.8, P.z1 - 1.8, STEEL);
      g.box(lx - 0.34, lx + 0.34, DECK + 6.22, DECK + 6.42, P.z1 - 2.7, P.z1 - 1.9, 0xffe2b0);
    }

    // --- Stege (Finger) + Extra-Laufstege zu den Booten.
    for (const pier of HARBOR.piers) {
      o.box(pier.x0, pier.x1, DECK - 0.22, DECK, pier.z0, pier.z1, WOOD);
      o.box(pier.x0 + 0.3, pier.x0 + 1.1, DECK, DECK + 0.9, pier.z1 - 1.4, pier.z1 - 0.6, DARK);
      o.box(pier.x1 - 1.1, pier.x1 - 0.3, DECK, DECK + 0.9, pier.z1 - 1.4, pier.z1 - 0.6, DARK);
      g.box(pier.x0, pier.x1, DECK - 0.06, DECK + 0.02, pier.z1 - 0.12, pier.z1, CYAN);
    }
    for (const b of BOATS) {
      const mx = b.mooring.x;
      // Laufsteg vom Plattformrand bis direkt neben das Boot.
      o.box(mx - 1.5, mx + 1.5, DECK - 0.2, DECK, P.z1, b.mooring.z - 3.2, WOOD2);
      for (const px of [mx - 1.7, mx + 1.4]) {
        o.box(px, px + 0.3, -10, DECK - 0.2, b.mooring.z - 4, b.mooring.z - 3.5, DARK);
      }
      g.box(mx - 1.5, mx + 1.5, DECK - 0.05, DECK + 0.03, b.mooring.z - 3.35, b.mooring.z - 3.2, AMBER);
    }

    // --- Lagerhütten.
    const shed = (x0: number, x1: number, z0: number, z1: number, h: number, color: number): void => {
      o.box(x0, x1, DECK, DECK + h, z0, z1, color);
      o.box(x0 - 0.4, x1 + 0.4, DECK + h, DECK + h + 0.5, z0 - 0.4, z1 + 0.4, 0x4b556e);
      g.box(x0, x1, DECK + h + 0.5, DECK + h + 0.68, z0 - 0.42, z1 + 0.42, CYAN);
      g.box((x0 + x1) / 2 - 1.6, (x0 + x1) / 2 + 1.6, DECK + 1.4, DECK + 2.6, z0 - 0.08, z0 + 0.02, 0xffd9a0);
      g.box((x0 + x1) / 2 - 1.6, (x0 + x1) / 2 + 1.6, DECK + 1.4, DECK + 2.6, z1 - 0.02, z1 + 0.08, 0xffd9a0);
    };
    shed(296, 344, 1056, 1086, 6.2, 0x3a4258);
    shed(28, 56, 1050, 1072, 4.6, 0x4a3d6b);
    // Kisten und Fässer.
    const crate = (cx: number, cz: number, s: number, color: number): void => {
      o.box(cx - s / 2, cx + s / 2, DECK, DECK + s, cz - s / 2, cz + s / 2, color);
      g.box(cx - s / 2, cx + s / 2, DECK + s * 0.45, DECK + s * 0.55, cz - s / 2 - 0.03, cz + s / 2 + 0.03, 0x2b3444);
    };
    crate(96, 1060, 2.2, 0x8a5a3a);
    crate(99.5, 1062, 1.7, 0x3f6b8a);
    crate(102, 1058.5, 1.9, 0x7a4b6e);
    crate(285, 1094, 2.0, 0x8a5a3a);
    crate(288.4, 1095.4, 1.5, 0x3f8a6b);
    crate(44, 1098, 1.8, 0x8a7a3a);

    // --- Bootshändler-Kiosk.
    const dx = HARBOR.dealer.x;
    const dz = HARBOR.dealer.z;
    o.box(dx - 6, dx + 6, DECK, DECK + 3.4, dz - 12, dz - 6, 0x1f4a5c);
    o.box(dx - 6.4, dx + 6.4, DECK + 3.4, DECK + 3.8, dz - 12.4, dz - 5.6, 0x2fe0ff);
    o.box(dx - 5.2, dx + 5.2, DECK, DECK + 1.1, dz - 6, dz - 5.2, 0xb9834a); // Theke
    g.box(dx - 5.2, dx + 5.2, DECK + 1.1, DECK + 1.18, dz - 6.02, dz - 5.18, AMBER);
    g.box(dx - 5.6, dx + 5.6, DECK + 2.2, DECK + 2.5, dz - 6.04, dz - 5.96, CYAN);
    g.box(dx - 5.8, dx + 5.8, DECK + 0.6, DECK + 0.72, dz - 5.98, dz - 5.9, 0x7cff6b);
    // Kleine Deko-Boote im Schaufenster.
    o.box(dx - 4.6, dx - 1.2, DECK + 1.18, DECK + 1.5, dz - 8.2, dz - 7.0, 0xffffff);
    o.box(dx - 4.0, dx - 1.8, DECK + 1.5, DECK + 1.9, dz - 7.9, dz - 7.3, 0xff6b6b);
    o.box(dx + 1.2, dx + 4.6, DECK + 1.18, DECK + 1.5, dz - 8.2, dz - 7.0, 0xffffff);
    o.box(dx + 1.8, dx + 4.0, DECK + 1.5, DECK + 1.9, dz - 7.9, dz - 7.3, 0x39e6ff);

    const opaque = new THREE.Mesh(o.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.1 }));
    opaque.name = 'HarborOpaque';
    opaque.castShadow = true;
    opaque.receiveShadow = true;
    const glow = new THREE.Mesh(g.build(), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    glow.name = 'HarborNeon';
    gx.add(opaque, glow);

    // Leuchtschild „BOOTSHÄNDLER“.
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#07141f';
      ctx.fillRect(0, 0, 512, 128);
      ctx.strokeStyle = '#2fe0ff';
      ctx.lineWidth = 6;
      ctx.strokeRect(4, 4, 504, 120);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '800 58px "Segoe UI", Arial, sans-serif';
      ctx.shadowColor = '#2fe0ff';
      ctx.shadowBlur = 16;
      ctx.fillStyle = '#eafcff';
      ctx.fillText('BOOTSHÄNDLER', 256, 52, 480);
      ctx.shadowColor = '#ffb454';
      ctx.fillStyle = '#ffb454';
      ctx.font = '700 24px "Segoe UI", Arial, sans-serif';
      ctx.fillText('SEGELBOOTE · MOTORBOOTE · JACHTEN', 256, 98, 480);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(9.5, 2.375),
      new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.DoubleSide }),
    );
    sign.name = 'BoatDealerSign';
    sign.position.set(dx, DECK + 5.2, dz - 5.8);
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

    // --- Frachter „TITAN“: liegt am Steg, sieht aus wie nicht fahrbare Deko.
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
    const CYAN = 0x2fe0ff;
    const AMBER = 0xffb454;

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
    const glow = new THREE.Mesh(gl.build(), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    glow.name = 'FreighterInteriorGlow';
    g.add(opaque, glow);

    const l1 = new THREE.PointLight(0xffe2c0, 34, 22, 1.5);
    l1.position.set(0, 3.8, 0.5);
    const l2 = new THREE.PointLight(0x2fe0ff, 20, 16, 1.6);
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
    // Kiosk, Lagerhütten.
    add(HARBOR.dealer.x - 6.4, HARBOR.dealer.x + 6.4, HARBOR.dealer.z - 12.4, HARBOR.dealer.z - 5.6, DECK, DECK + 4.0);
    add(296, 344, 1056, 1086, DECK, DECK + 6.8);
    add(28, 56, 1050, 1072, DECK, DECK + 5.2);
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
        this.prompt = 'E – Bootshändler';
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
