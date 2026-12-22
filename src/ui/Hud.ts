// HUD: Statistik, Start-/Pause-Overlay und Grafikstufen-Auswahl.

import { QUALITY_SETTINGS, type QualityLevel } from '../core/config';
import { Minimap } from './Minimap';

export interface HudCallbacks {
  onStart: () => void;
  onQuality: (level: QualityLevel) => void;
}

export interface HudVehicleState {
  occupied: boolean;
  kmh: number;
  mode: 'car' | 'flight';
  altitude: number;
}

export interface HudState {
  fps: number;
  ms: number;
  drawCalls: number;
  triangles: number;
  backend: string;
  quality: QualityLevel;
  bufferWidth: number;
  bufferHeight: number;
  renderScale: number;
  vehicle: HudVehicleState;
  wallet: { money: number; weapon: string; ammo: number };
  health: number
  rep?: number;
  wanted: number;
  wantedSeen: boolean;
  prompt: string;
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`HUD-Element fehlt: #${id}`);
  return el as T;
}

function formatInt(n: number): string {
  return Math.round(n).toLocaleString('de-CH');
}

export class Hud {
  private readonly stFps = byId<HTMLSpanElement>('st-fps');
  private readonly stMs = byId<HTMLSpanElement>('st-ms');
  private readonly stCalls = byId<HTMLSpanElement>('st-calls');
  private readonly stTris = byId<HTMLSpanElement>('st-tris');
  private readonly stBackend = byId<HTMLSpanElement>('st-backend');
  private readonly stQuality = byId<HTMLSpanElement>('st-quality');
  private readonly stRes = byId<HTMLSpanElement>('st-res');

  private readonly vehPanel = byId<HTMLElement>('vehicle');
  private readonly vehKmh = byId<HTMLSpanElement>('veh-kmh');
  private readonly vehMode = byId<HTMLElement>('veh-mode');
  private readonly vehAlt = byId<HTMLElement>('veh-alt');
  private readonly piMoney = byId<HTMLElement>('pi-money');
  private readonly piWeapon = byId<HTMLElement>('pi-weapon');
  private readonly piHealth = byId<HTMLElement>('pi-health');
  private readonly piRep = byId<HTMLElement>('pi-rep');
  private readonly wantedPanel = byId<HTMLElement>('wanted');
  private readonly wantedStars = byId<HTMLElement>('wanted-stars');
  private readonly promptEl = byId<HTMLDivElement>('prompt');
  private readonly minimap = new Minimap(byId<HTMLCanvasElement>('minimap-canvas'));

  private readonly bustedEl = byId<HTMLDivElement>('busted');
  private readonly overlay = byId<HTMLDivElement>('overlay');
  private readonly overlayText = byId<HTMLParagraphElement>('overlay-text');
  private readonly overlayError = byId<HTMLDivElement>('overlay-error');
  private readonly startButton = byId<HTMLButtonElement>('start-button');
  private readonly picker = byId<HTMLDivElement>('quality-picker');
  private readonly pickerHint = byId<HTMLSpanElement>('quality-hint');
  private readonly qualityButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#quality-picker button'));

  private callbacks: HudCallbacks | null = null;

  bind(callbacks: HudCallbacks): void {
    this.callbacks = callbacks;
    this.startButton.addEventListener('click', () => this.callbacks?.onStart());
    for (const btn of this.qualityButtons) {
      btn.addEventListener('click', () => {
        const q = btn.dataset.quality;
        if (q === 'low' || q === 'medium' || q === 'high') this.callbacks?.onQuality(q);
      });
    }
  }

  /** Mini-Karte unten rechts aktualisieren. */
  updateMinimap(x: number, z: number, yaw: number, clubDoor?: { x: number; z: number }, label?: string): void {
    this.minimap.draw(x, z, yaw, clubDoor, label);
  }

  /** Zeigt das Start-Overlay mit Grafikstufen-Auswahl. */
  setReady(quality: QualityLevel, reason: string, backend: string): void {
    document.body.classList.add('menu-open');
    this.overlayError.hidden = true;
    this.overlay.classList.remove('hidden');
    this.overlayText.textContent = `Testgelände bereit · Backend: ${backend}. Klicke, um die Maus zu steuern.`;
    this.picker.hidden = false;
    this.startButton.hidden = false;
    this.startButton.textContent = 'Klicken, um zu starten';
    this.setQuality(quality, reason);
  }

  setQuality(quality: QualityLevel, reason: string): void {
    for (const btn of this.qualityButtons) {
      btn.classList.toggle('active', btn.dataset.quality === quality);
    }
    const auto = reason !== 'manuell gewählt' && reason !== 'Taste 1/2/3';
    this.pickerHint.textContent = `Aktiv: ${QUALITY_SETTINGS[quality].label}${auto ? ` (automatisch: ${reason})` : ''}`;
    this.stQuality.textContent = QUALITY_SETTINGS[quality].label;
  }

  hideOverlay(): void {
    document.body.classList.remove('menu-open');
    this.overlay.classList.add('hidden');
  }

  /** Zeigt den 3-Sekunden-„Busted!“-Bildschirm nach dem Tod. */
  showBusted(): void {
    this.bustedEl.hidden = false;
  }

  hideBusted(): void {
    this.bustedEl.hidden = true;
  }

  showPaused(): void {
    document.body.classList.add('menu-open');
    this.overlay.classList.remove('hidden');
    this.overlayText.textContent = 'Pause. Klicke, um weiterzuspielen.';
    this.startButton.hidden = false;
    this.startButton.textContent = 'Weiter spielen';
    this.picker.hidden = false;
  }

  showError(message: string): void {
    document.body.classList.add('menu-open');
    this.overlay.classList.remove('hidden');
    this.overlayText.textContent = 'Der Start ist fehlgeschlagen.';
    this.startButton.hidden = true;
    this.picker.hidden = true;
    this.overlayError.hidden = false;
    this.overlayError.textContent = message;
  }

  update(state: HudState): void {
    const fps = Math.round(state.fps);
    this.stFps.textContent = String(fps);
    this.stFps.classList.toggle('low', fps < 45);
    this.stMs.textContent = `${state.ms.toFixed(1)} ms`;
    this.stCalls.textContent = formatInt(state.drawCalls);
    this.stTris.textContent = formatInt(state.triangles);
    this.stBackend.textContent = state.backend;
    this.stQuality.textContent = QUALITY_SETTINGS[state.quality].label;
    const scalePct = Math.round(state.renderScale * 100);
    this.stRes.textContent = `${state.bufferWidth}×${state.bufferHeight} · ${scalePct} %`;

    const v = state.vehicle;
    this.vehPanel.hidden = !v.occupied;
    if (v.occupied) {
      this.vehKmh.textContent = String(Math.round(v.kmh));
      this.vehMode.textContent = v.mode === 'flight' ? 'Flug' : 'Auto';
      this.vehAlt.textContent = `${Math.round(v.altitude)} m`;
    }
    this.piMoney.textContent = `${state.wallet.money} CHF`;
    this.piHealth.textContent = `${Math.round(state.health)}`;
    this.piRep.textContent = String(state.rep ?? 0);
    this.piWeapon.textContent = state.wallet.weapon === '–' ? '–' : `${state.wallet.weapon} · ${state.wallet.ammo}`;
    this.wantedPanel.hidden = state.wanted <= 0;
    this.wantedPanel.classList.toggle('searching', state.wanted > 0 && !state.wantedSeen);
    if (state.wanted > 0) {
      this.wantedStars.textContent = '★'.repeat(state.wanted) + '☆'.repeat(Math.max(0, 5 - state.wanted));
    }
    this.promptEl.hidden = state.prompt === '';
    if (state.prompt !== '') this.promptEl.textContent = state.prompt;
  }
}
