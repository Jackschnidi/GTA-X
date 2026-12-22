// Einstiegspunkt: Spiel erzeugen, starten und eine kleine Test-API bereitstellen.

import './style.css';
import { Game, type CityDebugInfo, type GameSnapshot, type WorkshopDebugInfo } from './core/Game';
import { CLUB, type ClubDebugInfo } from './club/ClubSystem';
import type { CarCustomization } from './vehicle/VehicleModel';
import type { QualityLevel } from './core/config';
import type { SampleResult } from './core/Stats';
import type { VehicleDebug } from './vehicle/VehicleSystem';
import type { BoatClass as BoatStyle, VehicleInput, VehicleMode } from './physics/protocol';

const game = new Game();

const api = {
  snapshot: (): GameSnapshot => game.getSnapshot(),
  sample: (seconds: number): Promise<SampleResult> => game.sample(seconds),
  setQuality: (level: QualityLevel): void => game.setQuality(level),
  setAutoResolution: (enabled: boolean): void => game.setAutoResolution(enabled),
  press: (code: string, down: boolean): void => game.setKey(code, down),
  teleport: (x: number, z: number, y?: number): void => game.teleport(x, z, y),
  look: (yaw: number, pitch?: number): void => game.setLook(yaw, pitch),
  respawn: (): void => game.respawn(),
  start: (): void => game.startFromApi(),
  pause: (): void => game.showPauseForTest(),
  // Fahrzeug
  vehicle: (): VehicleDebug | null => game.vehicleDebug(),
  enterCar: (): boolean => game.enterCar(),
  exitCar: (): boolean => game.exitCar(),
  setVehicleMode: (mode: VehicleMode, force = false): boolean => game.setVehicleMode(mode, force),
  forceVehicleInput: (input: Partial<VehicleInput> | null): void => game.forceVehicleInput(input),
  teleportCar: (x: number, y: number, z: number, yaw: number): void => game.teleportCar(x, y, z, yaw),
  resetCar: (): void => game.resetCar(),
  // Stadt, Läden, Waffen
  city: (): CityDebugInfo => game.cityDebug(),
  trains: (): Array<{ x: number; y: number; z: number; yaw: number }> => game.trainPositions(),
  wallet: (): { money: number; weapon: string; ammo: number; weaponName: string } => game.walletInfo(),
  fire: (): boolean => game.fireFromApi(),
  crime: (stars = 1): boolean => game.crimeFromApi(stars),
  // Nachtclub & Werkstatt
  club: (): ClubDebugInfo | null => game.clubDebug(),
  clubDoor: (): { x: number; z: number; entranceX: number; entranceZ: number; site: { x0: number; x1: number; z0: number; z1: number } } => ({
    x: CLUB.door.x, z: CLUB.door.z, entranceX: CLUB.entrance.x, entranceZ: CLUB.entrance.z,
    site: { x0: CLUB.site.x0, x1: CLUB.site.x1, z0: CLUB.site.z0, z1: CLUB.site.z1 },
  }),
  workshop: (): WorkshopDebugInfo | null => game.workshopDebug(),
  customization: (): CarCustomization | null => game.workshopDebug()?.customization ?? null,
  setOutfit: (id: string): void => game.setOutfitFromApi(id),
  workshopOpenPanel: (): boolean => game.workshopOpenPanelFromApi(),
  clubOpenBar: (): boolean => game.clubOpenBarFromApi(),
  clubBuyDrink: (id: string): boolean => game.clubBuyDrinkFromApi(id),
  addMoney: (amount: number): void => game.addMoneyFromApi(amount),
  // Hafen, Boote, Frachter
  harbor: () => game.harborDebug(),
  harborOpenDealer: (): boolean => game.harborOpenDealerFromApi(),
  harborBuyBoat: (style: BoatStyle): boolean => game.harborBuyBoatFromApi(style),
  harborInteract: (): boolean => game.harborInteractFromApi(),
  harborOpenHelm: (): boolean => game.harborOpenHelmFromApi(),
};

declare global {
  interface Window {
    __eldorado?: typeof api;
  }
}

window.__eldorado = api;

game.init().catch((err: unknown) => {
  console.error('[ElDorado] Initialisierung fehlgeschlagen:', err);
  game.showError(err);
});
