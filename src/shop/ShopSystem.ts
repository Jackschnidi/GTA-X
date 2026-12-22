// Shops (Kiosk, Waffe, Mode, Imbiss): Kiosk-Gebäude mit Neon-Schildern,
// Nähe-Prompt, DOM-Panel mit Kauf-Buttons, Geld, Waffe/Munition und Effekte.

import * as THREE from 'three/webgpu';
import { SHOPS, type ShopDef, type ShopItemDef } from '../world/cityLayout';

export type WeaponId = 'none' | 'pistol' | 'karabiner';

export interface WalletInfo {
  money: number;
  weapon: WeaponId;
  ammo: number;
  weaponName: string;
  ownedItems: Record<string, number>;
}

const START_MONEY = 250;
const INTERACT_RADIUS = 3.6;
const AMMO_ON_BUY = 24;
const KIND_LABEL: Record<ShopDef['kind'], string> = {
  kiosk: 'Kiosk',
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

interface MeshBuf {
  pos: number[];
  nrm: number[];
  col: number[];
  idx: number[];
}

function pushBox(buf: MeshBuf, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: number): void {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  g.translate(cx, cy, cz);
  const p = g.attributes.position as THREE.BufferAttribute;
  const n = g.attributes.normal as THREE.BufferAttribute;
  const base = buf.pos.length / 3;
  const c = new THREE.Color(color);
  for (let i = 0; i < p.count; i++) {
    buf.pos.push(p.getX(i), p.getY(i), p.getZ(i));
    buf.nrm.push(n.getX(i), n.getY(i), n.getZ(i));
    buf.col.push(c.r, c.g, c.b);
  }
  const idx = g.index;
  if (idx) for (let i = 0; i < idx.count; i++) buf.idx.push(base + idx.getX(i));
  g.dispose();
}

function bufToGeometry(buf: MeshBuf): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(buf.nrm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(buf.col, 3));
  geo.setIndex(buf.idx);
  geo.computeBoundingSphere();
  return geo;
}

function darken(color: number, f: number): number {
  const r = Math.round(((color >> 16) & 0xff) * f);
  const g = Math.round(((color >> 8) & 0xff) * f);
  const b = Math.round((color & 0xff) * f);
  return (r << 16) | (g << 8) | b;
}

function makeSignTexture(name: string, color: number): THREE.CanvasTexture | null {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const hex = `#${color.toString(16).padStart(6, '0')}`;
    ctx.fillStyle = '#0b1622';
    ctx.fillRect(0, 0, 512, 96);
    ctx.strokeStyle = hex;
    ctx.lineWidth = 6;
    ctx.strokeRect(5, 5, 502, 86);
    ctx.font = '700 44px "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = hex;
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#f4fbff';
    ctx.fillText(name, 256, 46, 474);
    ctx.shadowBlur = 0;
    ctx.fillStyle = hex;
    ctx.fillRect(20, 78, 472, 5);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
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
      'background:rgba(10,18,30,0.92)',
      'border:1px solid rgba(120,200,220,0.32)',
      'border-radius:12px',
      'padding:16px 18px 14px',
      'color:#eaf2f8',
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
    title.style.cssText = 'font-size:18px;font-weight:800;letter-spacing:0.04em;color:#2fe0d0';
    const sub = document.createElement('div');
    sub.style.cssText = 'font-size:11px;color:#9fb3c6;letter-spacing:0.08em;text-transform:uppercase;white-space:nowrap';
    head.append(title, sub);
    panel.appendChild(head);

    const money = document.createElement('div');
    money.style.cssText = 'font-size:13px;color:#eaf2f8;margin-bottom:10px;font-variant-numeric:tabular-nums';
    panel.appendChild(money);

    const list = document.createElement('div');
    list.style.cssText = 'display:flex;flex-direction:column';
    panel.appendChild(list);

    const msg = document.createElement('div');
    msg.style.cssText = 'min-height:20px;margin-top:10px;font-size:12px;font-weight:600;color:#2fe0d0';
    panel.appendChild(msg);

    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Schliessen (Esc)';
    close.style.cssText = [
      'margin-top:10px',
      'width:100%',
      'padding:9px 12px',
      'border-radius:8px',
      'border:1px solid rgba(120,200,220,0.35)',
      'background:rgba(120,200,220,0.12)',
      'color:#eaf2f8',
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
    const bodies: MeshBuf = { pos: [], nrm: [], col: [], idx: [] };
    const glow: MeshBuf = { pos: [], nrm: [], col: [], idx: [] };

    for (const s of SHOPS) {
      const bodyCol = darken(s.color, 0.42);
      const dk = 0x1b2530;
      // Körper (4.0 × 3.0 m, Höhe 3.2 m) muss in die Kollisionsbox x ±2.2 / z ±1.8 passen.
      pushBox(bodies, s.x, 0.12, s.z, 4.0, 0.24, 3.0, dk);
      pushBox(bodies, s.x, 1.45, s.z, 4.0, 2.5, 3.0, bodyCol);
      pushBox(bodies, s.x, 2.86, s.z, 4.3, 0.28, 3.3, dk);
      // Sockel-/Fensterband rundherum (dunkel, leicht hervorgehoben)
      const sideX = Math.abs(Math.sin(s.yaw)) > 0.5;
      const dirX = Math.sign(Math.sin(s.yaw)) || 1;
      const dirZ = Math.cos(s.yaw) >= 0 ? 1 : -1;
      // Leuchtendes Schaufenster auf der Eingangsseite
      if (sideX) {
        pushBox(glow, s.x + dirX * 2.02, 1.45, s.z, 0.08, 1.05, 2.3, s.color);
      } else {
        pushBox(glow, s.x, 1.45, s.z + dirZ * 1.52, 3.1, 1.05, 0.08, s.color);
      }
      // Schmaler Lichtstreifen über dem Schaufenster
      if (sideX) {
        pushBox(glow, s.x + dirX * 2.03, 2.06, s.z, 0.06, 0.1, 2.3, 0xffffff);
      } else {
        pushBox(glow, s.x, 2.06, s.z + dirZ * 1.53, 3.1, 0.1, 0.06, 0xffffff);
      }
    }

    const bodyMesh = new THREE.Mesh(
      bufToGeometry(bodies),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.2 }),
    );
    bodyMesh.name = 'ShopBody';
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    this.group.add(bodyMesh);

    const glowMesh = new THREE.Mesh(
      bufToGeometry(glow),
      new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    );
    glowMesh.name = 'ShopGlow';
    this.group.add(glowMesh);

    // Neon-Schilder (eines pro Laden, Text als CanvasTexture)
    const signGeo = new THREE.PlaneGeometry(3.7, 0.7);
    for (const s of SHOPS) {
      const tex = makeSignTexture(s.name, s.color);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        toneMapped: false,
        side: THREE.DoubleSide,
        transparent: false,
      });
      const sign = new THREE.Mesh(signGeo, mat);
      const fx = Math.sin(s.yaw);
      const fz = Math.cos(s.yaw);
      sign.position.set(s.x + fx * 0.35, 3.42, s.z + fz * 0.35);
      sign.rotation.y = s.yaw;
      sign.name = `ShopSign:${s.id}`;
      this.group.add(sign);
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
  weaponName(): string {
    if (this.weaponsLocked && this.weapon !== 'none') return `${this.weapon === 'pistol' ? 'Plasma-Pistole' : 'Schock-Karabiner'} (gesperrt)`;
    if (this.weapon === 'pistol') return this.weaponEquipped ? 'Plasma-Pistole' : 'Plasma-Pistole (geholstert)';
    if (this.weapon === 'karabiner') return this.weaponEquipped ? 'Schock-Karabiner' : 'Schock-Karabiner (geholstert)';
    return '–';
  }

  weaponColor(): number {
    if (!this.weaponEquipped || this.weaponsLocked) return 0;
    if (this.weapon === 'pistol') return 0x66e6ff;
    if (this.weapon === 'karabiner') return 0xffa030;
    return 0;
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

  /** Kiosk in Reichweite kann jetzt überfallen werden? (Waffe in der Hand, nicht auf Cooldown) */
  canRobNearby(nowMs: number): boolean {
    const id = this.nearId;
    if (!id || this.weapon === 'none' || !this.weaponEquipped) return false;
    const shop = SHOPS.find((s) => s.id === id);
    if (!shop || shop.kind !== 'kiosk') return false;
    return nowMs >= (this.robbedUntil[id] ?? 0);
  }

  /** Kiosk überfallen: bringt Geld und startet den Cooldown. */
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
    let best: ShopDef | null = null;
    let bestD = INTERACT_RADIUS;
    for (const s of SHOPS) {
      // Die Tuning-Werkstatt wird als begehbare Werkstatt separat behandelt.
      if (s.kind === 'tuning') continue;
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
          ? ' · R – Kiosk überfallen'
          : ' · Kiosk (mit Waffe überfallen?)'
        : '';
    return `E – ${best.name} öffnen${robHint}`;
  }

  private nearShop(): ShopDef | null {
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
    this.panelMsg.style.color = warn ? '#ffb454' : '#2fe0d0';
  }

  private itemState(item: ShopItemDef): { disabled: boolean; poor: boolean; label: string } {
    if (item.effect === 'tuning' && this.ownedItems[item.id]) {
      return { disabled: true, poor: false, label: 'Eingebaut' };
    }
    if (item.effect === 'outfit' && this.outfitId === String(item.value)) {
      return { disabled: true, poor: false, label: 'Angezogen' };
    }
    if (item.effect === 'weapon') {
      const w = item.value === 'karabiner' ? 'karabiner' : 'pistol';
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
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 0;border-top:1px solid rgba(120,200,220,0.14)';

      const left = document.createElement('div');
      left.style.cssText = 'display:flex;flex-direction:column;gap:1px;min-width:0';
      const nm = document.createElement('div');
      nm.textContent = item.name;
      nm.style.cssText = 'font-weight:700;font-size:13px;color:#eaf2f8';
      const ds = document.createElement('div');
      ds.textContent = item.desc;
      ds.style.cssText = 'font-size:11px;color:#9fb3c6';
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
        'border-radius:8px',
        'border:1px solid rgba(47,224,208,0.45)',
        'background:rgba(47,224,208,0.15)',
        'color:#2fe0d0',
        'font-size:12px',
        'font-weight:700',
        'cursor:pointer',
        'font-family:inherit',
        'white-space:nowrap',
        st.disabled ? 'opacity:0.4;cursor:default;border-color:rgba(120,200,220,0.2);color:#9fb3c6;background:rgba(120,200,220,0.08)' : '',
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
        const w: WeaponId = item.value === 'karabiner' ? 'karabiner' : 'pistol';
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
