// Game: verdrahtet Renderer, Welt, Spielfigur, Kamera, Eingabe, HUD und Messung.

import * as THREE from 'three/webgpu';
import {
  detectQuality,
  QUALITY_SETTINGS,
  type QualityLevel,
  type QualitySettings,
} from './config';
import { createRenderer, type BackendName, type RendererBundle } from './Renderer';
import { Input } from './Input';
import { Stats, type SampleResult } from './Stats';
import { TestTerrain } from '../world/TestTerrain';
import { Sky } from '../world/Sky';
import { IDLE_INPUT, Player, type PlayerInput } from '../player/Player';
import { ThirdPersonCamera } from '../player/ThirdPersonCamera';
import { VehicleSystem, type VehicleDebug } from '../vehicle/VehicleSystem';
import type { VehicleInput, VehicleMode } from '../physics/protocol';
import { NpcSystem } from '../actors/NpcSystem';
import { TrafficSystem } from '../actors/TrafficSystem';
import { TrainSystem } from '../actors/TrainSystem';
import { ShopSystem } from '../shop/ShopSystem';
import { WeaponSystem } from '../shop/WeaponSystem';
import { BLOCKS, BUILDINGS, SHOPS } from '../world/cityLayout';
import { Hud } from '../ui/Hud';

export interface GameSnapshot {
  ready: boolean;
  started: boolean;
  paused: boolean;
  fps: number;
  ms: number;
  drawCalls: number;
  triangles: number;
  backend: BackendName;
  quality: QualityLevel;
  qualityReason: string;
  bufferWidth: number;
  bufferHeight: number;
  renderScale: number;
  pixelRatio: number;
  autoResolution: boolean;
  player: { x: number; y: number; z: number; onGround: boolean; speed: number; yaw: number };
  camera: { yaw: number; pitch: number; distance: number };
  physics: { ready: boolean; version: string; initMs: number; error: string | null };
  vehicle: { occupied: boolean; mode: VehicleMode; kmh: number };
  wallet: { money: number; weapon: string; ammo: number };
  elapsed: number;
}

export interface CityDebugInfo {
  buildings: number;
  blocks: number;
  colliders: number;
  npcs: number;
  cars: number;
  airCars: number;
  helis: number;
  planes: number;
  trains: number;
  shops: number;
  shopOpen: boolean;
}

const HOTKEY_QUALITY: Record<string, QualityLevel> = {
  Digit1: 'low',
  Digit2: 'medium',
  Digit3: 'high',
};

export class Game {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(62, 1, 0.1, 900);
  private readonly stats = new Stats();
  private readonly player = new Player();
  private readonly camCtl = new ThirdPersonCamera(this.camera);
  private readonly hud = new Hud();

  private bundle: RendererBundle | null = null;
  private renderer: THREE.WebGPURenderer | null = null;
  private input: Input | null = null;
  private terrain: TestTerrain | null = null;
  private sky: Sky | null = null;
  private vehicle: VehicleSystem | null = null;
  private npcs: NpcSystem | null = null;
  private traffic: TrafficSystem | null = null;
  private trains: TrainSystem | null = null;
  private shops: ShopSystem | null = null;
  private weapons: WeaponSystem | null = null;
  private shopPrompt = '';
  private trafficPrompt = '';
  private readonly focusVec = new THREE.Vector3();
  private physicsInfo: { ready: boolean; version: string; initMs: number; error: string | null } = {
    ready: false,
    version: '',
    initMs: 0,
    error: null,
  };

  private backend: BackendName = 'WebGL2';
  private qualityLevel: QualityLevel = 'medium';
  private qualityReason = '';
  private settings: QualitySettings = QUALITY_SETTINGS.medium;

  private renderScale = 1;
  private resTimer = 0;
  private hudTimer = 0;
  private lastRunOverTime = 0;
  private elapsed = 0;
  private ready = false;
  private started = false;
  private paused = true;
  private autoResolution = true;

  // ------------------------------------------------------------ Start

  async init(): Promise<void> {
    this.hud.bind({
      onStart: () => this.startPlaying(),
      onQuality: (level) => this.setQuality(level),
    });

    const detected = await detectQuality();
    this.qualityLevel = detected.level;
    this.qualityReason = detected.reason;
    this.settings = QUALITY_SETTINGS[this.qualityLevel];

    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
    if (!canvas) throw new Error('Canvas #game-canvas nicht gefunden');

    // Diagnose-Schalter: ?webgl=1 erzwingt WebGL2, ?webgpu=1 überspringt den WebGPU-Präsentationstest.
    const params = new URLSearchParams(window.location.search);
    this.bundle = await createRenderer(canvas, this.settings.antialias, {
      forceWebGL: params.get('webgl') === '1',
      forceWebGPU: params.get('webgpu') === '1',
    });
    this.renderer = this.bundle.renderer;
    this.backend = this.bundle.backend;
    this.input = new Input(this.bundle.canvas);
    this.input.onLockChange = (locked) => {
      // Beim offenen Laden-Panel ist das freie Mauszeiger gewollt (kein Pause).
      if (!locked && this.started && !this.paused && !this.shops?.isOpen) this.pause();
    };

    this.terrain = new TestTerrain(this.settings);
    this.scene.add(this.terrain.group);

    // Stadt ist jetzt prozedural und futuristisch (City.ts), kein Zürich-GLB mehr.

    this.sky = new Sky(this.scene, this.settings);

    this.scene.add(this.player.group);
    this.player.reset(this.terrain);

    // Fahrzeug (Physik im Web Worker)
    this.vehicle = new VehicleSystem({
      input: this.input,
      camCtl: this.camCtl,
      player: this.player,
      terrain: this.terrain,
    });
    this.scene.add(this.vehicle.model.group);
    try {
      const info = await this.vehicle.init();
      this.physicsInfo = { ready: true, version: info.version, initMs: info.initMs, error: null };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.physicsInfo = { ready: false, version: '', initMs: 0, error: message };
      console.warn('[ElDorado] Physik-Worker nicht verfügbar:', err);
    }

    // Stadtleben: Fussgänger, Verkehr, Läden, Waffen.
    this.npcs = new NpcSystem(90);
    this.traffic = new TrafficSystem();
    this.trains = new TrainSystem();
    await this.trains.load();
    this.shops = new ShopSystem();
    this.weapons = new WeaponSystem();
    this.scene.add(this.npcs.group, this.traffic.group, this.trains.group, this.shops.group, this.weapons.group);
    this.shops.onOpenChange = (open) => {
      if (open) {
        this.input?.exitPointerLock();
      } else if (this.started && !this.paused) {
        this.input?.requestPointerLock();
      }
    };
    // Klick auf die Spielfläche: Laden schliessen (und Maus wieder einfangen) oder Pointer-Lock erneut anfordern.
    this.bundle.canvas.addEventListener('click', () => {
      if (this.shops?.isOpen) {
        this.shops.close();
        if (this.started && !this.paused) this.input?.requestPointerLock();
        return;
      }
      if (this.started && !this.paused && !this.input?.locked) this.input?.requestPointerLock();
    });

    this.applySettings();
    this.updateSize();
    this.camCtl.snap();
    this.camCtl.update(0, this.player.position);

    window.addEventListener('resize', this.onResize);

    this.ready = true;
    this.hud.setReady(this.qualityLevel, this.qualityReason, this.backend);

    // Die Szene läuft schon hinter dem Overlay, damit der erste Start sofort wirkt.
    void this.renderer.setAnimationLoop(this.frame);
  }

  showError(err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    this.hud.showError(message);
  }

  // ------------------------------------------------------------ Ablauf

  private startPlaying(): void {
    this.started = true;
    this.paused = false;
    this.hud.hideOverlay();
    this.input?.requestPointerLock();
  }

  /** Start ohne Klick (für automatisierte Tests). */
  startFromApi(): void {
    this.startPlaying();
  }

  /** Pause auslösen (für Tests). */
  showPauseForTest(): void {
    if (this.started) this.pause();
  }

  private pause(): void {
    this.paused = true;
    // Maus freigeben, damit das Overlay klickbar ist.
    this.input?.exitPointerLock();
    this.hud.showPaused();
  }

  // ------------------------------------------------------------ Qualität

  setQuality(level: QualityLevel, reason = 'manuell gewählt'): void {
    this.qualityLevel = level;
    this.qualityReason = reason;
    this.settings = QUALITY_SETTINGS[level];
    this.renderScale = 1;
    this.resTimer = 0;
    if (this.ready) {
      this.applySettings();
      this.updateSize();
    }
    this.hud.setQuality(level, reason);
  }

  setAutoResolution(enabled: boolean): void {
    this.autoResolution = enabled;
    if (!enabled) {
      this.renderScale = 1;
      this.resTimer = 0;
      if (this.ready) this.updateSize();
    }
  }

  private applySettings(): void {
    if (!this.renderer || !this.sky) return;
    const s = this.settings;
    this.camera.far = s.cameraFar;
    this.camera.updateProjectionMatrix();
    this.renderer.shadowMap.enabled = s.shadows;
    this.sky.applyQuality(s, this.scene);
    this.terrain?.setQuality(s);
  }

  private onResize = (): void => {
    if (this.ready) this.updateSize();
  };

  private updateSize(): void {
    if (!this.renderer) return;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, this.settings.pixelRatioCap);
    const pixelRatio = Math.max(0.35, dpr * this.renderScale);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ------------------------------------------------------------ Frame

  private frame = (timeMs: number): void => {
    const renderer = this.renderer;
    const input = this.input;
    const terrain = this.terrain;
    const sky = this.sky;
    const vehicle = this.vehicle;
    if (!renderer || !input || !terrain || !sky || !vehicle) return;
    const shops = this.shops;
    const npcs = this.npcs;
    const traffic = this.traffic;
    const weapons = this.weapons;
    const shopOpen = shops?.isOpen ?? false;

    const rawDt = this.stats.begin(timeMs);
    const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);
    const active = this.started && !this.paused;

    input.pollGamepad();
    const look = input.consumeLook();
    const wheel = input.consumeWheel();

    if (active && !shopOpen) {
      // Im Auto schwenkt die Maus um das Auto, im Flug steuert sie die Flugrichtung.
      vehicle.handleLook(look.x, look.y);
      if (wheel !== 0) this.camCtl.addZoom(wheel);
      for (const code of Object.keys(HOTKEY_QUALITY)) {
        if (input.wasCodePressed(code)) {
          const level = HOTKEY_QUALITY[code];
          if (level) this.setQuality(level, 'Taste 1/2/3');
        }
      }
    }

    // Laden öffnen/schliessen (E) – noch vor dem Einsteigen.
    let shopInteract = false;
    if (active && shops && !vehicle.occupied && input.wasPressed('interact') && (shopOpen || shops.nearShopId)) {
      shops.toggle();
      shopInteract = true;
    }

    // Einsteigen in Verkehrsautos (E).
    if (active && traffic && !vehicle.occupied && input.isDown('interact') && !shopInteract) {
      const near = traffic.nearestGroundCar(this.player.position.x, this.player.position.z, 15);
      if (near) {
        vehicle.enterAt(near.x, 0.6, near.z, near.yaw);
        traffic.stunGroundCar(near.index, 12000);
      }
    }

    // Fahrzeug zuerst aktualisieren (Ein-/Aussteigen, Moduswechsel, Worker-Eingabe).
    vehicle.update(dt, timeMs, active && !shopInteract);
    const driving = vehicle.occupied;

    const pad = input.getMoveAxes();
    const playerInput: PlayerInput =
      active && !driving && !shopOpen
        ? {
            moveX: (input.isDown('right') ? 1 : 0) - (input.isDown('left') ? 1 : 0) + pad.x,
            moveZ: (input.isDown('forward') ? 1 : 0) - (input.isDown('back') ? 1 : 0) + pad.z,
            sprint: input.isDown('sprint') || input.isSprintHeld(),
            jump: input.wasPressed('jump') || input.wasJumpPressed(),
          }
        : IDLE_INPUT;

    this.elapsed += dt;
    this.player.update(dt, playerInput, terrain, this.camCtl.yaw);
    if (this.player.landImpact > 0.05) {
      this.camCtl.addShake(this.player.landImpact * 0.7);
      this.player.landImpact = 0;
    }

    // Stadtleben: Fussgänger, Verkehr, Läden, Waffen.
    npcs?.update(dt, timeMs, this.player.position.x, this.player.position.z, (dmg) => this.player.takeDamage(dmg));
    traffic?.update(dt, timeMs);
    if (driving && npcs && vehicle) {
      const vd = vehicle.debug();
      if (vd) npcs.runOver(vd.x, vd.z, 2.3, timeMs);
    }
    if (traffic && !driving) {
      const rdmg = traffic.runOverDamage(this.player.position.x, this.player.position.z);
      if (rdmg > 0 && timeMs - this.lastRunOverTime > 1000) {
        this.lastRunOverTime = timeMs;
        this.player.takeDamage(rdmg);
      }
      const nearCar = traffic.nearestGroundCar(this.player.position.x, this.player.position.z, 15);
      this.trafficPrompt = nearCar ? 'E – Einsteigen' : '';
    } else {
      this.trafficPrompt = '';
    }
    if (this.player.health <= 0) {
      this.player.reset(this.terrain!);
    }
    this.trains?.update(dt, timeMs);
    if (shops) {
      this.shopPrompt = shops.update(dt, timeMs, this.player.position);
      this.player.speedMultiplier = shops.speedFactor(timeMs);
      this.player.setAccent(shops.accentColor());
      this.player.setGunVisible(shops.weaponColor() !== 0);
    }
    const firePressed = input.consumeFire();
    if (active && !driving && !shopOpen && firePressed) this.fireShot();
    const punchPressed = input.consumePunch();
    const weaponEquipped = (this.shops?.weaponColor() ?? 0) !== 0;
    if (active && !driving && !shopOpen && punchPressed && !weaponEquipped && this.npcs) {
      this.npcs.meleeHit(this.player.position.x, this.player.position.z, performance.now(), 1);
    }

    // Waffe holstern/ausrüsten (G).
    if (active && input.wasCodePressed('KeyG') && this.shops) {
      this.shops.toggleWeapon();
    }
    if (weapons) {
      weapons.update(dt, timeMs, (ox, oy, oz, dx, dy, dz, maxDist) => {
        const npcHit = npcs?.hitTest(ox, oy, oz, dx, dy, dz, maxDist) ?? null;
        const carHit = traffic?.hitTest(ox, oy, oz, dx, dy, dz, maxDist) ?? null;
        const trainHit = this.trains?.hitTest(ox, oy, oz, dx, dy, dz, maxDist) ?? null;
        return npcHit !== null || carHit !== null || trainHit !== null;
      });
    }

    const focus = driving ? vehicle.getCameraFocus(this.focusVec) : this.player.position;
    this.camCtl.update(dt, focus);
    sky.update(this.camera.position, focus);

    renderer.render(this.scene, this.camera);

    const info = renderer.info.render as { drawCalls?: number; calls?: number; triangles?: number };
    const drawCalls = info.drawCalls ?? info.calls ?? 0;
    const triangles = info.triangles ?? 0;
    this.stats.end(timeMs, drawCalls, triangles, rawDt);
    input.endFrame();

    this.updateDynamicResolution(dt);

    this.hudTimer += dt;
    if (this.hudTimer >= 0.2) {
      this.hudTimer = 0;
      this.pushHud();
    }
  };

  private updateDynamicResolution(dt: number): void {
    if (!this.autoResolution || !this.renderer) return;
    this.resTimer += dt;
    if (this.resTimer < 1.0) return;

    const ms = this.stats.ms;
    const min = this.settings.minRenderScale;
    if (ms > 19.5 && this.renderScale > min + 1e-6) {
      this.renderScale = Math.max(min, this.renderScale - 0.1);
      this.resTimer = 0;
      this.updateSize();
    } else if (ms < 13.0 && this.renderScale < 1 - 1e-6 && this.resTimer > 3) {
      this.renderScale = Math.min(1, this.renderScale + 0.05);
      this.resTimer = 0;
      this.updateSize();
    }
  }

  private currentPixelRatio(): number {
    const dpr = Math.min(window.devicePixelRatio || 1, this.settings.pixelRatioCap);
    return Math.min(dpr, Math.max(0.35, dpr * this.renderScale));
  }

  private pushHud(): void {
    const pr = this.currentPixelRatio();
    const v = this.vehicle?.getHud();
    this.hud.update({
      fps: this.stats.fps,
      ms: this.stats.ms,
      drawCalls: this.stats.drawCalls,
      triangles: this.stats.triangles,
      backend: this.backend,
      quality: this.qualityLevel,
      bufferWidth: Math.round(window.innerWidth * pr),
      bufferHeight: Math.round(window.innerHeight * pr),
      renderScale: this.renderScale,
      vehicle: v
        ? { occupied: v.occupied, kmh: v.kmh, mode: v.mode, altitude: v.altitude }
        : { occupied: false, kmh: 0, mode: 'car', altitude: 0 },
      wallet: {
        money: this.shops?.wallet.money ?? 0,
        weapon: this.shops?.weaponName() ?? '–',
        ammo: this.shops?.wallet.ammo ?? 0,
      },
      prompt: this.shopPrompt || this.trafficPrompt || (v?.prompt ?? ''),
    });
  }

  // ------------------------------------------------------------ Stadt, Läden, Waffen

  /** Feuert einen Schuss in Blickrichtung (linke Maustaste oder Test-API). */
  private fireShot(): boolean {
    const shops = this.shops;
    const weapons = this.weapons;
    if (!shops || !weapons) return false;
    const color = shops.weaponColor();
    if (color === 0 || !shops.consumeShot()) return false;
    const weapon = shops.weaponId();
    const damage = weapon === 'karabiner' ? 3 : 2;
    const yaw = this.camCtl.yaw;
    const pitch = this.camCtl.pitch;
    const cp = Math.cos(pitch);
    const dx = -Math.sin(yaw) * cp;
    const dy = -Math.sin(pitch);
    const dz = -Math.cos(yaw) * cp;
    // Leicht rechts und in Brusthöhe aus der Waffe.
    const ox = this.player.position.x + dx * 1.0 + Math.cos(yaw) * 0.3;
    const oy = this.player.position.y + 1.3 + dy * 1.0;
    const oz = this.player.position.z + dz * 1.0 - Math.sin(yaw) * 0.3;
    weapons.fire(ox, oy, oz, dx, dy, dz, color, 95);
    // Schaden an NPC anwenden.
    if (this.npcs) {
      const hit = this.npcs.shotHit(ox, oy, oz, dx, dy, dz, 60, damage, performance.now(), this.player.position.x, this.player.position.z);
      if (hit) {
        // Treffer-Effekt (optional): nichts weiter.
      }
    }
    return true;
  }

  cityDebug(): CityDebugInfo {
    const c = this.traffic?.counts ?? { cars: 0, airCars: 0, helis: 0, planes: 0 };
    return {
      buildings: BUILDINGS.length,
      blocks: BLOCKS.length,
      colliders: this.terrain?.boxes.length ?? 0,
      npcs: this.npcs?.count ?? 0,
      cars: c.cars,
      airCars: c.airCars,
      helis: c.helis,
      planes: c.planes,
      trains: this.trains?.count ?? 0,
      shops: SHOPS.length,
      shopOpen: this.shops?.isOpen ?? false,
    };
  }

  walletInfo(): { money: number; weapon: string; ammo: number; weaponName: string } {
    const w = this.shops?.wallet;
    return w
      ? { money: w.money, weapon: w.weapon, ammo: w.ammo, weaponName: w.weaponName }
      : { money: 0, weapon: 'none', ammo: 0, weaponName: '–' };
  }

  fireFromApi(): boolean {
    return this.fireShot();
  }

  trainPositions(): Array<{ x: number; y: number; z: number; yaw: number }> {
    return this.trains?.positions() ?? [];
  }


  // ------------------------------------------------------------ Test-API

  getSnapshot(): GameSnapshot {
    const dpr = Math.min(window.devicePixelRatio || 1, this.settings.pixelRatioCap);
    const pr = this.currentPixelRatio();
    return {
      ready: this.ready,
      started: this.started,
      paused: this.paused,
      fps: this.stats.fps,
      ms: this.stats.ms,
      drawCalls: this.stats.drawCalls,
      triangles: this.stats.triangles,
      backend: this.backend,
      quality: this.qualityLevel,
      qualityReason: this.qualityReason,
      bufferWidth: Math.round(window.innerWidth * pr),
      bufferHeight: Math.round(window.innerHeight * pr),
      renderScale: this.renderScale,
      pixelRatio: dpr,
      autoResolution: this.autoResolution,
      player: {
        x: this.player.position.x,
        y: this.player.position.y,
        z: this.player.position.z,
        onGround: this.player.onGround,
        speed: this.player.horizontalSpeed,
        yaw: this.player.yaw,
      },
      camera: { yaw: this.camCtl.yaw, pitch: this.camCtl.pitch, distance: this.camCtl.distance },
      physics: { ...this.physicsInfo },
      vehicle: {
        occupied: this.vehicle?.occupied ?? false,
        mode: this.vehicle?.getHud().mode ?? 'car',
        kmh: this.vehicle?.getHud().kmh ?? 0,
      },
      wallet: {
        money: this.shops?.wallet.money ?? 0,
        weapon: this.shops?.weaponName() ?? '–',
        ammo: this.shops?.wallet.ammo ?? 0,
      },
      elapsed: this.elapsed,
    };
  }

  sample(seconds: number): Promise<SampleResult> {
    return this.stats.sample(seconds);
  }

  setKey(code: string, down: boolean): void {
    this.input?.setKey(code, down);
  }

  teleport(x: number, z: number, y?: number): void {
    if (!this.terrain) return;
    this.player.teleport(x, z, this.terrain, y);
    this.camCtl.snap();
    this.camCtl.update(0, this.player.position);
  }

  /** Setzt Kamerarichtung und -Neigung (für Tests und Screenshots). */
  setLook(yaw: number, pitch?: number): void {
    this.camCtl.yaw = yaw;
    if (pitch !== undefined) this.camCtl.pitch = pitch;
    this.camCtl.snap();
    this.camCtl.update(0, this.player.position);
  }

  respawn(): void {
    if (!this.terrain) return;
    this.player.reset(this.terrain);
    this.camCtl.snap();
    this.camCtl.update(0, this.player.position);
  }

  // ------------------------------------------------------------ Fahrzeug-Test-API

  vehicleDebug(): VehicleDebug | null {
    return this.vehicle ? this.vehicle.debug() : null;
  }

  enterCar(): boolean {
    return this.vehicle?.enterFromApi() ?? false;
  }

  exitCar(): boolean {
    return this.vehicle?.exitFromApi() ?? false;
  }

  setVehicleMode(mode: VehicleMode, force = false): boolean {
    return this.vehicle?.setModeFromApi(mode, force) ?? false;
  }

  forceVehicleInput(input: Partial<VehicleInput> | null): void {
    this.vehicle?.forceInput(input);
  }

  teleportCar(x: number, y: number, z: number, yaw: number): void {
    this.vehicle?.teleportCar(x, y, z, yaw);
  }

  resetCar(): void {
    this.vehicle?.resetCar();
  }
}
