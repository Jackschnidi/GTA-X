// Begehbarer Waffenladen: einfacher Innenraum mit Theke und Regalen.
// Die Kauf-UI nutzt das bestehende ShopSystem (forced shop).

import * as THREE from 'three/webgpu';
import { SHOPS, type ShopDef } from '../world/cityLayout';
import type { ShopSystem } from './ShopSystem';

export const ARMORY = {
  origin: { x: 0, y: 400, z: 0 },
  hx: 12,
  hz: 10,
} as const;

export interface ArmoryCallbacks {
  teleport(x: number, z: number, y?: number): void;
  onInsideChange(inside: boolean): void;
}

export class ArmorySystem {
  readonly group = new THREE.Group();
  readonly exteriorGroup = new THREE.Group();

  private readonly cb: ArmoryCallbacks;
  private readonly shops: ShopSystem;
  private built = false;
  private inside = false;
  private currentShop: ShopDef | null = null;
  private prompt = '';

  constructor(cb: ArmoryCallbacks, shops: ShopSystem) {
    this.cb = cb;
    this.shops = shops;
    this.group.name = 'ArmoryInterior';
    this.group.position.set(ARMORY.origin.x, ARMORY.origin.y, ARMORY.origin.z);
    this.group.visible = false;
    this.exteriorGroup.name = 'ArmoryExterior';
    this.buildInterior();
  }

  private buildInterior(): void {
    if (this.built) return;
    this.built = true;
    const matFloor = new THREE.MeshStandardMaterial({ color: 0x2a2a30, roughness: 0.9 });
    const matWall = new THREE.MeshStandardMaterial({ color: 0x3a3a42, roughness: 0.8 });
    const matCounter = new THREE.MeshStandardMaterial({ color: 0x6b4a2e, roughness: 0.6 });
    const floor = new THREE.Mesh(new THREE.BoxGeometry(ARMORY.hx * 2, 0.2, ARMORY.hz * 2), matFloor);
    floor.position.y = -0.1;
    this.group.add(floor);
    const wallN = new THREE.Mesh(new THREE.BoxGeometry(ARMORY.hx * 2, 3.2, 0.2), matWall);
    wallN.position.set(0, 1.6, -ARMORY.hz);
    this.group.add(wallN);
    const wallS = new THREE.Mesh(new THREE.BoxGeometry(ARMORY.hx * 2, 3.2, 0.2), matWall);
    wallS.position.set(0, 1.6, ARMORY.hz);
    this.group.add(wallS);
    const wallE = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.2, ARMORY.hz * 2), matWall);
    wallE.position.set(ARMORY.hx, 1.6, 0);
    this.group.add(wallE);
    const wallW = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.2, ARMORY.hz * 2), matWall);
    wallW.position.set(-ARMORY.hx, 1.6, 0);
    this.group.add(wallW);
    const counter = new THREE.Mesh(new THREE.BoxGeometry(6, 1.1, 1.2), matCounter);
    counter.position.set(0, 0.55, 0);
    this.group.add(counter);
    const light = new THREE.PointLight(0xffd27a, 1.2, 30);
    light.position.set(0, 2.6, 0);
    this.group.add(light);
  }

  update(_dt: number, _nowMs: number, player: THREE.Vector3): string {
    this.prompt = '';
    if (this.inside) {
      // Verlassen über Tür an der Südseite.
      if (Math.abs(player.x - ARMORY.origin.x) < 3 && player.z > ARMORY.origin.z + ARMORY.hz - 2) {
        this.prompt = 'E – Waffenladen verlassen';
      }
      // Shop-Panel freigeben, wenn nahe Theke.
      if (this.currentShop && Math.hypot(player.x - ARMORY.origin.x, player.z - ARMORY.origin.z) < 6) {
        this.shops.setForcedShop(this.currentShop.id);
      } else {
        this.shops.setForcedShop(null);
      }
      return this.prompt;
    }
    // Eingang an begehbaren Waffenläden.
    const weaponShops = SHOPS.filter((s) => s.kind === 'weapons');
    let best: ShopDef | null = null;
    let bestD = 4.5;
    for (const s of weaponShops) {
      const doorX = s.x;
      const doorZ = s.z - 0.5;
      const d = Math.hypot(player.x - doorX, player.z - doorZ);
      if (d < bestD && Math.abs(player.y) < 3) {
        bestD = d;
        best = s;
      }
    }
    if (best) {
      this.currentShop = best;
      this.prompt = 'E – Waffenladen betreten';
    } else {
      this.currentShop = null;
    }
    return this.prompt;
  }

  interact(): boolean {
    if (this.inside) {
      this.exit();
      return true;
    }
    if (!this.currentShop) return false;
    this.enter();
    return true;
  }

  private enter(): void {
    if (this.inside) return;
    this.group.visible = true;
    this.inside = true;
    this.cb.onInsideChange(true);
    this.cb.teleport(ARMORY.origin.x, ARMORY.origin.z + 4, ARMORY.origin.y + 0.1);
    if (this.currentShop) this.shops.setForcedShop(this.currentShop.id);
  }

  private exit(): void {
    if (!this.inside) return;
    this.inside = false;
    this.group.visible = false;
    this.shops.setForcedShop(null);
    this.cb.onInsideChange(false);
    if (this.currentShop) {
      this.cb.teleport(this.currentShop.x, this.currentShop.z - 2.2);
    }
  }

  forceExit(): void {
    if (this.inside) this.exit();
  }
}
