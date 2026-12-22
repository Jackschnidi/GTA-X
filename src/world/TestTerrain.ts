// Gelände und Welt: Höhenfeld mit Hügeln, Zürichsee und Limmat, Stadt-Optik
// (City), Bäume und Felsen als Instanzen. Die boxes-Liste enthält alle
// Hindernisse der Stadt für die Spieler-Kollision.

import * as THREE from 'three/webgpu';
import { MAX_ROCKS, MAX_TREES, PALETTE, WORLD, type QualitySettings } from '../core/config';
import { clamp, fbm2, mulberry32, smoothstep } from './noise';
import { terrainHeight } from './terrainHeight';
import {
  AIRPORT,
  CITY_RECT,
  LAKE_Z0,
  LANDMARK_BOXES,
  RIVER_HALF,
  ROADS,
  WATER_Y,
  allColliders,
  lakeCenterX,
  lakeHalfWidth,
  riverX,
  waterMask,
} from './cityLayout';
import { City } from './City';

export { terrainHeight };

export interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bottom: number;
  top: number;
}

/** Abstand eines Punktes zur nächsten Strassenkante (negativ = auf der Strasse). */
function distToRoads(x: number, z: number): number {
  let best = Infinity;
  for (const road of ROADS) {
    const half = road.width / 2;
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i]!;
      const c = road.points[i + 1]!;
      const dx = c[0] - a[0];
      const dz = c[1] - a[1];
      const l2 = dx * dx + dz * dz || 1;
      let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)) - half;
      if (d < best) best = d;
    }
  }
  return best;
}

function insideLandmark(x: number, z: number, margin: number): boolean {
  for (const l of LANDMARK_BOXES) {
    if (x > l.x0 - margin && x < l.x1 + margin && z > l.z0 - margin && z < l.z1 + margin) return true;
  }
  return false;
}

/** Abstand eines Punktes ausserhalb des Stadtgebiets (0 = innerhalb). */
function distOutsideCity(x: number, z: number): number {
  const dx = Math.max(0, CITY_RECT.x0 - x, x - CITY_RECT.x1);
  const dz = Math.max(0, CITY_RECT.z0 - z, z - CITY_RECT.z1);
  return Math.hypot(dx, dz);
}

export class TestTerrain {
  readonly group = new THREE.Group();
  readonly boxes: BoxCollider[] = [];

  private readonly city: City;
  private conifers: THREE.InstancedMesh | null = null;
  private coniferTotal = 0;
  private broadleaf: THREE.InstancedMesh | null = null;
  private broadleafTotal = 0;
  private rocks: THREE.InstancedMesh | null = null;
  private rockTotal = 0;

  constructor(settings: QualitySettings) {
    this.group.name = 'World';
    this.boxes = allColliders();
    this.buildGround();
    void this.buildWater;
    this.city = new City(settings);
    this.group.add(this.city.group);
    this.buildVegetation();
    this.setQuality(settings);
  }

  // ---------------------------------------------------------------- Gelände

  private buildGround(): void {
    const size = WORLD.halfSize * 2;
    const seg = WORLD.terrainSegments;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)));
    }
    geo.computeVertexNormals();

    const nrm = geo.attributes.normal as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);

    const grassA = new THREE.Color(0x1f8a68);
    const grassB = new THREE.Color(0x63c26b);
    const rock = new THREE.Color(0x7a6bb0);
    const sand = new THREE.Color(0xffb6d9);
    const snow = new THREE.Color(0xe8f7ff);
    const urbanA = new THREE.Color(0x33407a);
    const urbanB = new THREE.Color(0x4a3d82);
    const deep = new THREE.Color(0x2f5064);
    const c = new THREE.Color();
    const cu = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const ny = nrm.getY(i);

      // Gras mit Farbvariation.
      const n = fbm2(x * 0.03 + 5.5, z * 0.03 - 2.1, 3, 41) * 0.5 + 0.5;
      c.copy(grassA).lerp(grassB, clamp(n * 1.15 - 0.05, 0, 1));

      // Innerorts: heller Stadtboden (Bürgersteige und Strassen liegen darüber).
      const u = 1 - smoothstep(0, 25, distOutsideCity(x, z));
      if (u > 0) {
        cu.copy(urbanA).lerp(urbanB, clamp(fbm2(x * 0.08, z * 0.08, 2, 53) * 0.5 + 0.5, 0, 1));
        c.lerp(cu, u * 0.94);
      }

      // Fels an steilen Hängen und in grosser Höhe.
      const steep = 1 - smoothstep(0.66, 0.86, ny);
      const high = smoothstep(30, 46, y) * 0.9;
      c.lerp(rock, clamp(Math.max(steep, high), 0, 1));

      // Schnee auf hohen Gipfeln.
      const snowy = smoothstep(60, 86, y) * smoothstep(0.55, 0.78, ny);
      c.lerp(snow, snowy);

      // Ufer-Sand und Unterwasser.
      const wm = waterMask(x, z);
      if (wm > 0.001) {
        const shore = smoothstep(0.015, 0.28, wm) * (1 - smoothstep(0.45, 0.8, wm));
        c.lerp(sand, shore * 0.85);
        c.lerp(deep, smoothstep(0.45, 0.95, wm));
      }

      c.toArray(colors, i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.0,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'Ground';
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  // ---------------------------------------------------------------- Wasser

  private buildWater(): void {
    const pos: number[] = [];
    const nrm: number[] = [];
    const tri = (p: [number, number], q: [number, number], r: [number, number]): void => {
      for (const pt of [p, q, r]) {
        pos.push(pt[0], WATER_Y, pt[1]);
        nrm.push(0, 1, 0);
      }
    };
    const quad = (P0: [number, number], P1: [number, number], P2: [number, number], P3: [number, number]): void => {
      // Windung so wählen, dass die Normale nach oben zeigt.
      const ny = (P1[0] - P0[0]) * (P2[1] - P0[1]) - (P1[1] - P0[1]) * (P2[0] - P0[0]);
      if (ny >= 0) {
        tri(P0, P1, P2);
        tri(P0, P2, P3);
      } else {
        tri(P0, P2, P1);
        tri(P0, P3, P2);
      }
    };

    const step = 20;
    // See (Süden): Breite wächst nach Süden.
    for (let z = LAKE_Z0; z < 640; z += step) {
      const z1 = Math.min(640, z + step);
      const a0 = lakeCenterX(z) - lakeHalfWidth(z) - 2;
      const b0 = lakeCenterX(z) + lakeHalfWidth(z) + 2;
      const a1 = lakeCenterX(z1) - lakeHalfWidth(z1) - 2;
      const b1 = lakeCenterX(z1) + lakeHalfWidth(z1) + 2;
      quad([a0, z], [b0, z], [b1, z1], [a1, z1]);
    }
    // Fluss (Limmat) vom See nach Norden.
    for (let z = LAKE_Z0; z > -640; z -= step) {
      const z1 = Math.max(-640, z - step);
      const a0 = riverX(z) - RIVER_HALF - 2;
      const b0 = riverX(z) + RIVER_HALF + 2;
      const a1 = riverX(z1) - RIVER_HALF - 2;
      const b1 = riverX(z1) + RIVER_HALF + 2;
      quad([a0, z], [b0, z], [b1, z1], [a1, z1]);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nrm), 3));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        color: PALETTE.water,
        roughness: 0.12,
        metalness: 0.15,
        transparent: true,
        opacity: 0.9,
      }),
    );
    mesh.name = 'Water';
    this.group.add(mesh);
  }

  // -------------------------------------------------------------- Vegetation

  private buildVegetation(): void {
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    const coniferTrunk = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.2, 0.32, 2.4, 6).translate(0, 1.2, 0),
      new THREE.MeshStandardMaterial({ color: 0x6b4a33, roughness: 0.9 }),
      MAX_TREES,
    );
    const coniferCrown = new THREE.InstancedMesh(
      new THREE.ConeGeometry(1.7, 4.8, 7).translate(0, 4.3, 0),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 }),
      MAX_TREES,
    );
    const leafTrunk = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.24, 0.4, 2.9, 6).translate(0, 1.45, 0),
      new THREE.MeshStandardMaterial({ color: 0x71543a, roughness: 0.9 }),
      MAX_TREES,
    );
    const leafCrown = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(2.0, 1).translate(0, 4.4, 0),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 }),
      MAX_TREES,
    );
    for (const mesh of [coniferTrunk, coniferCrown, leafTrunk, leafCrown]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.count = 0;
    }
    coniferTrunk.name = 'ConiferTrunks';
    coniferCrown.name = 'ConiferCrowns';
    leafTrunk.name = 'LeafTrunks';
    leafCrown.name = 'LeafCrowns';

    const rng = mulberry32(1337);
    const coniferTint = [new THREE.Color(0x2c6238), new THREE.Color(0x3f7d45), new THREE.Color(0x4f8f4a)];
    const leafTint = [new THREE.Color(0x5a923e), new THREE.Color(0x7aa848), new THREE.Color(0x9bb84f)];

    const placeTree = (x: number, y: number, z: number, preferConifer: boolean, scaleMul = 1): void => {
      dummy.position.set(x, y - 0.12, z);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      const sc = (0.8 + rng() * 0.7) * scaleMul;
      dummy.scale.set(sc, sc * (0.9 + rng() * 0.25), sc);
      dummy.updateMatrix();
      const isConifer = rng() < (preferConifer ? 0.75 : 0.4);
      if (isConifer) {
        if (this.coniferTotal >= MAX_TREES) return;
        const i = this.coniferTotal++;
        coniferTrunk.setMatrixAt(i, dummy.matrix);
        coniferCrown.setMatrixAt(i, dummy.matrix);
        coniferCrown.setColorAt(i, col.copy(coniferTint[Math.floor(rng() * coniferTint.length)] ?? coniferTint[0]!).multiplyScalar(0.85 + rng() * 0.3));
      } else {
        if (this.broadleafTotal >= MAX_TREES) return;
        const i = this.broadleafTotal++;
        leafTrunk.setMatrixAt(i, dummy.matrix);
        leafCrown.setMatrixAt(i, dummy.matrix);
        leafCrown.setColorAt(i, col.copy(leafTint[Math.floor(rng() * leafTint.length)] ?? leafTint[0]!).multiplyScalar(0.85 + rng() * 0.3));
      }
    };

    // 1) Parkbäume innerorts (Lindenhof, Bellevue, Landesmuseum-Park, HB-Vorplatz)
    const parks: Array<[number, number, number, number, number]> = [
      [-465, 315, -255, 465, 14],
      [315, -465, 465, -315, 14],
      [-255, -465, -135, -315, 8],
      [315, 315, 465, 465, 12],
    ];
    for (const [x0, z0, x1, z1, count] of parks) {
      let placed = 0;
      let tries = 0;
      while (placed < count && tries < count * 40) {
        tries++;
        const x = x0 + rng() * (x1 - x0);
        const z = z0 + rng() * (z1 - z0);
        if (waterMask(x, z) > 0.02) continue;
        if (insideLandmark(x, z, 2.2)) continue;
        if (distToRoads(x, z) < 1.2) continue;
        placeTree(x, 0, z, false, 0.9);
        placed++;
      }
    }

    // 2) Wald auf den Hügeln ausserhalb der Stadt
    const maxAttempts = 90000;
    let attempts = 0;
    while (this.coniferTotal < MAX_TREES || this.broadleafTotal < MAX_TREES) {
      attempts++;
      if (attempts > maxAttempts) break;
      const x = (rng() * 2 - 1) * 600;
      const z = (rng() * 2 - 1) * 600;
      if (distOutsideCity(x, z) < 16) continue;
      if (x > AIRPORT.x0 - 12 && x < AIRPORT.x1 + 12 && z > AIRPORT.z0 - 12 && z < AIRPORT.z1 + 12) continue;
      if (waterMask(x, z) > 0.03) continue;
      const h = terrainHeight(x, z);
      if (h < 1.2 || h > 92) continue;
      const sx = (terrainHeight(x + 1.6, z) - terrainHeight(x - 1.6, z)) / 3.2;
      const sz = (terrainHeight(x, z + 1.6) - terrainHeight(x, z - 1.6)) / 3.2;
      if (Math.abs(sx) > 0.9 || Math.abs(sz) > 0.9) continue;
      if (insideLandmark(x, z, 5)) continue;
      placeTree(x, h, z, h > 14);
    }

    for (const mesh of [coniferTrunk, coniferCrown, leafTrunk, leafCrown]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    coniferCrown.computeBoundingSphere();
    leafCrown.computeBoundingSphere();
    this.conifers = coniferCrown;
    this.broadleaf = leafCrown;
    this.group.add(coniferTrunk, coniferCrown, leafTrunk, leafCrown);

    // --- Felsen (nur ausserhalb der Stadt)
    const rockTint = [new THREE.Color(0x7d848c), new THREE.Color(0x9299a1), new THREE.Color(0x6a7078)];
    this.rocks = new THREE.InstancedMesh(
      new THREE.DodecahedronGeometry(1.25, 0),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }),
      MAX_ROCKS,
    );
    this.rocks.name = 'Rocks';
    this.rocks.castShadow = true;
    this.rocks.receiveShadow = true;
    this.rocks.count = 0;

    const rockRng = mulberry32(4242);
    let rockAttempts = 0;
    while (this.rockTotal < MAX_ROCKS && rockAttempts < MAX_ROCKS * 80) {
      rockAttempts++;
      const x = (rockRng() * 2 - 1) * 600;
      const z = (rockRng() * 2 - 1) * 600;
      if (distOutsideCity(x, z) < 8) continue;
      if (x > AIRPORT.x0 - 12 && x < AIRPORT.x1 + 12 && z > AIRPORT.z0 - 12 && z < AIRPORT.z1 + 12) continue;
      if (waterMask(x, z) > 0.02) continue;
      const h = terrainHeight(x, z);
      if (h < 1.5 || h > 130) continue;
      const sy = 0.45 + rockRng() * 0.9;
      dummy.position.set(x, h - 0.3 * sy, z);
      dummy.rotation.set(rockRng() * 0.6, rockRng() * Math.PI * 2, rockRng() * 0.6);
      dummy.scale.set(0.55 + rockRng() * 1.2, sy, 0.55 + rockRng() * 1.2);
      dummy.updateMatrix();
      const i = this.rockTotal++;
      this.rocks.setMatrixAt(i, dummy.matrix);
      this.rocks.setColorAt(i, col.copy(rockTint[Math.floor(rockRng() * rockTint.length)] ?? rockTint[0]!).multiplyScalar(0.85 + rockRng() * 0.3));
    }
    this.rocks.instanceMatrix.needsUpdate = true;
    if (this.rocks.instanceColor) this.rocks.instanceColor.needsUpdate = true;
    this.rocks.computeBoundingSphere();
    this.group.add(this.rocks);
  }

  // ------------------------------------------------------------ Qualität

  setQuality(settings: QualitySettings): void {
    const conifers = Math.min(this.coniferTotal, Math.round(settings.treeCount * 0.62));
    const broadleaf = Math.min(this.broadleafTotal, settings.treeCount - conifers);
    if (this.conifers) this.conifers.count = conifers;
    if (this.broadleaf) this.broadleaf.count = broadleaf;
    if (this.rocks) this.rocks.count = Math.min(this.rockTotal, settings.rockCount);
    this.city.setQuality(settings);
  }

  // ------------------------------------------------------------ Abfragen

  /** Höchste begehbare Fläche unter der Spielfigur (Gelände oder Bauwerk). */
  supportHeightAt(x: number, z: number, radius: number, feetY: number, stepHeight: number): number {
    let h = terrainHeight(x, z);
    for (const b of this.boxes) {
      if (x + radius <= b.minX || x - radius >= b.maxX || z + radius <= b.minZ || z - radius >= b.maxZ) continue;
      if (b.top <= feetY + stepHeight) h = Math.max(h, b.top);
    }
    return h;
  }

  /** Schiebt die Spielfigur horizontal aus Gebäuden, Wahrzeichen und Kiosken heraus. */
  resolveHorizontal(pos: THREE.Vector3, radius: number, bodyHeight: number, stepHeight: number): void {
    for (const b of this.boxes) {
      if (b.top <= pos.y - 5) continue; // weit unter der Spielfigur (z. B. Stadt unter einem Innenraum-Chunk)
      if (b.top <= pos.y + stepHeight) continue; // begehbare Stufe
      if (b.bottom >= pos.y + bodyHeight) continue; // über dem Kopf
      const cx = clamp(pos.x, b.minX, b.maxX);
      const cz = clamp(pos.z, b.minZ, b.maxZ);
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        const push = radius - d;
        pos.x += (dx / d) * push;
        pos.z += (dz / d) * push;
      } else {
        const left = pos.x - b.minX;
        const right = b.maxX - pos.x;
        const near = pos.z - b.minZ;
        const far = b.maxZ - pos.z;
        const m = Math.min(left, right, near, far);
        if (m === left) pos.x = b.minX - radius;
        else if (m === right) pos.x = b.maxX + radius;
        else if (m === near) pos.z = b.minZ - radius;
        else pos.z = b.maxZ + radius;
      }
    }
  }
}
