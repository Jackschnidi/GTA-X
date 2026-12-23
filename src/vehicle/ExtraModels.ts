// Prozedurale Zusatzmodelle (Vertex-Farben, +Z = vorn, +Y = oben, Meter):
// Motorrad, Cessna, Privatjet, vier Boote und der Frachter „TITAN“.
// Alle Geometrien sind nicht-indiziert und für MeshStandardMaterial({ vertexColors: true }) gebaut.
// Hohe Auflösung: viele Segmente, echte Rundungen (Loft-Rümpfe, Flügelprofile, Speichenräder).

import * as THREE from 'three/webgpu';

export type ExtraBoatStyle = 'sailboat' | 'motorboat' | 'yacht-s' | 'yacht-l';

class GB {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private readonly c = new THREE.Color();
  private readonly v = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly nm = new THREE.Matrix3();
  private readonly pv = new THREE.Vector3();
  private readonly sv = new THREE.Vector3();

  add(geo: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    this.e.set(rx, ry, rz);
    this.q.setFromEuler(this.e);
    this.m.compose(this.pv.set(x, y, z), this.q, this.sv.set(sx, sy, sz));
    this.nm.getNormalMatrix(this.m);
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    this.c.setHex(color);
    for (let i = 0; i < p.count; i++) {
      this.v.fromBufferAttribute(p, i).applyMatrix4(this.m);
      this.pos.push(this.v.x, this.v.y, this.v.z);
      this.v.fromBufferAttribute(n, i).applyMatrix3(this.nm).normalize();
      this.nor.push(this.v.x, this.v.y, this.v.z);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
    if (g !== geo) g.dispose();
    geo.dispose();
    return this;
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: number): this {
    if (x1 <= x0 || y1 <= y0 || z1 <= z0) return this;
    return this.add(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), color, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  }

  /** Zylinder entlang einer Achse: axis 'x' | 'y' | 'z'. */
  cyl(x: number, y: number, z: number, rTop: number, rBottom: number, len: number, color: number, axis: 'x' | 'y' | 'z' = 'y', seg = 12): this {
    const geo = new THREE.CylinderGeometry(rTop, rBottom, len, seg);
    if (axis === 'x') return this.add(geo, color, x, y, z, 0, 0, Math.PI / 2);
    if (axis === 'z') return this.add(geo, color, x, y, z, Math.PI / 2, 0, 0);
    return this.add(geo, color, x, y, z);
  }

  sph(x: number, y: number, z: number, r: number, color: number, sx = 1, sy = 1, sz = 1, wSeg = 16, hSeg = 12): this {
    return this.add(new THREE.SphereGeometry(r, wSeg, hSeg), color, x, y, z, 0, 0, 0, sx, sy, sz);
  }

  tri(p0: [number, number, number], p1: [number, number, number], p2: [number, number, number], color: number): this {
    const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
    const bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
    let nx = ay * bz - az * by;
    let ny = az * bx - ax * bz;
    let nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    this.c.setHex(color);
    for (const p of [p0, p1, p2]) {
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(nx, ny, nz);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
    return this;
  }

  quad(p0: [number, number, number], p1: [number, number, number], p2: [number, number, number], p3: [number, number, number], color: number): this {
    this.tri(p0, p1, p2, color);
    this.tri(p0, p2, p3, color);
    return this;
  }

  /** Dünnes, beidseitig sichtbares Dreieck (Segel, Flossen, Verkleidungen). */
  sail(p0: [number, number, number], p1: [number, number, number], p2: [number, number, number], color: number): this {
    this.tri(p0, p1, p2, color);
    this.tri(p0, p2, p1, color);
    return this;
  }

  /** Dünnes, beidseitig sichtbares Viereck (Flossen, Leitwerke, Decks). */
  panel(a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number], color: number): this {
    this.sail(a, b, c, color);
    this.sail(a, c, d, color);
    return this;
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    geo.computeBoundingSphere();
    return geo;
  }
}

const WHITE = 0xeef1f4;
const DARK = 0x1c2229;
const TIRE = 0x15181c;
const GLASS = 0x1d2c3c;
const GLASS_L = 0x3a5068;
const GREY = 0xb4bcc4;
const CHROME = 0xd8dee4;
const TEAL = 0x1f8f9a;
const RED_LIGHT = 0xd63a2f;
const GREEN_LIGHT = 0x4fd98a;
const TEAK = 0xb08a5a;
const SEAT = 0xe9e3d4;

/** Zylinder/Rohr entlang Z: rBack am Heck (z0), rFront vorn (z1), squashY drückt die Höhe. */
function tubeZ(
  g: GB, color: number, x: number, y: number, z0: number, z1: number, rBack: number, rFront: number, seg = 20, squashY = 1,
): void {
  g.add(new THREE.CylinderGeometry(rFront, rBack, z1 - z0, seg), color, x, y, (z0 + z1) / 2, Math.PI / 2, 0, 0, 1, squashY, 1);
}

/** Dünnes Rohr zwischen zwei Punkten (Wanten, Streben, Relingstützen). */
function strut(g: GB, color: number, a: [number, number, number], b: [number, number, number], r: number, seg = 6): void {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return;
  const geo = new THREE.CylinderGeometry(r, r, len, seg);
  // Cylinder steht auf +Y: auf Richtung a→b drehen.
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(dx / len, dy / len, dz / len),
  );
  const e = new THREE.Euler().setFromQuaternion(q);
  g.add(geo, color, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, e.x, e.y, e.z);
}

/** Gepfeilter, leicht angewinkelter Flügel mit Dicke (x = Spannweite, z = Tiefe). */
function wingSlab(
  g: GB, color: number, side: 1 | -1, x0: number, x1: number, y0: number, y1: number,
  zRoot0: number, zRoot1: number, zTip0: number, zTip1: number, thick: number,
): void {
  const ax0 = x0 * side, ax1 = x1 * side;
  const top = (x: number, y: number, z: number): [number, number, number] => [x, y + thick / 2, z];
  const bot = (x: number, y: number, z: number): [number, number, number] => [x, y - thick / 2, z];
  g.panel(top(ax0, y0, zRoot0), top(ax1, y1, zTip0), top(ax1, y1, zTip1), top(ax0, y0, zRoot1), color);
  g.panel(bot(ax0, y0, zRoot0), bot(ax0, y0, zRoot1), bot(ax1, y1, zTip1), bot(ax1, y1, zTip0), color);
  g.panel(top(ax0, y0, zRoot1), bot(ax0, y0, zRoot1), bot(ax1, y1, zTip1), top(ax1, y1, zTip1), color);
  g.panel(top(ax0, y0, zRoot0), top(ax1, y1, zTip0), bot(ax1, y1, zTip0), bot(ax0, y0, zRoot0), color);
  g.panel(top(ax1, y1, zTip0), top(ax1, y1, zTip1), bot(ax1, y1, zTip1), bot(ax1, y1, zTip0), color);
}

/** Rad für Flugzeuge/Motorräder liegend auf der X-Achse (Reifen, Felge, Nabe, Speichen). */
function discWheel(
  g: GB, x: number, y: number, z: number, r: number, width: number, spokes = 5, rimColor = CHROME, tireColor = TIRE, seg = 24,
): void {
  g.cyl(x, y, z, r, r, width, tireColor, 'x', seg);
  g.cyl(x, y, z, r * 0.66, r * 0.66, width + 0.012, 0x2b3036, 'x', seg - 4);
  g.cyl(x, y, z, r * 0.58, r * 0.58, width + 0.02, rimColor, 'x', seg - 6);
  for (let k = 0; k < spokes; k++) {
    const a = (k / spokes) * Math.PI * 2;
    g.add(
      new THREE.BoxGeometry(width + 0.03, 0.045, r * 0.58),
      rimColor,
      x,
      y + Math.sin(a) * r * 0.31,
      z + Math.cos(a) * r * 0.31,
      -a, 0, 0,
    );
  }
  g.cyl(x, y, z, r * 0.16, r * 0.16, width + 0.04, 0x23282e, 'x', 12);
}

// ------------------------------------------------------------ Motorrad

export function buildMotorcycleGeometry(): THREE.BufferGeometry {
  const g = new GB();
  const PAINT = 0x2c3f52; // gedecktes Metallic-Blau
  const ENGINE = 0x2a2e33;
  const FIN = 0x49515a;

  // Räder: Radmitte bei y = 0, Radius 0.38 (unten bei -0.38).
  const wheel = (z: number, disc: boolean): void => {
    g.cyl(0, 0, z, 0.38, 0.38, 0.14, TIRE, 'x', 28);
    g.cyl(0, 0, z, 0.345, 0.345, 0.15, 0x1b1f24, 'x', 28);
    g.cyl(0, 0, z, 0.265, 0.265, 0.16, 0x2b3036, 'x', 24);
    g.cyl(0, 0, z, 0.235, 0.235, 0.172, CHROME, 'x', 24);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      g.add(new THREE.BoxGeometry(0.176, 0.05, 0.24), CHROME, 0, Math.sin(a) * 0.14, z + Math.cos(a) * 0.14, -a, 0, 0);
    }
    g.cyl(0, 0, z, 0.07, 0.07, 0.2, ENGINE, 'x', 14);
    if (disc) {
      g.cyl(0.1, 0, z, 0.19, 0.19, 0.016, GREY, 'x', 24);
      g.cyl(-0.1, 0, z, 0.19, 0.19, 0.016, GREY, 'x', 24);
    }
  };
  wheel(0.72, true);
  wheel(-0.73, false);

  // Motor: Block, Zylinderkopf mit Kühlrippen, Ölwanne.
  g.box(-0.17, 0.17, -0.3, 0.02, -0.32, 0.24, ENGINE);
  g.cyl(0, 0.08, 0.1, 0.16, 0.17, 0.36, 0x33383e, 'x', 18);
  for (let i = 0; i < 5; i++) g.box(-0.19, 0.19, -0.02 + i * 0.046, 0.006 + i * 0.046, 0.0, 0.21, FIN);
  g.box(-0.13, 0.13, -0.36, -0.3, -0.24, 0.14, 0x23272c);
  // Rahmen (zwei schräge Holme) und Schwinge.
  for (const sx of [-0.15, 0.15]) {
    g.add(new THREE.BoxGeometry(0.05, 0.07, 0.95), 0x33383e, sx, 0.3, 0.1, -0.32, 0, 0);
    g.add(new THREE.BoxGeometry(0.05, 0.07, 0.72), 0x33383e, sx, -0.08, -0.42, 0.12, 0, 0);
  }
  // Tank (ovale Form) mit Tankdeckel.
  g.add(new THREE.SphereGeometry(0.3, 20, 14), PAINT, 0, 0.4, 0.2, 0, 0, 0, 0.8, 0.72, 1.28);
  g.cyl(0, 0.61, 0.34, 0.055, 0.055, 0.03, CHROME, 'y', 12);
  // Sitzbank und Heck.
  g.box(-0.155, 0.155, 0.42, 0.5, -0.62, -0.1, DARK);
  g.add(new THREE.SphereGeometry(0.16, 16, 10), DARK, 0, 0.46, -0.36, 0, 0, 0, 1.0, 0.32, 2.2);
  g.add(new THREE.SphereGeometry(0.15, 18, 12), PAINT, 0, 0.47, -0.8, 0, 0, 0, 0.9, 0.7, 1.5);
  g.box(-0.1, 0.1, 0.46, 0.57, -1.06, -1.01, RED_LIGHT); // Rücklicht
  g.box(-0.1, 0.1, 0.36, 0.34, -1.07, -1.05, 0x8a8f96); // Kennzeichen (schmal)
  g.box(-0.13, 0.13, 0.56, 0.6, -1.03, -0.2, PAINT); // Heckbürzel
  // Vorderradgabel (zwei Rohre, geneigt), Gabelbrücken.
  for (const sx of [-0.1, 0.1]) {
    g.add(new THREE.CylinderGeometry(0.028, 0.036, 0.72, 12), 0x3a4047, sx, 0.45, 0.52, -0.42, 0, 0);
    g.add(new THREE.CylinderGeometry(0.04, 0.04, 0.36, 12), CHROME, sx, 0.16, 0.67, -0.42, 0, 0);
  }
  g.box(-0.13, 0.13, 0.6, 0.66, 0.39, 0.48, 0x33383e);
  // Lenker mit Griffen und Spiegeln.
  g.cyl(0, 0.7, 0.44, 0.022, 0.022, 0.66, CHROME, 'x', 10);
  for (const sx of [-1, 1]) {
    g.cyl(sx * 0.33, 0.7, 0.44, 0.032, 0.032, 0.12, DARK, 'x', 10);
    strut(g, 0x33383e, [sx * 0.25, 0.72, 0.43], [sx * 0.34, 0.86, 0.4], 0.012, 6);
    g.add(new THREE.SphereGeometry(0.07, 14, 8), DARK, sx * 0.36, 0.9, 0.4, 0, 0.22 * sx, 0, 1.25, 0.72, 0.3);
    g.add(new THREE.SphereGeometry(0.06, 14, 8), CHROME, sx * 0.36, 0.9, 0.41, 0, 0.22 * sx, 0, 1.2, 0.66, 0.3);
  }
  // Scheinwerfer mit Gehäuse und Linse, Schutzblech vorn.
  g.add(new THREE.SphereGeometry(0.125, 18, 12), 0x2b3036, 0, 0.6, 0.62, 0, 0, 0, 1.0, 1.0, 0.8);
  g.cyl(0, 0.6, 0.7, 0.105, 0.105, 0.035, 0xfff2cf, 'z', 20);
  g.box(-0.09, 0.09, 0.42, 0.455, 0.48, 0.95, PAINT);
  g.box(-0.09, 0.09, 0.455, 0.47, 0.9, 0.96, PAINT);
  // Auspuff: zwei Krümmer + Schalldämpfer rechts/links.
  for (const sx of [-0.21, 0.21]) {
    g.add(new THREE.CylinderGeometry(0.03, 0.035, 0.52, 10), CHROME, sx, 0.03, 0.22, 0.95, 0, 0);
    g.add(new THREE.CylinderGeometry(0.05, 0.062, 0.56, 14), 0x33383e, sx, -0.15, -0.52, 0.16, 0, 0);
    g.cyl(sx, -0.11, -0.82, 0.035, 0.035, 0.06, CHROME, 'z', 10);
  }
  // Fussrasten und Seitenständer.
  for (const sx of [-1, 1]) g.box(sx * 0.17, sx * 0.33, -0.26, -0.22, -0.06, 0.0, 0x33383e);
  g.add(new THREE.BoxGeometry(0.035, 0.34, 0.035), 0x33383e, -0.24, -0.3, -0.12, 0.35, 0, 0.35);
  // Hinterradschwingenschutz und Kettenschutz.
  g.box(0.12, 0.17, -0.14, -0.04, -0.72, 0.1, 0x2b3036);
  // Kleine Akzentlinie auf dem Tank.
  g.box(-0.02, 0.02, 0.555, 0.572, -0.02, 0.6, TEAL);
  return g.build();
}

// ------------------------------------------------------------ Cessna (Hochdecker)

export function buildCessnaGeometry(): THREE.BufferGeometry {
  const g = new GB();
  const STRIPE = 0x8a2f2a; // gedeckter roter Zierstreifen
  const Y = 0.05; // Rumpfmittellinie

  // Rumpf: Kabine (oval), Heckausleger (verjüngt), Motorverkleidung.
  tubeZ(g, WHITE, 0, Y, -0.9, 2.6, 0.6, 0.68, 28, 0.92);
  tubeZ(g, WHITE, 0, Y, -4.0, -0.9, 0.2, 0.6, 24, 0.8);
  tubeZ(g, WHITE, 0, Y, 2.6, 3.58, 0.66, 0.5, 28, 0.9);
  g.cyl(0, Y, 3.61, 0.36, 0.42, 0.1, DARK, 'z', 24); // Kühllufteinlass
  g.cyl(0, Y, 3.66, 0.2, 0.2, 0.04, 0x33383e, 'z', 18);
  // Kabinenverglasung (umlaufendes Glasband, leicht über dem Rumpf).
  tubeZ(g, GLASS, 0, Y, 0.1, 1.75, 0.665, 0.7, 28, 0.93);
  tubeZ(g, WHITE, 0, Y + 0.56, -0.5, 1.2, 0.42, 0.46, 20, 0.28); // Dach über der Kabine
  g.box(-0.61, -0.585, Y - 0.02, Y + 0.5, -0.35, -0.28, WHITE); // B-Säule
  g.box(0.585, 0.61, Y - 0.02, Y + 0.5, -0.35, -0.28, WHITE);
  // Zierstreifen entlang des Rumpfes.
  g.box(-0.7, 0.7, Y - 0.2, Y - 0.08, -0.9, 3.35, STRIPE);
  // Heckflosse mit Seitenruder und Höhenleitwerk.
  tubeZ(g, WHITE, 0, Y, -4.0, -3.1, 0.07, 0.2, 16, 1.6);
  g.panel([0, Y + 0.16, -3.2], [0, Y + 0.16, -4.3], [0, Y + 1.9, -4.25], [0, Y + 1.9, -3.85], WHITE);
  g.panel([0, Y + 1.55, -4.3], [0, Y + 1.55, -4.62], [0, Y + 1.92, -4.26], [0, Y + 1.92, -3.95], STRIPE);
  g.panel([0, Y + 0.34, -4.35], [0, Y + 0.34, -3.2], [-1.95, Y + 0.38, -3.75], [-1.95, Y + 0.38, -3.35], WHITE);
  g.panel([0, Y + 0.34, -4.35], [0, Y + 0.34, -3.2], [1.95, Y + 0.38, -3.75], [1.95, Y + 0.38, -3.35], WHITE);
  g.panel([-1.95, Y + 0.38, -3.75], [-1.95, Y + 0.38, -3.35], [-1.55, Y + 0.48, -3.39], [-1.55, Y + 0.48, -3.79], STRIPE);
  g.panel([1.95, Y + 0.38, -3.75], [1.95, Y + 0.38, -3.35], [1.55, Y + 0.48, -3.39], [1.55, Y + 0.48, -3.79], STRIPE);
  // Hochdecker-Tragfläche mit leichter V-Stellung und Verjüngung.
  for (const side of [-1, 1] as const) {
    wingSlab(g, WHITE, side, 0.3, 5.55, 0.98, 1.12, -0.56, 1.36, -0.2, 0.92, 0.13);
    wingSlab(g, STRIPE, side, 5.5, 5.95, 1.12, 1.135, -0.22, 0.94, -0.12, 0.86, 0.115);
    // Querruder-Fuge.
    g.panel([side * 1.2, 1.06, -0.2], [side * 1.2, 1.06, -0.36], [side * 5.3, 1.18, -0.02], [side * 5.3, 1.18, 0.14], 0xb8c0c8);
  }
  g.box(-0.34, 0.34, 1.02, 1.2, -0.58, 1.38, WHITE); // Flügelmittelstück
  // Streben.
  for (const side of [-1, 1] as const) {
    strut(g, GREY, [side * 0.58, Y - 0.38, 0.72], [side * 2.15, 1.0, 0.42], 0.045, 8);
    strut(g, GREY, [side * 0.5, Y - 0.34, -0.62], [side * 1.55, 1.0, -0.3], 0.04, 8);
  }
  // Fahrwerk: Bugrad mit Radverkleidung, zwei Hauptfahrwerke (Räder unten bei y ≈ -1.95).
  g.add(new THREE.CylinderGeometry(0.04, 0.05, 1.08, 10), GREY, 0, Y - 0.6, 2.5, 0.06, 0, 0);
  discWheel(g, 0, -1.65, 2.5, 0.27, 0.16, 5, CHROME, TIRE, 22);
  for (const sx of [-1, 1]) {
    strut(g, GREY, [sx * 0.58, Y - 0.4, 0.6], [sx * 1.15, -1.6, 0.55], 0.05, 8);
    discWheel(g, sx * 1.15, -1.67, 0.55, 0.285, 0.19, 5, CHROME, TIRE, 22);
    // Radverkleidung (halb offen).
    g.add(new THREE.SphereGeometry(0.36, 18, 12), WHITE, sx * 1.15, -1.6, 0.55, 0, 0, 0, 0.42, 0.72, 1.4);
    g.add(new THREE.SphereGeometry(0.3, 16, 10), WHITE, sx * 1.15, -1.52, 0.93, 0, 0, 0, 0.36, 0.44, 0.8);
  }
  // Auspuff, Antennen, Positionslichter.
  g.cyl(0.34, Y - 0.32, 2.9, 0.03, 0.03, 0.7, 0x4a5057, 'z', 8);
  strut(g, DARK, [0, 1.05, -0.6], [0, 1.55, -0.75], 0.015, 6);
  strut(g, DARK, [0.3, 0.5, 0.6], [0.3, 0.95, 0.5], 0.012, 6);
  g.box(-5.78, -5.62, 1.08, 1.14, 0.25, 0.35, RED_LIGHT);
  g.box(5.62, 5.78, 1.08, 1.14, 0.25, 0.35, GREEN_LIGHT);
  g.cyl(0, Y, 3.62, 0.085, 0.085, 0.03, 0xfff2cf, 'z', 14);
  return g.build();
}

export function buildCessnaPropellerGeometry(): THREE.BufferGeometry {
  const g = new GB();
  const Y = 0.05;
  tubeZ(g, 0x33383e, 0, Y, 3.62, 3.96, 0.17, 0.055, 20, 1);
  g.add(new THREE.BoxGeometry(0.11, 2.5, 0.035), DARK, 0, Y, 4.0, 0, 0, 0.24);
  g.add(new THREE.BoxGeometry(0.11, 0.22, 0.04), 0xe8b93a, 0, Y + 1.2, 4.0, 0, 0, 0.24);
  g.add(new THREE.BoxGeometry(0.11, 0.22, 0.04), 0xe8b93a, 0, Y - 1.2, 4.0, 0, 0, 0.24);
  return g.build();
}

// ------------------------------------------------------------ Privatjet

export function buildJetGeometry(): THREE.BufferGeometry {
  const g = new GB();
  const SILVER = 0xd9dde2;
  const MID_GREY = 0x8d949c;
  const STRIPE = 0x24425e;
  const GOLD = 0xb99455;

  // Rumpf: Mittelteil, spitz zulaufende Nase, hochgezogenes Heck.
  tubeZ(g, WHITE, 0, 0.02, -6.2, 6.2, 1.2, 1.2, 32, 1.04);
  tubeZ(g, WHITE, 0, 0.02, 6.2, 7.6, 1.2, 0.82, 32, 1.0);
  tubeZ(g, WHITE, 0, 0.02, 7.6, 8.8, 0.82, 0.06, 32, 0.9);
  tubeZ(g, MID_GREY, 0, 0.02, 8.78, 8.88, 0.07, 0.03, 16, 0.9);
  tubeZ(g, WHITE, 0, 0.3, -9.0, -6.2, 0.28, 1.2, 32, 0.95);
  // Cockpit-Verglasung (umlaufendes Band) mit Rahmen.
  tubeZ(g, GLASS, 0, 0.1, 4.75, 6.15, 1.215, 1.1, 32, 1.0);
  g.box(-0.12, 0.12, 0.2, 1.24, 5.2, 5.28, WHITE); // Mittelsteg der Frontscheibe
  // Kabinenfenster (Reihe kleiner dunkler Fenster) und Türumrisse.
  for (let i = 0; i < 9; i++) {
    const z = 3.3 - i * 0.72;
    for (const sx of [-1, 1]) {
      g.add(new THREE.BoxGeometry(0.06, 0.34, 0.46), GLASS_L, sx * 1.185, 0.38, z);
    }
  }
  for (const sx of [-1, 1]) {
    g.box(sx * 1.2, sx * 1.225, -0.02, 0.3, 3.62, 3.66, SILVER);
    g.box(sx * 1.2, sx * 1.225, -0.02, 0.3, 2.9, 2.94, SILVER);
    g.box(sx * 1.2, sx * 1.225, 0.26, 0.3, 2.94, 3.62, SILVER);
    // Zierstreifen.
    g.box(sx * 1.19, sx * 1.215, -0.36, -0.14, -5.6, 5.6, STRIPE);
    g.box(sx * 1.19, sx * 1.219, -0.38, -0.34, -5.6, 5.6, GOLD);
  }
  // Tiefdecker, gepfeilt, mit Winglets.
  for (const side of [-1, 1] as const) {
    wingSlab(g, SILVER, side, 0.7, 8.6, -0.42, 0.12, 0.55, -2.75, -2.55, -3.75, 0.24);
    wingSlab(g, STRIPE, side, 8.55, 8.72, 0.12, 0.14, -2.57, -3.73, -2.6, -3.7, 0.235);
    // Winglet.
    g.panel([side * 8.62, 0.14, -2.6], [side * 8.62, 0.14, -3.72], [side * 8.82, 1.5, -3.3], [side * 8.82, 1.5, -2.85], SILVER);
    g.panel([side * 8.64, 0.16, -2.72], [side * 8.64, 0.16, -3.66], [side * 8.8, 1.3, -3.28], [side * 8.8, 1.3, -2.95], STRIPE);
    // Landeklappen-Fuge.
    g.panel([side * 1.4, -0.33, -0.9], [side * 1.4, -0.33, -1.2], [side * 6.4, -0.04, -2.78], [side * 6.4, -0.04, -2.52], 0xa9b0b8);
  }
  g.box(-0.7, 0.7, -0.54, -0.3, -2.75, 0.55, SILVER); // Flügelwurzel
  // Zwei heckmontierte Triebwerke.
  for (const sx of [-1, 1]) {
    tubeZ(g, SILVER, sx * 1.8, 0.42, -7.5, -4.5, 0.46, 0.58, 26, 1);
    g.cyl(sx * 1.8, 0.42, -4.46, 0.56, 0.56, 0.06, CHROME, 'z', 26);
    g.cyl(sx * 1.8, 0.42, -4.43, 0.42, 0.42, 0.02, 0x14181c, 'z', 22);
    g.cyl(sx * 1.8, 0.42, -7.55, 0.34, 0.46, 0.16, 0x33383e, 'z', 22);
    g.cyl(sx * 1.8, 0.42, -7.66, 0.16, 0.3, 0.08, 0x1c2025, 'z', 18);
    g.box(sx * 1.8 - 0.1, sx * 1.8 + 0.1, 0.9, 1.28, -6.6, -5.1, MID_GREY); // Pylon
    g.box(sx * 1.8 - 0.22, sx * 1.8 + 0.22, -0.12, 0.06, -6.4, -4.9, STRIPE); // Triebwerksring
  }
  // T-Leitwerk.
  g.panel([0, 1.0, -6.6], [0, 1.0, -9.1], [0, 4.35, -9.6], [0, 4.35, -8.35], WHITE);
  g.panel([0, 2.9, -9.05], [0, 2.9, -9.42], [0, 4.36, -9.6], [0, 4.36, -8.65], STRIPE);
  for (const side of [-1, 1] as const) {
    wingSlab(g, WHITE, side, 0.06, 3.5, 4.2, 4.26, -8.35, -9.55, -8.95, -9.95, 0.14);
    wingSlab(g, STRIPE, side, 3.45, 3.62, 4.26, 4.275, -8.96, -9.93, -8.99, -9.9, 0.135);
  }
  // Fahrwerk: Bugrad und zwei Hauptfahrwerke (Räder unten bei y ≈ -2.4).
  g.cyl(0, -1.2, 5.6, 0.05, 0.06, 1.5, GREY, 'y', 10);
  discWheel(g, 0, -2.1, 5.6, 0.3, 0.2, 5, CHROME, TIRE, 24);
  g.box(-0.24, -0.2, -1.85, -0.9, 5.45, 5.78, SILVER);
  g.box(0.2, 0.24, -1.85, -0.9, 5.45, 5.78, SILVER);
  g.cyl(0, -0.42, 5.6, 0.085, 0.085, 0.03, 0xfff2cf, 'z', 14);
  for (const sx of [-1, 1]) {
    strut(g, GREY, [sx * 1.1, -0.35, -1.1], [sx * 2.05, -1.9, -1.1], 0.06, 10);
    discWheel(g, sx * 2.05, -2.03, -1.1, 0.36, 0.24, 5, CHROME, TIRE, 26);
    g.box(sx * 1.95 - 0.03, sx * 1.95 + 0.03, -1.9, -0.9, -1.36, -0.86, SILVER); // Fahrwerksklappe
  }
  // Positionslichter, Antennen, Landescheinwerfer.
  g.box(-8.78, -8.62, 0.1, 0.17, -3.2, -3.08, RED_LIGHT);
  g.box(8.62, 8.78, 0.1, 0.17, -3.2, -3.08, GREEN_LIGHT);
  strut(g, DARK, [0, 1.2, 0.6], [0, 1.95, 0.2], 0.014, 6);
  strut(g, DARK, [0, 1.22, -2.6], [0, 1.8, -3.0], 0.014, 6);
  g.cyl(0.72, -0.52, 0.4, 0.075, 0.075, 0.05, 0xfff2cf, 'y', 14);
  return g.build();
}

// ------------------------------------------------------------ Boote

interface HullStation {
  z: number;
  /** Halbe Breite auf Deckhöhe. */
  half: number;
  /** Kiel unten (y). */
  keel: number;
  /** Deckshöhe (y). */
  deck: number;
}

/**
 * Bootsrumpf als Loft über Querschnitte: jeder Querschnitt ist eine glatte Kurve
 * von Backbord-Deckkante über den Kiel zu Steuerbord-Deckkante. Dazu ein Deck.
 */
function loftHull(g: GB, stations: HullStation[], hullColor: number, deckColor: number, bottomColor?: number): void {
  // [x-Faktor, y-Anteil von Deck (0) bis Kiel (1)]
  const profile: Array<[number, number]> = [
    [1.0, 0.0], [0.99, 0.14], [0.94, 0.34], [0.82, 0.58], [0.64, 0.8], [0.4, 0.94], [0.0, 1.0],
  ];
  const section = (s: HullStation): Array<[number, number, number]> => {
    const pts: Array<[number, number, number]> = [];
    for (const [xf, yf] of profile) pts.push([-s.half * xf, s.deck + (s.keel - s.deck) * yf, s.z]);
    for (let i = profile.length - 2; i >= 0; i--) {
      const [xf, yf] = profile[i]!;
      pts.push([s.half * xf, s.deck + (s.keel - s.deck) * yf, s.z]);
    }
    return pts;
  };
  const secs = stations.map(section);
  for (let i = 0; i < secs.length - 1; i++) {
    const a = secs[i]!, b = secs[i + 1]!;
    const sa = stations[i]!, sb = stations[i + 1]!;
    for (let j = 0; j < a.length - 1; j++) {
      const yMid = (a[j]![1] + a[j + 1]![1] + b[j]![1] + b[j + 1]![1]) / 4;
      const deckMid = (sa.deck + sb.deck) / 2;
      const keelMid = (sa.keel + sb.keel) / 2;
      const col = bottomColor !== undefined && yMid < deckMid + (keelMid - deckMid) * 0.42 ? bottomColor : hullColor;
      g.sail(a[j]!, b[j]!, b[j + 1]!, col);
      g.sail(a[j]!, b[j + 1]!, a[j + 1]!, col);
    }
    // Deck (beidseitig sichtbar).
    g.panel([-sa.half, sa.deck, sa.z], [-sb.half, sb.deck, sb.z], [sb.half, sb.deck, sb.z], [sa.half, sa.deck, sa.z], deckColor);
  }
}

/** Reling aus Stützen und einem durchgehenden Holm entlang einer Kante. */
function railing(
  g: GB, color: number, x: number, yDeck: number, z0: number, z1: number, height: number, step: number, topX = x,
): void {
  strut(g, color, [x, yDeck + height, z0], [topX, yDeck + height, z1], 0.022, 6);
  strut(g, color, [x, yDeck + height * 0.55, z0], [topX, yDeck + height * 0.55, z1], 0.014, 6);
  const n = Math.max(1, Math.round(Math.abs(z1 - z0) / step));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const bx = x + (topX - x) * t;
    g.cyl(bx, yDeck + height / 2, z0 + (z1 - z0) * t, 0.018, 0.018, height, color, 'y', 6);
  }
}

export function buildBoatGeometry(style: ExtraBoatStyle): THREE.BufferGeometry {
  if (style === 'sailboat') return sailboat();
  if (style === 'motorboat') return motorboat();
  if (style === 'yacht-s') return yachtSmall();
  return yachtLarge();
}

const HULL_DARK = 0x1c3a5c;
const ANTIFOUL = 0x3a1e1a;

function sailboat(): THREE.BufferGeometry {
  const g = new GB();
  // Rumpf: Wasserlinie y = 0, Länge 9,5 m (z -4,7..+4,8), Breite 3,1 m.
  const stations: HullStation[] = [
    { z: -4.7, half: 1.2, keel: -0.22, deck: 0.62 },
    { z: -4.1, half: 1.42, keel: -0.46, deck: 0.62 },
    { z: -2.8, half: 1.52, keel: -0.66, deck: 0.62 },
    { z: -1.2, half: 1.56, keel: -0.76, deck: 0.64 },
    { z: 0.4, half: 1.56, keel: -0.78, deck: 0.65 },
    { z: 1.9, half: 1.46, keel: -0.72, deck: 0.68 },
    { z: 3.1, half: 1.14, keel: -0.6, deck: 0.72 },
    { z: 4.0, half: 0.66, keel: -0.44, deck: 0.76 },
    { z: 4.55, half: 0.3, keel: -0.3, deck: 0.8 },
    { z: 4.8, half: 0.06, keel: -0.1, deck: 0.83 },
  ];
  loftHull(g, stations, WHITE, TEAK, ANTIFOUL);
  // Wasserlinien-Zierstreifen und Scheuerleiste.
  g.box(-1.57, 1.57, 0.5, 0.6, -4.4, 1.6, HULL_DARK);
  g.box(-1.3, 1.3, 0.56, 0.62, 2.6, 4.0, HULL_DARK);
  // Kajüte: aufgesetzter Decksaufbau mit Fenstern, Luken und Handläufen.
  g.add(new THREE.BoxGeometry(1.72, 0.82, 2.82), WHITE, 0, 1.06, -0.85);
  g.add(new THREE.BoxGeometry(1.76, 0.1, 2.9), 0xd9dde0, 0, 1.5, -0.85); // Dach
  g.add(new THREE.BoxGeometry(1.5, 0.42, 2.5), WHITE, 0, 1.06, 0.72);
  g.add(new THREE.BoxGeometry(1.4, 0.36, 0.1), GLASS, 0, 1.12, 2.03, -0.35); // Frontscheibe
  for (const sx of [-0.87, 0.87]) {
    g.add(new THREE.BoxGeometry(0.04, 0.3, 0.8), GLASS, sx, 1.14, -0.2);
    g.add(new THREE.BoxGeometry(0.04, 0.3, 0.62), GLASS, sx, 1.14, -1.3);
    g.add(new THREE.BoxGeometry(0.05, 0.04, 2.3), GREY, sx * 0.92, 1.6, -0.85); // Handlauf
  }
  // Niedergang (Luke) und Cockpit achtern.
  g.add(new THREE.BoxGeometry(0.8, 0.08, 0.9), GLASS_L, 0, 1.56, 0.25);
  g.add(new THREE.BoxGeometry(0.84, 0.05, 0.94), GREY, 0, 1.6, 0.25);
  g.box(-0.86, 0.86, 0.62, 0.68, -4.2, -2.32, 0x6a5a44); // Cockpitboden
  g.box(-0.86, -0.42, 0.68, 0.94, -4.05, -3.5, SEAT);
  g.box(0.42, 0.86, 0.68, 0.94, -4.05, -3.5, SEAT);
  g.box(-0.86, 0.86, 0.68, 0.92, -4.28, -4.05, SEAT);
  // Ruder (Pinne) und Motorhalterung am Heck.
  g.cyl(0, 0.86, -4.55, 0.03, 0.035, 1.1, GREY, 'y', 8);
  g.add(new THREE.BoxGeometry(0.06, 0.05, 0.9), 0x7a5a3a, 0, 1.42, -4.2, 0.25, 0, 0);
  g.box(-0.42, 0.42, 0.9, 1.02, -4.78, -4.62, GREY);
  // Mast, Baum, Segel, Wanten und Wimpel.
  g.cyl(0, 0.7, 0.95, 0.055, 0.09, 10.9, 0xc8ccd0, 'y', 14);
  g.cyl(0, 9.0, 0.95, 0.03, 0.03, 0.6, GREY, 'y', 8);
  g.cyl(0, 2.15, -1.2, 0.05, 0.055, 4.1, 0xc8ccd0, 'z', 10);
  const SAIL = 0xf3efe2;
  g.panel([-0.03, 11.35, 0.92], [-0.03, 2.3, -3.3], [-0.03, 2.3, 0.92], [-0.03, 2.3, 0.92], SAIL);
  g.panel([0.03, 11.35, 0.92], [0.03, 2.3, 0.92], [0.03, 2.3, -3.3], [0.03, 2.3, -3.3], SAIL);
  // Segellatten (dunkle Linien).
  for (let i = 1; i <= 4; i++) {
    const y = 2.3 + i * 1.7;
    g.box(-0.045, 0.045, y, y + 0.06, -1.95 + i * 0.12, 2.2, 0xd8d2c0);
  }
  g.panel([-0.03, 10.95, 0.98], [-0.03, 1.02, 4.3], [-0.03, 2.1, 1.22], [-0.03, 2.1, 1.22], 0xefe9d8);
  g.panel([0.03, 10.95, 0.98], [0.03, 2.1, 1.22], [0.03, 1.02, 4.3], [0.03, 2.1, 1.22], 0xefe9d8);
  g.panel([-0.05, 11.75, 0.92], [-0.05, 11.32, 0.62], [-0.05, 11.32, 0.92], [-0.05, 11.32, 0.92], RED_LIGHT);
  g.panel([0.05, 11.75, 0.92], [0.05, 11.32, 0.92], [0.05, 11.32, 0.62], [0.05, 11.32, 0.92], RED_LIGHT);
  // Wanten und Achterstag.
  strut(g, 0x50565c, [0, 10.9, 0.95], [-1.32, 0.68, 0.9], 0.016, 6);
  strut(g, 0x50565c, [0, 10.9, 0.95], [1.32, 0.68, 0.9], 0.016, 6);
  strut(g, 0x50565c, [0, 10.9, 0.95], [-1.4, 0.68, -0.2], 0.016, 6);
  strut(g, 0x50565c, [0, 10.9, 0.95], [1.4, 0.68, -0.2], 0.016, 6);
  strut(g, 0x50565c, [0, 11.1, 0.95], [0, 0.86, -4.5], 0.014, 6);
  // Reling, Klampen, Fender, Ankerkasten.
  for (const sx of [-1.48, 1.48]) {
    railing(g, GREY, sx, 0.66, -4.2, 2.2, 0.55, 1.5, sx * 1.44);
  }
  for (const sx of [-1.5, 1.5]) {
    for (const z of [-3.2, -0.6, 1.4]) g.cyl(sx * 1.02, 0.34, z, 0.11, 0.11, 0.5, 0x2f4a6a, 'y', 10); // Fender
  }
  g.cyl(0.7, 0.68, -4.5, 0.06, 0.07, 0.16, GREY, 'y', 10);
  g.cyl(-0.7, 0.68, 4.1, 0.06, 0.07, 0.16, GREY, 'y', 10);
  g.box(-0.3, 0.3, 0.74, 0.84, 3.4, 4.2, GREY);
  return g.build();
}

function motorboat(): THREE.BufferGeometry {
  const g = new GB();
  const STRIPE = 0x1c3a5c;
  // Rumpf: Länge 8,2 m (z -4,0..+4,2), Breite 2,9 m.
  const stations: HullStation[] = [
    { z: -4.0, half: 1.12, keel: -0.28, deck: 0.62 },
    { z: -3.2, half: 1.36, keel: -0.48, deck: 0.64 },
    { z: -1.6, half: 1.45, keel: -0.58, deck: 0.66 },
    { z: 0.4, half: 1.45, keel: -0.6, deck: 0.7 },
    { z: 1.9, half: 1.36, keel: -0.55, deck: 0.74 },
    { z: 3.0, half: 1.02, keel: -0.45, deck: 0.78 },
    { z: 3.8, half: 0.56, keel: -0.32, deck: 0.82 },
    { z: 4.2, half: 0.14, keel: -0.14, deck: 0.85 },
  ];
  loftHull(g, stations, WHITE, TEAK, ANTIFOUL);
  // Zierstreifen und Scheuerleiste.
  g.box(-1.46, 1.46, 0.46, 0.58, -3.6, 1.6, STRIPE);
  g.box(-1.09, 1.09, 0.62, 0.7, 2.46, 3.0, STRIPE);
  g.box(-1.47, 1.47, 0.7, 0.75, -3.7, 1.9, 0xd9dde0);
  // Windschutz (geneigt) mit Rahmen.
  g.add(new THREE.BoxGeometry(2.1, 0.72, 0.05), GLASS, 0, 1.12, 1.02, -0.55, 0, 0);
  g.add(new THREE.BoxGeometry(2.16, 0.06, 0.08), 0x33383e, 0, 1.42, 0.83, -0.55, 0, 0);
  for (const sx of [-1.05, 1.05]) g.add(new THREE.BoxGeometry(0.06, 0.76, 0.07), 0x33383e, sx, 1.12, 1.02, -0.55, 0, 0);
  // Sitze (Polster) und Rückenlehne.
  g.add(new THREE.BoxGeometry(0.78, 0.16, 0.62), SEAT, -0.55, 0.86, -1.35);
  g.add(new THREE.BoxGeometry(0.78, 0.16, 0.62), SEAT, 0.55, 0.86, -1.35);
  g.add(new THREE.BoxGeometry(1.76, 0.5, 0.16), SEAT, 0, 0.98, -1.72);
  g.add(new THREE.BoxGeometry(0.78, 0.14, 0.62), SEAT, -0.55, 0.84, 0.3);
  g.add(new THREE.BoxGeometry(0.78, 0.14, 0.62), SEAT, 0.55, 0.84, 0.3);
  // Steuerkonsole mit Lenkrad und Instrumenten.
  g.add(new THREE.BoxGeometry(0.72, 0.62, 0.36), 0x8d949c, 0.55, 1.02, 0.72);
  g.add(new THREE.BoxGeometry(0.56, 0.16, 0.03), 0x14181c, 0.55, 1.26, 0.9);
  g.cyl(0.55, 1.18, 0.86, 0.17, 0.17, 0.035, 0x22262b, 'z', 18);
  g.cyl(0.55, 1.18, 0.84, 0.05, 0.05, 0.05, CHROME, 'z', 10);
  // Aussenborder achtern (Verkleidung, Schaft, Propeller).
  g.add(new THREE.SphereGeometry(0.3, 20, 14), 0x2a3038, 0, 0.86, -4.18, 0, 0, 0, 0.95, 1.0, 1.35);
  g.box(-0.13, 0.13, 0.72, 1.04, -4.5, -4.0, 0x2a3038);
  g.box(-0.16, 0.16, 0.84, 0.9, -4.52, -3.98, STRIPE);
  g.box(-0.07, 0.07, -0.72, 0.72, -4.32, -4.12, 0x23272c);
  g.cyl(0, -0.74, -4.22, 0.12, 0.1, 0.1, 0x23272c, 'y', 14);
  for (let k = 0; k < 3; k++) {
    g.add(new THREE.BoxGeometry(0.34, 0.02, 0.12), GREY, 0, -0.82, -4.22, k * 2.09, 0, 0);
  }
  // Reling vorn, Klampen, Scheinwerfer, Badeplattform.
  for (const sx of [-1.2, 1.2]) {
    strut(g, CHROME, [sx, 0.76, 1.5], [sx * 0.95, 0.76, 3.2], 0.02, 6);
    for (const z of [1.5, 2.26, 3.02]) g.cyl(sx * (1 - (z - 1.5) * 0.13), 0.78, z, 0.018, 0.018, 0.34, CHROME, 'y', 6);
  }
  g.cyl(0, 0.95, 2.95, 0.09, 0.1, 0.12, 0xfff2cf, 'y', 14);
  g.box(-0.7, 0.7, 0.5, 0.56, -4.42, -3.96, TEAK);
  g.cyl(-0.55, 0.78, 1.8, 0.05, 0.055, 0.14, CHROME, 'y', 8);
  g.cyl(0.55, 0.78, 1.8, 0.05, 0.055, 0.14, CHROME, 'y', 8);
  return g.build();
}

function yachtSmall(): THREE.BufferGeometry {
  const g = new GB();
  const STRIPE = 0x1c3a5c;
  // Rumpf: Länge 14,2 m (z -7,2..+7,2), Breite 4,3 m, Wasserlinie y = 0.
  const stations: HullStation[] = [
    { z: -7.2, half: 1.72, keel: -0.5, deck: 1.15 },
    { z: -6.4, half: 2.02, keel: -0.84, deck: 1.15 },
    { z: -4.6, half: 2.14, keel: -1.0, deck: 1.15 },
    { z: -2.0, half: 2.18, keel: -1.06, deck: 1.15 },
    { z: 0.6, half: 2.18, keel: -1.06, deck: 1.17 },
    { z: 2.8, half: 2.08, keel: -1.0, deck: 1.2 },
    { z: 4.4, half: 1.76, keel: -0.9, deck: 1.26 },
    { z: 5.8, half: 1.16, keel: -0.72, deck: 1.34 },
    { z: 6.7, half: 0.56, keel: -0.5, deck: 1.4 },
    { z: 7.2, half: 0.1, keel: -0.2, deck: 1.44 },
  ];
  loftHull(g, stations, WHITE, TEAK, ANTIFOUL);
  // Wasserlinienstreifen und Scheuerleiste.
  g.box(-2.2, 2.2, 0.46, 0.62, -6.6, 2.6, STRIPE);
  g.box(-2.2, 2.2, 0.95, 1.04, -6.8, 3.4, HULL_DARK);
  // Rumpffenster (dunkle ovale Bänder).
  for (const sx of [-1, 1]) {
    for (const z of [-4.6, -2.8, 1.2, 2.9]) {
      g.add(new THREE.BoxGeometry(0.05, 0.26, 1.2), GLASS, sx * 2.14, 0.86, z);
    }
  }
  // Kajüte mit Fensterband, Pfosten und Harttop-Dach.
  g.add(new THREE.BoxGeometry(3.3, 1.32, 6.2), WHITE, 0, 1.81, -1.25);
  g.add(new THREE.BoxGeometry(3.34, 0.14, 6.4), 0xe4e7ea, 0, 2.53, -1.25);
  // Schräge Frontscheibe.
  g.add(new THREE.BoxGeometry(2.96, 1.0, 0.07), GLASS, 0, 2.0, 2.28, -0.6, 0, 0);
  g.add(new THREE.BoxGeometry(3.2, 0.1, 0.1), WHITE, 0, 2.48, 2.02, -0.6, 0, 0);
  for (const sx of [-1, 1]) {
    g.add(new THREE.BoxGeometry(0.07, 1.06, 0.1), WHITE, sx * 1.57, 2.0, 2.28, -0.6, 0, 0);
    // Seitenfenster in drei Abschnitten.
    for (const z of [-3.3, -1.6, 0.1]) {
      g.add(new THREE.BoxGeometry(0.05, 0.5, 1.42), GLASS, sx * 1.665, 2.04, z);
    }
    g.box(sx * 1.66, sx * 1.7, 1.25, 2.45, -4.1, -4.02, WHITE);
    g.box(sx * 1.66, sx * 1.7, 1.25, 2.45, -0.74, -0.66, WHITE);
    g.box(sx * 1.66, sx * 1.7, 1.45, 1.5, -4.2, 1.6, STRIPE);
  }
  // Flybridge: Konsole, Sitze, Radar-Bogen mit Dome und Antennen.
  g.add(new THREE.BoxGeometry(2.5, 0.42, 1.5), 0x7d858d, 0.1, 2.82, -0.2);
  g.add(new THREE.BoxGeometry(1.9, 0.3, 0.06), GLASS, 0.1, 2.98, 0.56, -0.4, 0, 0);
  g.add(new THREE.BoxGeometry(1.9, 0.16, 0.6), SEAT, 0, 2.72, -2.2);
  g.add(new THREE.BoxGeometry(1.9, 0.45, 0.16), SEAT, 0, 2.88, -2.52);
  g.add(new THREE.BoxGeometry(2.0, 0.18, 0.62), SEAT, 0, 2.66, -3.6);
  for (const sx of [-1, 1]) {
    strut(g, 0xd9dde0, [sx * 1.3, 2.6, -3.9], [sx * 1.2, 4.0, -3.2], 0.07, 10);
  }
  g.add(new THREE.BoxGeometry(2.7, 0.16, 0.5), 0xd9dde0, 0, 4.0, -3.2);
  g.sph(0, 4.24, -3.2, 0.3, 0xe8ecef, 1, 0.7, 1, 16, 10); // Radar-Dome
  g.cyl(0, 4.12, -3.2, 0.1, 0.12, 0.12, 0x33383e, 'y', 10);
  strut(g, GREY, [0.8, 4.06, -3.25], [0.85, 5.6, -3.4], 0.018, 6);
  strut(g, GREY, [-0.8, 4.06, -3.25], [-0.8, 5.1, -3.3], 0.015, 6);
  g.cyl(0.85, 5.66, -3.4, 0.03, 0.03, 0.12, 0xfff2cf, 'y', 8);
  // Achteres Sonnendeck mit Polstern und Teakboden.
  g.box(-1.68, 1.68, 1.15, 1.2, -6.6, -4.45, TEAK);
  g.add(new THREE.BoxGeometry(1.0, 0.2, 1.3), SEAT, -0.7, 1.28, -5.5);
  g.add(new THREE.BoxGeometry(1.0, 0.2, 1.3), SEAT, 0.7, 1.28, -5.5);
  g.add(new THREE.BoxGeometry(1.1, 0.26, 0.3), SEAT, 0, 1.42, -6.45);
  // Badeplattform (Teak) achtern.
  g.add(new THREE.BoxGeometry(3.2, 0.14, 0.75), TEAK, 0, 0.72, -7.35);
  g.add(new THREE.BoxGeometry(3.24, 0.1, 0.08), HULL_DARK, 0, 0.62, -7.72);
  // Reling auf dem Hauptdeck, Bugkorb, Klampen, Anker, Positionslichter.
  for (const sx of [-2.0, 2.0]) {
    railing(g, CHROME, sx, 1.16, -6.4, 4.6, 0.62, 1.65, sx * 1.72);
  }
  for (const sx of [-0.5, 0.5]) {
    strut(g, CHROME, [sx * 1.4, 1.45, 6.2], [sx * 0.9, 1.9, 7.15], 0.022, 6);
  }
  g.cyl(0, 2.38, 6.05, 0.02, 0.02, 0.9, CHROME, 'y', 6); // Flaggenstock
  g.cyl(0, 1.36, 6.7, 0.05, 0.06, 0.16, CHROME, 'y', 10);
  for (const sx of [-1, 1]) {
    for (const z of [-3.6, 0.4, 4.2]) g.cyl(sx * 2.24, 0.9, z, 0.12, 0.12, 0.56, 0x2f4a6a, 'y', 10); // Fender
    g.add(new THREE.BoxGeometry(0.14, 0.42, 0.5), 0x6a6f75, sx * 2.08, 1.3, 5.2); // Ankerkasten
  }
  g.sph(0, 1.42, 6.9, 0.14, 0x6a6f75, 0.7, 1.0, 1.2, 12, 8);
  g.cyl(0, 2.68, -0.9, 0.07, 0.08, 0.22, 0xfff2cf, 'y', 12);
  return g.build();
}

function yachtLarge(): THREE.BufferGeometry {
  const g = new GB();
  const STRIPE = 0x1c3a5c;
  const MID = 0xd9dde0;
  // Rumpf: Länge 27 m (z -13..+13,8), Breite 6,6 m, Wasserlinie y = 0.
  const stations: HullStation[] = [
    { z: -13.0, half: 2.7, keel: -0.7, deck: 2.1 },
    { z: -11.8, half: 3.1, keel: -1.0, deck: 2.1 },
    { z: -9.0, half: 3.28, keel: -1.24, deck: 2.1 },
    { z: -5.0, half: 3.32, keel: -1.34, deck: 2.1 },
    { z: -0.5, half: 3.32, keel: -1.36, deck: 2.12 },
    { z: 3.5, half: 3.26, keel: -1.32, deck: 2.16 },
    { z: 6.6, half: 3.02, keel: -1.22, deck: 2.22 },
    { z: 9.2, half: 2.36, keel: -1.02, deck: 2.32 },
    { z: 11.2, half: 1.48, keel: -0.78, deck: 2.42 },
    { z: 12.6, half: 0.66, keel: -0.5, deck: 2.5 },
    { z: 13.4, half: 0.12, keel: -0.2, deck: 2.55 },
  ];
  loftHull(g, stations, WHITE, TEAK, ANTIFOUL);
  // Wasserlinienstreifen, dunkles Unterwasserschiff-Band und Scheuerleiste.
  g.box(-3.34, 3.34, 0.78, 1.0, -12.0, 5.0, STRIPE);
  g.box(-3.34, 3.34, 1.78, 1.92, -12.6, 6.4, HULL_DARK);
  // Rumpffenster (lange dunkle Bänder).
  for (const sx of [-1, 1]) {
    for (const z of [-8.2, -5.4, -2.6, 0.2, 3.0]) {
      g.add(new THREE.BoxGeometry(0.05, 0.44, 2.2), GLASS, sx * 3.27, 1.42, z);
      g.add(new THREE.BoxGeometry(0.06, 0.05, 2.26), MID, sx * 3.28, 1.67, z);
    }
  }
  // Hauptdeck-Aufbau (Salon) mit Fensterband und Türen.
  g.add(new THREE.BoxGeometry(5.3, 1.8, 11.0), WHITE, 0, 3.0, -3.1);
  g.add(new THREE.BoxGeometry(5.36, 0.16, 11.2), MID, 0, 3.94, -3.1);
  g.add(new THREE.BoxGeometry(4.7, 1.5, 0.08), GLASS, 0, 3.12, 2.44, -0.52, 0, 0); // Frontscheibe
  for (const sx of [-1, 1]) {
    for (const z of [-7.3, -5.2, -3.1, -1.0, 1.1]) {
      g.add(new THREE.BoxGeometry(0.05, 0.86, 1.72), GLASS, sx * 2.665, 3.2, z);
    }
    g.box(sx * 2.66, sx * 2.7, 2.12, 3.86, -8.6, -8.52, WHITE);
    g.box(sx * 2.66, sx * 2.7, 2.12, 3.86, 0.04, 0.12, WHITE);
    g.box(sx * 2.66, sx * 2.7, 2.5, 2.56, -8.7, 2.2, STRIPE);
  }
  // Achtersalon-Tür (Glas) und Seitenzugang.
  g.add(new THREE.BoxGeometry(1.1, 1.7, 0.06), GLASS_L, 0, 3.0, -8.63);
  g.box(-0.62, 0.62, 3.88, 3.94, -8.7, -8.58, MID);
  // Oberdeck (zweite Ebene) mit Fensterband und Sonnendeck.
  g.add(new THREE.BoxGeometry(4.2, 1.26, 8.6), WHITE, 0, 4.58, -2.2);
  g.add(new THREE.BoxGeometry(4.26, 0.14, 8.8), 0xe4e7ea, 0, 5.24, -2.2);
  g.add(new THREE.BoxGeometry(3.7, 1.06, 0.07), GLASS, 0, 4.66, 2.16, -0.55, 0, 0);
  for (const sx of [-1, 1]) {
    for (const z of [-5.6, -3.4, -1.2, 1.0]) {
      g.add(new THREE.BoxGeometry(0.05, 0.6, 1.6), GLASS, sx * 2.115, 4.68, z);
    }
  }
  // Sonnendeck: Whirlpool, Liegen, Sitzgruppe, Hardtop mit Pfosten.
  g.box(-2.02, 2.02, 5.3, 5.36, -6.5, 2.1, TEAK);
  g.cyl(-0.9, 5.46, 0.4, 0.85, 0.8, 0.42, WHITE, 'y', 24);
  g.cyl(-0.9, 5.62, 0.4, 0.68, 0.68, 0.06, 0x4fa6c8, 'y', 24);
  for (const lx of [0.5, 1.35]) g.add(new THREE.BoxGeometry(0.66, 0.16, 1.7), SEAT, lx, 5.44, 0.4);
  g.add(new THREE.BoxGeometry(1.0, 0.16, 1.7), SEAT, 0.92, 5.44, 1.4);
  g.add(new THREE.BoxGeometry(1.0, 0.5, 0.16), SEAT, 0.92, 5.6, 2.2);
  for (const sx of [-1.95, 1.95]) {
    strut(g, MID, [sx * 0.95, 5.32, -5.2], [sx * 0.9, 7.2, -4.6], 0.06, 10);
    strut(g, MID, [sx * 0.95, 5.32, -0.2], [sx * 0.9, 7.2, -0.2], 0.05, 10);
  }
  g.add(new THREE.BoxGeometry(4.0, 0.14, 5.2), 0xe8ebee, 0, 7.24, -2.4);
  // Radar- und Kommunikationsmast.
  g.cyl(0, 7.3, -4.9, 0.12, 0.17, 3.8, MID, 'y', 14);
  g.add(new THREE.BoxGeometry(1.9, 0.14, 0.42), WHITE, 0, 9.0, -4.9);
  g.sph(0, 9.6, -4.9, 0.32, 0xe8ecef, 1, 0.7, 1, 18, 10);
  g.add(new THREE.BoxGeometry(2.4, 0.1, 0.3), WHITE, 0, 10.5, -4.9);
  strut(g, GREY, [0.9, 9.0, -4.9], [1.0, 11.2, -4.9], 0.022, 6);
  g.cyl(1.0, 11.26, -4.9, 0.035, 0.035, 0.14, 0xfff2cf, 'y', 8);
  // Achtersonnendeck auf dem Hauptdeck: Sofas, Tisch, Teak, Badeplattform.
  g.box(-2.6, 2.6, 2.1, 2.16, -12.4, -8.7, TEAK);
  g.add(new THREE.BoxGeometry(1.6, 0.44, 0.7), SEAT, -1.6, 2.4, -8.95);
  g.add(new THREE.BoxGeometry(1.6, 0.44, 0.7), SEAT, 1.6, 2.4, -8.95);
  g.add(new THREE.BoxGeometry(1.3, 0.42, 0.7), SEAT, 0, 2.42, -11.9);
  g.add(new THREE.BoxGeometry(1.2, 0.1, 1.2), 0x8a6a44, 0, 2.72, -10.4);
  g.cyl(0, 2.16, -10.4, 0.12, 0.16, 0.56, 0x8a6a44, 'y', 12);
  g.add(new THREE.BoxGeometry(5.2, 0.16, 1.5), TEAK, 0, 1.7, -13.6);
  g.add(new THREE.BoxGeometry(5.24, 0.12, 0.12), HULL_DARK, 0, 1.58, -14.34);
  // Rettungsboote / Tender achtern am Oberdeck.
  for (const sx of [-1.4, 1.4]) {
    g.add(new THREE.SphereGeometry(0.42, 18, 12), 0xe8e2d2, sx, 5.66, -5.6, 0, 0, 0, 0.86, 0.7, 2.3);
  }
  // Reling auf Haupt- und Oberdeck, Bugkorb, Rettungsringe, Flaggenstock.
  for (const sx of [-3.05, 3.05]) {
    railing(g, CHROME, sx, 2.16, -12.0, 8.6, 0.72, 2.0, sx * 2.5);
  }
  for (const sx of [-2.05, 2.05]) {
    railing(g, CHROME, sx, 5.36, -6.2, 2.0, 0.62, 1.8, sx * 2.0);
    // Rettungsringe aussen an der Reling.
    for (const z of [-9.4, -3.2]) {
      g.add(new THREE.CylinderGeometry(0.2, 0.2, 0.08, 16), 0xd8632e, sx * 2.98, 2.62, z, 0, 0, Math.PI / 2);
    }
  }
  for (const sx of [-0.6, 0.6]) strut(g, CHROME, [sx * 1.6, 2.7, 11.8], [sx * 0.8, 3.3, 13.3], 0.024, 6);
  g.cyl(0, 3.6, -12.9, 0.03, 0.035, 1.5, CHROME, 'y', 8);
  g.panel([0.03, 3.62, -12.9], [0.03, 3.62, -13.75], [0.03, 4.5, -13.75], [0.03, 5.0, -12.9], 0xb5281f);
  g.panel([0.02, 3.62, -12.9], [0.02, 4.5, -13.75], [0.02, 3.62, -13.75], [0.02, 3.62, -12.9], 0xb5281f);
  // Anker, Klampen, Fender, Scheinwerfer.
  for (const sx of [-1, 1]) {
    g.add(new THREE.BoxGeometry(0.2, 0.62, 0.72), 0x6a6f75, sx * 3.1, 2.5, 9.6);
    for (const z of [-8.4, -4.2, 0.6, 4.8]) g.cyl(sx * 3.4, 1.7, z, 0.16, 0.16, 0.7, 0x2f4a6a, 'y', 10);
    g.cyl(sx * 0.8, 2.74, 6.2, 0.09, 0.1, 0.2, 0xfff2cf, 'y', 12);
  }
  g.sph(0, 2.6, 12.7, 0.22, 0x6a6f75, 0.8, 1.0, 1.3, 14, 10);
  return g.build();
}

// ------------------------------------------------------------ Frachter „TITAN“

export function buildFreighterGeometry(): THREE.BufferGeometry {
  const g = new GB();
  const RUST = 0x8a3226; // Oxidrot des Rumpfes
  const HULL_BOTTOM = 0x3a1a16;
  const DECK = 0x55606a; // Stahldeck
  const SUPER = 0xe6e8ea;
  const DARK_STEEL = 0x33393f;
  const YELLOW = 0xc79a2e;
  const BLUE_BAND = 0x2f5f8a;
  const CONTAINERS = [0x8a3b34, 0x2f5f8a, 0xb8862b, 0x2f6b4f, 0x8a5a2b, 0x5a6470];

  // Rumpf: 96 m lang (z -48..+48), 20 m breit (x ±10), Wasserlinie y = 0.
  const stations: HullStation[] = [
    { z: -48.0, half: 8.4, keel: -5.0, deck: 6.4 },
    { z: -47.0, half: 9.5, keel: -5.8, deck: 6.4 },
    { z: -45.0, half: 10.0, keel: -6.0, deck: 6.4 },
    { z: -30.0, half: 10.0, keel: -6.0, deck: 6.4 },
    { z: -10.0, half: 10.0, keel: -6.2, deck: 6.4 },
    { z: 15.0, half: 10.0, keel: -6.2, deck: 6.4 },
    { z: 32.0, half: 10.0, keel: -6.4, deck: 6.45 },
    { z: 39.0, half: 9.4, keel: -6.3, deck: 6.7 },
    { z: 43.0, half: 7.6, keel: -5.6, deck: 7.05 },
    { z: 45.8, half: 5.2, keel: -4.6, deck: 7.4 },
    { z: 47.4, half: 2.6, keel: -3.4, deck: 7.65 },
    { z: 48.0, half: 0.4, keel: -2.0, deck: 7.8 },
  ];
  loftHull(g, stations, RUST, DECK, HULL_BOTTOM);
  // Wasserlinienband und roter Zierstreifen an den glatten Rumpfseiten.
  for (const sx of [-1, 1]) {
    g.box(sx * 9.98, sx * 10.06, 0.25, 0.95, -45.0, 37.0, BLUE_BAND);
    g.box(sx * 9.98, sx * 10.06, 1.25, 1.6, -45.0, 37.0, 0xb0382a);
    // Tiefgangsmarken.
    for (let i = 0; i < 4; i++) {
      g.box(sx * 10.02, sx * 10.09, -1.2 + i * 0.9, -0.85 + i * 0.9, 34.6, 35.2, 0xe8e8e8);
    }
  }
  // Decksrand (Gangbord) und Reling entlang der ganzen Rumpfseite.
  g.box(-10.05, 10.05, 6.38, 6.46, -45.0, 38.0, DARK_STEEL);
  for (const sx of [-9.95, 9.95]) {
    railing(g, 0x8a9299, sx, 6.46, -44.5, 36.0, 1.1, 2.6, sx * 9.95);
  }
  // Poller und Klüsen.
  for (let z = -43; z <= 35; z += 6.8) {
    for (const sx of [-9.0, 9.0]) {
      g.cyl(sx, 6.72, z, 0.2, 0.24, 0.52, DARK_STEEL, 'y', 10);
      g.cyl(sx, 6.98, z, 0.27, 0.27, 0.08, DARK_STEEL, 'y', 10);
    }
  }

  // --- Deckshaus achtern (z -46..-34), weiss, bis y ≈ 19,4
  g.add(new THREE.BoxGeometry(15, 5.6, 12), SUPER, 0, 9.2, -40);
  g.add(new THREE.BoxGeometry(14, 5.0, 10.4), SUPER, 0, 14.5, -40.2);
  tubeZ(g, SUPER, 0, 18.0, -44.8, -37.6, 8.6, 8.6, 24, 0.13); // Brücke (ovale Form, auskragend)
  g.add(new THREE.BoxGeometry(18.2, 0.5, 7.4), SUPER, 0, 18.25, -41.2);
  g.add(new THREE.BoxGeometry(18.4, 0.24, 7.6), DECK, 0, 18.62, -41.2); // Brückendach
  // Brückenfenster rundum.
  for (let i = 0; i < 9; i++) {
    const z = -44.4 + i * 0.82;
    for (const sx of [-1, 1]) g.box(sx * 8.62, sx * 8.68, 17.35, 18.0, z, z + 0.62, GLASS);
  }
  for (let i = 0; i < 16; i++) {
    const x = -7.4 + i * 0.96;
    g.box(x, x + 0.72, 17.35, 18.0, -37.62, -37.56, GLASS);
    g.box(x, x + 0.72, 17.35, 18.0, -44.84, -44.78, GLASS);
  }
  // Deckshaus-Fenster (mit Sprossen) und Türen.
  for (const y of [8.4, 11.0, 13.4]) {
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const z = -44.2 + i * 1.55;
        g.box(sx * 7.5, sx * 7.54, y, y + 1.0, z, z + 1.1, GLASS);
        g.box(sx * 7.51, sx * 7.56, y + 0.46, y + 0.54, z - 0.02, z + 1.12, SUPER);
      }
    }
    for (let i = 0; i < 5; i++) {
      const x = -3.6 + i * 1.6;
      g.box(x, x + 1.15, y, y + 1.0, -35.04, -34.98, GLASS);
    }
  }
  // Deckshaus-Relinge auf den Rücksprüngen.
  for (const sx of [-7.3, 7.3]) {
    railing(g, 0x9aa2a9, sx, 11.6, -45.2, -34.6, 0.95, 2.2);
    railing(g, 0x9aa2a9, sx, 16.0, -44.6, -35.6, 0.95, 2.2);
  }
  // Schornstein (abgerundet) mit Band und Lüftergittern.
  tubeZ(g, 0x2a3038, 0, 22.4, -42.4, -39.0, 1.5, 1.6, 22, 1.0);
  g.cyl(0, 25.4, -40.7, 1.6, 1.5, 0.9, 0x2a3038, 'y', 22);
  g.cyl(0, 26.05, -40.7, 1.66, 1.66, 0.5, 0x181c20, 'y', 22);
  g.box(-1.6, 1.6, 22.2, 23.2, -42.46, -38.94, 0xb0382a);
  g.box(-1.45, 1.45, 22.2, 23.2, -42.4, -39.0, 0xe8e8e8);
  g.box(-0.55, 0.55, 22.2, 23.2, -42.48, -38.92, 0xb0382a);
  // Mast auf dem Brückendach mit Radarscannern und Lampen.
  strut(g, 0x9aa2a9, [0, 18.7, -37.2], [0, 26.5, -37.6], 0.1, 10);
  g.add(new THREE.BoxGeometry(4.4, 0.16, 0.3), SUPER, 0, 23.6, -37.5);
  g.add(new THREE.BoxGeometry(3.2, 0.14, 0.26), SUPER, 0, 25.2, -37.55);
  g.add(new THREE.BoxGeometry(2.4, 0.12, 1.0), 0xe8ecef, 1.4, 24.2, -37.5);
  g.add(new THREE.BoxGeometry(1.4, 0.12, 0.8), 0xe8ecef, -1.6, 25.8, -37.55);
  for (const x of [-2.2, -0.6, 0.9, 2.2]) g.cyl(x, 23.68, -37.5, 0.11, 0.11, 0.26, 0xfff2cf, 'y', 10);
  // Rettungsboote mit Davits an beiden Seiten des Deckshauses.
  for (const sx of [-8.2, 8.2]) {
    for (const z of [-43.6, -41.4]) {
      g.add(new THREE.SphereGeometry(0.75, 18, 12), 0xd8632e, sx, 13.4, z, 0, 0, 0, 0.8, 0.62, 2.4);
      g.add(new THREE.BoxGeometry(0.5, 0.14, 4.0), SUPER, sx, 14.16, z);
    }
    for (const z of [-45.2, -39.8]) {
      strut(g, 0x9aa2a9, [sx, 15.9, z], [sx + Math.sign(sx) * 1.3, 15.8, z], 0.09, 8);
      strut(g, 0x9aa2a9, [sx + Math.sign(sx) * 1.3, 15.8, z], [sx + Math.sign(sx) * 1.3, 14.1, z], 0.05, 8);
    }
  }

  // --- Luken und Container im Mittschiff (z -26..+18), innerhalb |x| < 8.
  const rows = 6;
  for (let r = 0; r < rows; r++) {
    const z0 = -26 + r * 7.4;
    const z1 = z0 + 6.4;
    for (let c = 0; c < 5; c++) {
      const x0 = -7.4 + c * 3.0;
      const x1 = x0 + 2.7;
      const stack = 1 + ((r * 7 + c * 3) % 3 === 0 ? 2 : (r + c) % 2);
      for (let s = 0; s < stack; s++) {
        const y0 = 6.46 + s * 2.62;
        const col = CONTAINERS[(r * 5 + c * 2 + s) % CONTAINERS.length]!;
        g.box(x0, x1, y0, y0 + 2.5, z0, z1, col);
        // Wellblech-Rippen an den Längsseiten.
        for (let k = 1; k < 6; k++) {
          const zz = z0 + (k * 6.4) / 6;
          g.box(x0 - 0.02, x0, y0 + 0.2, y0 + 2.3, zz - 0.08, zz + 0.08, col);
          g.box(x1, x1 + 0.02, y0 + 0.2, y0 + 2.3, zz - 0.08, zz + 0.08, col);
        }
        // Eckprofile und Türen.
        g.box(x0 + 0.06, x1 - 0.06, y0 + 2.5, y0 + 2.56, z0 + 0.1, z1 - 0.1, 0x2a2f34);
        g.box(x0 + 0.2, x1 - 0.2, y0 + 0.14, y0 + 2.34, z1, z1 + 0.04, 0x2a2f34);
      }
    }
    // Verzurrbrücken zwischen den Reihen.
    if (r < rows - 1) {
      const z = z0 + 6.9;
      for (const sx of [-7.6, 0, 7.6]) {
        g.box(sx - 0.14, sx + 0.14, 6.46, 12.6, z - 0.14, z + 0.14, YELLOW);
      }
      g.box(-7.7, 7.7, 12.5, 12.66, z - 0.2, z + 0.2, YELLOW);
    }
  }
  // Lukendeckel davor und dahinter.
  for (const z of [-31.5, 22.5, 29.0]) {
    g.box(-6.0, 6.0, 6.46, 7.15, z - 2.2, z + 2.2, 0x6a7480);
    g.box(-6.1, 6.1, 7.1, 7.2, z - 2.3, z + 2.3, DARK_STEEL);
  }
  // Versteckter Eingang an Backbord (x = -10) bei z ∈ [-9, 9]: dunkle Luke mit Rahmen.
  g.box(-10.06, -9.84, 3.2, 6.1, -9.2, 9.2, 0x24110f);
  g.box(-10.1, -9.74, 6.1, 6.36, -9.5, 9.5, 0x1c1f26);
  g.box(-10.1, -9.86, 2.86, 3.3, -9.5, 9.5, 0x1c1f26);
  for (const z of [-9.35, 9.35]) g.box(-10.08, -9.86, 2.86, 6.36, z - 0.16, z + 0.16, 0x1c1f26);
  g.box(-10.11, -10.04, 4.4, 4.55, -8.6, 8.6, 0x3a3f45); // Griffstange

  // --- Ladekräne (Portal-Krane, gelb) auf dem Mittschiff.
  for (const z of [-28.5, 0.2, 26.2]) {
    for (const sx of [-5.8, 5.8]) {
      for (const dz of [-1.0, 1.0]) {
        g.box(sx - 0.28, sx + 0.28, 6.46, 18.0, z + dz - 0.28, z + dz + 0.28, YELLOW);
      }
      strut(g, YELLOW, [sx, 12.0, z - 1.0], [sx, 12.0, z + 1.0], 0.16, 8);
      g.add(new THREE.BoxGeometry(0.5, 0.3, 0.5), 0xfff2cf, sx, 6.9, z, 0, 0, 0);
    }
    g.box(-6.3, 6.3, 18.0, 18.9, z - 0.6, z + 0.6, YELLOW);
    g.add(new THREE.BoxGeometry(2.0, 1.5, 2.0), 0xd9dde0, 0, 18.4, z); // Kranhaus
    g.add(new THREE.BoxGeometry(1.6, 0.7, 0.06), GLASS, 0, 18.6, z + 1.02);
    // Schräger Ausleger nach vorn mit Seil und Haken.
    strut(g, YELLOW, [0, 19.0, z + 0.4], [0, 24.0, z + 7.0], 0.2, 10);
    strut(g, YELLOW, [0, 19.0, z - 0.4], [0, 24.0, z + 7.0], 0.14, 8);
    strut(g, 0x2a2f34, [0, 23.6, z + 6.6], [0, 13.6, z + 6.6], 0.035, 6);
    g.add(new THREE.BoxGeometry(0.5, 0.6, 0.5), DARK_STEEL, 0, 13.3, z + 6.6);
    strut(g, 0x2a2f34, [0, 24.0, z + 7.0], [0, 25.6, z + 0.4], 0.03, 6);
    g.sph(0, 25.8, z + 0.4, 0.2, 0xb0382a, 1, 1, 1, 10, 8);
  }

  // --- Bug: Mast, Winden, Ankerketten und Anker.
  g.cyl(0, 6.9, 33.5, 0.1, 0.16, 9.0, 0x9aa2a9, 'y', 10);
  g.add(new THREE.BoxGeometry(3.2, 0.16, 0.3), SUPER, 0, 15.2, 33.5);
  g.add(new THREE.BoxGeometry(2.0, 0.14, 0.26), SUPER, 0, 13.6, 33.5);
  for (const sx of [-1.6, 1.6]) {
    g.cyl(sx, 7.3, 31.2, 0.55, 0.6, 0.9, DARK_STEEL, 'y', 16);
    g.cyl(sx, 7.76, 31.2, 0.5, 0.5, 0.3, 0x5a6470, 'y', 16);
    // Ankerkette vom Windenkasten zum Klüs.
    for (let i = 0; i < 6; i++) {
      const t = i / 5;
      g.cyl(sx * (1 + t * 0.25), 7.6 - t * 0.3, 32 + t * 2.6, 0.09, 0.09, 0.36, 0x2a2f34, 'x', 8);
    }
    g.add(new THREE.BoxGeometry(0.36, 1.5, 0.9), 0x2a2f34, sx * 1.1, 6.2, 38.2, 0.2, 0, 0);
  }
  g.cyl(0, 6.46, -30.0, 0.1, 0.15, 8.6, 0x9aa2a9, 'y', 10);
  // Flaggenstock achtern.
  strut(g, 0x9aa2a9, [0, 6.5, -47.0], [0, 10.6, -47.6], 0.05, 8);
  g.box(-0.03, 0.03, 9.4, 10.4, -47.62, -46.5, 0xb0382a);
  return g.build();
}

