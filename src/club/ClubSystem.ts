// Nachtclub „Vanilla Unicorn": schmales Zunfthaus im Altstadt-Viertel mit
// Holo-Einhorn-Schild, Warteschlange und zwei Türsteher-Robotern. Das Innere
// (zwei Ebenen, Bühne, Bar, Sitznischen, VIP-Galerie mit Glasboden) ist ein
// eigener Chunk, der erst beim Betreten gebaut und geladen wird.

import * as THREE from 'three/webgpu';
import type { QualityLevel } from '../core/config';
import type { Input } from '../core/Input';
import type { BoxCollider } from '../world/TestTerrain';
import { CLUB_EXTERIOR_COLLIDERS, CLUB_SITE } from '../world/cityLayout';
import { ClubAudio } from './ClubAudio';

export { CLUB_EXTERIOR_COLLIDERS };

/** Club liegt in einem bestehenden Altstadt-Gebäude; der Eingang ist eine begehbare Türnische. */
export const CLUB = {
  site: CLUB_SITE,
  door: { x: CLUB_SITE.doorX, z: CLUB_SITE.z0 - 0.4 },
  entrance: { x: CLUB_SITE.doorX, z: CLUB_SITE.z0 - 2.2 },
  courier: { x: 640, z: 540 },
  prototype: { x: -420, z: 420 },
  origin: { x: 0, y: 300, z: 0 },
  hx: 20,
  hz: 30,
  hy: 9,
} as const;

export interface ClubCallbacks {
  getMoney(): number;
  setMoney(v: number): void;
  addMoney(n: number): void;
  spendMoney(n: number): boolean;
  getOutfit(): string;
  setOutfit(id: string): void;
  lockWeapons(lock: boolean): void;
  damagePlayer(dmg: number): void;
  getQuality(): QualityLevel;
  onInsideChange(inside: boolean): void;
  teleport(x: number, z: number, y?: number): void;
}

export interface ClubDebugInfo {
  inside: boolean;
  wristband: boolean;
  rep: number;
  quest: number;
  minigame: string;
  dancers: number;
  guests: number;
  dronesAlert: boolean;
  interiorBuilt: boolean;
  danceHits: number;
  raceHits: number;
  chaseTime: number;
  money: number;
}

interface ClubSave {
  money: number;
  rep: number;
  quest: number;
  wristband: boolean;
  outfit: string;
}

const DB_NAME = 'eldorado-club';
const STORE = 'state';
const SAVE_KEY = 'club';

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbLoad(): Promise<ClubSave | null> {
  const db = await openDb();
  if (!db) {
    try {
      const raw = localStorage.getItem('eldorado-club');
      return raw ? (JSON.parse(raw) as ClubSave) : null;
    } catch {
      return null;
    }
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(SAVE_KEY);
      req.onsuccess = () => resolve((req.result as ClubSave | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSave(data: ClubSave): Promise<void> {
  const db = await openDb();
  if (!db) {
    try {
      localStorage.setItem('eldorado-club', JSON.stringify(data));
    } catch {
      // Speichern optional
    }
    return;
  }
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(data, SAVE_KEY);
  } catch {
    // Speichern optional
  }
}

// ---------------------------------------------------------------- Geometrie-Puffer

class Buf {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];

  private quad(
    ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number, dx: number, dy: number, dz: number,
    nx: number, ny: number, nz: number, r: number, g: number, b: number,
  ): void {
    const P = this.pos, N = this.nor, C = this.col;
    P.push(ax, ay, az, bx, by, bz, cx, cy, cz, ax, ay, az, cx, cy, cz, dx, dy, dz);
    for (let i = 0; i < 6; i++) {
      N.push(nx, ny, nz);
      C.push(r, g, b);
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

function makeEl(id: string, css: string): HTMLDivElement {
  const d = document.createElement('div');
  d.id = id;
  d.style.cssText = css;
  document.body.appendChild(d);
  return d;
}

const PANEL_CSS = [
  'position:fixed', 'right:24px', 'top:50%', 'transform:translateY(-50%)', 'width:330px',
  'max-width:calc(100vw - 32px)', 'background:rgba(16, 8, 30, 0.94)',
  'border:1px solid rgba(255, 120, 220, 0.4)', 'border-radius:12px', 'padding:16px 18px 14px',
  'color:#f6ecff', 'font-family:"Segoe UI","Helvetica Neue",Arial,sans-serif', 'font-size:13px',
  'line-height:1.45', 'z-index:30', 'pointer-events:auto', 'box-shadow:0 12px 44px rgba(0,0,0,0.6)',
  'backdrop-filter:blur(8px)', 'display:none', 'user-select:none',
].join(';');

const HIDDEN = 'display:none';

interface Guest {
  x: number; z: number; y: number; yaw: number;
  phase: number; speed: number; sit: boolean;
  homeX: number; homeZ: number; vip: boolean;
}

interface Dancer {
  root: THREE.Group; hips: THREE.Group; torso: THREE.Group; head: THREE.Group;
  armL: THREE.Group; armR: THREE.Group; legL: THREE.Group; legR: THREE.Group;
  phase: number; style: number;
}

interface Drone {
  group: THREE.Group; x: number; y: number; z: number; lastHit: number;
}

const DANCER_COSTUMES = [
  { suit: 0xff5ad6, trim: 0x39e6ff, skin: 0xf2c9a0, hair: 0x39e6ff },
  { suit: 0x39e6ff, trim: 0xffd23f, skin: 0xe0ac7e, hair: 0xff5ad6 },
  { suit: 0xb06bff, trim: 0xfff0a0, skin: 0xf7d7b8, hair: 0x2b1b3d },
  { suit: 0xffd23f, trim: 0xff5ad6, skin: 0x9a6642, hair: 0x39e6ff },
];

const DRINKS = [
  { id: 'slush', name: 'Frucht-Slush', price: 12, desc: 'Sprint +35 % für 30 s', buff: 'sprint' as const, factor: 1.35, ms: 30000 },
  { id: 'limo', name: 'Limo-Wolke', price: 10, desc: 'Sprunghöhe +30 % für 30 s', buff: 'jump' as const, factor: 1.3, ms: 30000 },
  { id: 'energie', name: 'Energie-Konsole', price: 15, desc: 'Sprint +25 % für 25 s', buff: 'sprint' as const, factor: 1.25, ms: 25000 },
  { id: 'wodka', name: 'Blaubeer-Wodka (Alkohol)', price: 18, desc: '60 s Schwanken: der Schritt weicht aus, die Kamera kippt', buff: 'weave' as const, factor: 1, ms: 60000 },
  { id: 'rum', name: 'Feuer-Rum (Alkohol)', price: 20, desc: '60 s Drehschwindel: die Sicht schwankt, Tempo −20 %', buff: 'spin' as const, factor: 0.8, ms: 60000 },
];

export type DrunkType = 'none' | 'weave' | 'spin';

const DANCE_KEYS = ['KeyA', 'KeyS', 'KeyD'];
const DANCE_KEY_LABEL: Record<string, string> = { KeyA: '◀ A', KeyS: '▼ S', KeyD: '▶ D' };

export class ClubSystem {
  readonly exteriorGroup = new THREE.Group();
  readonly audio = new ClubAudio();

  private readonly cb: ClubCallbacks;
  private interiorGroup: THREE.Group | null = null;
  private interiorBoxes: BoxCollider[] = [];
  private interiorAttached = false;

  private inside = false;
  private wristband = false;
  private rep = 0;
  private quest = 0;
  private chaseTime = 0;
  private dronesAlert = false;
  private minigame: 'none' | 'dance' | 'race' = 'none';
  private panelMode: 'none' | 'bar' = 'none';
  private msg = '';
  private msgUntil = 0;

  // Spielerposition (letzter Frame) und Nähe-Flags
  private px = 0; private py = 0; private pz = 0;
  private near = { door: false, doorZone: false, exit: false, bar: false, owner: false, dance: false, console: false, courier: false, prototype: false };

  // Buffs
  private sprintUntil = 0; private sprintFactor = 1;
  private jumpUntil = 0; private jumpBuffFactor = 1;
  private drunkUntil = 0; private drunkType: DrunkType = 'none';

  // Tanz-Minispiel
  private dance = {
    active: false, startBeat: 0, index: 0, hits: 0, keys: [] as string[], over: false, overUntil: 0, result: '',
  };
  // Drohnenrennen
  private race = {
    active: false, x: 0, z: 12, t: 0, nextRing: 0, hits: 0, over: false, overUntil: 0, result: '', rings: [] as Array<{ x: number; z: number }>,
  };

  // Visuals
  private visBarsMesh: THREE.InstancedMesh | null = null;
  private mirrorBall: THREE.Mesh | null = null;
  private smoke: THREE.Mesh[] = [];
  private cones: THREE.Mesh[] = [];
  private holoSign: THREE.Mesh | null = null;
  private queueGroup: THREE.Group | null = null;
  private doormen: THREE.Group[] = [];
  private guests: Guest[] = [];
  private guestTorso: THREE.InstancedMesh | null = null;
  private guestHead: THREE.InstancedMesh | null = null;
  private guestLegs: THREE.InstancedMesh | null = null;
  private dancers: Dancer[] = [];
  private bartender: THREE.Group | null = null;
  private owner: THREE.Group | null = null;
  private dj: THREE.Group | null = null;
  private drones: Drone[] = [];
  private raceDrone: THREE.Group | null = null;
  private raceRings: THREE.InstancedMesh | null = null;
  private taxi: THREE.Group | null = null;
  private taxiAngle = 0;
  private markerCourier: THREE.Mesh | null = null;
  private markerPrototype: THREE.Mesh | null = null;
  private markerOwner: THREE.Mesh | null = null;
  private frameCount = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  // DOM
  private readonly statusEl: HTMLDivElement;
  private readonly panelEl: HTMLDivElement;
  private readonly panelTitle: HTMLDivElement;
  private readonly panelList: HTMLDivElement;
  private readonly panelMsg: HTMLDivElement;
  private readonly miniEl: HTMLDivElement;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor(cb: ClubCallbacks) {
    this.cb = cb;
    this.exteriorGroup.name = 'ClubExterior';
    this.buildExterior();
    this.statusEl = makeEl(
      'club-status',
      'position:fixed;left:14px;top:216px;z-index:6;min-width:220px;max-width:330px;padding:9px 13px;border-radius:10px;' +
        'background:rgba(18,8,34,0.72);border:1px solid rgba(255,120,220,0.3);color:#f6ecff;font:12px/1.45 "Segoe UI",Arial,sans-serif;' +
        'pointer-events:none;display:none;text-shadow:0 1px 2px rgba(0,0,0,0.5);backdrop-filter:blur(6px)',
    );
    this.panelEl = makeEl('club-panel', PANEL_CSS);
    this.panelEl.addEventListener('mousedown', (e) => e.stopPropagation());
    const head = document.createElement('div');
    head.style.cssText = 'font-size:17px;font-weight:800;letter-spacing:0.04em;color:#ff7ae6;margin-bottom:6px';
    this.panelTitle = head;
    const list = document.createElement('div');
    this.panelList = list;
    const msg = document.createElement('div');
    msg.style.cssText = 'min-height:18px;margin-top:8px;font-size:12px;font-weight:600;color:#39e6ff';
    this.panelMsg = msg;
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Schliessen (Esc)';
    close.style.cssText =
      'margin-top:10px;width:100%;padding:8px 12px;border-radius:8px;border:1px solid rgba(255,120,220,0.35);' +
      'background:rgba(255,120,220,0.12);color:#f6ecff;font:600 13px "Segoe UI",Arial,sans-serif;cursor:pointer';
    close.addEventListener('click', (e) => {
      e.preventDefault();
      this.closePanel();
    });
    this.panelEl.append(head, list, msg, close);
    this.miniEl = makeEl(
      'club-minigame',
      'position:fixed;left:50%;top:84px;transform:translateX(-50%);z-index:31;min-width:300px;max-width:92vw;padding:14px 22px;border-radius:14px;' +
        'background:rgba(16,8,30,0.92);border:1px solid rgba(57,230,255,0.5);color:#f6ecff;text-align:center;' +
        'font:600 16px/1.5 "Segoe UI",Arial,sans-serif;display:none;pointer-events:none;box-shadow:0 10px 34px rgba(0,0,0,0.55)',
    );
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        if (this.panelMode !== 'none') this.closePanel();
      }
    });
    void this.loadSave();
  }

  // ================================================================ Aussenbereich

  private buildExterior(): void {
    const S = CLUB_SITE;
    const o = new Buf();
    const g = new Buf();
    const gx = this.exteriorGroup;
    const z0 = S.z0;
    const z1 = S.z1;
    const x0 = S.x0;
    const x1 = S.x1;
    const h = S.h;
    const top = h + 1.4;

    // --- Zunfthaus-Körper (Altstadt-Optik) mit offener Türnische an der Vorderseite.
    const wallCol = 0xd9b892;
    const timber = 0x3a2418;
    const roofCol = 0x5a2f3a;
    // Seitenteile links/rechts der Tür.
    o.box(x0, S.doorX - S.doorHalf, 0, h, z0, z1, wallCol);
    o.box(S.doorX + S.doorHalf, x1, 0, h, z0, z1, wallCol);
    // Oberer Teil über der Tür.
    o.box(S.doorX - S.doorHalf, S.doorX + S.doorHalf, 3.4, h, z0, z1, wallCol);
    // Hinterer Teil hinter der Nische.
    o.box(x0, x1, 0, h, z0 + S.recess, z1, wallCol);
    // Dach + Gauben.
    o.box(x0 - 0.5, x1 + 0.5, h, top, z0 - 0.5, z1 + 0.5, roofCol);
    o.box(x0 - 0.2, x1 + 0.2, top, top + 0.5, z0 - 0.2, z1 + 0.2, 0x2a1620);
    // Fachwerk an der Front.
    for (const bx of [x0 + 0.3, S.doorX - 3.2, S.doorX + 3.2, x1 - 0.3]) {
      if (bx > S.doorX - S.doorHalf - 0.4 && bx < S.doorX + S.doorHalf + 0.4) continue;
      o.box(bx - 0.2, bx + 0.2, 0, h, z0 - 0.14, z0, timber);
    }
    for (const by of [4.0, 7.4, 10.8, 14.2]) {
      if (by < h) o.box(x0, x1, by - 0.18, by + 0.18, z0 - 0.16, z0, timber);
    }
    // Warme Fenster an der Front und an den Seiten.
    for (let wy = 5.2; wy < h - 2.2; wy += 3.4) {
      for (const fx of [x0 + (S.doorX - x0) * 0.28, S.doorX + (x1 - S.doorX) * 0.72]) {
        g.box(fx - 0.7, fx + 0.7, wy - 0.8, wy + 0.8, z0 - 0.1, z0 + 0.02, 0xffd9a0);
        o.box(fx - 0.84, fx + 0.84, wy - 0.95, wy - 0.8, z0 - 0.16, z0 + 0.02, timber);
      }
      g.box(x0 - 0.04, x0 + 0.04, wy - 0.6, wy + 0.6, S.building.z - 1.2, S.building.z + 1.2, 0xffd9a0);
      g.box(x1 - 0.04, x1 + 0.04, wy - 0.6, wy + 0.6, S.building.z - 1.2, S.building.z + 1.2, 0xffd9a0);
    }

    // --- Begehbare Türnische mit futuristischem Portal (Kontrast zum alten Haus).
    const dz0 = z0 + S.recess;
    o.box(S.doorX - S.doorHalf, S.doorX - S.doorHalf + 0.14, 0, 3.4, z0, dz0, 0x1c1330);
    o.box(S.doorX + S.doorHalf - 0.14, S.doorX + S.doorHalf, 0, 3.4, z0, dz0, 0x1c1330);
    o.box(S.doorX - S.doorHalf, S.doorX + S.doorHalf, 3.25, 3.4, z0, dz0, 0x1c1330);
    g.box(S.doorX - 0.08, S.doorX + 0.08, 0, 3.3, dz0 - 0.06, dz0, 0xff5ad6);
    g.box(S.doorX - S.doorHalf, S.doorX + S.doorHalf, 0.0, 0.06, z0 - 0.04, dz0, 0xff7ae6);
    const portal = new THREE.Mesh(
      new THREE.PlaneGeometry(S.doorHalf * 2 - 0.2, 3.2),
      new THREE.MeshBasicMaterial({ color: 0xff5ad6, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    );
    portal.name = 'ClubPortal';
    portal.position.set(S.doorX, 1.65, dz0 - 0.08);
    gx.add(portal);
    // Neonbogen um den Eingang.
    g.box(S.doorX - S.doorHalf - 0.2, S.doorX - S.doorHalf - 0.05, 0, 3.8, z0 - 0.18, z0 - 0.04, 0xff5ad6);
    g.box(S.doorX + S.doorHalf + 0.05, S.doorX + S.doorHalf + 0.2, 0, 3.8, z0 - 0.18, z0 - 0.04, 0x39e6ff);
    g.box(S.doorX - S.doorHalf - 0.2, S.doorX + S.doorHalf + 0.2, 3.65, 3.95, z0 - 0.18, z0 - 0.04, 0xb06bff);

    // --- Warteschlange vor dem Haus (auf dem Gehsteig).
    const qz = z0 - 2.0;
    for (let i = 0; i < 5; i++) {
      const bx = S.doorX + 4.2 + i * 2.2;
      o.box(bx - 0.09, bx + 0.09, 0, 1.1, qz - 0.09, qz + 0.09, 0xb9c4cf);
      o.box(bx - 0.22, bx + 0.22, 1.08, 1.16, qz - 0.2, qz + 0.2, 0x39e6ff);
      if (i < 4) g.box(bx, bx + 2.2, 0.92, 0.97, qz - 0.03, qz + 0.03, 0xff5ad6);
    }

    const opaqueMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.08 });
    const opaque = new THREE.Mesh(o.build(), opaqueMat);
    opaque.name = 'ClubFacade';
    opaque.castShadow = true;
    opaque.receiveShadow = true;
    const glow = new THREE.Mesh(g.build(), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    glow.name = 'ClubFacadeNeon';
    gx.add(opaque, glow);

    // --- Holo-Einhorn-Schild über dem Eingang (eigenes, simples Canvas-Design).
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 384;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 512, 384);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#39e6ff';
      ctx.lineWidth = 8;
      ctx.shadowColor = '#39e6ff';
      ctx.shadowBlur = 20;
      ctx.strokeRect(22, 22, 468, 340);
      ctx.strokeStyle = '#ff7ae6';
      ctx.shadowColor = '#ff7ae6';
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.moveTo(300, 250); ctx.lineTo(276, 300); ctx.lineTo(246, 296);
      ctx.moveTo(300, 250); ctx.lineTo(320, 196); ctx.lineTo(296, 152);
      ctx.moveTo(296, 152); ctx.lineTo(238, 150); ctx.lineTo(196, 186);
      ctx.lineTo(190, 226); ctx.lineTo(228, 240); ctx.lineTo(272, 232); ctx.lineTo(320, 196);
      ctx.moveTo(272, 232); ctx.lineTo(300, 250);
      ctx.stroke();
      ctx.strokeStyle = '#ffe066';
      ctx.shadowColor = '#ffe066';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(286, 148); ctx.lineTo(328, 78); ctx.lineTo(310, 144);
      ctx.stroke();
      ctx.strokeStyle = '#39e6ff';
      ctx.shadowColor = '#39e6ff';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(300, 152); ctx.quadraticCurveTo(356, 168, 344, 214);
      ctx.moveTo(310, 178); ctx.quadraticCurveTo(372, 200, 350, 250);
      ctx.moveTo(304, 208); ctx.quadraticCurveTo(352, 236, 332, 280);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(248, 186, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#f6ecff';
      ctx.font = '800 50px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('VANILLA', 256, 332);
      ctx.font = '700 26px "Segoe UI", Arial, sans-serif';
      ctx.fillStyle = '#ff9df0';
      ctx.fillText('UNICORN', 256, 360);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const signMat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    });
    const signW = Math.min(7.5, S.building.w * 0.72);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(signW, signW * 0.75), signMat);
    sign.name = 'ClubHoloSign';
    sign.position.set(S.doorX, Math.min(h - 1.6, 7.6), z0 - 0.28);
    sign.rotation.y = Math.PI;
    gx.add(sign);
    this.holoSign = sign;
    // Schildhalterung.
    o.box(S.doorX - 0.9, S.doorX + 0.9, Math.min(h - 1.0, 9.6), Math.min(h - 0.6, 10.0), z0 - 0.5, z0, timber);

    // --- Zwei Türsteher-Roboter links und rechts der Tür.
    const robotMat = new THREE.MeshStandardMaterial({ color: 0x2a3350, roughness: 0.4, metalness: 0.6 });
    const robotTrim = new THREE.MeshStandardMaterial({ color: 0x111726, roughness: 0.5, metalness: 0.4 });
    const visorMat = new THREE.MeshBasicMaterial({ color: 0xff3b6b, toneMapped: false });
    const buildRobot = (x: number, z: number, yaw: number): THREE.Group => {
      const r = new THREE.Group();
      r.position.set(x, 0, z);
      r.rotation.y = yaw;
      const add = (geo: THREE.BufferGeometry, mat: THREE.Material, px: number, py: number, pz: number): void => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(px, py, pz);
        m.castShadow = true;
        r.add(m);
      };
      add(new THREE.BoxGeometry(0.85, 1.0, 0.5), robotMat, 0, 0.55, 0);
      add(new THREE.BoxGeometry(1.15, 1.15, 0.62), robotMat, 0, 1.65, 0);
      add(new THREE.BoxGeometry(0.55, 0.5, 0.5), robotMat, 0, 2.5, 0);
      add(new THREE.BoxGeometry(0.5, 0.12, 0.06), visorMat, 0, 2.52, 0.27);
      add(new THREE.BoxGeometry(0.9, 0.18, 0.08), robotTrim, 0, 1.85, 0.34);
      add(new THREE.BoxGeometry(0.24, 1.0, 0.24), robotTrim, -0.72, 1.5, 0.05);
      add(new THREE.BoxGeometry(0.24, 1.0, 0.24), robotTrim, 0.72, 1.5, 0.05);
      return r;
    };
    const d1 = buildRobot(S.doorX - 2.2, z0 - 0.7, Math.PI);
    const d2 = buildRobot(S.doorX + 2.2, z0 - 0.7, Math.PI);
    gx.add(d1, d2);
    this.doormen = [d1, d2];

    // --- Warteschlange: 5 Gäste (Instancing).
    const qCount = 5;
    const wrapMat = new THREE.MeshStandardMaterial({ roughness: 0.7 });
    const qt = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.22, 0.5, 3, 8), wrapMat, qCount);
    const qh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 10, 8), new THREE.MeshStandardMaterial({ color: 0xf2c9a0, roughness: 0.8 }), qCount);
    const ql = new THREE.InstancedMesh(new THREE.BoxGeometry(0.34, 0.8, 0.28), new THREE.MeshStandardMaterial({ color: 0x1c2532, roughness: 0.8 }), qCount);
    const qColors = [0xff5ad6, 0x39e6ff, 0xffd23f, 0xb06bff, 0x7cff6b];
    const q = new THREE.Group();
    q.name = 'ClubQueue';
    for (let i = 0; i < qCount; i++) {
      const gxPos = S.doorX + 5.2 + i * 2.2;
      const gzPos = qz - 0.7;
      this.dummy.position.set(gxPos, 1.1, gzPos);
      this.dummy.rotation.set(0, Math.PI, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      qt.setMatrixAt(i, this.dummy.matrix);
      qt.setColorAt(i, this.tmpColor.setHex(qColors[i] ?? 0xff5ad6));
      this.dummy.position.set(gxPos, 1.68, gzPos);
      this.dummy.updateMatrix();
      qh.setMatrixAt(i, this.dummy.matrix);
      this.dummy.position.set(gxPos, 0.42, gzPos);
      this.dummy.updateMatrix();
      ql.setMatrixAt(i, this.dummy.matrix);
    }
    for (const m of [qt, qh, ql]) {
      m.castShadow = true;
      m.frustumCulled = false;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      q.add(m);
    }
    gx.add(q);
    this.queueGroup = q;
  }

  // ================================================================ Innen-Chunk (lazy)

  private buildInterior(): void {
    if (this.interiorGroup) return;
    const grp = new THREE.Group();
    grp.name = 'ClubInterior';
    grp.position.set(CLUB.origin.x, CLUB.origin.y, CLUB.origin.z);
    grp.visible = false;
    // In die Szene hängen (über die Aussen-Gruppe), damit der Innenraum auch gerendert wird.
    this.exteriorGroup.add(grp);
    this.interiorGroup = grp;

    const o = new Buf();
    const g = new Buf();
    const gl = new Buf();
    const C: BoxCollider[] = [];
    const coll = (minX: number, maxX: number, minZ: number, maxZ: number, bottom: number, top: number): void => {
      C.push({ minX, maxX, minZ, maxZ, bottom: bottom + CLUB.origin.y, top: top + CLUB.origin.y });
    };

    // Boden + Kollision.
    o.box(-20, 20, -0.4, 0, -30, 30, 0x17112b);
    coll(-20, 20, -30, 30, -2, 0);
    // Neon-Gitter auf der Tanzfläche.
    for (let x = -9; x <= 9; x += 2) g.box(x - 0.05, x + 0.05, 0.01, 0.04, -19, 5, x % 4 === 0 ? 0xff5ad6 : 0x39e6ff);
    for (let z = -19; z <= 5; z += 2) g.box(-9, 9, 0.01, 0.04, z - 0.05, z + 0.05, z % 4 === 0 ? 0x39e6ff : 0xff5ad6);

    // Wände (Südwand mit Türöffnung x -2..2).
    o.box(-20, 20, 0, 9, -30, -29.4, 0x1d1638);
    o.box(-20, -2, 0, 9, 29.4, 30, 0x1d1638);
    o.box(2, 20, 0, 9, 29.4, 30, 0x1d1638);
    o.box(-20, -19.4, 0, 9, -30, 30, 0x1d1638);
    o.box(19.4, 20, 0, 9, -30, 30, 0x1d1638);
    coll(-20, 20, -30, -29.4, 0, 9);
    coll(-20, -2, 29.4, 30, 0, 9);
    coll(2, 20, 29.4, 30, 0, 9);
    coll(-20, -19.4, -30, 30, 0, 9);
    coll(19.4, 20, -30, 30, 0, 9);
    // Decke.
    o.box(-20, 20, 8.7, 9, -30, 30, 0x120e24);
    g.box(-19, 19, 8.55, 8.7, -29, -28.4, 0xb06bff);
    g.box(-19, 19, 8.55, 8.7, 28.4, 29, 0x39e6ff);

    // Wandleuchten.
    for (let z = -26; z <= 26; z += 8) {
      g.box(-19.43, -19.35, 4.2, 4.5, z - 1.4, z + 1.4, 0xff5ad6);
      g.box(19.35, 19.43, 4.2, 4.5, z - 1.4, z + 1.4, 0x39e6ff);
    }
    for (let x = -16; x <= 16; x += 8) g.box(x - 1.4, x + 1.4, 5.2, 5.5, -29.38, -29.3, x % 16 === 0 ? 0x39e6ff : 0xb06bff);

    // Bühne (Nordseite) mit Stufe.
    o.box(-12, 12, 0, 0.9, -29.4, -20, 0x2b1d55);
    o.box(-12, 12, 0, 0.45, -20, -19.2, 0x3a2560);
    coll(-12, 12, -29.4, -20, 0, 0.9);
    coll(-12, 12, -20, -19.2, 0, 0.45);
    g.box(-12, 12, 0.86, 0.95, -20.05, -19.9, 0xff5ad6);
    // LED-Rückwand + Lichtbögen.
    g.box(-11, 11, 1.2, 7.4, -29.38, -29.2, 0x2a1048);
    for (let i = 0; i < 9; i++) {
      const x0 = -10 + i * 2.4;
      g.box(x0, x0 + 0.16, 1.4, 7.0, -29.2, -29.05, i % 2 === 0 ? 0xff5ad6 : 0x39e6ff);
    }
    for (const sx of [-10.5, 10.5]) {
      o.box(sx - 0.7, sx + 0.7, 0.9, 3.2, -20.6, -19.4, 0x141024);
      g.box(sx - 0.45, sx + 0.45, 1.3, 2.8, -19.45, -19.38, 0xb06bff);
    }

    // Bar (Ostseite) + Rückwand.
    o.box(15.2, 16.8, 0, 1.05, -12, 8, 0x2a1d52);
    o.box(19.0, 19.4, 0, 6.5, -13, 9, 0x1a1233);
    coll(15.2, 16.8, -12, 8, 0, 1.05);
    g.box(15.15, 15.22, 0.15, 0.95, -11.8, 7.8, 0xff7ae6);
    g.box(15.05, 16.95, 1.06, 1.12, -12, 8, 0x39e6ff);
    for (let z = -11; z <= 7; z += 2) {
      g.box(19.0, 19.08, 1.8, 4.6, z - 0.5, z + 0.5, z % 4 === 0 ? 0x39e6ff : 0xff5ad6);
      g.box(18.9, 19.05, 2.4, 3.9, z - 0.3, z + 0.3, 0xfff0a0);
    }

    // Sitznischen (West- und Ostseite).
    for (const [bx0, bx1, bz] of [[-19, -16.8, 25], [14, 17, 17], [14, 17, 23]] as Array<[number, number, number]>) {
      const east = bx0 > 0;
      o.box(bx0, bx1, 0, 0.55, bz - 1.8, bz + 1.8, east ? 0x3a1d5e : 0x2a1d52);
      g.box(bx0, bx1, 0.55, 0.62, bz - 1.8, bz + 1.8, east ? 0xff5ad6 : 0x39e6ff);
      const tx = east ? bx0 - 1.6 : bx1 + 1.6;
      o.box(tx - 0.55, tx + 0.55, 0, 0.92, bz - 0.55, bz + 0.55, 0x241a44);
      g.box(tx - 0.4, tx + 0.4, 0.92, 0.97, bz - 0.4, bz + 0.4, 0xb06bff);
      coll(bx0, bx1, bz - 1.8, bz + 1.8, 0, 0.55);
      coll(tx - 0.55, tx + 0.55, bz - 0.55, bz + 0.55, 0, 0.97);
    }

    // DJ-Kanzel (Nordost).
    o.box(12, 17, 0, 1.2, -29.4, -24, 0x261b4d);
    o.box(12, 17, 0, 0.6, -24, -23.2, 0x352366);
    coll(12, 17, -29.4, -24, 0, 1.2);
    coll(12, 17, -24, -23.2, 0, 0.6);
    g.box(12.2, 16.8, 1.2, 1.28, -25.2, -24.1, 0x39e6ff);
    g.box(12.4, 14.2, 1.3, 1.34, -26.2, -24.6, 0xff5ad6);
    g.box(14.8, 16.6, 1.3, 1.34, -26.2, -24.6, 0xffd23f);

    // Arcade-Konsole für das Drohnenrennen.
    o.box(9.8, 11.2, 0, 1.0, 11.4, 12.6, 0x241a44);
    g.box(10.0, 11.0, 1.0, 1.5, 11.5, 11.7, 0x39e6ff);
    g.box(10.05, 10.95, 1.1, 1.4, 11.68, 11.72, 0xff5ad6);
    coll(9.8, 11.2, 11.4, 12.6, 0, 1.5);

    // VIP-Galerie (Westseite, obere Ebene) mit Glasboden.
    coll(-20, -13, -29.4, 9.4, 4.5, 4.6);
    g.box(-20, -13, 4.42, 4.45, 9.4, 9.55, 0x39e6ff);
    g.box(-13.15, -13, 4.42, 4.45, -29.4, 9.4, 0x39e6ff);
    // Geländer.
    gl.box(-13.12, -12.9, 4.6, 5.6, -29.4, 9.4, 0x39e6ff);
    gl.box(-17.5, -13.1, 4.6, 5.6, 9.15, 9.4, 0x39e6ff);
    coll(-13.12, -12.9, -29.4, 9.4, 4.6, 5.6);
    coll(-17.5, -13.1, 9.15, 9.4, 4.6, 5.6);
    // Treppe: 12 Stufen von z = 16 bis 9.4, x -19.5..-17.5.
    for (let i = 0; i < 12; i++) {
      const z1 = 16 - i * 0.55;
      const z0 = z1 - 0.55;
      const top = ((i + 1) / 12) * 4.6;
      o.box(-19.5, -17.5, 0, top, z0, z1, i % 2 === 0 ? 0x3a2560 : 0x2b1d55);
      g.box(-19.5, -17.5, top, top + 0.04, z0, z0 + 0.08, i % 2 === 0 ? 0xff5ad6 : 0x39e6ff);
      coll(-19.5, -17.5, z0, z1, 0, top);
    }
    // VIP-Sofas und Tisch.
    o.box(-19.8, -18.6, 4.6, 5.3, -10, -4, 0x3a1d5e);
    o.box(-18.2, -17.2, 4.6, 5.15, -7.5, -6.5, 0x241a44);
    g.box(-19.8, -18.6, 5.3, 5.38, -10, -4, 0xb06bff);

    // Eingangstür innen + Schwelle.
    g.box(-2.05, -1.85, 0, 3.6, 28.9, 29.2, 0xff5ad6);
    g.box(1.85, 2.05, 0, 3.6, 28.9, 29.2, 0x39e6ff);
    g.box(-2.05, 2.05, 3.6, 3.85, 28.9, 29.2, 0xb06bff);

    // --- Meshes
    const opaque = new THREE.Mesh(o.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.15 }));
    opaque.name = 'ClubInteriorOpaque';
    opaque.receiveShadow = true;
    opaque.castShadow = true;
    const glow = new THREE.Mesh(g.build(), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    glow.name = 'ClubInteriorNeon';
    const glass = new THREE.Mesh(
      gl.build(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.1, metalness: 0.3, transparent: true, opacity: 0.28, depthWrite: false }),
    );
    glass.name = 'ClubInteriorGlass';
    grp.add(opaque, glow, glass);

    // Lichtquellen (5 echte Lichter, Rest ist Emissive).
    const addLight = (color: number, x: number, y: number, z: number, intensity: number, dist: number): void => {
      const l = new THREE.PointLight(color, intensity, dist, 1.6);
      l.position.set(x, y, z);
      grp.add(l);
    };
    addLight(0xff5ad6, 0, 6.5, -24, 55, 30);
    addLight(0x39e6ff, 0, 6.5, -8, 45, 28);
    addLight(0xb06bff, 15, 4.5, -2, 32, 20);
    addLight(0x39e6ff, -16, 7.5, -10, 32, 20);
    addLight(0xffd9f0, 0, 4.5, 24, 26, 18);
    // Grundhelligkeit, damit der Raum auch ohne Schattenwurf klar sichtbar ist.
    grp.add(new THREE.HemisphereLight(0xc4b2ff, 0x2a1a44, 1.7));

    // Spiegelkugel.
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.9, 16, 12),
      new THREE.MeshStandardMaterial({ color: 0xd9c7ff, metalness: 0.9, roughness: 0.12, emissive: 0x554477, emissiveIntensity: 0.8 }),
    );
    ball.position.set(0, 7.6, -8);
    ball.name = 'ClubMirrorBall';
    grp.add(ball);
    this.mirrorBall = ball;

    // Musik-Visualizer (16 Balken, ein InstancedMesh).
    const bars = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.22, 1, 0.22),
      new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
      16,
    );
    bars.name = 'ClubVisualizer';
    bars.frustumCulled = false;
    for (let i = 0; i < 16; i++) {
      bars.setColorAt(i, this.tmpColor.setHex(i % 3 === 0 ? 0xff5ad6 : i % 3 === 1 ? 0x39e6ff : 0xb06bff));
    }
    if (bars.instanceColor) bars.instanceColor.needsUpdate = true;
    grp.add(bars);
    this.visBarsMesh = bars;

    // Rauch (3 transparente Flächen) und Lichtkegel (nur Mittel/Hoch).
    const smokeMat = new THREE.MeshBasicMaterial({ color: 0xb06bff, transparent: true, opacity: 0.09, depthWrite: false, side: THREE.DoubleSide });
    for (let i = 0; i < 3; i++) {
      const sm = new THREE.Mesh(new THREE.PlaneGeometry(13, 13), smokeMat);
      sm.rotation.x = -Math.PI / 2;
      sm.position.set((i - 1) * 4, 0.35 + i * 0.05, -8 - i * 2);
      sm.name = 'ClubSmoke';
      grp.add(sm);
      this.smoke.push(sm);
    }
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xff9df0, transparent: true, opacity: 0.07, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    });
    for (const [cx, cz, col] of [[-5, -14, 0xff5ad6], [5, -10, 0x39e6ff], [0, -3, 0xb06bff]] as Array<[number, number, number]>) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(3.6, 8.2, 16, 1, true), coneMat.clone());
      (cone.material as THREE.MeshBasicMaterial).color.setHex(col);
      cone.position.set(cx, 4.3, cz);
      cone.name = 'ClubLightCone';
      grp.add(cone);
      this.cones.push(cone);
    }

    // Gäste (Instancing, 3 Animations-LODs).
    this.buildGuests(grp);
    // Tänzer auf der Bühne (Skelett-Hierarchien).
    this.buildDancers(grp);
    // Barkeeper, DJ, Besitzerin.
    this.bartender = this.buildHumanoid(grp, 0x2fe0d0, 0x1c2532, 0xf2c9a0, 0xff7ae6, 18, 0, 0, -Math.PI / 2);
    this.dj = this.buildHumanoid(grp, 0xff3fd0, 0x1c2532, 0xe0ac7e, 0x39e6ff, 14.6, 1.2, -26.3, Math.PI);
    this.owner = this.buildHumanoid(grp, 0xffd23f, 0x241a44, 0xf7d7b8, 0xb06bff, -16.4, 4.6, -4.5, Math.PI / 2);
    const ownerRing = new THREE.Mesh(
      new THREE.CylinderGeometry(1.5, 1.5, 0.06, 24, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    );
    ownerRing.position.set(-16.4, 4.66, -4.5);
    grp.add(ownerRing);
    this.markerOwner = ownerRing;

    // Sicherheitsdrohnen (3).
    const droneBody = new THREE.MeshStandardMaterial({ color: 0x1c2532, roughness: 0.4, metalness: 0.6 });
    for (let i = 0; i < 3; i++) {
      const dg = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.22, 0.55), droneBody);
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.08, 0.08), new THREE.MeshBasicMaterial({ color: 0xff3b4e, toneMapped: false }));
      eye.position.set(0, 0, 0.3);
      dg.add(body, eye);
      dg.position.set(i * 2 - 2, 6, -24);
      dg.visible = false;
      grp.add(dg);
      this.drones.push({ group: dg, x: i * 2 - 2, y: 6, z: -24, lastHit: 0 });
    }

    // Drohnenrennen: Ringe + Renn-Drohne.
    this.race.rings = [
      { x: -5, z: 8 }, { x: 4, z: 4.5 }, { x: -2, z: 1 }, { x: 6, z: -2.5 }, { x: 0, z: -6 }, { x: -6, z: -9.5 }, { x: 3, z: -13 },
    ];
    const rings = new THREE.InstancedMesh(
      new THREE.TorusGeometry(1.45, 0.08, 6, 20),
      new THREE.MeshBasicMaterial({ color: 0x39e6ff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      7,
    );
    rings.name = 'ClubRaceRings';
    rings.frustumCulled = false;
    rings.visible = false;
    for (let i = 0; i < 7; i++) {
      rings.setColorAt(i, this.tmpColor.setHex(0x39e6ff));
    }
    if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
    grp.add(rings);
    this.raceRings = rings;

    const rd = new THREE.Group();
    const rdBody = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffd23f, toneMapped: false }));
    const rdGlow = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.5), new THREE.MeshBasicMaterial({ color: 0x39e6ff, toneMapped: false }));
    rd.add(rdBody, rdGlow);
    rd.visible = false;
    grp.add(rd);
    this.raceDrone = rd;

    this.interiorBoxes = C;
  }

  private buildGuests(grp: THREE.Group): void {
    const count = 24;
    const torso = new THREE.InstancedMesh(
      new THREE.CapsuleGeometry(0.22, 0.5, 3, 8),
      new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0.05 }),
      count,
    );
    const head = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.17, 10, 8),
      new THREE.MeshStandardMaterial({ roughness: 0.8 }),
      count,
    );
    const legs = new THREE.InstancedMesh(
      new THREE.CapsuleGeometry(0.09, 0.5, 2, 6),
      new THREE.MeshStandardMaterial({ roughness: 0.8 }),
      count * 2,
    );
    torso.name = 'ClubGuestTorsos';
    head.name = 'ClubGuestHeads';
    legs.name = 'ClubGuestLegs';
    for (const m of [torso, head, legs]) {
      m.frustumCulled = false;
      m.castShadow = true;
      grp.add(m);
    }
    const jackets = [0xff5ad6, 0x39e6ff, 0xffd23f, 0xb06bff, 0x7cff6b, 0xff8a3d, 0xe8eef2, 0xff3fd0];
    const skins = [0xf2c9a0, 0xe0ac7e, 0xc68a5e, 0x9a6642, 0xf7d7b8, 0x7d5436];
    const pants = [0x1c2532, 0x2c3a4a, 0x3a3330, 0x23303d, 0x4a4f57];

    // Tanzfläche, Bar, Sitznischen, VIP.
    const spots: Array<[number, number, number, boolean]> = [
      [-6, -12, 0, false], [-4, -10, 0, false], [-2, -14, 0, false], [0, -11, 0, false], [2, -13, 0, false],
      [4, -9, 0, false], [6, -12, 0, false], [-5, -6, 0, false], [-1, -4, 0, false], [3, -5, 0, false],
      [6, -2, 0, false], [-6, 1, 0, false], [13.8, -8, 0, false], [13.8, -4, 0, false], [13.8, 1, 0, false], [13.8, 5, 0, false],
      [-18, 4.6, 0, false], [-16, 4.6, 0, false], [-18, -18, 4.6, true], [-16, -18, 4.6, true], [-18, -14, 4.6, true],
      [-17.6, 25, 0, true], [-17.6, 17, 0, true], [-17.6, 23, 0, true],
    ];
    this.guests = [];
    for (let i = 0; i < count; i++) {
      const s = spots[i] ?? [0, 0, 0, false];
      const g: Guest = {
        x: s[0], z: s[1], y: s[2] + 0.45, yaw: Math.random() * Math.PI * 2,
        phase: Math.random() * Math.PI * 2, speed: 0.8 + Math.random() * 0.6, sit: s[3],
        homeX: s[0], homeZ: s[1], vip: s[2] > 1,
      };
      this.guests.push(g);
      torso.setColorAt(i, this.tmpColor.setHex(jackets[i % jackets.length] ?? 0xff5ad6));
      head.setColorAt(i, this.tmpColor.setHex(skins[i % skins.length] ?? 0xf2c9a0));
      const p = this.tmpColor.setHex(pants[i % pants.length] ?? 0x1c2532);
      legs.setColorAt(i * 2, p);
      legs.setColorAt(i * 2 + 1, p);
    }
    if (torso.instanceColor) torso.instanceColor.needsUpdate = true;
    if (head.instanceColor) head.instanceColor.needsUpdate = true;
    if (legs.instanceColor) legs.instanceColor.needsUpdate = true;
    this.guestTorso = torso;
    this.guestHead = head;
    this.guestLegs = legs;
  }

  private buildHumanoid(
    grp: THREE.Group, suitColor: number, pantsColor: number, skinColor: number, trimColor: number,
    x: number, y: number, z: number, yaw: number,
  ): THREE.Group {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    root.rotation.y = yaw;
    const suit = new THREE.MeshStandardMaterial({ color: suitColor, roughness: 0.55 });
    const pants = new THREE.MeshStandardMaterial({ color: pantsColor, roughness: 0.7 });
    const skin = new THREE.MeshStandardMaterial({ color: skinColor, roughness: 0.7 });
    const trim = new THREE.MeshBasicMaterial({ color: trimColor, toneMapped: false });
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, px: number, py: number, pz: number): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.castShadow = true;
      root.add(m);
      return m;
    };
    add(new THREE.BoxGeometry(0.42, 0.8, 0.3), pants, -0.12, 0.4, 0);
    add(new THREE.BoxGeometry(0.42, 0.8, 0.3), pants, 0.12, 0.4, 0);
    add(new THREE.CapsuleGeometry(0.24, 0.5, 4, 10), suit, 0, 1.2, 0);
    add(new THREE.BoxGeometry(0.4, 0.1, 0.3), trim, 0, 1.32, 0.02);
    add(new THREE.SphereGeometry(0.17, 12, 10), skin, 0, 1.75, 0);
    add(new THREE.BoxGeometry(0.34, 0.1, 0.08), trim, 0, 1.78, 0.14);
    add(new THREE.CapsuleGeometry(0.07, 0.42, 4, 8), suit, -0.32, 1.2, 0);
    add(new THREE.CapsuleGeometry(0.07, 0.42, 4, 8), suit, 0.32, 1.2, 0);
    grp.add(root);
    return root;
  }

  private buildDancers(grp: THREE.Group): void {
    const positions: Array<[number, number, number]> = [[-4.6, -24.5, 0], [-1.5, -24, 0.6], [1.5, -24, -0.6], [4.6, -24.5, 0]];
    this.dancers = [];
    for (let i = 0; i < 4; i++) {
      const c = DANCER_COSTUMES[i] ?? DANCER_COSTUMES[0]!;
      const suit = new THREE.MeshStandardMaterial({ color: c.suit, roughness: 0.45, metalness: 0.25, emissive: new THREE.Color(c.suit).multiplyScalar(0.18) });
      const trim = new THREE.MeshBasicMaterial({ color: c.trim, toneMapped: false });
      const skin = new THREE.MeshStandardMaterial({ color: c.skin, roughness: 0.65 });
      const hair = new THREE.MeshStandardMaterial({ color: c.hair, roughness: 0.5, emissive: new THREE.Color(c.hair).multiplyScalar(0.2) });
      const p = positions[i] ?? [0, -24, 0];
      const root = new THREE.Group();
      root.position.set(p[0], 0.9, p[2] - 24.5 + (i === 0 || i === 3 ? 0 : 0.5));
      const hips = new THREE.Group();
      hips.position.y = 0.95;
      root.add(hips);
      const torso = new THREE.Group();
      hips.add(torso);
      const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, py: number, parent: THREE.Object3D): THREE.Mesh => {
        const m = new THREE.Mesh(geo, mat);
        m.position.y = py;
        m.castShadow = true;
        parent.add(m);
        return m;
      };
      mk(new THREE.CapsuleGeometry(0.23, 0.5, 4, 10), suit, 0.35, torso);
      mk(new THREE.BoxGeometry(0.5, 0.1, 0.3), trim, 0.42, torso);
      // Kopf mit Visier.
      const head = new THREE.Group();
      head.position.y = 0.86;
      torso.add(head);
      mk(new THREE.SphereGeometry(0.18, 12, 10), skin, 0, head);
      const cap = mk(new THREE.SphereGeometry(0.19, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), hair, 0.02, head);
      cap.scale.set(1, 0.55, 1);
      const visor = mk(new THREE.BoxGeometry(0.3, 0.07, 0.06), trim, 0.02, head);
      visor.position.z = 0.15;
      // Arme (Drehpunkt Schulter).
      const armL = new THREE.Group();
      armL.position.set(-0.33, 0.55, 0);
      torso.add(armL);
      mk(new THREE.CapsuleGeometry(0.07, 0.42, 4, 8), suit, -0.27, armL);
      const armR = new THREE.Group();
      armR.position.set(0.33, 0.55, 0);
      torso.add(armR);
      mk(new THREE.CapsuleGeometry(0.07, 0.42, 4, 8), suit, -0.27, armR);
      // Beine (Drehpunkt Hüfte).
      const legL = new THREE.Group();
      legL.position.set(-0.12, 0, 0);
      hips.add(legL);
      mk(new THREE.CapsuleGeometry(0.09, 0.5, 4, 8), suit, -0.36, legL);
      const legR = new THREE.Group();
      legR.position.set(0.12, 0, 0);
      hips.add(legR);
      mk(new THREE.CapsuleGeometry(0.09, 0.5, 4, 8), suit, -0.36, legR);
      grp.add(root);
      this.dancers.push({ root, hips, torso, head, armL, armR, legL, legR, phase: i * 1.3, style: i });
    }
  }

  // ================================================================ Zustand / Zugriff

  get isInside(): boolean {
    return this.inside;
  }

  get blocksMovement(): boolean {
    return this.panelMode !== 'none' || this.minigame !== 'none';
  }

  get doorPoint(): { x: number; z: number } {
    return CLUB.door;
  }

  get repValue(): number {
    return this.rep;
  }

  get questStep(): number {
    return this.quest;
  }

  speedFactor(nowMs: number): number {
    return nowMs < this.sprintUntil ? this.sprintFactor : 1;
  }

  jumpFactor(nowMs: number): number {
    return nowMs < this.jumpUntil ? this.jumpBuffFactor : 1;
  }

  /** Alkohol-Effekt aus der Bar (1 Minute): 'weave' = Schwanken, 'spin' = Drehschwindel. */
  drunkState(nowMs: number): { type: DrunkType; remaining: number } {
    if (nowMs >= this.drunkUntil) return { type: 'none', remaining: 0 };
    return { type: this.drunkType, remaining: (this.drunkUntil - nowMs) / 1000 };
  }

  private say(text: string): void {
    this.msg = text;
    this.msgUntil = performance.now() + 3200;
  }

  private addRep(n: number): void {
    this.rep = Math.max(0, Math.min(100, this.rep + n));
    this.scheduleSave();
  }

  private attachInterior(on: boolean): void {
    if (on === this.interiorAttached) return;
    this.interiorAttached = on;
    const boxes = this.terrainBoxes;
    if (!boxes) return;
    if (on) {
      for (const b of this.interiorBoxes) boxes.push(b);
    } else {
      // Interne Boxen wieder entfernen (gleiche Objektreferenzen).
      const set = new Set(this.interiorBoxes);
      for (let i = boxes.length - 1; i >= 0; i--) {
        if (set.has(boxes[i]!)) boxes.splice(i, 1);
      }
    }
  }

  private terrainBoxes: BoxCollider[] | null = null;

  setTerrainBoxes(boxes: BoxCollider[]): void {
    this.terrainBoxes = boxes;
  }

  enter(): void {
    if (this.inside) return;
    this.audio.ensure();
    if (!this.interiorGroup) {
      this.buildInterior();
      this.applyQuality();
    }
    this.attachInterior(true);
    this.inside = true;
    this.wristband = true;
    this.cb.lockWeapons(true);
    this.audio.setInside(true);
    if (this.interiorGroup) this.interiorGroup.visible = true;
    this.cb.onInsideChange(true);
    this.cb.teleport(CLUB.origin.x, CLUB.origin.z + 26.5, CLUB.origin.y + 0.1);
    this.say('Willkommen im Vanilla Unicorn! Waffen sind am Eingang gesperrt.');
    this.scheduleSave();
  }

  private hideOverlays(): void {
    this.minigame = 'none';
    this.race.active = false;
    this.dance.active = false;
    this.miniEl.style.display = HIDDEN;
    this.closePanel();
  }

  exit(silent = false): void {
    if (!this.inside) return;
    this.hideOverlays();
    this.inside = false;
    this.dronesAlert = false;
    this.punchCount = 0;
    for (const d of this.drones) d.group.visible = false;
    this.audio.setInside(false);
    this.cb.lockWeapons(false);
    this.attachInterior(false);
    if (this.interiorGroup) this.interiorGroup.visible = false;
    this.cb.onInsideChange(false);
    if (!silent) {
      this.cb.teleport(CLUB.entrance.x, CLUB.entrance.z);
      this.say('Bis bald im Vanilla Unicorn!');
    }
    this.scheduleSave();
  }

  /** Verlassen ohne Teleport (z. B. bei Tod/Respawn). */
  forceExit(): void {
    this.exit(true);
  }

  // ================================================================ Interaktion

  private nearEntrance(): boolean {
    return Math.hypot(this.px - CLUB.door.x, this.pz - CLUB.door.z) < 5.2 && Math.abs(this.py) < 3;
  }

  /** Begehbare Türnische: wer hier hineinläuft, betritt den Club (wenn der Dresscode passt). */
  private inDoorway(): boolean {
    const S = CLUB_SITE;
    if (Math.abs(this.py) > 2.5) return false;
    if (Math.abs(this.px - S.doorX) > S.doorHalf + 0.15) return false;
    return this.pz > S.z0 - 1.2 && this.pz < S.z0 + S.recess + 0.5;
  }

  private localX(): number { return this.px - CLUB.origin.x; }
  private localY(): number { return this.py - CLUB.origin.y; }
  private localZ(): number { return this.pz - CLUB.origin.z; }

  /** E-Taste: Eintritt, Bar, Besitzerin, Minispiele, Ausgang. */
  interact(nowMs: number): boolean {
    if (this.panelMode !== 'none') {
      this.closePanel();
      return true;
    }
    if (this.minigame !== 'none') return true;

    // Eintritt und Ausgang funktionieren durch Hineinlaufen (Türnische / Ausgangsportal), nicht per E.
    if (!this.inside) return false;

    if (this.near.bar) {
      this.openBarPanel();
      return true;
    }
    if (this.near.owner) {
      this.ownerTalk();
      return true;
    }
    if (this.near.dance) {
      this.startDance();
      return true;
    }
    if (this.near.console) {
      this.startRace();
      return true;
    }
    void nowMs;
    return false;
  }

  private ownerTalk(): void {
    if (this.quest === 0) {
      this.quest = 1;
      this.say('Nova Vale: Bring diese Kiste zum Flughafen (Markierung auf der Karte).');
    } else if (this.quest === 2) {
      this.quest = 3;
      this.say('Nova Vale: Jemand hat unseren Prototyp gestohlen – er liegt im Park im Südwesten? Nein, Nordwesten!');
    } else if (this.quest === 4) {
      this.quest = 5;
      this.chaseTime = 0;
      this.say('Nova Vale: Das Lufttaxi mit dem Prototyp kreist über der Stadt. Bleib 15 s dran!');
    } else if (this.quest === 6) {
      this.say('Nova Vale: Danke für alles! Geniess die Show – der Club gehört dir.');
    } else if (this.quest === 1) {
      this.say('Nova Vale: Der Kurierauftrag läuft – ab zum Flughafen!');
    } else if (this.quest === 3) {
      this.say('Nova Vale: Der Prototyp liegt im Nordwest-Park.');
    } else if (this.quest === 5) {
      this.say('Nova Vale: Bleib am Lufttaxi dran!');
    }
    this.scheduleSave();
  }

  /** Test-API: Bar-Panel öffnen. */
  openBarForTest(): boolean {
    if (!this.inside) return false;
    this.openBarPanel();
    return true;
  }

  /** Test-API: Getränk direkt kaufen (nur im Club). */
  buyDrinkById(id: string): boolean {
    if (!this.inside) return false;
    const d = DRINKS.find((x) => x.id === id);
    if (!d) return false;
    this.buyDrink(d);
    return true;
  }

  private openBarPanel(): void {
    this.panelMode = 'bar';
    this.panelEl.style.display = 'block';
    this.panelTitle.textContent = 'Bar · Vanilla Unicorn';
    this.renderBar();
  }

  private renderBar(msg?: string): void {
    this.panelList.textContent = '';
    const money = document.createElement('div');
    money.textContent = `Geld: ${this.cb.getMoney()} CHF · Ruf: ${this.rep}`;
    money.style.cssText = 'margin-bottom:8px;color:#eaf2f8;font-variant-numeric:tabular-nums';
    this.panelList.appendChild(money);
    for (const d of DRINKS) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 0;border-top:1px solid rgba(255,120,220,0.14)';
      const left = document.createElement('div');
      const nm = document.createElement('div');
      nm.textContent = d.name;
      nm.style.cssText = 'font-weight:700;color:#f6ecff';
      const ds = document.createElement('div');
      ds.textContent = d.desc;
      ds.style.cssText = 'font-size:11px;color:#b9a6d6';
      left.append(nm, ds);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `club-drink-${d.id}`;
      btn.textContent = `CHF ${d.price}`;
      btn.style.cssText =
        'flex:0 0 auto;min-width:82px;padding:7px 10px;border-radius:8px;border:1px solid rgba(57,230,255,0.5);background:rgba(57,230,255,0.14);' +
        'color:#39e6ff;font:700 12px "Segoe UI",Arial,sans-serif;cursor:pointer';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.buyDrink(d);
      });
      row.append(left, btn);
      this.panelList.appendChild(row);
    }
    this.panelMsg.textContent = msg ?? '';
  }

  private buyDrink(d: (typeof DRINKS)[number]): void {
    if (this.cb.getMoney() < d.price) {
      this.panelMsg.textContent = 'Zu wenig Geld';
      this.panelMsg.style.color = '#ffb454';
      return;
    }
    if (!this.cb.spendMoney(d.price)) return;
    const until = performance.now() + d.ms;
    if (d.buff === 'sprint') {
      this.sprintFactor = d.factor;
      this.sprintUntil = until;
    } else if (d.buff === 'jump') {
      this.jumpBuffFactor = d.factor;
      this.jumpUntil = until;
    } else {
      // Alkohol: 60 Sekunden Betrunken-Effekt (überschreibt den vorherigen).
      this.drunkType = d.buff;
      this.drunkUntil = until;
    }
    this.addRep(1);
    this.panelMsg.style.color = '#39e6ff';
    this.renderBar(`Getrunken: ${d.name} – ${d.desc}`);
    this.scheduleSave();
  }

  private closePanel(): void {
    if (this.panelMode === 'none') return;
    this.panelMode = 'none';
    this.panelEl.style.display = HIDDEN;
  }

  // ================================================================ Minigame: Tanz

  private startDance(): void {
    this.audio.ensure();
    const keys: string[] = [];
    for (let i = 0; i < 8; i++) keys.push(DANCE_KEYS[(i * 2 + Math.floor(Math.random() * 2)) % 3] ?? 'KeyA');
    this.dance = {
      active: true,
      startBeat: this.audio.beat + 2.0,
      index: 0,
      hits: 0,
      keys,
      over: false,
      overUntil: 0,
      result: '',
    };
    this.minigame = 'dance';
    this.miniEl.style.display = 'block';
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.dance.active && !this.dance.over) {
      if (!DANCE_KEYS.includes(e.code)) return;
      const target = this.dance.startBeat + this.dance.index * 2;
      const diff = Math.abs(this.audio.beat - target);
      if (this.dance.keys[this.dance.index] === e.code && diff <= 0.45) {
        this.dance.hits++;
        this.audio.blip(660 + this.dance.index * 40, 'good');
        this.dance.index++;
      } else if (diff <= 0.6) {
        this.audio.blip(180, 'bad');
        this.dance.index++;
      }
      if (this.dance.index >= this.dance.keys.length) this.finishDance();
    }
  };

  private finishDance(): void {
    const hits = this.dance.hits;
    this.dance.over = true;
    this.dance.overUntil = performance.now() + 2400;
    const reward = hits * 5;
    if (reward > 0) this.cb.addMoney(reward);
    this.addRep(hits >= 6 ? 3 : hits >= 3 ? 2 : 1);
    this.dance.result = `Tanzshow beendet: ${hits}/8 Treffer · +${reward} CHF · Ruf +${hits >= 6 ? 3 : hits >= 3 ? 2 : 1}`;
    this.say(this.dance.result);
  }

  // ================================================================ Minigame: Drohnenrennen

  private startRace(): void {
    this.audio.ensure();
    this.race = { active: true, x: 0, z: 12, t: 0, nextRing: 0, hits: 0, over: false, overUntil: 0, result: '', rings: this.race.rings };
    this.minigame = 'race';
    this.miniEl.style.display = 'block';
    if (this.raceRings) {
      this.raceRings.visible = true;
      for (let i = 0; i < this.race.rings.length; i++) {
        const r = this.race.rings[i]!;
        this.dummy.position.set(r.x, 3.3, r.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        this.raceRings.setMatrixAt(i, this.dummy.matrix);
        this.raceRings.setColorAt(i, this.tmpColor.setHex(0x39e6ff));
      }
      this.raceRings.instanceMatrix.needsUpdate = true;
      if (this.raceRings.instanceColor) this.raceRings.instanceColor.needsUpdate = true;
    }
    if (this.raceDrone) this.raceDrone.visible = true;
  }

  private finishRace(): void {
    const hits = this.race.hits;
    this.race.over = true;
    this.race.overUntil = performance.now() + 2400;
    const reward = hits * 14;
    if (reward > 0) this.cb.addMoney(reward);
    const repGain = hits >= 5 ? 3 : hits >= 2 ? 2 : 1;
    this.addRep(repGain);
    this.race.result = `Drohnenrennen beendet: ${hits}/7 Ringe · +${reward} CHF · Ruf +${repGain}`;
    this.say(this.race.result);
    if (this.raceDrone) this.raceDrone.visible = false;
    if (this.raceRings) this.raceRings.visible = false;
  }

  // ================================================================ Randale / Sicherheitsdrohnen

  private punchCount = 0;

  /** Schlag im Club: nach zwei Schlägen rücken die Sicherheitsdrohnen aus. */
  registerPunch(nowMs: number): void {
    if (!this.inside) return;
    this.punchCount++;
    if (!this.dronesAlert) {
      if (this.punchCount >= 2) {
        this.dronesAlert = true;
        this.addRep(-4);
        this.say('Randale! Sicherheitsdrohnen rücken aus.');
        this.police?.();
        for (const d of this.drones) d.lastHit = nowMs - 600;
      } else {
        this.say('Hausregel: Keine Randale im Club!');
      }
    }
  }

  private police?: () => void;

  setRampageCallback(cb: () => void): void {
    this.police = cb;
  }

  // ================================================================ Speichern (IndexedDB)

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void idbSave({
        money: this.cb.getMoney(),
        rep: this.rep,
        quest: this.quest,
        wristband: this.wristband,
        outfit: this.cb.getOutfit(),
      });
    }, 400);
  }

  private async loadSave(): Promise<void> {
    const data = await idbLoad();
    if (!data) return;
    if (typeof data.rep === 'number') this.rep = Math.max(0, Math.min(100, Math.round(data.rep)));
    if (typeof data.quest === 'number') this.quest = Math.max(0, Math.min(6, Math.round(data.quest)));
    if (typeof data.wristband === 'boolean') this.wristband = data.wristband;
    if (typeof data.money === 'number') this.cb.setMoney(Math.max(0, Math.round(data.money)));
    if (typeof data.outfit === 'string' && data.outfit !== 'default') this.cb.setOutfit(data.outfit);
  }

  // ================================================================ Qualität

  applyQuality(): void {
    const q = this.cb.getQuality();
    for (const c of this.cones) c.visible = q !== 'low';
    for (const s of this.smoke) s.visible = q !== 'low' ? true : true;
  }

  // ================================================================ Update

  update(dt: number, nowMs: number, input: Input, px: number, py: number, pz: number, quality: QualityLevel): void {
    this.px = px; this.py = py; this.pz = pz;
    this.frameCount++;
    this.audio.update();
    const beat = this.audio.beat;
    const phase = this.audio.beatPhase;
    const thisFrame = nowMs;

    // Holo-Schild flackert leicht und atmet mit dem Beat.
    if (this.holoSign) {
      const mat = this.holoSign.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.82 + phase * 0.12 + (Math.sin(thisFrame * 0.013) > 0.96 ? -0.35 : 0);
      const sc = 1 + Math.sin(beat * Math.PI) * 0.015;
      this.holoSign.scale.set(sc, sc, 1);
    }
    // Türsteher-Roboter wiegen sich leicht.
    for (let i = 0; i < this.doormen.length; i++) {
      const d = this.doormen[i]!;
      d.rotation.z = Math.sin(thisFrame * 0.0012 + i * 1.7) * 0.025;
    }
    if (this.queueGroup) this.queueGroup.position.y = Math.sin(beat * Math.PI) * 0.012;

    // Quest-Marker aussen.
    const courierActive = this.quest === 1;
    const protoActive = this.quest === 3;
    if (!this.markerCourier) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x39e6ff, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 18, 16, 1, true), mat);
      m.position.set(CLUB.courier.x, 9, CLUB.courier.z);
      m.visible = false;
      this.exteriorGroup.add(m);
      this.markerCourier = m;
      const pm = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 14, 16, 1, true), mat.clone());
      (pm.material as THREE.MeshBasicMaterial).color.setHex(0xffd23f);
      pm.position.set(CLUB.prototype.x, 7, CLUB.prototype.z);
      pm.visible = false;
      this.exteriorGroup.add(pm);
      this.markerPrototype = pm;
    }
    if (this.markerCourier) {
      this.markerCourier.visible = courierActive;
      this.markerCourier.rotation.y += dt * 1.2;
    }
    if (this.markerPrototype) {
      this.markerPrototype.visible = protoActive;
      this.markerPrototype.rotation.y -= dt * 1.2;
    }

    // Lufttaxi (Quest 5).
    this.updateTaxi(dt);
    // Quests ausserhalb prüfen.
    if (!this.inside) this.updateQuests(dt);

    // Innen-Chunk nur aktualisieren, wenn er gebaut und sichtbar ist.
    if (this.interiorGroup && this.interiorGroup.visible) {
      this.updateInterior(dt, beat, phase, thisFrame, input, quality);
    }

    // Nähe-Flags + Prompt (inkl. Hineinlaufen in den Club und Hinauslaufen).
    this.updateNear();
    if (this.inside && this.near.exit) {
      this.exit();
    }
    let prompt = '';
    if (this.modeMessageActive(nowMs)) {
      prompt = this.msg;
    } else if (this.panelMode !== 'none') {
      prompt = 'Esc – schliessen';
    } else if (this.minigame !== 'none') {
      prompt = '';
    } else if (this.inside) {
      if (this.near.bar) prompt = 'E – Bar (Getränk kaufen)';
      else if (this.near.owner) prompt = 'E – Mit Nova Vale sprechen';
      else if (this.near.dance) prompt = 'E – Tanzspiel starten';
      else if (this.near.console) prompt = 'E – Drohnenrennen starten';
    } else if (this.near.door) {
      prompt = this.cb.getOutfit() === 'default'
        ? 'Türsteher: Dresscode! Bitte erst im Kleiderladen umziehen.'
        : 'Eingang – gehe hinein';
    } else if (courierActive && this.near.courier) {
      prompt = 'Kurierziel erreicht';
    } else if (protoActive && this.near.prototype) {
      prompt = 'Prototyp aufnehmen';
    }
    this.promptText = prompt;

    // Statusanzeige.
    this.updateStatus(nowMs);
  }

  private promptText = '';

  getPrompt(): string {
    return this.promptText;
  }

  private modeMessageActive(nowMs: number): boolean {
    return nowMs < this.msgUntil;
  }

  private updateNear(): void {
    const lx = this.localX(), ly = this.localY(), lz = this.localZ();
    if (!this.inside) {
      this.near = {
        door: this.nearEntrance(),
        doorZone: this.inDoorway(),
        exit: false, bar: false, owner: false, dance: false, console: false,
        courier: Math.hypot(this.px - CLUB.courier.x, this.pz - CLUB.courier.z) < 5,
        prototype: Math.hypot(this.px - CLUB.prototype.x, this.pz - CLUB.prototype.z) < 4.5,
      };
      // Hineinlaufen in die Türnische: Dresscode prüfen und betreten.
      if (this.near.doorZone) {
        if (this.cb.getOutfit() === 'default') {
          this.say('Türsteher-Roboter: Dresscode! Bitte erst im Kleiderladen umziehen.');
        } else {
          this.enter();
        }
      }
      return;
    }
    const ground = Math.abs(ly) < 2;
    this.near = {
      door: false, doorZone: false, courier: false, prototype: false,
      exit: ground && lz > 28.2 && Math.abs(lx) < 2.2,
      bar: ground && lx > 12.6 && lx < 15.8 && lz > -12 && lz < 8,
      owner: Math.abs(lx + 16.4) < 2.6 && Math.abs(lz + 4.5) < 2.6 && Math.abs(ly - 4.6) < 1.4,
      dance: ground && Math.abs(lx) < 4 && lz > -15 && lz < -1,
      console: ground && Math.abs(lx - 10.5) < 2.4 && Math.abs(lz - 12) < 2.4,
    };
  }

  private updateQuests(dt: number): void {
    void dt;
    if (this.quest === 1 && this.near.courier) {
      this.quest = 2;
      this.cb.addMoney(120);
      this.addRep(5);
      this.say('Kurier geliefert: +120 CHF, Ruf +5. Zurück zu Nova Vale im Club!');
      this.scheduleSave();
    } else if (this.quest === 3 && this.near.prototype) {
      this.quest = 4;
      this.say('Prototyp aufgenommen! Bring ihn zurück zu Nova Vale.');
      this.scheduleSave();
    }
  }

  private updateTaxi(dt: number): void {
    if (this.quest !== 5) {
      if (this.taxi) this.taxi.visible = false;
      return;
    }
    if (!this.taxi) {
      const t = new THREE.Group();
      t.name = 'AirTaxiTarget';
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.8, 4.4), new THREE.MeshStandardMaterial({ color: 0xffd23f, roughness: 0.4, metalness: 0.3 }));
      body.position.y = 0.2;
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.6, 2.0), new THREE.MeshStandardMaterial({ color: 0x1a2a3c, roughness: 0.2, metalness: 0.6 }));
      cabin.position.set(0, 0.85, -0.2);
      const glow = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.1, 4.6), new THREE.MeshBasicMaterial({ color: 0x39e6ff, toneMapped: false }));
      glow.position.y = -0.25;
      t.add(body, cabin, glow);
      this.exteriorGroup.add(t);
      this.taxi = t;
    }
    this.taxi.visible = true;
    this.taxiAngle += dt * 0.11;
    const a = this.taxiAngle;
    const x = Math.cos(a) * 230;
    const z = Math.sin(a) * 230;
    const y = 46 + Math.sin(a * 3) * 5;
    this.taxi.position.set(x, y, z);
    this.taxi.rotation.y = a - Math.PI / 2;
    const d = Math.hypot(x - this.px, z - this.pz);
    if (d < 38) {
      this.chaseTime += dt;
      if (this.chaseTime >= 15) {
        this.quest = 6;
        this.chaseTime = 0;
        this.cb.addMoney(250);
        this.addRep(12);
        this.taxi.visible = false;
        this.say('Lufttaxi eingeholt! +250 CHF, Ruf +12. Mission erledigt!');
        this.scheduleSave();
      }
    }
  }

  private updateStatus(nowMs: number): void {
    const show = this.inside || this.quest > 0;
    if (!show) {
      this.statusEl.style.display = 'none';
      return;
    }
    this.statusEl.style.display = 'block';
    const questText = [
      'Spri' + 'ch mit Nova Vale (VIP-Galerie oben).',
      'Kurierauftrag: Kiste zum Flughafen bringen (Markierung).',
      'Zurück zu Nova Vale im Club.',
      'Prototyp holen (Nordwest-Park, gelbe Markierung).',
      'Prototyp zurück zu Nova Vale bringen.',
      'Lufttaxi verfolgen: ' + Math.min(15, this.chaseTime).toFixed(1) + ' / 15 s.',
      'Alle Aufträge erledigt. Danke, dass du da bist!',
    ][Math.min(6, Math.max(0, this.quest))] ?? '';
    let buffs = '';
    if (nowMs < this.sprintUntil) buffs += ' · Sprint-Buff';
    if (nowMs < this.jumpUntil) buffs += ' · Sprung-Buff';
    if (nowMs < this.drunkUntil) {
      const left = Math.ceil((this.drunkUntil - nowMs) / 1000);
      buffs += this.drunkType === 'weave' ? ` · Betrunken: Schwanken (${left} s)` : ` · Betrunken: Drehschwindel (${left} s)`;
    }
    this.statusEl.innerHTML =
      `<b style="color:#ff7ae6">Vanilla Unicorn</b>${this.inside ? ' · innen' : ''} · Ruf: <b>${this.rep}</b>${buffs}<br>` +
      `<span style="color:#c9b8e6">${questText}</span>`;
  }

  private updateInterior(dt: number, beat: number, phase: number, nowMs: number, input: Input, quality: QualityLevel): void {
    this.applyQuality2(quality);

    // Spiegelkugel + Rauch.
    if (this.mirrorBall) {
      this.mirrorBall.rotation.y += dt * 0.6;
      this.mirrorBall.rotation.x = Math.sin(beat * Math.PI * 0.25) * 0.15;
      (this.mirrorBall.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.6 + phase * 0.6;
    }
    for (let i = 0; i < this.smoke.length; i++) {
      const s = this.smoke[i]!;
      s.rotation.z += dt * (0.05 + i * 0.02);
      s.position.x = (i - 1) * 4 + Math.sin(nowMs * 0.0002 + i) * 1.6;
    }
    for (let i = 0; i < this.cones.length; i++) {
      const c = this.cones[i]!;
      const m = c.material as THREE.MeshBasicMaterial;
      m.opacity = 0.045 + phase * 0.06;
      c.rotation.y += dt * (i % 2 === 0 ? 0.4 : -0.35);
    }

    // Musik-Visualizer.
    const bars = this.visBarsMesh;
    if (bars) {
      for (let i = 0; i < 16; i++) {
        const level = 0.25 + Math.abs(Math.sin(beat * Math.PI * 0.5 + i * 0.7)) * (0.5 + phase * 0.4) + (i % 4 === (Math.floor(beat * 2) % 4) ? 0.5 : 0);
        const h = 0.35 + level * 3.4;
        this.dummy.position.set(12.35 + i * 0.3, 1.4 + h / 2, -29.1);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(1, h, 1);
        this.dummy.updateMatrix();
        bars.setMatrixAt(i, this.dummy.matrix);
      }
      bars.instanceMatrix.needsUpdate = true;
    }

    // Tänzer-Choreografie (Skelett-Hierarchien).
    for (const d of this.dancers) {
      const t = beat * Math.PI + d.phase;
      const sway = Math.sin(t);
      const bounce = Math.abs(Math.sin(t));
      d.hips.position.y = 0.95 + bounce * 0.12;
      d.hips.rotation.y = Math.sin(t * 0.5) * 0.38;
      d.torso.rotation.z = sway * 0.15;
      d.torso.rotation.x = bounce * 0.08;
      d.armL.rotation.x = -1.5 - sway * 0.75;
      d.armR.rotation.x = -1.5 + sway * 0.75;
      d.armL.rotation.z = -0.45 - bounce * 0.25;
      d.armR.rotation.z = 0.45 + bounce * 0.25;
      d.legL.rotation.x = sway * 0.32;
      d.legR.rotation.x = -sway * 0.32;
      d.head.rotation.y = Math.sin(t * 0.5 + 1) * 0.35;
      d.root.rotation.y = Math.sin(beat * Math.PI * 0.25 + d.phase) * 0.3;
    }

    // Barkeeper läuft hinter der Bar auf und ab, DJ nickt im Takt, Besitzerin schaut umher.
    if (this.bartender) {
      const bz = Math.sin(nowMs * 0.00035) * 7;
      this.bartender.position.z = bz;
      this.bartender.rotation.y = bz > 0 ? -Math.PI / 2 : Math.PI / 2;
    }
    if (this.dj) {
      this.dj.position.y = 1.2 + Math.abs(Math.sin(beat * Math.PI)) * 0.07;
      this.dj.rotation.z = Math.sin(beat * Math.PI * 0.5) * 0.06;
    }
    if (this.owner) {
      this.owner.rotation.y = Math.PI / 2 + Math.sin(nowMs * 0.0004) * 0.35;
    }
    if (this.markerOwner) {
      const m = this.markerOwner.material as THREE.MeshBasicMaterial;
      m.opacity = 0.35 + phase * 0.35;
      this.markerOwner.rotation.y += dt;
    }

    // Gäste (Instancing, 3 LODs: 0 = voll animiert, 1 = Wippen, 2 = statisch, seltener Update).
    this.updateGuests(nowMs, beat, dt);

    // Minispiele.
    this.updateDance(nowMs);
    this.updateRace(dt, input, nowMs);

    // Sicherheitsdrohnen.
    this.updateDrones(dt, nowMs);
  }

  private qualityApplied: QualityLevel | null = null;
  private applyQuality2(q: QualityLevel): void {
    if (this.qualityApplied === q) return;
    this.qualityApplied = q;
    for (const c of this.cones) c.visible = q !== 'low';
  }

  private updateGuests(nowMs: number, beat: number, dt: number): void {
    const torso = this.guestTorso, head = this.guestHead, legs = this.guestLegs;
    if (!torso || !head || !legs) return;
    const lx = this.localX(), ly = this.localY(), lz = this.localZ();
    for (let i = 0; i < this.guests.length; i++) {
      const g = this.guests[i]!;
      const dx = g.x - lx, dz = g.z - lz;
      const dy = (g.y + 1 - ly) + (g.vip ? 0 : 0);
      const dist = Math.hypot(dx, dz, dy);
      const lod = dist < 11 ? 0 : dist < 24 ? 1 : 2;
      const gx = g.x + Math.sin(nowMs * 0.0004 + g.phase) * 0.25;
      const gz = g.z + Math.cos(nowMs * 0.0003 + g.phase) * 0.2;
      const yaw = g.sit ? (g.x > 0 ? -Math.PI / 2 : Math.PI / 2) : Math.atan2(lx - g.x, lz - g.z);
      if (lod === 2 && this.frameCount % 8 !== i % 8) continue;

      const bob = g.sit ? 0 : lod === 0 ? Math.abs(Math.sin(beat * Math.PI + g.phase)) * 0.06 : 0;
      const baseY = g.y + bob;
      this.dummy.position.set(gx, baseY + 0.95, gz);
      this.dummy.rotation.set(0, yaw, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      torso.setMatrixAt(i, this.dummy.matrix);

      this.dummy.position.set(gx, baseY + 1.48, gz);
      this.dummy.updateMatrix();
      head.setMatrixAt(i, this.dummy.matrix);

      if (g.sit) {
        this.dummy.position.set(gx, baseY + 0.55, gz - 0.02);
        this.dummy.rotation.set(-1.2, yaw, 0);
        this.dummy.updateMatrix();
        legs.setMatrixAt(i * 2, this.dummy.matrix);
        legs.setMatrixAt(i * 2 + 1, this.dummy.matrix);
      } else {
        const swing = lod === 0 ? Math.sin(beat * Math.PI + g.phase) * 0.3 : 0;
        this.dummy.rotation.set(swing, yaw, 0);
        this.dummy.position.set(gx, baseY + 0.42, gz);
        this.dummy.updateMatrix();
        legs.setMatrixAt(i * 2, this.dummy.matrix);
        this.dummy.rotation.set(-swing, yaw, 0);
        this.dummy.updateMatrix();
        legs.setMatrixAt(i * 2 + 1, this.dummy.matrix);
      }
    }
    void dt;
    torso.instanceMatrix.needsUpdate = true;
    head.instanceMatrix.needsUpdate = true;
    legs.instanceMatrix.needsUpdate = true;
  }

  private updateDance(nowMs: number): void {
    if (!this.dance.active) return;
    const beat = this.audio.beat;
    if (this.dance.over) {
      if (nowMs >= this.dance.overUntil) {
        this.dance.active = false;
        this.minigame = 'none';
        this.miniEl.style.display = HIDDEN;
      } else {
        this.miniEl.innerHTML = `<div style="color:#39e6ff;font-size:19px">${this.dance.result}</div>`;
      }
      return;
    }
    const target = this.dance.startBeat + this.dance.index * 2;
    if (beat > target + 0.45) {
      this.dance.index++;
      if (this.dance.index >= this.dance.keys.length) {
        this.finishDance();
        return;
      }
    }
    const cur = this.dance.index;
    const key = this.dance.keys[cur] ?? 'KeyA';
    const remaining = Math.max(0, this.dance.startBeat + cur * 2 - beat);
    const close = Math.abs(beat - (this.dance.startBeat + cur * 2)) <= 0.45;
    const bar = Math.round((1 - this.audio.beatPhase) * 10);
    this.miniEl.innerHTML =
      `<div style="font-size:13px;color:#b9a6d6">TANZ-RHYTHMUSSPIEL · Treffer ${this.dance.hits}/${this.dance.keys.length}</div>` +
      `<div style="font-size:40px;margin:4px 0;color:${close ? '#ffd23f' : '#39e6ff'};text-shadow:0 0 16px ${close ? '#ffd23f' : '#39e6ff'}">${DANCE_KEY_LABEL[key] ?? '?'}</div>` +
      `<div style="font-size:13px;color:#eaf2f8">Takt in ${remaining.toFixed(1)} · ${'■'.repeat(bar)}${'□'.repeat(10 - bar)}</div>` +
      `<div style="font-size:11px;color:#b9a6d6;margin-top:4px">Drücke die Taste im Takt</div>`;
  }

  private updateRace(dt: number, input: Input, nowMs: number): void {
    if (!this.race.active) return;
    if (this.race.over) {
      if (nowMs >= this.race.overUntil) {
        this.race.active = false;
        this.minigame = 'none';
        this.miniEl.style.display = HIDDEN;
      } else {
        this.miniEl.innerHTML = `<div style="color:#39e6ff;font-size:19px">${this.race.result}</div>`;
      }
      return;
    }
    const r = this.race;
    r.t += dt;
    let vx = 0;
    if (input.isDown('left')) vx -= 1;
    if (input.isDown('right')) vx += 1;
    r.x = Math.max(-8.5, Math.min(8.5, r.x + vx * 9 * dt));
    const speed = input.isDown('forward') ? 7.0 : 5.2;
    const prevZ = r.z;
    r.z -= speed * dt;

    // Ring passieren?
    if (r.nextRing < r.rings.length) {
      const ring = r.rings[r.nextRing]!;
      if (prevZ >= ring.z && r.z < ring.z) {
        if (Math.abs(r.x - ring.x) <= 1.6) {
          r.hits++;
          this.audio.blip(760, 'good');
        } else {
          this.audio.blip(180, 'bad');
        }
        r.nextRing++;
        if (r.nextRing >= r.rings.length) this.finishRace();
      }
    }
    if (r.t > 22) this.finishRace();

    if (this.raceDrone) this.raceDrone.position.set(r.x, 3.3, r.z);
    if (this.raceRings) {
      for (let i = 0; i < r.rings.length; i++) {
        const ring = r.rings[i]!;
        const next = i === r.nextRing;
        this.dummy.position.set(ring.x, 3.3, ring.z);
        this.dummy.rotation.set(0, 0, 0);
        const sc = next ? 1 + this.audio.beatPhase * 0.12 : i < r.nextRing ? 0 : 1;
        this.dummy.scale.setScalar(Math.max(0.001, sc));
        this.dummy.updateMatrix();
        this.raceRings.setMatrixAt(i, this.dummy.matrix);
        this.raceRings.setColorAt(i, this.tmpColor.setHex(next ? 0xffd23f : i < r.nextRing ? 0x33ff99 : 0x39e6ff));
      }
      this.raceRings.instanceMatrix.needsUpdate = true;
      if (this.raceRings.instanceColor) this.raceRings.instanceColor.needsUpdate = true;
    }
    this.miniEl.innerHTML =
      `<div style="font-size:13px;color:#b9a6d6">DROHNENRENNEN ÜBER DER TANZFLÄCHE</div>` +
      `<div style="font-size:22px;margin:4px 0;color:#39e6ff">Ringe: ${r.hits}/${r.rings.length} · Zeit: ${r.t.toFixed(1)} s</div>` +
      `<div style="font-size:13px">A/D – Lenken · W – Schneller · Durch die gelben Ringe fliegen</div>`;
  }

  private updateDrones(dt: number, nowMs: number): void {
    if (!this.dronesAlert || !this.inside) return;
    const lx = this.localX(), ly = this.localY(), lz = this.localZ();
    for (let i = 0; i < this.drones.length; i++) {
      const d = this.drones[i]!;
      d.group.visible = true;
      const tx = lx + Math.cos(nowMs * 0.002 + i * 2.1) * 2.4;
      const tz = lz + Math.sin(nowMs * 0.002 + i * 2.1) * 2.4;
      const ty = ly + 2.4 + Math.sin(nowMs * 0.004 + i) * 0.3;
      d.x += (tx - d.x) * Math.min(1, dt * 2.6);
      d.y += (ty - d.y) * Math.min(1, dt * 2.6);
      d.z += (tz - d.z) * Math.min(1, dt * 2.6);
      d.group.position.set(d.x, d.y, d.z);
      d.group.rotation.y = Math.atan2(lx - d.x, lz - d.z);
      const dist = Math.hypot(d.x - lx, d.y - (ly + 1.2), d.z - lz);
      if (dist < 4.2 && nowMs - d.lastHit > 1150) {
        d.lastHit = nowMs;
        this.cb.damagePlayer(6);
      }
    }
  }

  debug(): ClubDebugInfo {
    return {
      inside: this.inside,
      wristband: this.wristband,
      rep: this.rep,
      quest: this.quest,
      minigame: this.minigame,
      dancers: this.dancers.length,
      guests: this.guests.length,
      dronesAlert: this.dronesAlert,
      interiorBuilt: this.interiorGroup !== null,
      danceHits: this.dance.hits,
      raceHits: this.race.hits,
      chaseTime: this.chaseTime,
      money: this.cb.getMoney(),
    };
  }

  // Test-Hilfen
  testFinishDance(): void {
    if (this.dance.active && !this.dance.over) {
      this.dance.hits = this.dance.keys.length;
      this.finishDance();
    }
  }

  testSkipRace(): void {
    if (this.race.active && !this.race.over) {
      this.race.hits = this.race.rings.length;
      this.finishRace();
    }
  }

  testSetQuest(q: number): void {
    this.quest = Math.max(0, Math.min(6, q));
    this.scheduleSave();
  }
}
