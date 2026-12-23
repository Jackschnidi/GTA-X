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
import { isPlaneKind, type BoatClass, type VehicleInput, type VehicleMode } from '../physics/protocol';
import { WORLD } from './config';
import { NpcSystem } from '../actors/NpcSystem';
import { TrafficSystem } from '../actors/TrafficSystem';
import { TrainSystem } from '../actors/TrainSystem';
import { PoliceSystem } from '../actors/PoliceSystem';
import { ShopSystem } from '../shop/ShopSystem';
import { WeaponSystem } from '../shop/WeaponSystem';
import { BLOCKS, BUILDINGS, HARBOR, SEA_Y, SHOPS, allColliders, type ColliderBox } from '../world/cityLayout';
import { ClubSystem, CLUB, type ClubDebugInfo } from '../club/ClubSystem';
import { WorkshopSystem } from '../shop/WorkshopSystem';
import { ArmorySystem } from '../shop/ArmorySystem';
import { HarborSystem, HELM } from '../harbor/HarborSystem';
import type { CarCustomization } from '../vehicle/VehicleModel';
import { Hud } from '../ui/Hud';

export interface WorkshopDebugInfo {
  inside: boolean;
  panelOpen: boolean;
  customization: CarCustomization;
  money: number;
}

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
  health: number;
  wanted: number;
  cops: number;
  vehicleHealth: number;
  busted: boolean;
  elapsed: number;
  interior: 'none' | 'club' | 'workshop' | 'freighter' | 'armory';
  club: ClubDebugInfo | null;
  workshop: WorkshopDebugInfo | null;
  harbor: { inside: boolean; panelOpen: boolean; owned: Record<BoatStyle, boolean>; money: number } | null;
}

export type BoatStyle = BoatClass;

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
  wanted: number;
  cops: number;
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
  private police: PoliceSystem | null = null;
  private shops: ShopSystem | null = null;
  private weapons: WeaponSystem | null = null;
  private club: ClubSystem | null = null;
  private workshop: WorkshopSystem | null = null;
  private armory: ArmorySystem | null = null;
  private harbor: HarborSystem | null = null;
     private interior: 'none' | 'club' | 'workshop' | 'freighter' | 'armory' = 'none';
  private farTeleportTimer = 0;
  private shopPrompt = '';
  private trafficPrompt = '';
  private actionMsg = '';
  private actionMsgUntil = 0;
  private nowMs = 0;
  private busted = false;
  private bustedUntil = 0;
  private collisionCooldownUntil = 0;
  private prevVehicleSpeed = 0;
  private buildingColliders: ColliderBox[] = [];
  private explosionMesh: THREE.Mesh | null = null;
  private explosionT = 0;
  private militaryBaseEnterTime: number | null = null;
  private militaryBaseTriggered = false;
  private audioCtx: AudioContext | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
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
      const modalOpen = (this.club?.blocksMovement ?? false) || (this.workshop?.blocksMovement ?? false);
      if (!locked && this.started && !this.paused && !this.shops?.isOpen && !modalOpen) this.pause();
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
      onExit: (kind, boat) => {
        if (kind === 'boat' && boat) this.harbor?.setSailing(boat, false);
        if (kind === 'freighter') this.harbor?.setFreighterSailing(false);
      },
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
    this.police = new PoliceSystem();
    this.police.setDamageHandler((dmg) => this.player.takeDamage(dmg));
    this.police.setShotHandler((ox, oy, oz, dx, dy, dz, color, speed) => this.weapons?.fire(ox, oy, oz, dx, dy, dz, color, speed));
    this.shops = new ShopSystem();
    this.armory = new ArmorySystem({
      teleport: (x, z, y) => this.teleportInternal(x, z, y),
      onInsideChange: (inside) => this.setInterior(inside ? 'armory' : 'none'),
    }, this.shops);
    this.weapons = new WeaponSystem();
    this.scene.add(this.npcs.group, this.traffic.group, this.trains.group, this.police.group, this.shops.group, this.weapons.group, this.armory!.group);
    this.buildingColliders = allColliders().filter((c) => c.top > 3);
    this.shops.onTuningChange = (power) => this.vehicle?.setTuning(power);
    this.shops.onOutfitChange = (id) => this.player.setOutfit(id);

    // Nachtclub „Vanilla Unicorn“ steckt in einem bestehenden Altstadt-Gebäude.
    // Die Kollision des Hauses samt begehbarer Türnische kommt bereits aus allColliders().
    this.club = new ClubSystem({
      getMoney: () => this.shops?.wallet.money ?? 0,
      setMoney: (v) => this.shops?.setMoney(v),
      addMoney: (n) => this.shops?.addMoney(n),
      spendMoney: (n) => this.shops?.spend(n) ?? false,
      getOutfit: () => this.player.getOutfit(),
      setOutfit: (id) => {
        this.player.setOutfit(id);
        this.shops?.setOutfitId(id);
      },
      lockWeapons: (lock) => this.shops?.setWeaponsLocked(lock),
      damagePlayer: (dmg) => this.player.takeDamage(dmg),
      getQuality: () => this.qualityLevel,
      onInsideChange: (inside) => this.setInterior(inside ? 'club' : 'none'),
      teleport: (x, z, y) => this.teleportInternal(x, z, y),
    });
    this.club.setTerrainBoxes(this.terrain.boxes);
    this.club.setRampageCallback(() => {
      this.police?.addCrime(1, CLUB.origin.x, CLUB.origin.z, performance.now());
    });
    this.scene.add(this.club.exteriorGroup);

    // Begehbare Tuning-Werkstatt (eigener Innenraum, wird erst beim Betreten geladen).
    this.workshop = new WorkshopSystem({
      getMoney: () => this.shops?.wallet.money ?? 0,
      spend: (n) => this.shops?.spend(n) ?? false,
      teleport: (x, z, y) => this.teleportInternal(x, z, y),
      onInsideChange: (inside) => this.setInterior(inside ? 'workshop' : 'none'),
      applyCustomization: (c) => this.vehicle?.applyCustomization(c),
      lowriderJump: (mode) => this.vehicle?.lowriderJump(mode),
    });
    this.scene.add(this.workshop.group, this.workshop.exteriorGroup);
    this.workshop.setTerrainBoxes(this.terrain.boxes);
    this.vehicle.applyCustomization(this.workshop.customization());

    // Hafen mit Bootshändler, eigenen Booten und dem Frachter „Titan“ (versteckter Eingang).
    this.harbor = new HarborSystem({
      getMoney: () => this.shops?.wallet.money ?? 0,
      spend: (n) => this.shops?.spend(n) ?? false,
      teleport: (x, z, y) => this.teleportInternal(x, z, y),
      getBoxes: () => this.terrain?.boxes ?? [],
      onInsideChange: (inside) => this.setInterior(inside ? 'freighter' : 'none'),
      boardFreighter: () => this.boardFreighter(),
    });
    this.scene.add(this.harbor.group);
    this.harbor.setTerrainBoxes(this.terrain.boxes);

    // Explosions-Effekt (kurzer Leuchtball).
    const exMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        color: 0xffa030,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    exMesh.name = 'Explosion';
    exMesh.visible = false;
    this.scene.add(exMesh);
    this.explosionMesh = exMesh;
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
    this.ensureAudio();
    void this.audioCtx?.resume();
  }

  private ensureAudio(): void {
    if (this.audioCtx) return;
    try {
      const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 60;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      this.audioCtx = ctx;
      this.engineOsc = osc;
      this.engineGain = gain;
    } catch {
      this.audioCtx = null;
    }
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
    this.nowMs = timeMs;
    const active = this.started && !this.paused && !this.busted;

    input.pollGamepad();
    const look = input.consumeLook();
    const wheel = input.consumeWheel();

    const clubBlock = this.club?.blocksMovement ?? false;
    const wsBlock = this.workshop?.blocksMovement ?? false;
    const harborBlock = this.harbor?.blocksMovement ?? false;
    const modal = shopOpen || clubBlock || wsBlock || harborBlock;
    const inInterior = this.interior !== 'none';
    if (modal && input.locked) input.exitPointerLock();

    if (active && !modal) {
      // Die Maus schwenkt nur die Kamera; Fahrzeuge lenken mit A/D.
      vehicle.handleLook(look.x, look.y);
      if (wheel !== 0) this.camCtl.addZoom(wheel);
      for (const code of Object.keys(HOTKEY_QUALITY)) {
        if (input.wasCodePressed(code)) {
          const level = HOTKEY_QUALITY[code];
          if (level) this.setQuality(level, 'Taste 1/2/3');
        }
      }
    }

    // Interaktion (E): Werkstatt/Nachtclub haben Vorrang vor den Läden.
    let uiInteract = false;
    if (active && !vehicle.occupied && input.wasPressed('interact')) {
      if (harborBlock) {
        uiInteract = this.harbor?.interact() ?? false;
      } else if (wsBlock) {
        uiInteract = this.workshop?.interact() ?? false;
      } else if (clubBlock) {
        uiInteract = this.club?.interact(timeMs) ?? false;
      } else if (this.armory?.interact()) {
        uiInteract = true;
      } else if (shopOpen && shops) {
        shops.toggle();
        uiInteract = true;
      } else if (this.harbor?.interact()) {
        uiInteract = true;
      } else if (this.workshop?.interact()) {
        uiInteract = true;
      } else if (this.club?.interact(timeMs)) {
        uiInteract = true;
      } else if (shops && shops.nearShopId) {
        shops.toggle();
        uiInteract = true;
      }
    }

    // Markt überfallen (R) – nur draussen, mit Waffe in der Hand und in Reichweite.
    if (active && shops && !vehicle.occupied && !modal && !inInterior && input.wasCodePressed('KeyR')) {
      const p = this.player.position;
      const rob = shops.robKiosk(timeMs);
      if (rob) {
        this.police?.addCrime(1, p.x, p.z, timeMs);
        this.setAction(`Markt überfallen: +${rob.amount} CHF`, timeMs + 2600);
      }
    }

    // Einsteigen in jedes Fahrzeug: Auto, Motorrad, Flugauto, Heli, Flugzeuge (E) – oder in ein eigenes Boot am Hafen.
    if (active && !vehicle.occupied && input.wasPressed('interact') && !uiInteract && !inInterior) {
      const p = this.player.position;
      const ownBoat = this.harbor?.nearestOwnedBoat(p.x, p.z) ?? null;
      if (ownBoat && Math.abs(p.y - HARBOR.pad.y) < 3.5) {
        this.harbor?.setSailing(ownBoat.style, true);
        vehicle.enterAt(ownBoat.x, SEA_Y + 0.5, ownBoat.z, ownBoat.yaw, false, 'boat', ownBoat.style);
      } else if (traffic) {
        const near = traffic.nearestAny(p.x, p.y + 1.0, p.z, 14);
        if (near) {
          const kind = near.kind === 'moto' ? 'moto' : near.kind;
          const flight = near.kind === 'aircar' || near.kind === 'heli' || near.kind === 'plane' || near.kind === 'cessna' || near.kind === 'jet';
          vehicle.enterAt(near.x, 1.0, near.z, near.yaw, flight, kind);
          traffic.stunVehicle(near.kind, near.index, 15000);
        }
      }
    }

    // Fahrzeug zuerst aktualisieren (Ein-/Aussteigen, Moduswechsel, Worker-Eingabe).
    vehicle.update(dt, timeMs, active && !uiInteract && !inInterior);
    const driving = vehicle.occupied;
    const weaponEquipped = (this.shops?.weaponColor() ?? 0) !== 0;
    const aiming = !driving && !modal && !inInterior && weaponEquipped && (this.input?.isAiming() ?? false) && this.shops?.weaponId() === 'pistol';
    this.camCtl.aim = aiming;


    const pad = input.getMoveAxes();
    const playerInput: PlayerInput =
      active && !driving && !modal
        ? {
            moveX: (input.isDown('right') ? 1 : 0) - (input.isDown('left') ? 1 : 0) + pad.x,
            moveZ: (input.isDown('forward') ? 1 : 0) - (input.isDown('back') ? 1 : 0) + pad.z,
            sprint: input.isDown('sprint') || input.isSprintHeld(),
            jump: input.wasPressed('jump') || input.wasJumpPressed(),
          }
        : IDLE_INPUT;

    if (driving) {
      this.player.landImpact = 0;
      this.camCtl.clearShake();
    }
    this.player.seated = driving;
    this.elapsed += dt;
    this.player.update(dt, playerInput, terrain, this.camCtl.yaw);
    if (this.player.landImpact > 0.05) {
      this.camCtl.addShake(this.player.landImpact * 0.7);
      this.player.landImpact = 0;
    }

    // Nachtclub und Werkstatt aktualisieren (Prompts, Holo-Schild, NPCs, Minispiele).
    this.club?.update(dt, timeMs, input, this.player.position.x, this.player.position.y, this.player.position.z, this.qualityLevel);
    this.workshop?.update(dt, timeMs, this.player.position.x, this.player.position.y, this.player.position.z);
    this.harbor?.update(dt, timeMs, this.player.position.x, this.player.position.y, this.player.position.z);
    this.enforceWorldBounds(dt, timeMs, active);

    // Stadtleben: Fussgänger, Verkehr, Läden, Waffen (nur draussen).
    if (!inInterior) {
      npcs?.update(dt, timeMs, this.player.position.x, this.player.position.z, driving ? undefined : (dmg) => this.player.takeDamage(dmg));
      traffic?.update(dt, timeMs);
    }
    if (driving && !inInterior && npcs && vehicle) {
      const vd = vehicle.debug();
      if (vd) {
        const killed = npcs.runOver(vd.x, vd.z, 2.4, timeMs);
        if (killed > 0 && this.police) this.police.addCrime(1, vd.x, vd.z, timeMs, 800);
        if (killed > 0) this.awardKills(killed, timeMs);
      }
    }
    if (traffic && !driving && !inInterior) {
      const rdmg = traffic.runOverDamage(this.player.position.x, this.player.position.z);
      if (rdmg > 0 && timeMs - this.lastRunOverTime > 1000) {
        this.lastRunOverTime = timeMs;
        this.player.takeDamage(rdmg);
      }
      const p = this.player.position;
      const nearVeh = traffic.nearestAny(p.x, p.y + 1.0, p.z, 14);
      if (nearVeh) {
        const LABELS: Record<string, string> = {
          car: 'Auto', moto: 'Motorrad', aircar: 'Flugauto', heli: 'Helikopter', plane: 'Verkehrsflugzeug', cessna: 'Cessna', jet: 'Privatjet',
        };
        const label = LABELS[nearVeh.kind] ?? 'Fahrzeug';
        this.trafficPrompt = `E – Einsteigen (${label})`;
      } else {
        this.trafficPrompt = '';
      }
    } else {
      this.trafficPrompt = '';
    }
    // Kollisionen des Spielerfahrzeugs mit Verkehr, Zug und Gebäuden.
    if (driving && vehicle && traffic && !inInterior) {
      const vd = vehicle.debug();
      const hit = traffic.collideAt(vd.x, vd.y, vd.z, vd.speedAbs);
      if (hit) this.applyVehicleImpact(hit.impact, timeMs, false);
      if (vehicle.occupied) {
        const vd2 = vehicle.debug();
        const trainImpact = this.trains?.collideAt(vd2.x, vd2.y, vd2.z, vd2.speedAbs) ?? null;
        if (trainImpact !== null) this.applyVehicleImpact(trainImpact, timeMs, false);
      }
      if (vehicle.occupied) {
        const vd3 = vehicle.debug();
        // Beim Aufprall bremst die Physik sofort ab – darum die letzte Geschwindigkeit mitnehmen.
        const impactSpeed = Math.max(vd3.speedAbs, this.prevVehicleSpeed);
        const buildingImpact = this.buildingImpact(vd3.x, vd3.y, vd3.z, vd3.yaw, vd3.model, impactSpeed);
        if (buildingImpact !== null) {
          // Flugzeug: Zusammenstoss mit einem Gebäude = immer Explosion.
          this.applyVehicleImpact(buildingImpact, timeMs, isPlaneKind(vd3.model));
        }
      }
      this.prevVehicleSpeed = vehicle.occupied ? vehicle.debug().speedAbs : 0;
    } else {
      this.prevVehicleSpeed = 0;
    }

    if (driving) {
      const vd = vehicle.debug();
      if (vd) {
        this.player.position.set(vd.x, vd.y, vd.z);
        if (vd.model === 'moto') {
          // Spieler sitzt auf dem Motorrad, nicht darin.
          this.player.group.visible = true;
          this.player.group.position.set(vd.x, vd.y - 0.8, vd.z);
          this.player.group.rotation.set(0.0, vd.yaw, 0);
        } else {
          this.player.group.visible = false;
        }
      }
    } else {
      this.player.group.visible = true;
    }
    if (!inInterior) {
      this.police?.setPlayerInVehicle(driving);
      this.police?.update(dt, timeMs, this.player.position.x, this.player.position.z);
    }
    // Militärbasis: 5 s Zeit zum Verlassen, sonst 5 Sterne.
    const inBase = Math.abs(this.player.position.x + 1800) < 600 && Math.abs(this.player.position.z + 1800) < 400;
    if (inBase) {
      if (this.militaryBaseEnterTime === null) {
        this.militaryBaseEnterTime = timeMs;
        this.militaryBaseTriggered = false;
      }
      const left = Math.max(0, 5 - (timeMs - this.militaryBaseEnterTime) / 1000);
      this.setAction(`Militärbasis: ${left.toFixed(1)} s zum Verlassen`, timeMs + 200);
      if (!this.militaryBaseTriggered && timeMs - this.militaryBaseEnterTime > 5000) {
        this.militaryBaseTriggered = true;
        this.police?.addCrime(5, this.player.position.x, this.player.position.z, timeMs);
      }
    } else {
      this.militaryBaseEnterTime = null;
      this.militaryBaseTriggered = false;
    }

    if (this.player.health <= 0 && !this.busted) this.triggerBusted(timeMs);
    if (this.busted && timeMs >= this.bustedUntil) {
      this.busted = false;
      this.hud.hideBusted();
      this.player.reset(this.terrain!);
      this.police?.resetForRespawn();
      this.camCtl.snap();
      this.camCtl.update(0, this.player.position);
    }
    if (!inInterior) this.trains?.update(dt, timeMs);
    if (shops) {
      this.shopPrompt = driving || inInterior ? '' : shops.update(dt, timeMs, this.player.position);
      const drunk = this.club?.drunkState(timeMs) ?? { type: 'none' as const, remaining: 0 };
      const drunkSpeed = drunk.type === 'spin' ? 0.8 : 1;
      this.player.speedMultiplier = Math.min(1.3, shops.speedFactor(timeMs) * (this.club?.speedFactor(timeMs) ?? 1) * drunkSpeed);
      this.player.jumpMultiplier = this.club?.jumpFactor(timeMs) ?? 1;
      this.player.drunkDrift = drunk.type === 'weave' ? 0.42 : 0;
      this.player.setGunVisible(!this.club?.isInside && !wsBlock && shops.weaponColor() !== 0);
    }
    if (this.armory) {
      const ap = this.armory.update(dt, timeMs, this.player.position);
      if (ap) this.shopPrompt = ap;
    }
    const firePressed = input.consumeFire();
    if (active && !driving && !modal && !inInterior && firePressed) this.fireShot();
    const punchPressed = input.consumePunch();
    const weaponEquipped2 = (this.shops?.weaponColor() ?? 0) !== 0;
    if (active && !driving && !modal && punchPressed) {
      // Schlaganimation startet immer; Schaden nur ohne Waffe in der Hand.
      this.player.punch();
      if (this.club?.isInside) {
        // Club-Hausregel: Randale ruft die Sicherheitsdrohnen.
        this.club.registerPunch(timeMs);
      } else if (!weaponEquipped2 && this.npcs && !inInterior) {
        const hit = this.npcs.meleeHit(this.player.position.x, this.player.position.z, timeMs, 1);
        if (hit?.killed) {
          this.police?.addCrime(1, this.player.position.x, this.player.position.z, timeMs);
          this.awardKills(1, timeMs);
        }
      }
    }

    // Waffe holstern/ausrüsten (G).
    if (active && input.wasCodePressed('KeyG') && this.shops && !inInterior && !clubBlock) {
      this.shops.toggleWeapon();
    }
    if (weapons && !inInterior) {
      weapons.update(dt, timeMs, (ox, oy, oz, dx, dy, dz, maxDist) => {
        const npcHit = npcs?.hitTest(ox, oy, oz, dx, dy, dz, maxDist) ?? null;
        const carHit = traffic?.hitTest(ox, oy, oz, dx, dy, dz, maxDist) ?? null;
        const trainHit = this.trains?.hitTest(ox, oy, oz, dx, dy, dz, maxDist) ?? null;
        const copHit = this.police?.hitTest(ox, oy, oz, dx, dy, dz, maxDist) ?? null;
        return npcHit !== null || carHit !== null || trainHit !== null || copHit !== null;
      });
    }

    this.updateExplosion(dt);

    const focus = driving ? vehicle.getCameraFocus(this.focusVec) : this.player.position;
    this.camCtl.update(dt, focus);
    this.applyDrunkCamera(timeMs);
    sky.update(this.camera.position, focus);
    this.updateMinimap();

    // Prozeduraler Motorsound (nur während der Fahrt).
    if (this.audioCtx && this.engineOsc && this.engineGain) {
      if (driving) {
        const vd = vehicle.debug();
        const speed = vd ? vd.speedAbs : 0;
        this.engineOsc.frequency.setTargetAtTime(70 + speed * 3.2, this.audioCtx.currentTime, 0.12);
        this.engineGain.gain.setTargetAtTime(0.02 + (vd?.thrust ?? 0) * 0.05, this.audioCtx.currentTime, 0.12);
      } else {
        this.engineGain.gain.setTargetAtTime(0, this.audioCtx.currentTime, 0.25);
      }
    }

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
    const interiorPrompt =
      this.interior === 'club'
        ? this.club?.getPrompt() ?? ''
        : this.interior === 'freighter'
          ? this.harbor?.getPrompt() ?? ''
          : this.workshop?.getPrompt() ?? '';
    const action = this.nowMs < this.actionMsgUntil ? this.actionMsg : '';
    // Prompt nur aus dem aktiven Bereich (drinnen oder draussen).
    let prompt = action || interiorPrompt;
    if (!prompt && this.interior === 'none') {
      prompt = this.club?.getPrompt() || this.workshop?.getPrompt() || this.harbor?.getPrompt() || this.shopPrompt || this.trafficPrompt || (v?.prompt ?? '');
    }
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
      health: this.player.health,
      rep: this.club?.repValue ?? 0,
      wanted: this.police?.wantedLevel ?? 0,
      wantedSeen: this.police?.isSeen ?? false,
      prompt,
    });
  }

  /** Alkohol-Effekte auf der Kamera: Schwanken (Kippen) bzw. Drehschwindel (Kippen + Sichtfeld-Pulsieren). */
  private applyDrunkCamera(timeMs: number): void {
    const drunk = this.club?.drunkState(timeMs) ?? { type: 'none' as const, remaining: 0 };
    const baseFov = 62;
    if (drunk.type === 'weave') {
      const t = timeMs / 1000;
      this.camera.rotateZ(Math.sin(t * 1.7) * 0.1 + Math.sin(t * 3.4) * 0.03);
      if (this.camera.fov !== baseFov) {
        this.camera.fov = baseFov;
        this.camera.updateProjectionMatrix();
      }
    } else if (drunk.type === 'spin') {
      const t = timeMs / 1000;
      this.camera.rotateZ(Math.sin(t * 3.1) * 0.2);
      const fov = baseFov + Math.sin(t * 5.5) * 7;
      if (Math.abs(this.camera.fov - fov) > 0.01) {
        this.camera.fov = fov;
        this.camera.updateProjectionMatrix();
      }
    } else if (this.camera.fov !== baseFov) {
      this.camera.fov = baseFov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Mini-Karte mit korrektem Standort und Blickrichtung aktualisieren. */
  private updateMinimap(): void {
    let x = this.player.position.x;
    let z = this.player.position.z;
    let yaw = this.player.yaw; // Spieler schaut in Richtung (sin yaw, cos yaw)
    let label: string | undefined;
    if (this.interior === 'club') {
      // Drinnen: Standort am Club-Eingang zeigen (der Innenraum liegt ausserhalb der Stadtkarte).
      x = CLUB.entrance.x;
      z = CLUB.entrance.z;
      yaw = this.camCtl.yaw + Math.PI;
      label = 'Im Vanilla Unicorn';
    } else if (this.interior === 'workshop') {
      x = this.workshop?.entrance.x ?? 70;
      z = (this.workshop?.entrance.z ?? 30) + 2.4;
      yaw = this.camCtl.yaw + Math.PI;
      label = 'In der Werkstatt';
    } else if (this.interior === 'freighter') {
      x = HARBOR.freighterDoor.x;
      z = HARBOR.freighterDoor.z - 2;
      yaw = this.camCtl.yaw + Math.PI;
      label = 'Im Frachter „Titan“';
    } else if (this.vehicle?.occupied) {
      const vd = this.vehicle.debug();
      if (vd) {
        x = vd.x;
        z = vd.z;
        yaw = vd.yaw;
      }
    }
    this.hud.updateMinimap(x, z, yaw, CLUB.door, label);
  }

  // ------------------------------------------------------------ Innenräume (Club, Werkstatt)

  /** Blendet die Aussenwelt aus, wenn ein Innenraum (Club/Werkstatt/Frachter) aktiv ist. */
  private setInterior(kind: 'none' | 'club' | 'workshop' | 'freighter' | 'armory'): void {
    this.interior = kind;
    const hidden = kind !== 'none';
    // Kamera im Raum halten, damit sie nicht hinter der Wand steht und nichts zeigt.
    if (kind === 'club') {
      this.camCtl.setBounds({ minX: -19.0, maxX: 19.0, minZ: -29.0, maxZ: 29.0, minY: 301.0, maxY: 308.2 });
      this.camCtl.yaw = 0;
      this.camCtl.pitch = 0.28;
      this.camCtl.snap();
    } else if (kind === 'workshop') {
      this.camCtl.setBounds({ minX: 191.0, maxX: 209.0, minZ: -6.8, maxZ: 6.8, minY: 301.0, maxY: 305.4 });
      this.camCtl.yaw = 0;
      this.camCtl.pitch = 0.28;
      this.camCtl.snap();
    } else if (kind === 'armory') {
      this.camCtl.setBounds({ minX: -11.0, maxX: 11.0, minZ: -9.0, maxZ: 9.0, minY: 401.0, maxY: 405.4 });
      this.camCtl.yaw = 0;
      this.camCtl.pitch = 0.28;
      this.camCtl.snap();
    } else if (kind === 'freighter') {
      this.camCtl.setBounds({ minX: 591.5, maxX: 608.5, minZ: -6.5, maxZ: 6.5, minY: 301.0, maxY: 305.2 });
      this.camCtl.yaw = 0;
      this.camCtl.pitch = 0.28;
      this.camCtl.snap();
    } else {
      this.camCtl.setBounds(null);
    }
    if (this.terrain) this.terrain.group.visible = !hidden;
    if (this.npcs) this.npcs.group.visible = !hidden;
    if (this.traffic) this.traffic.group.visible = !hidden;
    if (this.trains) this.trains.group.visible = !hidden;
    if (this.police) this.police.group.visible = !hidden;
    if (this.shops) this.shops.group.visible = !hidden;
    if (this.weapons) this.weapons.group.visible = !hidden;
    if (this.vehicle) this.vehicle.model.group.visible = !hidden;
    // Die Club-Gruppe enthält auch den Innen-Chunk: nur in anderen Innenräumen ausblenden.
    if (this.club) this.club.exteriorGroup.visible = kind !== 'workshop' && kind !== 'freighter';
    // Die Aussenfassade der Werkstatt nur in anderen Innenräumen ausblenden (drinnen regelt die Werkstatt selbst).
    if (this.workshop) this.workshop.exteriorGroup.visible = kind !== 'club' && kind !== 'freighter';
    // Hafen: drinnen im Frachter bleibt nur der Innenraum sichtbar (HarborSystem schaltet ihn).
    if (this.harbor) {
      this.harbor.group.visible = kind === 'none' || kind === 'freighter';
      this.harbor.exteriorGroup.visible = kind !== 'freighter';
    }
    if (this.explosionMesh) this.explosionMesh.visible = !hidden && this.explosionT > 0;
  }

  /** Teleport mit Kamera-Sprung (auch aus Club/Werkstatt heraus). */
  private teleportInternal(x: number, z: number, y?: number): void {
    if (!this.terrain) return;
    this.player.teleport(x, z, this.terrain, y);
    this.camCtl.snap();
    this.camCtl.update(0, this.player.position);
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
    const damage = weapon === 'rocketlauncher' ? 8 : weapon === 'sniper' ? 5 : weapon === 'karabiner' ? 3 : weapon === 'shotgun' ? 4 : 2;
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
    const speed = weapon === 'rocketlauncher' ? 45 : weapon === 'sniper' ? 120 : 95;
    weapons.fire(ox, oy, oz, dx, dy, dz, color, speed);
    const now = performance.now();
    // Schüsse in der Öffentlichkeit erhöhen die Fahndung (mit Cooldown).
    this.police?.addCrime(1, this.player.position.x, this.player.position.z, now, 1800);
    // Nächsten Treffer an NPC oder Polizist ermitteln und Schaden anwenden.
    const npcHit = this.npcs?.hitTest(ox, oy, oz, dx, dy, dz, 60) ?? null;
    const copHit = this.police?.hitTest(ox, oy, oz, dx, dy, dz, 60) ?? null;
    const dNpc = npcHit ? Math.hypot(npcHit.point.x - ox, npcHit.point.y - oy, npcHit.point.z - oz) : Infinity;
    const dCop = copHit ? Math.hypot(copHit.point.x - ox, copHit.point.y - oy, copHit.point.z - oz) : Infinity;
    if (copHit && dCop <= dNpc) {
      this.police?.shotHit(ox, oy, oz, dx, dy, dz, 60, damage, now, this.player.position.x, this.player.position.z);
    } else if (npcHit && this.npcs) {
      const killed = this.npcs.damageNpc(npcHit.index, damage, now, this.player.position.x, this.player.position.z);
      if (killed) {
        this.police?.addCrime(1, this.player.position.x, this.player.position.z, now);
        this.awardKills(1, this.nowMs);
      }
    }
    return true;
  }

  // ------------------------------------------------------------ Belohnung, Kollisionen, Busted

  private setAction(text: string, untilMs: number): void {
    this.actionMsg = text;
    this.actionMsgUntil = untilMs;
  }

  /** Belohnung für getötete Personen: je 2–10 CHF. */
  private awardKills(count: number, timeMs: number): void {
    let total = 0;
    for (let i = 0; i < count; i++) total += 2 + Math.floor(Math.random() * 9);
    if (total <= 0) return;
    this.shops?.addMoney(total);
    this.setAction(`Belohnung: +${total} CHF`, timeMs + 2200);
  }

  /**
   * Prüft, ob das Fahrzeug in einem Gebäude steckt; gibt die Aufprallstärke zurück.
   * Auto/Flugauto nutzen die echte Modellgrösse (Breite 1,72 m, Länge 4,3 m) als
   * gerichtete Box (OBB) statt eines zu grossen Kreises.
   */
  /** Zu weit draussen oder im Meer: zurück in den Hafen teleportieren (man darf sehr weit hinaus). */
  private enforceWorldBounds(dt: number, timeMs: number, active: boolean): void {
    if (this.interior !== 'none' || this.busted) return;
    this.farTeleportTimer -= dt;
    if (this.farTeleportTimer > 0) return;
    this.farTeleportTimer = 0.25;
    const driving = this.vehicle?.occupied ?? false;
    let x = this.player.position.x;
    let y = this.player.position.y;
    let z = this.player.position.z;
    if (driving) {
      const vd = this.vehicle?.debug();
      if (!vd) return;
      x = vd.x;
      y = vd.y;
      z = vd.z;
    }
    const tooFar = Math.abs(x) > WORLD.farLimit || Math.abs(z) > WORLD.farLimit;
    const inSea = !driving && active && y < SEA_Y - 0.3;
    if (!tooFar && !inSea) return;
    if (driving) this.vehicle?.exitFromApi();
    this.teleportInternal(HARBOR.spawn.x, HARBOR.spawn.z);
    this.setAction(tooFar ? 'Zu weit hinaus – zurück im Hafen' : 'Ins Meer gefallen – zurück im Hafen', timeMs + 2800);
  }

  private buildingImpact(x: number, y: number, z: number, yaw: number, model: string, speedAbs: number): number | null {
    // Boote und Frachter fahren nur auf dem Wasser und prallen nicht an Gebäuden ab.
    if (model === 'boat' || model === 'freighter') return null;
          const isCar = model === 'car' || model === 'aircar' || model === 'moto';
      if (isCar) {
        const halfW = model === 'moto' ? 0.35 : 0.86; // halbe Modellbreite
        const halfL = model === 'moto' ? 1.1 : 2.16; // halbe Modelllänge
      const yLow = y - 0.42;
      const yHigh = y + 0.78;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const rx = Math.cos(yaw);
      const rz = -Math.sin(yaw);
      const reach = Math.hypot(halfW, halfL);
      for (const c of this.buildingColliders) {
        if (x < c.minX - reach || x > c.maxX + reach || z < c.minZ - reach || z > c.maxZ + reach) continue;
        if (yHigh < c.bottom || yLow > c.top) continue;
        // Separating-Axis-Test: Weltachsen + Fahrzeugachsen.
        const bx = (c.minX + c.maxX) / 2;
        const bz = (c.minZ + c.maxZ) / 2;
        const bhx = (c.maxX - c.minX) / 2;
        const bhz = (c.maxZ - c.minZ) / 2;
        const dx = bx - x;
        const dz = bz - z;
        let separated = false;
        const axes: Array<[number, number]> = [[fx, fz], [rx, rz], [1, 0], [0, 1]];
        for (const [ax, az] of axes) {
          const dist = Math.abs(dx * ax + dz * az);
          const carR = halfL * Math.abs(fx * ax + fz * az) + halfW * Math.abs(rx * ax + rz * az);
          const boxR = bhx * Math.abs(ax) + bhz * Math.abs(az);
          if (dist > carR + boxR) {
            separated = true;
            break;
          }
        }
        if (separated) continue;
        if (speedAbs < 5) continue;
        return speedAbs + 10;
      }
      return null;
    }
    const planeKind = isPlaneKind(model as import('../physics/protocol').VehicleKind);
    const r = model === 'jet' ? 11 : model === 'cessna' ? 4.5 : model === 'plane' ? 6.5 : 2.6;
    const cy = model === 'plane' || model === 'cessna' || model === 'jet' ? y + 2.0 : y + 0.8;
    for (const c of this.buildingColliders) {
      if (x < c.minX - r || x > c.maxX + r || z < c.minZ - r || z > c.maxZ + r) continue;
      if (cy < c.bottom - 0.5 || cy > c.top + 0.8) continue;
      if (speedAbs < 5 && !planeKind) continue;
      return speedAbs + 10;
    }
    return null;
  }

  /** Schaden am Spielerfahrzeug durch einen Aufprall; bei grosser Wucht Explosion. */
  private applyVehicleImpact(impact: number, timeMs: number, forceExplode: boolean): void {
    const vehicle = this.vehicle;
    if (!vehicle || !vehicle.occupied) return;
    if (timeMs < this.collisionCooldownUntil) return;
    if (!forceExplode && impact < 12) return;
    this.collisionCooldownUntil = timeMs + 1000;
    const dmg = forceExplode ? 100 : Math.min(100, Math.round((impact - 8) * 1.3));
    const dead = vehicle.applyDamage(dmg);
    const vd = vehicle.debug();
    if (forceExplode || dead || impact >= 46) {
      this.explodeVehicle(vd.x, vd.y + 1.2, vd.z, timeMs);
    } else {
      this.setAction(`Fahrzeug beschädigt (${Math.round(vehicle.health)} %)`, timeMs + 2000);
    }
  }

  private explodeVehicle(x: number, y: number, z: number, timeMs: number): void {
    const vehicle = this.vehicle;
    if (!vehicle) return;
    if (vehicle.occupied) vehicle.exitFromApi();
    this.spawnExplosion(x, y, z);
    vehicle.resetToSpawnCar();
    this.setAction('Fahrzeug explodiert!', timeMs + 2600);
    this.player.takeDamage(100);
  }

  private spawnExplosion(x: number, y: number, z: number): void {
    const mesh = this.explosionMesh;
    if (!mesh) return;
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(1.5);
    (mesh.material as THREE.MeshBasicMaterial).opacity = 0.95;
    mesh.visible = true;
    this.explosionT = 0.7;
  }

  private updateExplosion(dt: number): void {
    const mesh = this.explosionMesh;
    if (!mesh) return;
    if (this.explosionT <= 0) return;
    this.explosionT = Math.max(0, this.explosionT - dt);
    const k = 1 - this.explosionT / 0.7;
    mesh.scale.setScalar(1.5 + k * 9);
    (mesh.material as THREE.MeshBasicMaterial).opacity = 0.95 * (1 - k);
    if (this.explosionT === 0) mesh.visible = false;
  }

  /** 3-Sekunden-„Busted!“-Bildschirm nach dem Tod. */
  private triggerBusted(timeMs: number): void {
    this.busted = true;
    this.bustedUntil = timeMs + 3000;
    if (this.vehicle?.occupied) this.vehicle.exitFromApi();
    this.shops?.close();
    this.club?.forceExit();
    this.workshop?.forceExit();
    this.harbor?.forceExit();
    this.hud.showBusted();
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
      wanted: this.police?.wantedLevel ?? 0,
      cops: this.police?.activeCount ?? 0,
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

  /** Test-API: meldet ein Verbrechen und startet die Fahndung. */
  crimeFromApi(stars = 1): boolean {
    return this.police?.addCrime(stars, this.player.position.x, this.player.position.z, performance.now()) ?? false;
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
      health: this.player.health,
      wanted: this.police?.wantedLevel ?? 0,
      cops: this.police?.activeCount ?? 0,
      vehicleHealth: this.vehicle?.health ?? 0,
      busted: this.busted,
      elapsed: this.elapsed,
      interior: this.interior,
      club: this.club?.debug() ?? null,
      workshop: this.workshop?.debug() ?? null,
      harbor: this.harbor?.debug() ?? null,
    };
  }

  sample(seconds: number): Promise<SampleResult> {
    return this.stats.sample(seconds);
  }

  setKey(code: string, down: boolean): void {
    this.input?.setKey(code, down);
  }

  teleport(x: number, z: number, y?: number): void {
    // Teleport führt immer aus Innenräumen heraus.
    this.club?.forceExit();
    this.workshop?.forceExit();
    this.harbor?.forceExit();
    this.teleportInternal(x, z, y);
  }

  clubDebug(): ClubDebugInfo | null {
    return this.club?.debug() ?? null;
  }

  /** Test-API: Outfit direkt setzen (z. B. für den Club-Dresscode). */
  setOutfitFromApi(id: string): void {
    this.player.setOutfit(id);
    this.shops?.setOutfitId(id);
  }

  workshopDebug(): WorkshopDebugInfo | null {
    return this.workshop?.debug() ?? null;
  }

  /** Test-API: stellt die Spielfigur an die Bar und öffnet das Bar-Panel. */
  clubOpenBarFromApi(): boolean {
    if (!this.club?.isInside) return false;
    this.teleportInternal(13.6, -2, 300.1);
    return this.club.openBarForTest();
  }

  clubBuyDrinkFromApi(id: string): boolean {
    return this.club?.buyDrinkById(id) ?? false;
  }

  addMoneyFromApi(amount: number): void {
    this.shops?.addMoney(amount);
  }

  /** Am Steuer des Frachters: Innenraum verlassen und den Frachter „Titan“ aufs Meer setzen. */
  private boardFreighter(): void {
    const vehicle = this.vehicle;
    if (!vehicle) return;
    this.harbor?.forceExit();
    this.harbor?.setFreighterSailing(true);
    vehicle.enterAt(HARBOR.sailAway.x, SEA_Y + 0.4, HARBOR.sailAway.z, HARBOR.sailAway.yaw, false, 'freighter');
    this.setAction('Frachter „Titan“ – du hast das Ruder!', this.nowMs + 3200);
  }

  harborDebug(): { inside: boolean; panelOpen: boolean; owned: Record<BoatStyle, boolean>; money: number } | null {
    return this.harbor?.debug() ?? null;
  }

  harborOpenDealerFromApi(): boolean {
    return this.harbor?.openPanelForTest() ?? false;
  }

  harborBuyBoatFromApi(style: BoatStyle): boolean {
    return this.harbor?.buyForTest(style) ?? false;
  }

  harborInteractFromApi(): boolean {
    return this.harbor?.interact() ?? false;
  }

  /** Test-API: stellt die Spielfigur im Frachter an den Helm und übernimmt das Ruder. */
  harborOpenHelmFromApi(): boolean {
    if (!this.harbor?.isInside) return false;
    this.teleportInternal(600 + HELM.x + 0.4, HELM.z + 0.6, 300.1);
    this.harbor.update(0, performance.now(), this.player.position.x, this.player.position.y, this.player.position.z);
    return this.harbor.interact();
  }

  /** Test-API: stellt die Spielfigur in der Werkstatt an die Werkbank und öffnet das Panel. */
  workshopOpenPanelFromApi(): boolean {
    if (!this.workshop?.isInside) return false;
    this.teleportInternal(193.3, -4.5, 300.1);
    return this.workshop.openPanelForTest();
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
