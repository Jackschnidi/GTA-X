// Himmel, Sonne, Umgebungslicht und Nebel für das Testgelände.

import * as THREE from 'three/webgpu';
import { PALETTE, type QualitySettings } from '../core/config';
import { clamp, smoothstep } from './noise';

const SUN_DIRECTION = new THREE.Vector3(0.42, 0.62, 0.33).normalize();
const SUN_OFFSET = SUN_DIRECTION.clone().multiplyScalar(120);

export class Sky {
  readonly dome: THREE.Mesh;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  private readonly sunDisc: THREE.Mesh;
  private readonly fog: THREE.Fog;

  constructor(scene: THREE.Scene, settings: QualitySettings) {
    // --- Himmelskuppel mit Farbverlauf (folgt der Kamera)
    const radius = 700;
    const geo = new THREE.SphereGeometry(radius, 32, 18);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const zenith = new THREE.Color(PALETTE.skyZenith);
    const mid = new THREE.Color(PALETTE.skyMid);
    const horizon = new THREE.Color(PALETTE.skyHorizon);
    const c = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const t = clamp(pos.getY(i) / radius, -1, 1);
      if (t <= 0) {
        c.copy(horizon).lerp(mid, 0.35 * (1 + t));
      } else {
        c.copy(horizon).lerp(mid, smoothstep(0.0, 0.28, t));
        c.lerp(zenith, smoothstep(0.22, 0.8, t));
      }
      c.toArray(colors, i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    this.dome = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.dome.name = 'SkyDome';
    this.dome.renderOrder = -10;
    this.dome.frustumCulled = false;
    scene.add(this.dome);

    // --- Sonnenscheibe
    this.sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(16, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xfff8e4, fog: false, toneMapped: false }),
    );
    this.sunDisc.position.copy(SUN_DIRECTION).multiplyScalar(640);
    this.sunDisc.renderOrder = -9;
    this.dome.add(this.sunDisc);

    // --- Licht
    this.sun = new THREE.DirectionalLight(PALETTE.sun, 2.7);
    this.sun.position.copy(SUN_OFFSET);
    this.sun.castShadow = settings.shadows;
    this.sun.shadow.mapSize.set(settings.shadowMapSize, settings.shadowMapSize);
    this.sun.shadow.camera.left = -46;
    this.sun.shadow.camera.right = 46;
    this.sun.shadow.camera.top = 46;
    this.sun.shadow.camera.bottom = -46;
    this.sun.shadow.camera.near = 20;
    this.sun.shadow.camera.far = 260;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.035;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.hemi = new THREE.HemisphereLight(0xbcd6ff, 0x6a6a5a, 1.15);
    scene.add(this.hemi);

    // --- Himmel als Hintergrund + Nebel
    scene.background = new THREE.Color(PALETTE.skyHorizon);
    this.fog = new THREE.Fog(PALETTE.fog, settings.fogNear, settings.fogFar);
    scene.fog = this.fog;
  }

  applyQuality(settings: QualitySettings, scene: THREE.Scene): void {
    this.sun.castShadow = settings.shadows;
    if (this.sun.shadow.mapSize.x !== settings.shadowMapSize) {
      this.sun.shadow.mapSize.set(settings.shadowMapSize, settings.shadowMapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.fog.near = settings.fogNear;
    this.fog.far = settings.fogFar;
    scene.fog = this.fog;
  }

  /** Kuppel an die Kamera koppeln, Schattenbereich um die Spielfigur halten. */
  update(cameraPosition: THREE.Vector3, focus: THREE.Vector3): void {
    this.dome.position.set(cameraPosition.x, 0, cameraPosition.z);
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).add(SUN_OFFSET);
  }
}
