// Renderer-Erzeugung: WebGPURenderer mit automatischem Fallback auf WebGL2.

import * as THREE from 'three/webgpu';

export type BackendName = 'WebGPU' | 'WebGL2';

export interface RendererBundle {
  renderer: THREE.WebGPURenderer;
  backend: BackendName;
  canvas: HTMLCanvasElement;
}

export interface RendererOptions {
  /** Erzwingt WebGL2 (?webgl=1). */
  forceWebGL?: boolean;
  /** Überspringt den Präsentationstest und versucht WebGPU direkt (?webgpu=1). */
  forceWebGPU?: boolean;
}

// Minimale WebGPU-Typen für den Präsentationstest (DOM-Typen sind je nach TS-Version unvollständig).
interface GpuDeviceLike {
  queue: { submit(buffers: unknown[]): void };
  createCommandEncoder(): {
    beginRenderPass(desc: unknown): { end(): void };
    finish(): unknown;
  };
  destroy?(): void;
}

interface GpuContextLike {
  configure(config: { device: unknown; format: string; alphaMode: string }): void;
  getCurrentTexture(): { createView(): unknown };
}

function isWebGpuBackend(renderer: THREE.WebGPURenderer): boolean {
  const backend = renderer.backend as unknown as { isWebGPUBackend?: boolean } | undefined;
  return backend?.isWebGPUBackend === true;
}

/**
 * Prüft, ob WebGPU in dieser Umgebung tatsächlich ein Bild auf die Canvas bringt.
 * Manche Headless-/Remote-Browser initialisieren WebGPU, präsentieren aber nie ein Bild
 * (Canvas bleibt schwarz). Dann ist der WebGL2-Pfad die richtige Wahl.
 */
async function webGpuPresentsFrame(): Promise<boolean> {
  try {
    const gpu = (
      navigator as unknown as {
        gpu?: {
          requestAdapter(): Promise<{ requestDevice(): Promise<GpuDeviceLike> } | null>;
          getPreferredCanvasFormat(): string;
        };
      }
    ).gpu;
    if (!gpu) return false;

    const adapter = await gpu.requestAdapter();
    if (!adapter) return false;
    const device = await adapter.requestDevice();

    const testCanvas = document.createElement('canvas');
    testCanvas.width = 8;
    testCanvas.height = 8;
    testCanvas.style.cssText = 'position:fixed;left:-50px;top:0;width:8px;height:8px;opacity:0.01;pointer-events:none';
    document.body.appendChild(testCanvas);

    const ctx = testCanvas.getContext('webgpu') as unknown as GpuContextLike | null;
    if (!ctx) {
      testCanvas.remove();
      return false;
    }
    ctx.configure({ device, format: gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' });

    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: ctx.getCurrentTexture().createView(),
          clearValue: { r: 1, g: 0, b: 0, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    pass.end();
    device.queue.submit([encoder.finish()]);

    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });

    const probe = document.createElement('canvas');
    probe.width = 4;
    probe.height = 4;
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    let presents = false;
    if (pctx) {
      pctx.drawImage(testCanvas, 0, 0, 4, 4);
      const px = pctx.getImageData(0, 0, 4, 4).data;
      presents = px[0] > 200 && px[1] < 60 && px[2] < 60;
    }
    testCanvas.remove();
    device.destroy?.();
    return presents;
  } catch (err) {
    console.warn('[ElDorado] WebGPU-Präsentationstest fehlgeschlagen:', err);
    return false;
  }
}

/**
 * Erzeugt den Renderer. Schlägt WebGPU fehl oder kann WebGPU kein Bild präsentieren,
 * wird auf einer frischen Canvas (eine Canvas kann nur einen Kontexttyp halten)
 * ein WebGL2-Backend gestartet.
 */
export async function createRenderer(
  canvas: HTMLCanvasElement,
  antialias: boolean,
  options: RendererOptions = {},
): Promise<RendererBundle> {
  const hasWebGpuApi =
    !options.forceWebGL && typeof navigator !== 'undefined' && 'gpu' in navigator && !!navigator.gpu;
  let targetCanvas = canvas;
  let renderer: THREE.WebGPURenderer | null = null;
  const errors: string[] = [];

  if (hasWebGpuApi) {
    const presentable = options.forceWebGPU ? true : await webGpuPresentsFrame();
    if (!presentable) {
      errors.push('WebGPU-Canvas zeigt kein Bild (Präsentationstest fehlgeschlagen)');
      console.warn('[ElDorado] WebGPU kann hier kein Bild anzeigen, verwende WebGL2.');
    } else {
      try {
        const candidate = new THREE.WebGPURenderer({
          canvas: targetCanvas,
          antialias,
          powerPreference: 'high-performance',
        });
        await candidate.init();
        if (isWebGpuBackend(candidate)) {
          renderer = candidate;
        } else {
          candidate.dispose();
          throw new Error('WebGPU-Backend wurde nicht aktiv');
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
        console.warn('[ElDorado] WebGPU nicht nutzbar, Fallback auf WebGL2.', err);
        const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
        canvas.replaceWith(fresh);
        targetCanvas = fresh;
      }
    }
  }

  if (!renderer) {
    try {
      const fallback = new THREE.WebGPURenderer({
        canvas: targetCanvas,
        antialias,
        forceWebGL: true,
        powerPreference: 'high-performance',
      });
      await fallback.init();
      renderer = fallback;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
      throw new Error(`Kein Renderer verfügbar (WebGPU und WebGL2 fehlgeschlagen):\n${errors.join('\n')}`);
    }
  }

  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  const backend: BackendName = isWebGpuBackend(renderer) ? 'WebGPU' : 'WebGL2';
  return { renderer, backend, canvas: targetCanvas };
}
