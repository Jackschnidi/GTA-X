// Prozedurale Zusatzmodelle (Vertex-Farben, +Z = vorn, +Y = oben, Meter):
// Motorrad, Cessna, Privatjet, vier Boote und der Frachter „TITAN“.
// Alle Geometrien sind nicht-indiziert und für MeshStandardMaterial({ vertexColors: true }) gebaut.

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

  /** Dünnes, beidseitig sichtbares Dreieck (Segel). */
  sail(p0: [number, number, number], p1: [number, number, number], p2: [number, number, number], color: number): this {
    this.tri(p0, p1, p2, color);
    this.tri(p0, p2, p1, color);
    return this;
  }

  /**
   * Spitzer Bug als Keil: von zBack (Breite x0..x1) auf y0..y1 bis zur Spitze (x0+x1)/2, zTip.
   */
  bow(x0: number, x1: number, y0: number, y1: number, zBack: number, zTip: number, color: number): this {
    const xm = (x0 + x1) / 2;
    const yMid = (y0 + y1) / 2;
    // Decksfläche
    this.quad([x0, y1, zBack], [x1, y1, zBack], [xm, y1, zTip], [xm, y1, zTip], color);
    // Backbord / Steuerbord
    this.sail([x0, y0, zBack], [x0, y1, zBack], [xm, yMid, zTip], color);
    this.sail([x1, y0, zBack], [x1, y1, zBack], [xm, yMid, zTip], color);
    // Boden
    this.sail([x0, y0, zBack], [x1, y0, zBack], [xm, yMid, zTip], color);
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

const WHITE = 0xffffff;
const DARK = 0x1a2028;
const TIRE = 0x12161c;
const GLASS = 0x1e2c3c;
const TEAL = 0x18c2b4;
const GREY = 0xb9c4cf;
const RED_LIGHT = 0xff3b30;

// ------------------------------------------------------------ Motorrad

export function buildMotorcycleGeometry(): THREE.BufferGeometry {
  const g = new GB();
  // Räder: unten bei y = -0.38, Radradius 0.38 (Modell wird im Fahrzeug um -0.38 angehoben).
  const wheel = (z: number): void => {
    g.cyl(0, 0, z, 0.38, 0.38, 0.2, TIRE, 'x', 16);
    g.cyl(0, 0, z, 0.22, 0.22, 0.22, GREY, 'x', 10);
    g.cyl(0, 0, z, 0.07, 0.07, 0.24, DARK, 'x', 8);
  };
  wheel(0.72);
  wheel(-0.73);
  // Motor/Block
  g.box(-0.2, 0.2, -0.28, 0.12, -0.38, 0.26, DARK);
  g.cyl(0.22, -0.28, -0.55, 0.07, 0.09, 0.75, GREY, 'z', 8); // Auspuff rechts
  // Tank und Verkleidung (weiss, wird eingefärbt)
  g.box(-0.22, 0.22, 0.1, 0.4, -0.05, 0.55, WHITE);
  g.box(-0.18, 0.18, 0.36, 0.46, 0.42, 0.8, WHITE);
  g.box(-0.2, 0.2, -0.02, 0.34, 0.55, 0.86, WHITE);
  g.box(-0.16, 0.16, 0.38, 0.44, 0.86, 0.95, TEAL); // Frontlippe
  // Sitz und Heck
  g.box(-0.17, 0.17, 0.38, 0.48, -0.68, -0.02, DARK);
  g.box(-0.14, 0.14, 0.42, 0.56, -0.98, -0.68, WHITE);
  g.box(-0.1, 0.1, 0.48, 0.58, -1.06, -0.96, RED_LIGHT); // Rücklicht
  // Gabel und Lenker
  for (const sx of [-0.13, 0.13]) {
    g.cyl(sx, 0.0, 0.68, 0.035, 0.045, 0.86, GREY, 'y', 6);
  }
  g.box(-0.36, 0.36, 0.6, 0.66, 0.6, 0.68, DARK); // Lenker
  g.box(-0.42, -0.34, 0.58, 0.68, 0.6, 0.68, DARK);
  g.box(0.34, 0.42, 0.58, 0.68, 0.6, 0.68, DARK);
  // Scheinwerfer
  g.box(-0.14, 0.14, 0.3, 0.42, 0.86, 0.93, 0xfff2c0);
  g.cyl(0, 0.36, 0.9, 0.12, 0.13, 0.08, 0xfff2c0, 'z', 12);
  // Schutzbleche
  g.box(-0.12, 0.12, 0.3, 0.36, 0.55, 0.88, TEAL);
  g.box(-0.12, 0.12, 0.36, 0.42, -1.05, -0.62, DARK);
  return g.build();
}

// ------------------------------------------------------------ Cessna (Hochdecker)

export function buildCessnaGeometry(): THREE.BufferGeometry {
  const g = new GB();
  // Rumpf: Kabine vorn, Heckausleger hinten
  g.box(-0.65, 0.65, -0.55, 0.6, -0.9, 2.9, WHITE);
  g.box(-0.5, 0.5, -0.4, 0.45, -3.9, -0.9, WHITE);
  g.box(-0.72, 0.72, -0.42, 0.2, 2.9, 3.55, WHITE); // Motorhaube
  g.box(-0.55, 0.55, 0.22, 0.6, 0.1, 2.0, GLASS); // Frontscheibe
  g.box(-0.66, -0.64, 0.05, 0.5, -0.3, 1.4, GLASS); // Seitenfenster
  g.box(0.64, 0.66, 0.05, 0.5, -0.3, 1.4, GLASS);
  // Akzentstreifen
  g.box(-0.68, 0.68, -0.18, -0.02, -0.9, 3.3, TEAL);
  // Hochdecker-Tragfläche bei y ≈ 0.9 mit Streben
  g.box(-5.5, 5.5, 0.86, 1.02, -0.5, 1.35, WHITE);
  g.box(-5.5, -5.15, 0.84, 1.04, -0.5, 1.35, TEAL);
  g.box(5.15, 5.5, 0.84, 1.04, -0.5, 1.35, TEAL);
  for (const sx of [-1, 1]) {
    g.add(new THREE.BoxGeometry(0.08, 0.1, 1.5), GREY, sx * 0.95, 0.35, 0.3, 0.62, 0, sx * -0.35);
  }
  // Leitwerk
  g.box(-0.07, 0.07, 0.3, 1.9, -4.35, -3.1, WHITE);
  g.box(-0.09, 0.09, 1.55, 1.9, -4.4, -3.2, TEAL);
  g.box(-1.9, 1.9, 0.35, 0.47, -4.15, -3.3, WHITE);
  g.box(-1.9, -1.6, 0.33, 0.49, -4.15, -3.3, TEAL);
  g.box(1.6, 1.9, 0.33, 0.49, -4.15, -3.3, TEAL);
  // Fahrwerk: Bugrad + zwei Hauptfahrwerke (Räder unten bei y ≈ -1.95)
  g.cyl(0, -0.9, 2.5, 0.05, 0.05, 1.0, DARK, 'y', 6);
  g.cyl(0, -1.65, 2.5, 0.28, 0.28, 0.18, TIRE, 'x', 12);
  for (const sx of [-1.15, 1.15]) {
    g.add(new THREE.BoxGeometry(0.09, 1.45, 0.12), DARK, sx * 0.85, -1.05, 0.55, 0, 0, sx * 0.38);
    g.cyl(sx * 1.15, -1.67, 0.55, 0.29, 0.29, 0.2, TIRE, 'x', 12);
    g.cyl(sx * 1.15, -1.67, 0.55, 0.14, 0.14, 0.22, GREY, 'x', 8);
  }
  // Propeller vorn
  g.cyl(0, 0.32, 3.72, 0.16, 0.26, 0.44, TEAL, 'z', 10);
  g.box(-0.07, 0.07, -1.35, 1.35, 3.82, 3.9, DARK);
  g.box(-0.09, 0.09, 3.58, 3.76, 3.74, 3.86, DARK);
  // Positionslichter
  g.box(-5.52, -5.42, 0.88, 0.98, 0.2, 0.4, RED_LIGHT);
  g.box(5.42, 5.52, 0.88, 0.98, 0.2, 0.4, 0x4dff88);
  return g.build();
}

// ------------------------------------------------------------ Privatjet

export function buildJetGeometry(): THREE.BufferGeometry {
  const g = new GB();
  // Rumpf: Zylinder mit spitzer Nase und Heckkegel
  g.cyl(0, 0, 0, 1.2, 1.25, 13, WHITE, 'z', 14);
  g.cyl(0, 0, 7.5, 0.25, 1.2, 2.6, WHITE, 'z', 14);
  g.cyl(0, 0.25, -7.6, 1.05, 0.35, 2.2, WHITE, 'z', 14);
  g.box(-1.12, 1.12, 0.15, 0.75, 5.6, 6.8, GLASS); // Cockpitfenster
  g.box(-1.24, -1.2, -0.05, 0.45, -4.5, 4.0, GLASS); // Kabinenfensterband
  g.box(1.2, 1.24, -0.05, 0.45, -4.5, 4.0, GLASS);
  g.box(-1.27, 1.27, -0.35, -0.15, -6.5, 5.5, TEAL); // Akzentstreifen
  // Tiefdecker
  g.box(-8.5, 8.5, -0.5, -0.22, -2.9, 0.5, WHITE);
  g.box(-8.5, -8.0, -0.52, -0.2, -2.9, 0.5, TEAL);
  g.box(8.0, 8.5, -0.52, -0.2, -2.9, 0.5, TEAL);
  // Zwei Triebwerke hinten seitlich
  for (const sx of [-1, 1]) {
    g.cyl(sx * 2.1, 0.15, -5.6, 0.55, 0.62, 3.2, GREY, 'z', 12);
    g.cyl(sx * 2.1, 0.15, -7.25, 0.42, 0.5, 0.2, DARK, 'z', 12);
    g.cyl(sx * 2.1, 0.15, -4.0, 0.5, 0.42, 0.16, TEAL, 'z', 12);
    g.box(sx * 2.1 - 0.12, sx * 2.1 + 0.12, 0.6, 1.9, -6.9, -3.6, WHITE); // Pylon
  }
  // T-Leitwerk
  g.box(-0.12, 0.12, 0.4, 4.3, -10.2, -6.6, WHITE);
  g.box(-0.14, 0.14, 3.7, 4.3, -10.25, -8.8, TEAL);
  g.box(-3.4, 3.4, 4.05, 4.22, -10.35, -8.5, WHITE);
  g.box(-3.4, -3.05, 4.03, 4.24, -10.35, -8.5, TEAL);
  g.box(3.05, 3.4, 4.03, 4.24, -10.35, -8.5, TEAL);
  // Fahrwerk: Bugrad + zwei Hauptfahrwerke (Räder unten bei y ≈ -2.35)
  g.cyl(0, -1.2, 5.6, 0.06, 0.06, 1.3, DARK, 'y', 6);
  g.cyl(0, -2.1, 5.6, 0.3, 0.3, 0.22, TIRE, 'x', 12);
  for (const sx of [-2.1, 2.1]) {
    g.box(sx - 0.08, sx + 0.08, -1.5, -0.5, -1.3, -0.9, DARK);
    g.cyl(sx, -2.05, -1.1, 0.36, 0.36, 0.26, TIRE, 'x', 12);
    g.cyl(sx, -2.05, -1.1, 0.17, 0.17, 0.28, GREY, 'x', 8);
  }
  // Positionslichter
  g.box(-8.52, -8.4, -0.36, -0.28, -0.4, -0.2, RED_LIGHT);
  g.box(8.4, 8.52, -0.36, -0.28, -0.4, -0.2, 0x4dff88);
  return g.build();
}

// ------------------------------------------------------------ Boote

const HULL_DARK = 0x14202c;
const TEAK = 0xb98a55;

export function buildBoatGeometry(style: ExtraBoatStyle): THREE.BufferGeometry {
  if (style === 'sailboat') return sailboat();
  if (style === 'motorboat') return motorboat();
  if (style === 'yacht-s') return yachtSmall();
  return yachtLarge();
}

function sailboat(): THREE.BufferGeometry {
  const g = new GB();
  // Rumpf: Wasserlinie bei y = 0, Kiel unten
  g.box(-1.5, 1.5, -0.55, 0.6, -4.6, 2.7, WHITE);
  g.bow(-1.5, 1.5, -0.55, 0.6, 2.7, 4.75, WHITE);
  g.box(-1.53, 1.53, 0.42, 0.56, -4.6, 2.7, TEAL); // Wasserlinienstreifen
  g.box(-1.4, 1.4, 0.6, 0.7, -4.5, 2.6, TEAK); // Teakdeck
  g.box(-1.0, 1.0, -0.9, -0.55, -2.5, 1.5, HULL_DARK); // Kiel
  // Kajüte
  g.box(-0.9, 0.9, 0.7, 1.45, -2.2, 0.6, WHITE);
  for (const sx of [-0.92, 0.92]) {
    g.box(sx - 0.02, sx + 0.02, 1.0, 1.25, -1.8, 0.2, GLASS);
  }
  // Cockpit-Vertiefung achtern
  g.box(-0.8, 0.8, 0.6, 0.66, -4.2, -2.4, DARK);
  g.box(-0.7, -0.3, 0.66, 0.86, -4.0, -3.4, WHITE);
  g.box(0.3, 0.7, 0.66, 0.86, -4.0, -3.4, WHITE);
  // Mast, Baum und Segel
  g.cyl(0, 0.7, 0.9, 0.07, 0.1, 10.8, GREY, 'y', 8);
  g.cyl(0, 2.0, -1.1, 0.06, 0.06, 4.0, GREY, 'z', 8);
  g.sail([-0.04, 11.0, 0.9], [-0.04, 2.2, -3.0], [-0.04, 2.2, 0.9], 0xf6f1e4);
  g.sail([0.04, 11.0, 0.9], [0.04, 2.2, 0.9], [0.04, 2.2, -3.0], 0xf6f1e4);
  g.sail([-0.04, 10.6, 0.95], [-0.04, 0.95, 4.2], [-0.04, 2.0, 1.2], 0xf6f1e4);
  g.sail([0.04, 10.6, 0.95], [0.04, 2.0, 1.2], [0.04, 0.95, 4.2], 0xf6f1e4);
  g.sail([-0.05, 11.35, 0.9], [-0.05, 11.0, 0.9], [-0.05, 11.0, 0.2], TEAL); // Wimpel
  g.sail([0.05, 11.35, 0.9], [0.05, 11.0, 0.2], [0.05, 11.0, 0.9], TEAL);
  // Reling
  for (const sx of [-1.42, 1.42]) {
    g.box(sx - 0.03, sx + 0.03, 0.9, 0.96, -4.4, 2.4, GREY);
    for (let z = -4.4; z <= 2.4; z += 1.7) g.cyl(sx, 0.7, z, 0.03, 0.03, 0.28, GREY, 'y', 5);
  }
  return g.build();
}

function motorboat(): THREE.BufferGeometry {
  const g = new GB();
  g.box(-1.4, 1.4, -0.45, 0.65, -3.7, 2.2, WHITE);
  g.bow(-1.4, 1.4, -0.45, 0.65, 2.2, 4.05, WHITE);
  g.box(-1.43, 1.43, 0.38, 0.54, -3.7, 2.2, TEAL);
  g.box(-1.3, 1.3, 0.65, 0.74, -3.6, 2.0, TEAK);
  g.box(-0.95, 0.95, 0.0, 0.65, -3.55, -2.3, HULL_DARK); // Heckbord / Motorraum
  // Windschutz (geneigt)
  g.add(new THREE.BoxGeometry(2.2, 0.8, 0.08), GLASS, 0, 1.08, 0.95, -0.5, 0, 0);
  g.box(-1.12, 1.12, 1.38, 1.48, 0.58, 0.72, DARK); // Rahmen oben
  // Sitze
  g.box(-0.95, -0.15, 0.74, 1.1, -1.7, -1.0, WHITE);
  g.box(0.15, 0.95, 0.74, 1.1, -1.7, -1.0, WHITE);
  g.box(-0.95, 0.95, 0.74, 0.95, -2.45, -1.75, WHITE);
  g.box(-0.85, -0.25, 0.74, 0.9, 0.4, 0.8, TEAK); // Sonnenpolster vorn
  g.box(0.25, 0.85, 0.74, 0.9, 0.4, 0.8, TEAK);
  // Aussenborder achtern
  g.box(-0.32, 0.32, -0.55, 0.95, -4.35, -3.65, DARK);
  g.box(-0.22, 0.22, 0.75, 0.95, -4.45, -3.55, TEAL);
  g.cyl(0, -0.75, -4.0, 0.07, 0.07, 0.5, GREY, 'y', 6);
  // Reling vorn
  for (const sx of [-1.2, 1.2]) {
    g.cyl(sx, 0.74, 1.6, 0.03, 0.03, 0.34, GREY, 'y', 5);
    g.cyl(sx * 0.72, 0.74, 2.7, 0.03, 0.03, 0.34, GREY, 'y', 5);
  }
  g.box(-1.23, -1.17, 1.06, 1.1, 1.4, 1.8, GREY);
  g.box(1.17, 1.23, 1.06, 1.1, 1.4, 1.8, GREY);
  return g.build();
}

function yachtSmall(): THREE.BufferGeometry {
  const g = new GB();
  // Rumpf (Länge 14 m: z -7..+5.6, Bug bis +7)
  g.box(-2.1, 2.1, -0.9, 1.15, -6.8, 5.2, WHITE);
  g.bow(-2.1, 2.1, -0.9, 1.15, 5.2, 7.0, WHITE);
  g.box(-2.14, 2.14, 0.8, 1.0, -6.8, 5.2, HULL_DARK);
  g.box(-2.16, 2.16, 0.42, 0.56, -6.8, 5.2, TEAL);
  g.box(-1.95, 1.95, 1.15, 1.3, -6.6, 5.0, TEAK);
  // Kajüte mit Fensterband
  g.box(-1.65, 1.65, 1.3, 2.55, -4.4, 2.4, WHITE);
  g.bow(-1.65, 1.65, 1.3, 2.55, 2.4, 4.0, WHITE);
  for (const sx of [-1.67, 1.67]) g.box(sx - 0.02, sx + 0.02, 1.72, 2.18, -3.8, 2.0, GLASS);
  g.box(-1.4, 1.4, 2.55, 2.62, -3.2, 2.0, TEAL); // Dachkante
  // Sonnendeck achtern
  g.box(-1.7, 1.7, 1.3, 1.55, -6.4, -4.5, WHITE);
  g.box(-1.2, -0.2, 1.55, 1.72, -6.2, -5.2, 0xffd9a0);
  g.box(0.2, 1.2, 1.55, 1.72, -6.2, -5.2, 0xffd9a0);
  // Radar/Mast
  g.cyl(0, 2.62, -3.2, 0.06, 0.09, 2.6, GREY, 'y', 8);
  g.box(-0.9, 0.9, 4.02, 4.12, -3.3, -3.1, WHITE);
  g.box(-0.18, 0.18, 4.12, 4.5, -3.28, -3.12, TEAL);
  // Reling
  for (const sx of [-2.0, 2.0]) {
    g.box(sx - 0.03, sx + 0.03, 1.62, 1.68, -6.6, 4.8, GREY);
    for (let z = -6.6; z <= 4.8; z += 1.9) g.cyl(sx, 1.3, z, 0.03, 0.03, 0.36, GREY, 'y', 5);
  }
  g.box(-0.6, 0.6, -1.35, -0.9, -5.0, 2.0, HULL_DARK); // Kiel
  return g.build();
}

function yachtLarge(): THREE.BufferGeometry {
  const g = new GB();
  // Rumpf: Länge 26 m (z -12..+10, Bug bis +13), Breite 6.5 m
  g.box(-3.25, 3.25, -1.2, 2.1, -12, 9.6, WHITE);
  g.bow(-3.25, 3.25, -1.2, 2.1, 9.6, 13.0, WHITE);
  g.box(-3.29, 3.29, 0.15, 0.5, -12, 9.6, HULL_DARK);
  g.box(-3.31, 3.31, 1.55, 1.82, -12, 9.6, TEAL);
  g.box(-3.1, 3.1, 2.1, 2.25, -11.8, 9.4, TEAK);
  // Hauptdeck mit Fensterband
  g.box(-2.7, 2.7, 2.25, 3.75, -8.5, 5.2, WHITE);
  g.bow(-2.7, 2.7, 2.25, 3.75, 5.2, 7.4, WHITE);
  for (const sx of [-2.72, 2.72]) g.box(sx - 0.02, sx + 0.02, 2.8, 3.35, -8.0, 4.8, GLASS);
  g.box(-2.5, 2.5, 3.75, 3.84, -8.3, 5.0, TEAL);
  // Oberdeck
  g.box(-2.15, 2.15, 3.75, 5.0, -6.2, 2.8, WHITE);
  for (const sx of [-2.17, 2.17]) g.box(sx - 0.02, sx + 0.02, 4.1, 4.65, -5.8, 2.4, GLASS);
  g.box(-2.0, 2.0, 5.0, 5.1, -6.0, 2.6, 0xffd9a0); // Sonnendeck
  // Liegen auf dem Oberdeck
  for (const lx of [-1.2, 0.1, 1.2]) g.box(lx - 0.4, lx + 0.4, 5.1, 5.4, -5.4, -3.6, 0xf2f5f7);
  // Achternes Sonnendeck auf dem Hauptdeck
  g.box(-2.4, 2.4, 2.25, 2.5, -11.6, -8.7, WHITE);
  g.box(-1.6, -0.3, 2.5, 2.72, -11.2, -9.4, 0xffd9a0);
  g.box(0.3, 1.6, 2.5, 2.72, -11.2, -9.4, 0xffd9a0);
  // Kommunikationsmast / Radar
  g.cyl(0, 5.1, -5.4, 0.07, 0.11, 5.0, GREY, 'y', 8);
  g.box(-1.3, 1.3, 7.3, 7.42, -5.52, -5.28, WHITE);
  g.box(-0.85, 0.85, 9.5, 9.62, -5.5, -5.3, WHITE);
  g.cyl(0, 10.1, -5.4, 0.05, 0.05, 0.5, RED_LIGHT, 'y', 6);
  // Swimming-Plattform hinten
  g.box(-2.6, 2.6, -0.25, 0.2, -14.2, -12.0, TEAK);
  g.box(-2.62, 2.62, -1.2, -0.25, -13.6, -13.55, HULL_DARK);
  // Reling
  for (const sx of [-3.1, 3.1]) {
    g.box(sx - 0.03, sx + 0.03, 2.55, 2.62, -11.8, 9.0, GREY);
    for (let z = -11.8; z <= 9.0; z += 2.3) g.cyl(sx, 2.25, z, 0.03, 0.03, 0.34, GREY, 'y', 5);
  }
  // Rettungsboot
  g.box(-1.6, -1.0, 6.0, 6.6, -2.6, -1.2, 0xff8a3d);
  return g.build();
}

// ------------------------------------------------------------ Frachter „TITAN“

export function buildFreighterGeometry(): THREE.BufferGeometry {
  const g = new GB();
  const RUST = 0x9a3b2a;
  const HULL_BOTTOM = 0x4a1712;
  const DECK = 0x6b7280;
  const SUPER = 0xe9eef3;
  const YELLOW = 0xffc233;
  const CONTAINERS = [0xff6b6b, 0x4fa3ff, 0xffd23f, 0x4ddc9a, 0xff8a3d, 0xb06bff];

  // Rumpf: 96 m lang (z -48..+48), 20 m breit (x -10..+10), Wasserlinie y = 0
  g.box(-10, 10, -6, 6, -46, 38, RUST);
  g.box(-10, 10, -6.5, -2.2, -46, 38, HULL_BOTTOM);
  g.bow(-10, 10, -6, 6, 38, 48, RUST);
  g.box(-10.15, 10.15, 0.1, 0.9, -46.1, 38, 0x2f6fb5); // Wasserlinienstreifen blau
  g.box(-10.15, 10.15, 1.2, 1.55, -46.1, 38, 0xd94a3a); // roter Streifen
  // Deck
  g.box(-9.4, 9.4, 6, 6.35, -46, 36, DECK);
  g.box(-9.4, 9.4, 6, 6.35, 38, 40, DECK);
  // Poller an Deck
  for (let z = -44; z <= 36; z += 8) {
    for (const sx of [-9.0, 9.0]) g.cyl(sx, 6.35, z, 0.22, 0.26, 0.7, DARK, 'y', 6);
  }

  // Deckshaus achtern (z -46..-34), weiss, bis y ≈ 19
  g.box(-7.5, 7.5, 6.35, 12, -46, -34, SUPER);
  g.box(-7.0, 7.0, 12, 17, -45.4, -35, SUPER);
  g.box(-8.6, 8.6, 16.6, 19.4, -44.6, -37.8, SUPER); // Brücke mit auskragenden Seiten
  // Brückenfenster
  g.box(-8.62, 8.62, 17.4, 18.6, -44.62, -44.56, GLASS);
  g.box(-8.6, 8.6, 17.4, 18.6, -37.84, -37.78, GLASS);
  g.box(-8.62, -8.56, 17.4, 18.6, -44.6, -37.8, GLASS);
  g.box(8.56, 8.62, 17.4, 18.6, -44.6, -37.8, GLASS);
  // Deckshaus-Fenster
  for (let y = 9; y < 16; y += 2.6) {
    g.box(-7.53, -7.47, y, y + 0.9, -44.6, -35.4, GLASS);
    g.box(7.47, 7.53, y, y + 0.9, -44.6, -35.4, GLASS);
    g.box(-6.0, 6.0, y, y + 0.9, -35.03, -34.97, GLASS);
  }
  g.box(-8.4, 8.4, 19.4, 19.7, -44.4, -38.0, DECK); // Brückendach
  // Schornstein
  g.box(-1.6, 1.6, 19.7, 25.5, -42.4, -39.2, 0x2a3140);
  g.box(-1.64, 1.64, 22.6, 23.8, -42.44, -39.16, TEAL);
  g.box(-1.64, 1.64, 24.6, 25.5, -42.44, -39.16, DARK);
  // Mast auf dem Deckshaus
  g.cyl(0, 19.7, -36.5, 0.09, 0.12, 6.5, GREY, 'y', 6);
  g.box(-2.2, 2.2, 24.4, 24.55, -36.6, -36.4, SUPER);

  // Containerblöcke im Mittschiff (z -26..+18), bewusst innerhalb |x| < 8:
  // die Aussenwände bei x = ±10 bleiben auf Höhe z ∈ [-10, 10] glatt und dunkel.
  const rows = 6; // Containerlängen 6 m
  for (let r = 0; r < rows; r++) {
    const z0 = -26 + r * 7.4;
    const z1 = z0 + 6.4;
    for (let c = 0; c < 5; c++) {
      const x0 = -7.4 + c * 3.0;
      const x1 = x0 + 2.7;
      const stack = 1 + ((r * 7 + c * 3) % 3 === 0 ? 2 : (r + c) % 2);
      for (let s = 0; s < stack; s++) {
        const y0 = 6.35 + s * 2.65;
        const col = CONTAINERS[(r * 5 + c * 2 + s) % CONTAINERS.length]!;
        g.box(x0, x1, y0, y0 + 2.5, z0, z1, col);
        g.box(x0 + 0.1, x1 - 0.1, y0 + 2.5, y0 + 2.58, z0 + 0.15, z1 - 0.15, DARK);
      }
    }
  }
  // Luke / dunkler Niedergang an Backbord bei z ∈ [-10, 10] (versteckter Eingang)
  g.box(-10.06, -9.96, 2.0, 5.6, -9, 9, 0x2a1512);
  g.box(-10.09, -10.0, 5.6, 6.0, -9.4, 9.4, 0x1c1f26);

  // Ladekräne (gelb)
  for (const z of [-28, 0, 26]) {
    for (const sx of [-5.6, 5.6]) g.box(sx - 0.35, sx + 0.35, 6.35, 18.2, z - 0.35, z + 0.35, YELLOW);
    g.box(-6.2, 6.2, 18.2, 19.0, z - 0.5, z + 0.5, YELLOW);
    g.box(-7.6, 7.6, 18.6, 19.1, z - 0.4, z + 0.4, YELLOW);
    g.box(-0.9, 0.9, 17.5, 18.2, z - 1.0, z + 1.0, DARK); // Kranhaus
    g.cyl(0, 19.1, z, 0.06, 0.08, 4.2, YELLOW, 'y', 6);
    g.box(-3.2, -2.9, 15.9, 19.05, z - 0.06, z + 0.06, DARK); // Ausleger
    g.box(2.9, 3.2, 15.9, 19.05, z - 0.06, z + 0.06, DARK);
  }
  // Masten vorn und achtern
  g.cyl(0, 6.35, 34, 0.08, 0.12, 8.0, GREY, 'y', 6);
  g.box(-1.6, 1.6, 13.4, 13.55, 33.9, 34.1, SUPER);
  g.cyl(0, 6.35, -30, 0.08, 0.12, 9.0, GREY, 'y', 6);
  // Ankerketten und Buganker
  g.box(-1.2, 1.2, 3.0, 4.4, 41.5, 44.5, DARK);
  // Rettungsboote an den Seiten des Deckshauses
  for (const sx of [-7.9, 7.9]) {
    g.box(sx - 0.55, sx + 0.55, 12.4, 13.6, -43, -39, 0xff8a3d);
  }
  return g.build();
}
