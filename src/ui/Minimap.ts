// Mini-Karte unten rechts: Strassenraster, Gebäude, Parks, Flughafen und wichtige
// Orte (Tankstellen, Tuning-Werkstatt, Waffenladen, Kleiderladen, Kiosks,
// Club) sowie der Spieler als Pfeil in Blickrichtung.

import { AIRPORT, BLOCKS, BUILDINGS, CLUB_SITE, FREIGHTER, GAS_STATIONS, GRID_LINES, HARBOR, SHOPS, WORKSHOP_SITE } from '../world/cityLayout';
import { LAND_RECT } from '../world/terrainHeight';

const SIZE = 180;
// Kartenausschnitt: Stadt, Flughafen und Hafen (einheitlicher Massstab).
const MIN = -640;
const MAX = 1460;
const SPAN = MAX - MIN;

const SHOP_STYLE: Record<string, { label: string; color: string }> = {
  weapons: { label: 'W', color: '#ff5a4a' },
  clothes: { label: 'C', color: '#ff3fd0' },
  tuning: { label: 'T', color: '#7cff6b' },
  kiosk: { label: 'M', color: '#ffb454' },
  food: { label: 'F', color: '#ff9f43' },
};

function px(world: number): number {
  return ((world - MIN) / SPAN) * SIZE;
}

function rgb(hex: number, f: number): string {
  const r = Math.min(255, Math.round(((hex >> 16) & 0xff) * f));
  const g = Math.min(255, Math.round(((hex >> 8) & 0xff) * f));
  const b = Math.min(255, Math.round((hex & 0xff) * f));
  return `rgb(${r},${g},${b})`;
}

export class Minimap {
  private readonly ctx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Mini-Karte: 2D-Kontext nicht verfügbar');
    this.ctx = ctx;
    // Scharfe Darstellung auf hochauflösenden Bildschirmen.
    const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    canvas.width = SIZE * dpr;
    canvas.height = SIZE * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /**
   * @param playerX Welt-X des Spielers
   * @param playerZ Welt-Z des Spielers
   * @param yaw Blickrichtung des Spielers/Fahrzeugs: vorne = (sin yaw, cos yaw)
   * @param clubDoor optionaler Club-Eingang für die Markierung
   * @param label optionaler Text (z. B. „Im Vanilla Unicorn“)
   */
  draw(playerX: number, playerZ: number, yaw: number, clubDoor?: { x: number; z: number }, label?: string): void {
    const c = this.ctx;
    c.clearRect(0, 0, SIZE, SIZE);
    // Meer rund um die Insel.
    c.fillStyle = '#0a2238';
    c.fillRect(0, 0, SIZE, SIZE);

    // --- Insel (Land) und Hafenplattform.
    c.fillStyle = '#1b3140';
    c.fillRect(px(LAND_RECT.x0), px(LAND_RECT.z0), px(LAND_RECT.x1) - px(LAND_RECT.x0), px(LAND_RECT.z1) - px(LAND_RECT.z0));
    c.fillStyle = '#6b522f';
    c.fillRect(px(HARBOR.pad.x0), px(HARBOR.pad.z0), px(HARBOR.pad.x1) - px(HARBOR.pad.x0), px(HARBOR.pad.z1) - px(HARBOR.pad.z0));
    // Brücke vom Ufer zur Plattform.
    c.fillStyle = '#8a7550';
    c.fillRect(px(HARBOR.bridge.x0), px(HARBOR.bridge.z0), px(HARBOR.bridge.x1) - px(HARBOR.bridge.x0), px(HARBOR.bridge.z1) - px(HARBOR.bridge.z0));
    c.fillStyle = '#8b95a8';
    c.fillRect(px(FREIGHTER.x - FREIGHTER.halfLength), px(FREIGHTER.z - FREIGHTER.halfWidth), px(FREIGHTER.x + FREIGHTER.halfLength) - px(FREIGHTER.x - FREIGHTER.halfLength), px(FREIGHTER.z + FREIGHTER.halfWidth) - px(FREIGHTER.z - FREIGHTER.halfWidth));

    // --- Blöcke: Parks, Plätze, Tankstellen-Grundstücke.
    for (const b of BLOCKS) {
      if (b.kind === 'park') c.fillStyle = 'rgba(70, 190, 130, 0.28)';
      else if (b.kind === 'plaza') c.fillStyle = 'rgba(110, 130, 190, 0.3)';
      else if (b.kind === 'gas') c.fillStyle = 'rgba(255, 210, 63, 0.14)';
      else c.fillStyle = 'rgba(52, 70, 105, 0.35)';
      const x = px(b.x0);
      const y = px(b.z0);
      const w = px(b.x1) - x;
      const h = px(b.z1) - y;
      c.fillRect(x, y, w, h);
    }

    // --- Gebäude als Rechtecke (Farbe = Gebäudefarbe).
    for (const b of BUILDINGS) {
      const isClub = b === CLUB_SITE.building;
      const x = px(b.x - b.w / 2);
      const y = px(b.z - b.d / 2);
      const w = Math.max(1.4, px(b.x + b.w / 2) - x);
      const h = Math.max(1.4, px(b.z + b.d / 2) - y);
      if (isClub) {
        c.fillStyle = '#c58bff';
      } else if (b.kind === 'tower') {
        c.fillStyle = rgb(b.color, 0.95);
      } else if (b.kind === 'modern') {
        c.fillStyle = rgb(b.color, 0.7);
      } else {
        c.fillStyle = rgb(b.color, 0.62);
      }
      c.fillRect(x, y, w, h);
      if (isClub) {
        c.strokeStyle = '#ffffff';
        c.lineWidth = 1;
        c.strokeRect(x - 0.5, y - 0.5, w + 1, h + 1);
      }
    }

    // --- Strassenraster.
    c.strokeStyle = '#2b3a5e';
    c.lineWidth = 2;
    c.beginPath();
    for (const g of GRID_LINES) {
      const p = Math.round(px(g)) + 0.5;
      c.moveTo(p, px(GRID_LINES[0]!));
      c.lineTo(p, px(GRID_LINES[GRID_LINES.length - 1]!));
      c.moveTo(px(GRID_LINES[0]!), p);
      c.lineTo(px(GRID_LINES[GRID_LINES.length - 1]!), p);
    }
    c.stroke();

    // --- Flughafen.
    c.fillStyle = 'rgba(57, 230, 255, 0.14)';
    c.strokeStyle = 'rgba(57, 230, 255, 0.7)';
    c.lineWidth = 1;
    const ax = px(AIRPORT.x0);
    const az = px(AIRPORT.z0);
    const aw = px(AIRPORT.x1) - ax;
    const ah = px(AIRPORT.z1) - az;
    c.fillRect(ax, az, aw, ah);
    c.strokeRect(ax + 0.5, az + 0.5, aw, ah);
    c.fillStyle = '#39e6ff';
    c.font = 'bold 10px Arial, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('A', ax + aw / 2, az + ah / 2);

    const badge = (x: number, z: number, text: string, color: string): void => {
      const cx = px(x);
      const cz = px(z);
      c.beginPath();
      c.arc(cx, cz, 6, 0, Math.PI * 2);
      c.fillStyle = color;
      c.fill();
      c.fillStyle = '#07101c';
      c.font = 'bold 9px Arial, sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(text, cx, cz + 0.5);
    };

    // --- Orte: Tankstellen, Läden, Club.
    for (const gs of GAS_STATIONS) badge(gs.x, gs.z, 'B', '#ffd23f');
    for (const s of SHOPS) {
      const st = SHOP_STYLE[s.kind];
      if (st) badge(s.x, s.z, st.label, st.color);
    }
    if (clubDoor) badge(clubDoor.x, clubDoor.z, 'U', '#b06bff');
    badge(WORKSHOP_SITE.doorX, WORKSHOP_SITE.z0 - 2.2, 'T', '#7cff6b');
    badge(HARBOR.dealer.x, HARBOR.dealer.z, 'H', '#2fe0ff');

    // --- Spieler: Pfeil in Blickrichtung (vorne = sin/cos yaw).
    const cx = px(Math.max(MIN, Math.min(MAX, playerX)));
    const cz = px(Math.max(MIN, Math.min(MAX, playerZ)));
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const sx = -fz;
    const sz = fx;
    // Pulsierender Ring um den Standort.
    const pulse = 7 + ((performance.now() / 1000) % 1.2) * 6;
    c.beginPath();
    c.arc(cx, cz, pulse, 0, Math.PI * 2);
    c.strokeStyle = `rgba(255, 255, 255, ${Math.max(0, 0.45 - (pulse - 7) * 0.05)})`;
    c.lineWidth = 1.2;
    c.stroke();
    c.beginPath();
    c.moveTo(cx + fx * 9, cz + fz * 9);
    c.lineTo(cx - fx * 5 + sx * 5.5, cz - fz * 5 + sz * 5.5);
    c.lineTo(cx - fx * 2, cz - fz * 2);
    c.lineTo(cx - fx * 5 - sx * 5.5, cz - fz * 5 - sz * 5.5);
    c.closePath();
    c.fillStyle = '#ffffff';
    c.strokeStyle = '#0a1220';
    c.lineWidth = 1.5;
    c.fill();
    c.stroke();

    // --- Nordmarke und Standort-Infos.
    c.fillStyle = 'rgba(234, 242, 248, 0.85)';
    c.font = 'bold 10px Arial, sans-serif';
    c.textAlign = 'right';
    c.textBaseline = 'top';
    c.fillText('N', SIZE - 5, 4);
    if (label) {
      c.fillStyle = '#ffd23f';
      c.font = 'bold 10px Arial, sans-serif';
      c.textAlign = 'left';
      c.textBaseline = 'top';
      c.fillText(label, 6, 5, SIZE - 24);
    }
    c.fillStyle = 'rgba(234, 242, 248, 0.7)';
    c.font = '9px Arial, sans-serif';
    c.textAlign = 'left';
    c.textBaseline = 'bottom';
    c.fillText(`X ${Math.round(playerX)} · Z ${Math.round(playerZ)}`, 6, SIZE - 4);
  }
}
