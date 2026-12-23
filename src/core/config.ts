// Zentrale Konfiguration: Weltkonstanten, Grafikstufen und automatische Erkennung.

export type QualityLevel = 'low' | 'medium' | 'high';

export interface QualitySettings {
  level: QualityLevel;
  label: string;
  /** Maximales Pixel-Ratio (Dichte der Renderauflösung). */
  pixelRatioCap: number;
  antialias: boolean;
  shadows: boolean;
  shadowMapSize: number;
  cameraFar: number;
  fogNear: number;
  fogFar: number;
  treeCount: number;
  rockCount: number;
  /** Untergrenze der dynamischen Auflösung (1.0 = volle Auflösung). */
  minRenderScale: number;
}

export const QUALITY_ORDER: readonly QualityLevel[] = ['low', 'medium', 'high'];

export const QUALITY_SETTINGS: Record<QualityLevel, QualitySettings> = {
  low: {
    level: 'low',
    label: 'Niedrig',
    pixelRatioCap: 1.0,
    antialias: false,
    shadows: false,
    shadowMapSize: 1024,
    cameraFar: 1700,
    fogNear: 220,
    fogFar: 1500,
    treeCount: 180,
    rockCount: 60,
    minRenderScale: 0.6,
  },
  medium: {
    level: 'medium',
    label: 'Mittel',
    pixelRatioCap: 1.5,
    antialias: true,
    shadows: true,
    shadowMapSize: 2048,
    cameraFar: 2400,
    fogNear: 320,
    fogFar: 2100,
    treeCount: 360,
    rockCount: 110,
    minRenderScale: 0.65,
  },
  high: {
    level: 'high',
    label: 'Hoch',
    pixelRatioCap: 2.0,
    antialias: true,
    shadows: true,
    shadowMapSize: 4096,
    cameraFar: 3400,
    fogNear: 420,
    fogFar: 2900,
    treeCount: 640,
    rockCount: 200,
    minRenderScale: 0.75,
  },
};

/** Maximale Instanzanzahl der Vegetation (Puffer wird einmal in "Hoch" angelegt). */
export const MAX_TREES = QUALITY_SETTINGS.high.treeCount;
export const MAX_ROCKS = QUALITY_SETTINGS.high.rockCount;

export const WORLD = {
  halfSize: 2800,
  playHalfSize: 2700,
  /** Ab diesem Abstand zur Mitte geht es zurück in den Hafen. */
  farLimit: 2450,
  terrainSegments: 300,
} as const;

export const PALETTE = {
  skyZenith: 0x2f6fc4,
  skyMid: 0x7fb2e8,
  skyHorizon: 0xd9e9f5,
  sun: 0xfff1d6,
  fog: 0xc6d8ea,
  water: 0x1b5f8a,
} as const;

export function qualityFromUrl(): QualityLevel | null {
  try {
    const q = new URLSearchParams(window.location.search).get('quality');
    if (q === 'low' || q === 'medium' || q === 'high') return q;
  } catch {
    // kein Fenster/URL verfügbar
  }
  return null;
}

/** Schätzt die passende Grafikstufe aus Gerätewerten und (falls vorhanden) der GPU. */
export async function detectQuality(): Promise<{ level: QualityLevel; reason: string }> {
  const fromUrl = qualityFromUrl();
  if (fromUrl) return { level: fromUrl, reason: 'URL-Parameter ?quality=' };

  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  const memory = nav.deviceMemory ?? 8;
  const cores = nav.hardwareConcurrency ?? 4;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

  if (mobile || memory <= 4 || cores <= 4 || nav.connection?.saveData === true) {
    return { level: 'low', reason: 'Mobilgerät oder wenig RAM/Kerne' };
  }

  let discreteGpu = false;
  try {
    const gpu = (
      navigator as Navigator & {
        gpu?: {
          requestAdapter(): Promise<{
            info?: { vendor?: string; architecture?: string; description?: string };
          } | null>;
        };
      }
    ).gpu;
    if (gpu) {
      const adapter = await gpu.requestAdapter();
      const info = `${adapter?.info?.vendor ?? ''} ${adapter?.info?.architecture ?? ''} ${
        adapter?.info?.description ?? ''
      }`.toLowerCase();
      if (/swiftshader|llvmpipe|software/.test(info)) {
        return { level: 'low', reason: 'Software-Renderer erkannt' };
      }
      if (info && /(nvidia|geforce|rtx|gtx|radeon|amd|arc)/.test(info)) {
        discreteGpu = true;
      }
    }
  } catch {
    // Adapterinfo nicht verfügbar – dann gilt die Standardstufe.
  }

  if (discreteGpu && memory >= 8 && cores >= 8) {
    return { level: 'high', reason: 'Diskrete GPU erkannt' };
  }
  return { level: 'medium', reason: 'Standard für integrierte Grafik' };
}
