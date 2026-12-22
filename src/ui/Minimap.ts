// Mini-Karte unten rechts: Strassenraster, Flughafen und wichtige Orte
// (Tankstellen, Tuning-Werkstatt, Waffenladen, Kleiderladen, Kiosks, Imbiss)
// sowie der Spieler als Pfeil.

import { AIRPORT, GAS_STATIONS, GRID_LINES, SHOPS } from '../world/cityLayout';

const SIZE = 180;
const RANGE = 560; // Weltkoordinaten -560 .. +560

const SHOP_STYLE: Record<string, { label: string; color: string }> = {
  weapons: { label: 'W', color: '#ff5a4a' },
  clothes: { label: 'C', color: '#ff3fd0' },
  tuning: { label: 'T', color: '#7cff6b' },
  kiosk: { label: 'K', color: '#ffb454' },
  food: { label: 'F', color: '#ff9f43' },
};

function px(world: number): number {
  return ((world + RANGE) / (RANGE * 2)) * SIZE;
}

export class Minimap {
  private readonly ctx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Mini-Karte: 2D-Kontext nicht verfügbar');
    this.ctx = ctx;
  }

  draw(playerX: number, playerZ: number, yaw: number, clubDoor?: { x: number; z: number }): void {
    const c = this.ctx;
    c.clearRect(0, 0, SIZE, SIZE);
    c.fillStyle = '#0b1424';
    c.fillRect(0, 0, SIZE, SIZE);

    // Strassenraster.
    c.strokeStyle = '#2b3a5e';
    c.lineWidth = 2;
    c.beginPath();
    for (const g of GRID_LINES) {
      const p = Math.round(px(g)) + 0.5;
      c.moveTo(p, 0);
      c.lineTo(p, SIZE);
      c.moveTo(0, p);
      c.lineTo(SIZE, p);
    }
    c.stroke();

    // Flughafen.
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

    const badge = (x: number, z: number, label: string, color: string): void => {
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
      c.fillText(label, cx, cz + 0.5);
    };

    // Tankstellen (Ersatz-Tankstellen + Kiosks an den Tankstellen).
    for (const gs of GAS_STATIONS) badge(gs.x, gs.z, 'B', '#ffd23f');

    // Läden.
    for (const s of SHOPS) {
      const st = SHOP_STYLE[s.kind];
      if (st) badge(s.x, s.z, st.label, st.color);
    }

    // Club-Eingang (falls vorhanden).
    if (clubDoor) {
      badge(clubDoor.x, clubDoor.z, 'U', '#b06bff');
    }

    // Spieler als Pfeil (Blickrichtung = (sin yaw, cos yaw)).
    const cx = px(Math.max(-RANGE, Math.min(RANGE, playerX)));
    const cz = px(Math.max(-RANGE, Math.min(RANGE, playerZ)));
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const sx = -fz;
    const sz = fx;
    c.beginPath();
    c.moveTo(cx + fx * 8, cz + fz * 8);
    c.lineTo(cx - fx * 5 + sx * 5, cz - fz * 5 + sz * 5);
    c.lineTo(cx - fx * 2, cz - fz * 2);
    c.lineTo(cx - fx * 5 - sx * 5, cz - fz * 5 - sz * 5);
    c.closePath();
    c.fillStyle = '#ffffff';
    c.strokeStyle = '#0a1220';
    c.lineWidth = 1.5;
    c.fill();
    c.stroke();

    // Nordmarke.
    c.fillStyle = 'rgba(234, 242, 248, 0.8)';
    c.font = 'bold 10px Arial, sans-serif';
    c.textAlign = 'right';
    c.textBaseline = 'top';
    c.fillText('N', SIZE - 5, 4);
  }
}
