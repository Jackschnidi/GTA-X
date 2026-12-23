// Shops (Markt, Waffe, Mode, Imbiss): Die Läden stecken in richtigen Stadthäusern
// und haben dort eine realistische Ladenfront (Schaufenster, Türportal, Schild,
// Markise, Auslage). Dazu Nähe-Prompt, DOM-Panel mit Kauf-Buttons, Geld,
// Waffe/Munition und Effekte.

import * as THREE from 'three/webgpu';
import { SHOPS, type ShopDef, type ShopItemDef } from '../world/cityLayout';

export type WeaponId = 'none' | 'pistol' | 'karabiner' | 'shotgun' | 'smg' | 'sniper' | 'rocketlauncher';

export interface WalletInfo {
  money: number;
  weapon: WeaponId;
  ammo: number;
  weaponName: string;
  ownedItems: Record<string, number>;
}

const START_MONEY = 250;
const INTERACT_RADIUS = 4.5;
const AMMO_ON_BUY = 24;
const KIND_LABEL: Record<ShopDef['kind'], string> = {
  kiosk: 'Markt',
  weapons: 'Waffenladen',
  clothes: 'Kleiderladen',
  food: 'Imbiss',
  tuning: 'Tuning-Werkstatt',
};
const ROBBERY_COOLDOWN_MS = 25000;
const SPEED_FACTORS: Record<string, number> = {
  energydrink: 1.25,
  hotdog: 1.15,
  curry: 1.2,
  doener: 1.15,
};

interface GeoBuf {
  pos: number[];
  nrm: number[];
  col: number[];
  uv: number[];
}

function newBuf(): GeoBuf {
  return { pos: [], nrm: [], col: [], uv: [] };
}

const _col = new THREE.Color();

type P3 = [number, number, number];

function pushTri(
  buf: GeoBuf,
  a: P3,
  b: P3,
  c: P3,
  color: number,
  uvs?: [number, number, number, number, number, number],
): void {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;
  _col.setHex(color);
  const pts: P3[] = [a, b, c];
  for (let i = 0; i < 3; i++) {
    const pt = pts[i]!;
    buf.pos.push(pt[0], pt[1], pt[2]);
    buf.nrm.push(nx, ny, nz);
    buf.col.push(_col.r, _col.g, _col.b);
    buf.uv.push(uvs ? uvs[i * 2]! : 0, uvs ? uvs[i * 2 + 1]! : 0);
  }
}

function pushQuad(buf: GeoBuf, p0: P3, p1: P3, p2: P3, p3: P3, color: number): void {
  pushTri(buf, p0, p1, p2, color);
  pushTri(buf, p0, p2, p3, color);
}

/** Achsenparalleler Quader mit Aussen-Normalen. */
function pushBox(buf: GeoBuf, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: number): void {
  if (x1 <= x0 || y1 <= y0 || z1 <= z0) return;
  pushQuad(buf, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color);
  pushQuad(buf, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color);
  pushQuad(buf, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color);
  pushQuad(buf, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color);
  pushQuad(buf, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], color);
  pushQuad(buf, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color);
}

/** Beliebige Geometrie mit Vertex-Farbe in den Puffer legen (optional um Y gedreht). */
function pushMesh(buf: GeoBuf, geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number, ry = 0): void {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const p = g.attributes.position as THREE.BufferAttribute;
  const n = g.attributes.normal as THREE.BufferAttribute;
  const cos = Math.cos(ry), sin = Math.sin(ry);
  _col.setHex(color);
  for (let i = 0; i < p.count; i++) {
    const px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
    buf.pos.push(px * cos + pz * sin + x, py + y, -px * sin + pz * cos + z);
    const nx = n.getX(i), ny = n.getY(i), nz = n.getZ(i);
    buf.nrm.push(nx * cos + nz * sin, ny, -nx * sin + nz * cos);
    buf.col.push(_col.r, _col.g, _col.b);
    buf.uv.push(0, 0);
  }
  if (g !== geo) g.dispose();
}

function bufToGeometry(buf: GeoBuf): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(buf.nrm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(buf.col, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
  geo.computeBoundingSphere();
  return geo;
}

const SIGN_W = 1024;
const SIGN_H = 1024;
const SIGN_ROW = Math.floor(SIGN_H / Math.max(1, SHOPS.length));

/** Eine Schildtafel für alle Läden (eine Canvas-Textur, ein Draw Call). */
function makeSignAtlas(): THREE.CanvasTexture | null {
  const canvas = document.createElement('canvas');
  canvas.width = SIGN_W;
  canvas.height = SIGN_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#121416';
  ctx.fillRect(0, 0, SIGN_W, SIGN_H);
  SHOPS.forEach((s, i) => {
    const y = i * SIGN_ROW;
    const hex = `#${s.color.toString(16).padStart(6, '0')}`;
    const pad = 10;
    // Schildfläche: dunkles, mattes Blech.
    ctx.fillStyle = '#17191c';
    ctx.fillRect(pad, y + pad, SIGN_W - pad * 2, SIGN_ROW - pad * 2);
    ctx.strokeStyle = '#3d3a34';
    ctx.lineWidth = 4;
    ctx.strokeRect(pad + 2, y + pad + 2, SIGN_W - pad * 2 - 4, SIGN_ROW - pad * 2 - 4);
    // Feine Akzentlinie in der Ladenfarbe.
    ctx.fillStyle = hex;
    ctx.fillRect(pad + 34, y + SIGN_ROW - 34, SIGN_W - (pad + 34) * 2, 5);
    // Kleine Sparte oben.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#a39a88';
    ctx.font = '600 19px "Segoe UI", Arial, sans-serif';
    ctx.fillText(KIND_LABEL[s.kind].toUpperCase(), SIGN_W / 2, y + 34, SIGN_W - 120);
    // Name in heller, warmer Schrift.
    ctx.fillStyle = '#f2e8d4';
    ctx.font = '600 56px Georgia, "Times New Roman", serif';
    ctx.fillText(s.name.toUpperCase(), SIGN_W / 2, y + SIGN_ROW / 2 + 2, SIGN_W - 110);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

interface ShopButtonRefs {
  row: HTMLDivElement;
  button: HTMLButtonElement;
}

export class ShopSystem {
  readonly group = new THREE.Group();
  onOpenChange: ((open: boolean) => void) | null = null;
  onTuningChange: ((power: number) => void) | null = null;
  onOutfitChange: ((id: string) => void) | null = null;

  private money = START_MONEY;
  private weapon: WeaponId = 'none';
  private weaponEquipped = true;
  private ammo = 0;
  private ownedItems: Record<string, number> = {};
  private accent: number | null = null;
  private speedValue = 1;
  private speedUntil = 0;
  private tuningPower = 1;
  private outfitId = 'default';
  private weaponsLocked = false;
  private readonly robbedUntil: Record<string, number> = {};

  private nearId: string | null = null;
  private forcedShopId: string | null = null;
  private currentShop: ShopDef | null = null;
  private panelOpen = false;

  private readonly panel: HTMLDivElement;
  private readonly panelTitle: HTMLDivElement;
  private readonly panelSub: HTMLDivElement;
  private readonly panelMoney: HTMLDivElement;
  private readonly panelList: HTMLDivElement;
  private readonly panelMsg: HTMLDivElement;
  private readonly buttons: ShopButtonRefs[] = [];

  constructor() {
    this.group.name = 'Shops';
    this.buildVisuals();

    // --- DOM-Panel (eigenes Styling, kein CSS-File nötig)
    const panel = document.createElement('div');
    panel.id = 'shop-panel';
    panel.style.cssText = [
      'position:fixed',
      'right:24px',
      'top:50%',
      'transform:translateY(-50%)',
      'width:352px',
      'max-width:calc(100vw - 32px)',
      'background:rgba(14,15,17,0.94)',
      'border:1px solid rgba(214,190,150,0.28)',
      'border-radius:6px',
      'padding:16px 18px 14px',
      'color:#efe8da',
      'font-family:"Segoe UI","Helvetica Neue",Arial,sans-serif',
      'font-size:13px',
      'line-height:1.45',
      'z-index:30',
      'pointer-events:auto',
      'box-shadow:0 12px 44px rgba(0,0,0,0.55)',
      'backdrop-filter:blur(8px)',
      'display:none',
      'user-select:none',
    ].join(';');
    panel.addEventListener('mousedown', (e) => e.stopPropagation());

    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:2px';
    const title = document.createElement('div');
    title.style.cssText = 'font-size:18px;font-weight:700;letter-spacing:0.02em;color:#ecd7ab';
    const sub = document.createElement('div');
    sub.style.cssText = 'font-size:11px;color:#a39a88;letter-spacing:0.1em;text-transform:uppercase;white-space:nowrap';
    head.append(title, sub);
    panel.appendChild(head);

    const money = document.createElement('div');
    money.style.cssText = 'font-size:13px;color:#d8cfbd;margin-bottom:10px;font-variant-numeric:tabular-nums';
    panel.appendChild(money);

    const list = document.createElement('div');
    list.style.cssText = 'display:flex;flex-direction:column';
    panel.appendChild(list);

    const msg = document.createElement('div');
    msg.style.cssText = 'min-height:20px;margin-top:10px;font-size:12px;font-weight:600;color:#ecd7ab';
    panel.appendChild(msg);

    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Schliessen (Esc)';
    close.style.cssText = [
      'margin-top:10px',
      'width:100%',
      'padding:9px 12px',
      'border-radius:6px',
      'border:1px solid rgba(214,190,150,0.35)',
      'background:rgba(214,190,150,0.1)',
      'color:#efe8da',
      'font-size:13px',
      'font-weight:600',
      'cursor:pointer',
      'font-family:inherit',
    ].join(';');
    close.addEventListener('click', (e) => {
      e.preventDefault();
      this.close();
    });
    panel.appendChild(close);

    document.body.appendChild(panel);
    this.panel = panel;
    this.panelTitle = title;
    this.panelSub = sub;
    this.panelMoney = money;
    this.panelList = list;
    this.panelMsg = msg;

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.panelOpen) this.close();
    });
  }

  // ------------------------------------------------------------ Visuals

  private buildVisuals(): void {
    const opaque = newBuf();
    const warm = newBuf();
    const glazing = newBuf();
    const signs = newBuf();

    const STONE_DARK = 0x2b2825;
    const FRAME = 0x1b1d20;
    const BRASS = 0xa8864c;

    interface Style {
      wall: number;
      trim: number;
      warm: number;
      awningA?: number;
      awningB?: number;
    }
    const STYLES: Record<ShopDef['kind'], Style> = {
      weapons: { wall: 0x3a4148, trim: 0x1f2327, warm: 0x8f7248 },
      kiosk: { wall: 0x8a7a63, trim: 0x2c2620, warm: 0xa8865a },
      clothes: { wall: 0x4d3b2e, trim: 0x221b16, warm: 0x9c7c50, awningA: 0x4f5d46, awningB: 0xcfc3a6 },
      food: { wall: 0x744a3c, trim: 0x281b17, warm: 0xb08246, awningA: 0x8f3a2b, awningB: 0xdccdae },
      tuning: { wall: 0x3d4247, trim: 0x1f2226, warm: 0x8f7248 },
    };

    SHOPS.forEach((s, si) => {
      const b = s.b;
      const st = STYLES[s.kind];
      const x0 = b.x - b.w / 2;
      const x1 = b.x + b.w / 2;
      const z0 = b.z - b.d / 2; // Nordfassade; aussen liegt -z
      const PW = s.doorHalf + 0.24; // halbe Aussenbreite des Eingangsportals
      const DR = Math.min(1.65, s.recess - 0.15); // Tiefe des Portals
      const GF = 4.15; // Oberkante Erdgeschossband
      const OPEN_H = 2.5; // Höhe der Türöffnung
      const wx0 = x0 + 0.35;
      const wx1 = x1 - 0.35;

      const segs: Array<[number, number]> = [
        [wx0, s.x - PW - 0.12],
        [s.x + PW + 0.12, wx1],
      ];

      // --- Erdgeschoss: Sockel, Wandfläche und Schaufenster links/rechts vom Eingang
      for (const [a, c] of segs) {
        if (c - a < 0.6) continue;
        pushBox(opaque, a, c, 0.0, 0.55, z0 - 0.30, z0 + 0.02, STONE_DARK);
        pushBox(opaque, a, c, 0.55, GF, z0 - 0.22, z0 + 0.02, st.wall);
        // Wandpfeiler an den Enden
        pushBox(opaque, a, a + 0.14, 0.55, GF, z0 - 0.32, z0 - 0.2, st.trim);
        pushBox(opaque, c - 0.14, c, 0.55, GF, z0 - 0.32, z0 - 0.2, st.trim);

        const sw = c - a;
        if (sw < 1.9) continue;
        const ww = Math.min(sw - 0.9, 7.5);
        const mx = (a + c) / 2;
        const xa = mx - ww / 2;
        const xb = mx + ww / 2;
        const wy0 = 0.95;
        const wy1 = 3.05;

        // Warm beleuchteter Innenraum hinter dem Glas
        pushBox(warm, xa, xb, wy0, wy1, z0 - 0.226, z0 - 0.215, st.warm);
        // Auslage (Waren, Puppen, Theke …)
        this.buildDisplay(opaque, warm, s, xa, xb, wy0, wy1, z0);
        // Glas (tief in den Rahmen gesetzt, damit die Auslage Platz hat)
        pushBox(glazing, xa, xb, wy0, wy1, z0 - 0.405, z0 - 0.395, 0xd6e4ec);
        // Fensterrahmen
        const fz0 = z0 - 0.44;
        const fz1 = z0 - 0.22;
        const ft = 0.09;
        pushBox(opaque, xa - ft, xa, wy0 - ft, wy1 + ft, fz0, fz1, FRAME);
        pushBox(opaque, xb, xb + ft, wy0 - ft, wy1 + ft, fz0, fz1, FRAME);
        pushBox(opaque, xa, xb, wy1, wy1 + ft, fz0, fz1, FRAME);
        pushBox(opaque, xa, xb, wy0 - ft, wy0, fz0, fz1, FRAME);
        const mull = Math.max(1, Math.round(ww / 2.2));
        for (let k = 1; k < mull; k++) {
          const mxk = xa + (ww * k) / mull;
          pushBox(opaque, mxk - 0.035, mxk + 0.035, wy0, wy1, fz0, fz1, FRAME);
        }
        // Fensterbank
        pushBox(opaque, xa - 0.18, xb + 0.18, 0.62, 0.72, z0 - 0.46, z0 - 0.22, STONE_DARK);
        // Warme Pendelleuchten hinter dem Glas
        const lamps = Math.max(2, Math.round(ww / 1.6));
        for (let k = 0; k < lamps; k++) {
          const lx = xa + (ww * (k + 0.5)) / lamps;
          pushBox(warm, lx - 0.09, lx + 0.09, wy1 - 0.22, wy1 - 0.12, z0 - 0.30, z0 - 0.24, 0xf0d49a);
        }
      }

      // --- Fries über dem ganzen Erdgeschoss
      pushBox(opaque, wx0, wx1, GF, GF + 0.28, z0 - 0.30, z0 + 0.02, st.trim);

      // --- Eingangsportal: vortretender Türrahmen mit zurückgesetzter Tür
      const pxL = s.x - PW;
      const pxR = s.x + PW;
      pushBox(opaque, pxL, pxR, 0.0, 0.16, z0 - DR - 0.35, z0 + 0.02, 0x57524b); // Schwelle
      pushBox(opaque, pxL, s.x - s.doorHalf, 0.16, OPEN_H + 0.35, z0 - DR, z0 + 0.02, st.trim);
      pushBox(opaque, s.x + s.doorHalf, pxR, 0.16, OPEN_H + 0.35, z0 - DR, z0 + 0.02, st.trim);
      pushBox(opaque, pxL, pxR, OPEN_H, OPEN_H + 0.35, z0 - DR, z0 + 0.02, st.trim);
      // Dunkler Innenraum hinter der Tür
      pushBox(opaque, s.x - s.doorHalf, s.x + s.doorHalf, 0.16, OPEN_H, z0 - 0.08, z0 - 0.02, 0x14110e);
      // Türblatt: Rahmen
      const dz0 = z0 - 0.14;
      const dz1 = z0 - 0.08;
      pushBox(opaque, s.x - s.doorHalf, s.x - s.doorHalf + 0.1, 0.16, OPEN_H, dz0, dz1, FRAME);
      pushBox(opaque, s.x + s.doorHalf - 0.1, s.x + s.doorHalf, 0.16, OPEN_H, dz0, dz1, FRAME);
      pushBox(opaque, s.x - s.doorHalf + 0.1, s.x + s.doorHalf - 0.1, OPEN_H - 0.12, OPEN_H, dz0, dz1, FRAME);
      pushBox(opaque, s.x - 0.035, s.x + 0.035, 0.42, OPEN_H - 0.12, dz0, dz1, FRAME);
      pushBox(opaque, s.x - s.doorHalf + 0.1, s.x + s.doorHalf - 0.1, 0.16, 0.42, dz0, dz1, FRAME);
      // Warmes Licht hinter dem Türglas
      pushBox(warm, s.x - s.doorHalf + 0.1, s.x - 0.035, 0.42, OPEN_H - 0.12, z0 - 0.122, z0 - 0.108, 0x8f6f42);
      pushBox(warm, s.x + 0.035, s.x + s.doorHalf - 0.1, 0.42, OPEN_H - 0.12, z0 - 0.122, z0 - 0.108, 0x8f6f42);
      // Türglas
      pushBox(glazing, s.x - s.doorHalf + 0.1, s.x - 0.035, 0.42, OPEN_H - 0.12, dz0 + 0.005, dz1 - 0.03, 0xd6e4ec);
      pushBox(glazing, s.x + 0.035, s.x + s.doorHalf - 0.1, 0.42, OPEN_H - 0.12, dz0 + 0.005, dz1 - 0.03, 0xd6e4ec);
      // Griffe
      pushBox(opaque, s.x - 0.1, s.x - 0.05, 0.95, 1.45, dz0 - 0.05, dz0, BRASS);
      pushBox(opaque, s.x + 0.05, s.x + 0.1, 0.95, 1.45, dz0 - 0.05, dz0, BRASS);

      // --- Warme Wandleuchten neben dem Portal
      for (const sx of [pxL - 0.3, pxR + 0.3]) {
        pushBox(opaque, sx - 0.09, sx + 0.09, 2.1, 2.52, z0 - 0.36, z0 - 0.22, FRAME);
        pushBox(warm, sx - 0.06, sx + 0.06, 2.16, 2.46, z0 - 0.38, z0 - 0.34, 0xffdca0);
      }

      // --- Schild über dem Eingang (echtes Geschäftsschild, kein Neon)
      const signW = Math.min(Math.max(b.w * 0.46, 3.4), 7.2);
      const sxL = s.x - signW / 2;
      const sxR = s.x + signW / 2;
      const sy0 = 3.42;
      const sy1 = 4.05;
      const sz = z0 - 0.40;
      pushBox(opaque, sxL - 0.1, sxR + 0.1, sy0 - 0.08, sy1 + 0.08, sz - 0.02, z0 - 0.22, st.trim);
      // Kleine Schildbeleuchtung oben
      pushBox(warm, sxL + 0.2, sxR - 0.2, sy1 + 0.12, sy1 + 0.18, z0 - 0.44, z0 - 0.38, 0xf3dcae);
      const v1 = 1 - (si * SIGN_ROW) / SIGN_H;
      const v0 = 1 - ((si + 1) * SIGN_ROW) / SIGN_H;
      const qz = sz - 0.03;
      pushTri(signs, [sxR, sy0, qz], [sxL, sy0, qz], [sxL, sy1, qz], 0xffffff, [0, v0, 1, v0, 1, v1]);
      pushTri(signs, [sxR, sy0, qz], [sxL, sy1, qz], [sxR, sy1, qz], 0xffffff, [0, v0, 1, v1, 0, v1]);

      // --- Markise (Mode, Imbiss)
      if (st.awningA !== undefined && st.awningB !== undefined) {
        for (const [a, c] of segs) {
          if (c - a < 1.6) continue;
          const ax0 = a + 0.25;
          const ax1 = c - 0.25;
          const stripes = Math.max(3, Math.round((ax1 - ax0) / 0.55));
          for (let k = 0; k < stripes; k++) {
            const xa = ax0 + ((ax1 - ax0) * k) / stripes;
            const xb = ax0 + ((ax1 - ax0) * (k + 1)) / stripes;
            const col = k % 2 === 0 ? st.awningA : st.awningB;
            pushBox(opaque, xa, xb, 3.24, 3.34, z0 - 0.85, z0 - 0.42, col);
            pushBox(opaque, xa, xb, 3.15, 3.25, z0 - 1.28, z0 - 0.85, col);
            pushBox(opaque, xa, xb, 3.06, 3.16, z0 - 1.7, z0 - 1.28, col);
          }
          // Haltearme
          pushBox(opaque, ax0 - 0.05, ax0, 2.6, 3.3, z0 - 0.42, z0 - 0.3, FRAME);
          pushBox(opaque, ax1, ax1 + 0.05, 2.6, 3.3, z0 - 0.42, z0 - 0.3, FRAME);
        }
      }

      // --- Tische und Bänke vor dem Imbiss (ohne Kollision)
      if (s.kind === 'food') {
        for (const side of [-1, 1]) {
          const tx = s.x + side * (PW + 2.1);
          if (tx - 0.7 < x0 + 0.6 || tx + 0.7 > x1 - 0.6) continue;
          const tz = z0 - 1.2;
          pushBox(opaque, tx - 0.6, tx + 0.6, 0.72, 0.78, tz - 0.5, tz + 0.5, 0x6b543b);
          pushBox(opaque, tx - 0.07, tx + 0.07, 0.0, 0.72, tz - 0.07, tz + 0.07, FRAME);
          pushBox(opaque, tx - 0.35, tx + 0.35, 0.0, 0.05, tz - 0.35, tz + 0.35, FRAME);
          for (const bs of [-0.95, 0.95]) {
            pushBox(opaque, tx - 0.55, tx + 0.55, 0.42, 0.48, tz + bs - 0.2, tz + bs + 0.2, 0x6b543b);
            pushBox(opaque, tx - 0.45, tx - 0.37, 0.0, 0.42, tz + bs - 0.16, tz + bs + 0.16, FRAME);
            pushBox(opaque, tx + 0.37, tx + 0.45, 0.0, 0.42, tz + bs - 0.16, tz + bs + 0.16, FRAME);
          }
        }
      }
    });

    const bodyMesh = new THREE.Mesh(
      bufToGeometry(opaque),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.08 }),
    );
    bodyMesh.name = 'ShopFacade';
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    this.group.add(bodyMesh);

    const warmMesh = new THREE.Mesh(bufToGeometry(warm), new THREE.MeshBasicMaterial({ vertexColors: true }));
    warmMesh.name = 'ShopInteriorLight';
    this.group.add(warmMesh);

    const glassMesh = new THREE.Mesh(
      bufToGeometry(glazing),
      new THREE.MeshStandardMaterial({
        color: 0xb8ccd8,
        vertexColors: true,
        transparent: true,
        opacity: 0.24,
        roughness: 0.06,
        metalness: 0.55,
        depthWrite: false,
      }),
    );
    glassMesh.name = 'ShopGlass';
    this.group.add(glassMesh);

    const atlas = makeSignAtlas();
    const signMesh = new THREE.Mesh(
      bufToGeometry(signs),
      atlas ? new THREE.MeshBasicMaterial({ map: atlas, toneMapped: true }) : new THREE.MeshBasicMaterial({ color: 0x17191c }),
    );
    signMesh.name = 'ShopSigns';
    this.group.add(signMesh);
  }

  /** Auslage hinter dem Schaufenster: Waffen, Puppen, Theke oder Regale. */
  private buildDisplay(
    opaque: GeoBuf,
    warm: GeoBuf,
    s: ShopDef,
    xa: number,
    xb: number,
    wy0: number,
    wy1: number,
    z0: number,
  ): void {
    const zf = z0 - 0.39; // vordere Kante der Auslage (hinter dem Glas)
    const zb = z0 - 0.235; // hintere Kante (direkt vor der warmen Rückwand)
    const mid = (xa + xb) / 2;
    const w = xb - xa;
    const seed = s.id.length;

    if (s.kind === 'weapons') {
      // Dunkles Lochblech-Paneel
      pushBox(opaque, xa + 0.08, xb - 0.08, wy0 + 0.08, wy1 - 0.1, z0 - 0.24, z0 - 0.23, 0x262b2f);
      // Drei Langwaffen an der Wand
      for (let i = 0; i < 3; i++) {
        const gx = xa + w * (0.24 + i * 0.26);
        const gy = wy0 + 1.1;
        pushBox(opaque, gx - 0.5, gx + 0.5, gy, gy + 0.07, zf + 0.02, zb, 0x17191b);
        pushBox(opaque, gx - 0.58, gx - 0.2, gy - 0.12, gy + 0.15, zf + 0.02, zb, 0x3a2a1e);
        pushBox(opaque, gx + 0.05, gx + 0.18, gy - 0.28, gy, zf + 0.02, zb, 0x1f2225);
        pushBox(opaque, gx - 0.1, gx + 0.3, gy + 0.07, gy + 0.15, zf + 0.05, zb, 0x23282c);
      }
      // Pistolen auf Halter
      for (let i = 0; i < 2; i++) {
        const gx = xa + w * (0.3 + i * 0.4);
        const gy = wy0 + 0.55;
        pushBox(opaque, gx - 0.16, gx + 0.16, gy, gy + 0.08, zf + 0.03, zb, 0x1b1e21);
        pushBox(opaque, gx - 0.1, gx + 0.02, gy - 0.2, gy, zf + 0.03, zb, 0x33261c);
      }
      // Munitionskisten unten
      for (let i = 0; i < 4; i++) {
        const bx = xa + w * (0.15 + i * 0.23);
        pushBox(opaque, bx - 0.22, bx + 0.22, wy0 + 0.03, wy0 + 0.27, zf, zb, i % 2 === 0 ? 0x4a4034 : 0x3c4a3c);
      }
    } else if (s.kind === 'clothes') {
      const bodyCols = [0x7a5a44, 0x4f5f6e, 0x6a3f45, 0x55684e];
      const mz = (zf + zb) / 2;
      for (let i = 0; i < 2; i++) {
        const mx = xa + w * (0.28 + i * 0.44);
        // Podest
        pushBox(opaque, mx - 0.42, mx + 0.42, wy0, wy0 + 0.12, zf, zb, 0x8a8172);
        // Ständer, Körper, Kopf
        pushBox(opaque, mx - 0.035, mx + 0.035, wy0 + 0.12, wy0 + 0.56, zf + 0.03, zb, 0x2a2a2a);
        pushMesh(opaque, new THREE.CapsuleGeometry(0.2, 0.5, 6, 16).scale(1, 1, 0.24), bodyCols[(seed + i) % bodyCols.length]!, mx, wy0 + 1.05, mz, 0);
        pushMesh(opaque, new THREE.SphereGeometry(0.115, 18, 12).scale(1, 1, 0.4), 0xd9c4a8, mx, wy0 + 1.72, mz, 0);
      }
      // Kleiderständer mit hängenden Hemden
      const rx = xa + w * 0.82;
      pushBox(opaque, rx - 0.02, rx + 0.02, wy0, wy1 - 0.35, zf + 0.04, zb - 0.02, 0x2a2a2a);
      const shirtCols = [0x7d3f3a, 0x3f5c7d, 0x6b6a4a, 0x8a7a5a];
      for (let i = 0; i < 4; i++) {
        const bx = xa + w * (0.3 + i * 0.12);
        pushBox(opaque, bx - 0.03, bx + 0.03, wy0 + 0.9, wy1 - 0.3, zb - 0.035, zb, shirtCols[i % shirtCols.length]!);
      }
      // Gefaltete Stapel
      pushBox(opaque, xa + w * 0.68, xa + w * 0.78, wy0 + 0.03, wy0 + 0.22, zf, zb, 0x54443a);
      pushBox(opaque, xa + w * 0.68, xa + w * 0.76, wy0 + 0.22, wy0 + 0.34, zf + 0.01, zb, 0x6a5a44);
      pushBox(opaque, xa + w * 0.69, xa + w * 0.77, wy0 + 0.34, wy0 + 0.44, zf + 0.02, zb, 0x4f5f6e);
    } else if (s.kind === 'food') {
      // Theke
      pushBox(opaque, xa + 0.15, xb - 0.15, wy0 + 0.02, wy0 + 0.75, zf, zb + 0.02, 0x5c4632);
      pushBox(opaque, xa + 0.1, xb - 0.1, wy0 + 0.75, wy0 + 0.82, zf, zb + 0.02, 0x8b8172);
      const foodCols = [0x9a5a2e, 0x7d6a3a, 0x8f3a2b, 0xb08a48];
      for (let i = 0; i < 4; i++) {
        const bx = xa + w * (0.18 + i * 0.22);
        pushBox(opaque, bx - 0.16, bx + 0.16, wy0 + 0.82, wy0 + 0.96, zf + 0.03, zb, foodCols[i]!);
      }
      // Menütafel mit hellen Zeilen
      pushBox(opaque, mid - 0.7, mid + 0.7, wy1 - 0.8, wy1 - 0.2, zf, zb, 0x1c1a18);
      for (let i = 0; i < 4; i++) {
        pushBox(warm, mid - 0.6, mid + 0.6, wy1 - 0.71 + i * 0.13, wy1 - 0.67 + i * 0.13, zf - 0.008, zf, 0xd8c08a);
      }
      // Warmhalte-Lampe
      pushBox(warm, mid - 0.35, mid + 0.35, wy0 + 1.02, wy0 + 1.08, zf + 0.08, zb - 0.04, 0xf2d9a4);
    } else {
      // Markt: Regalreihen mit Waren
      const cols = [0xa24a3a, 0x3f6a8a, 0xb08a3a, 0x4f7a4a, 0x8a3f6a, 0xd0c4a8, 0x6a5a8a];
      for (let r = 0; r < 2; r++) {
        const sy = wy0 + 0.5 + r * 0.72;
        pushBox(opaque, xa + 0.1, xb - 0.1, sy, sy + 0.06, zf + 0.02, zb + 0.02, 0x8a7f6c);
        const n = Math.max(4, Math.floor(w / 0.36));
        for (let i = 0; i < n; i++) {
          const bx = xa + 0.2 + ((w - 0.4) * (i + 0.5)) / n;
          const bh = 0.22 + ((i * 7 + r * 3 + seed) % 3) * 0.08;
          pushBox(opaque, bx - 0.11, bx + 0.11, sy + 0.06, sy + 0.06 + bh, zf + 0.04, zb, cols[(i + r * 2 + seed) % cols.length]!);
        }
      }
      // Zeitschriftenständer am Boden
      pushBox(opaque, xa + 0.25, xa + 1.15, wy0 + 0.03, wy0 + 0.5, zf, zb, 0x6a5a48);
      for (let i = 0; i < 4; i++) {
        pushBox(
          opaque,
          xa + 0.3 + i * 0.21,
          xa + 0.47 + i * 0.21,
          wy0 + 0.16,
          wy0 + 0.46,
          zf - 0.012,
          zf,
          [0xd0c4a8, 0x9a5a4a, 0x4f6a7a, 0xb08a48][i]!,
        );
      }
    }
  }

  // ------------------------------------------------------------ Zustand

  get isOpen(): boolean {
    return this.panelOpen;
  }

  get nearShopId(): string | null {
    return this.nearId;
  }

  /** Club-Hausregel: Waffen am Eingang sperren/entsperren. */
  setWeaponsLocked(lock: boolean): void {
    this.weaponsLocked = lock;
  }

  get isWeaponsLocked(): boolean {
    return this.weaponsLocked;
  }

  /** Setzt den Outfit-Stand direkt (z. B. aus dem Club-Speicherstand). */
  setOutfitId(id: string): void {
    this.outfitId = id;
  }

  weaponId(): WeaponId { return this.weaponEquipped && !this.weaponsLocked ? this.weapon : 'none'; }
  private weaponLabel(w: WeaponId): string {
    switch (w) {
      case 'pistol': return 'Plasma-Pistole';
      case 'karabiner': return 'Schock-Karabiner';
      case 'shotgun': return 'Schrotflinte';
      case 'smg': return 'Maschinenpistole';
      case 'sniper': return 'Scharfschützengewehr';
      case 'rocketlauncher': return 'Raketenwerfer';
      default: return '–';
    }
  }

  weaponName(): string {
    if (this.weapon === 'none') return '–';
    const label = this.weaponLabel(this.weapon);
    if (this.weaponsLocked) return `${label} (gesperrt)`;
    return this.weaponEquipped ? label : `${label} (geholstert)`;
  }

  weaponColor(): number {
    if (!this.weaponEquipped || this.weaponsLocked) return 0;
    switch (this.weapon) {
      case 'pistol': return 0x66e6ff;
      case 'karabiner': return 0xffa030;
      case 'shotgun': return 0xff5a7a;
      case 'smg': return 0x5fa8ff;
      case 'sniper': return 0x3ddc84;
      case 'rocketlauncher': return 0xff3fd0;
      default: return 0;
    }
  }

  /** Rüstet die Waffe aus oder holstert sie. */
  toggleWeapon(): boolean {
    if (this.weapon === 'none' || this.weaponsLocked) return false;
    this.weaponEquipped = !this.weaponEquipped;
    return true;
  }

  get isWeaponEquipped(): boolean {
    return this.weaponEquipped;
  }

  get wallet(): WalletInfo {
    return {
      money: this.money,
      weapon: this.weapon,
      ammo: this.ammo,
      weaponName: this.weaponName(),
      ownedItems: { ...this.ownedItems },
    };
  }

  consumeShot(): boolean {
    if (this.weaponsLocked || this.ammo <= 0) return false;
    this.ammo -= 1;
    return true;
  }

  speedFactor(nowMs: number): number {
    if (nowMs >= this.speedUntil) return 1;
    return this.speedValue;
  }

  accentColor(): number | null {
    return this.accent;
  }

  /** Geld gutschreiben (z. B. für erledigte Personen). */
  addMoney(amount: number): void {
    if (amount > 0) this.money += Math.round(amount);
  }

  /** Geldstand direkt setzen (z. B. aus dem Club-Speicherstand). */
  setMoney(value: number): void {
    this.money = Math.max(0, Math.round(value));
  }

  /** Zieht einen Betrag ab, wenn genug Geld vorhanden ist. */
  spend(amount: number): boolean {
    if (amount < 0 || this.money < amount) return false;
    this.money -= amount;
    return true;
  }

  /** Markt in Reichweite kann jetzt überfallen werden? (Waffe in der Hand, nicht auf Cooldown) */
  canRobNearby(nowMs: number): boolean {
    const id = this.nearId;
    if (!id || this.weapon === 'none' || !this.weaponEquipped) return false;
    const shop = SHOPS.find((s) => s.id === id);
    if (!shop || shop.kind !== 'kiosk') return false;
    return nowMs >= (this.robbedUntil[id] ?? 0);
  }

  /** Markt überfallen: bringt Geld und startet den Cooldown. */
  robKiosk(nowMs: number): { amount: number; name: string } | null {
    if (!this.canRobNearby(nowMs)) return null;
    const id = this.nearId!;
    const shop = SHOPS.find((s) => s.id === id)!;
    const amount = 40 + Math.floor(Math.random() * 41); // 40–80 CHF
    this.money += amount;
    this.robbedUntil[id] = nowMs + ROBBERY_COOLDOWN_MS;
    return { amount, name: shop.name };
  }

  // ------------------------------------------------------------ Ablauf

  /** Prüft die Nähe zum Spieler und liefert den Prompt-Text ('' wenn keiner). */
  update(dt: number, nowMs: number, player: THREE.Vector3): string {
    void dt;
    void nowMs;
    if (this.forcedShopId) {
      this.nearId = this.forcedShopId;
      if (this.panelOpen) return '';
      const shop = SHOPS.find((s) => s.id === this.forcedShopId);
      return shop ? `E – ${shop.name} öffnen` : '';
    }
    let best: ShopDef | null = null;
    let bestD = INTERACT_RADIUS;
    for (const s of SHOPS) {
      // Die Tuning-Werkstatt wird als begehbare Werkstatt separat behandelt.
      if (s.kind === 'tuning') continue;
      // Nur auf der Strassenseite vor der Tür (nicht hinter dem Gebäude).
      if (player.z > s.z + 1.6 || Math.abs(player.y) > 5) continue;
      const d = Math.hypot(player.x - s.x, player.z - s.z);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    this.nearId = best ? best.id : null;
    if (this.panelOpen) return '';
    if (!best) return '';
    const robHint =
      best.kind === 'kiosk' && nowMs >= (this.robbedUntil[best.id] ?? 0)
        ? this.weapon !== 'none' && this.weaponEquipped
          ? ' · R – Markt überfallen'
          : ' · Markt (mit Waffe überfallen?)'
        : '';
    return `E – ${best.name} öffnen${robHint}`;
  }

  setForcedShop(id: string | null): void {
    this.forcedShopId = id;
    if (id) this.nearId = id;
  }

  private nearShop(): ShopDef | null {
    if (this.forcedShopId) return SHOPS.find((s) => s.id === this.forcedShopId) ?? null;
    if (!this.nearId) return null;
    return SHOPS.find((s) => s.id === this.nearId) ?? null;
  }

  /** E-Taste: öffnet den Laden in Reichweite oder schliesst das offene Panel. */
  toggle(): boolean {
    if (this.panelOpen) {
      this.close();
      return true;
    }
    const shop = this.nearShop();
    if (!shop) return false;
    this.openShop(shop);
    return true;
  }

  open(): void {
    const shop = this.nearShop();
    if (shop) this.openShop(shop);
  }

  private openShop(shop: ShopDef): void {
    this.currentShop = shop;
    this.panelOpen = true;
    this.panel.style.display = 'block';
    this.setMessage('');
    this.renderPanel();
    this.onOpenChange?.(true);
  }

  close(): void {
    if (!this.panelOpen) return;
    this.panelOpen = false;
    this.panel.style.display = 'none';
    this.onOpenChange?.(false);
  }

  private setMessage(text: string, warn = false): void {
    this.panelMsg.textContent = text;
    this.panelMsg.style.color = warn ? '#e0a35a' : '#ecd7ab';
  }

  private itemState(item: ShopItemDef): { disabled: boolean; poor: boolean; label: string } {
    if (item.effect === 'tuning' && this.ownedItems[item.id]) {
      return { disabled: true, poor: false, label: 'Eingebaut' };
    }
    if (item.effect === 'outfit' && this.outfitId === String(item.value)) {
      return { disabled: true, poor: false, label: 'Angezogen' };
    }
    if (item.effect === 'weapon') {
      const w = String(item.value ?? 'pistol') as WeaponId;
      if (this.weapon === w) return { disabled: true, poor: false, label: 'Besitzt du' };
      return { disabled: false, poor: this.money < item.price, label: `CHF ${item.price}` };
    }
    if (item.effect === 'ammo' && this.weapon === 'none') {
      return { disabled: true, poor: false, label: 'Keine Waffe' };
    }
    return { disabled: false, poor: this.money < item.price, label: `CHF ${item.price}` };
  }

  private renderPanel(): void {
    const shop = this.currentShop;
    if (!shop) return;
    this.panelTitle.textContent = shop.name;
    this.panelSub.textContent = KIND_LABEL[shop.kind];
    this.panelMoney.textContent = `Geld: ${this.money} CHF${this.weapon !== 'none' ? ` · ${this.weaponName()} (${this.ammo} Schuss)` : ''}`;
    this.panelList.textContent = '';
    this.buttons.length = 0;

    shop.items.forEach((item, i) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 0;border-top:1px solid rgba(214,190,150,0.14)';

      const left = document.createElement('div');
      left.style.cssText = 'display:flex;flex-direction:column;gap:1px;min-width:0';
      const nm = document.createElement('div');
      nm.textContent = item.name;
      nm.style.cssText = 'font-weight:700;font-size:13px;color:#efe8da';
      const ds = document.createElement('div');
      ds.textContent = item.desc;
      ds.style.cssText = 'font-size:11px;color:#a39a88';
      left.append(nm, ds);

      const st = this.itemState(item);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = st.label;
      btn.dataset.item = item.id;
      btn.style.cssText = [
        'flex:0 0 auto',
        'min-width:96px',
        'padding:7px 10px',
        'border-radius:6px',
        'border:1px solid rgba(214,190,150,0.45)',
        'background:rgba(214,190,150,0.12)',
        'color:#ecd7ab',
        'font-size:12px',
        'font-weight:700',
        'cursor:pointer',
        'font-family:inherit',
        'white-space:nowrap',
        st.disabled ? 'opacity:0.4;cursor:default;border-color:rgba(163,154,136,0.2);color:#a39a88;background:rgba(163,154,136,0.08)' : '',
        st.poor ? 'opacity:0.6' : '',
      ].join(';');
      if (st.disabled) btn.disabled = true;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const current = this.currentShop;
        if (!current || !this.panelOpen) return;
        const it = current.items.find((x) => x.id === item.id);
        if (it) this.buy(current, it);
      });

      row.append(left, btn);
      this.panelList.appendChild(row);
      this.buttons[i] = { row, button: btn };
    });
  }

  private buy(shop: ShopDef, item: ShopItemDef): void {
    void shop;
    if (this.money < item.price) {
      this.setMessage('Zu wenig Geld', true);
      return;
    }
    switch (item.effect) {
      case 'weapon': {
        const w: WeaponId = String(item.value ?? 'pistol') as WeaponId;
        if (this.weapon === w) {
          this.setMessage('Besitzt du bereits', true);
          return;
        }
        this.money -= item.price;
        const extra = this.weapon === 'none' ? 0 : ' (Waffe gewechselt)';
        this.weapon = w;
        this.weaponEquipped = true;
        this.ammo = Math.max(this.ammo, AMMO_ON_BUY);
        this.ownedItems[w] = (this.ownedItems[w] ?? 0) + 1;
        this.setMessage(`Gekauft: ${item.name}${extra}`);
        break;
      }
      case 'armor': {
        this.money -= item.price;
        this.ownedItems[item.id] = (this.ownedItems[item.id] ?? 0) + 1;
        this.setMessage(`Gekauft: ${item.name}`);
        break;
      }
      case 'medkit': {
        this.money -= item.price;
        this.ownedItems[item.id] = (this.ownedItems[item.id] ?? 0) + 1;
        this.setMessage(`Gekauft: ${item.name}`);
        break;
      }
      case 'ammo': {
        if (this.weapon === 'none') {
          this.setMessage('Erst eine Waffe kaufen', true);
          return;
        }
        this.money -= item.price;
        this.ammo += Number(item.value ?? AMMO_ON_BUY);
        this.ownedItems[item.id] = (this.ownedItems[item.id] ?? 0) + 1;
        this.setMessage(`Gekauft: Munition – jetzt ${this.ammo} Schuss`);
        break;
      }
      case 'speed': {
        this.money -= item.price;
        const sec = Number(item.value ?? 15);
        const f = SPEED_FACTORS[item.id] ?? 1.15;
        this.speedValue = f;
        this.speedUntil = performance.now() + sec * 1000;
        this.ownedItems[item.id] = (this.ownedItems[item.id] ?? 0) + 1;
        this.setMessage(`Gekauft: ${item.name} – Tempo +${Math.round((f - 1) * 100)} % für ${sec} s`);
        break;
      }
      case 'accent': {
        this.money -= item.price;
        this.accent = Number(item.value ?? 0x22e6ff);
        this.ownedItems[item.id] = (this.ownedItems[item.id] ?? 0) + 1;
        this.setMessage(`Gekauft: ${item.name}`);
        break;
      }
      case 'tuning': {
        if (this.ownedItems[item.id]) {
          this.setMessage('Bereits eingebaut', true);
          return;
        }
        this.money -= item.price;
        this.ownedItems[item.id] = 1;
        this.tuningPower = Math.max(this.tuningPower, Number(item.value ?? 1.1));
        this.onTuningChange?.(this.tuningPower);
        this.setMessage(`Eingebaut: ${item.name} – Motorleistung +${Math.round((this.tuningPower - 1) * 100)} %`);
        break;
      }
      case 'outfit': {
        if (this.outfitId === String(item.value)) {
          this.setMessage('Bereits angezogen', true);
          return;
        }
        this.money -= item.price;
        this.outfitId = String(item.value ?? 'default');
        this.ownedItems[item.id] = (this.ownedItems[item.id] ?? 0) + 1;
        this.onOutfitChange?.(this.outfitId);
        this.setMessage(`Angezogen: ${item.name}`);
        break;
      }
      default: {
        this.money -= item.price;
        this.ownedItems[item.id] = (this.ownedItems[item.id] ?? 0) + 1;
        this.setMessage(`Gekauft: ${item.name}`);
        break;
      }
    }
    this.renderPanel();
  }
}
