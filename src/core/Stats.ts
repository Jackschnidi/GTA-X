// Messung von Bildrate, Framezeit, Draw Calls und Dreiecken.

export interface SampleResult {
  seconds: number;
  frames: number;
  fpsAvg: number;
  fpsP1Low: number;
  msAvg: number;
  msP99: number;
  drawCallsAvg: number;
  drawCallsMax: number;
  trianglesAvg: number;
  trianglesMax: number;
}

interface ActiveSample {
  duration: number;
  startTime: number;
  times: number[];
  calls: number[];
  triangles: number[];
  resolve: (result: SampleResult) => void;
}

export class Stats {
  fps = 0;
  ms = 0;
  drawCalls = 0;
  triangles = 0;

  private lastTime = -1;
  private frameDts: number[] = [];
  private active: ActiveSample | null = null;

  /** Muss am Anfang jedes Frames aufgerufen werden. Liefert dt in Sekunden. */
  begin(timeMs: number): number {
    if (this.lastTime < 0) {
      this.lastTime = timeMs;
      return 1 / 60;
    }
    const dt = Math.max(0.0001, (timeMs - this.lastTime) / 1000);
    this.lastTime = timeMs;
    return dt;
  }

  /** Muss nach dem Rendern aufgerufen werden. */
  end(timeMs: number, drawCalls: number, triangles: number, fpsDt: number): void {
    this.drawCalls = drawCalls;
    this.triangles = triangles;

    // Rollierendes Fenster von ~0.5 s für die HUD-Anzeige.
    this.frameDts.push(fpsDt);
    if (this.frameDts.length > 45) this.frameDts.shift();
    let sum = 0;
    for (const d of this.frameDts) sum += d;
    this.ms = (sum / this.frameDts.length) * 1000;
    this.fps = this.ms > 0 ? 1000 / this.ms : 0;

    if (this.active) {
      this.active.times.push(timeMs);
      this.active.calls.push(drawCalls);
      this.active.triangles.push(triangles);
      if (timeMs - this.active.startTime >= this.active.duration * 1000) {
        const a = this.active;
        this.active = null;
        a.resolve(this.finishSample(a));
      }
    }
  }

  /** Misst über die angegebene Dauer (Sekunden) und liefert die Auswertung. */
  sample(durationSeconds: number): Promise<SampleResult> {
    if (this.active) {
      this.active.resolve(this.finishSample(this.active));
    }
    return new Promise<SampleResult>((resolve) => {
      this.active = {
        duration: durationSeconds,
        startTime: this.lastTime,
        times: [],
        calls: [],
        triangles: [],
        resolve,
      };
    });
  }

  private finishSample(a: ActiveSample): SampleResult {
    const n = a.times.length;
    if (n < 2) {
      return {
        seconds: 0,
        frames: n,
        fpsAvg: 0,
        fpsP1Low: 0,
        msAvg: 0,
        msP99: 0,
        drawCallsAvg: 0,
        drawCallsMax: 0,
        trianglesAvg: 0,
        trianglesMax: 0,
      };
    }
    const elapsed = (a.times[n - 1] - a.startTime) / 1000;
    const dts: number[] = [];
    for (let i = 1; i < n; i++) dts.push(a.times[i] - a.times[i - 1]);

    const sorted = [...dts].sort((x, y) => x - y);
    const msAvg = dts.reduce((s, d) => s + d, 0) / dts.length;
    // 99. Perzentil der Framezeit entspricht den "1 % Low FPS".
    const p99 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))];
    const callsAvg = a.calls.reduce((s, c) => s + c, 0) / a.calls.length;
    const trisAvg = a.triangles.reduce((s, c) => s + c, 0) / a.triangles.length;

    return {
      seconds: elapsed,
      frames: n - 1,
      fpsAvg: (n - 1) / elapsed,
      fpsP1Low: p99 > 0 ? 1000 / p99 : 0,
      msAvg,
      msP99: p99,
      drawCallsAvg: callsAvg,
      drawCallsMax: Math.max(...a.calls),
      trianglesAvg: trisAvg,
      trianglesMax: Math.max(...a.triangles),
    };
  }
}
