// Web-Audio-Synthese für den Nachtclub: Synthwave-Loop (Kick, Bass, Arp, Pad, Hats)
// komplett ohne Audiodateien. Der Lowpass macht die Musik draussen dumpf und
// innen klar. Der Beat dient Visualizer, Tänzern und dem Tanz-Minispiel.

const BPM = 120;
const STEPS_PER_BEAT = 4;
const STEP_DUR = 60 / BPM / STEPS_PER_BEAT;

// 16-Schritt-Muster (ein Takt). MIDI-Noten, 0 = Pause.
const BASS = [45, 0, 45, 0, 48, 0, 45, 0, 43, 0, 43, 0, 50, 0, 48, 0];
const ARP = [69, 72, 76, 72, 69, 76, 79, 76, 67, 71, 74, 71, 67, 74, 79, 74];
const KICK = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1];
const HAT = [0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0];
const PAD = [57, 60, 64, 67]; // A-Dur-Akkord

function midi(n: number): number {
  return 440 * Math.pow(2, (n - 69) / 12);
}

export class ClubAudio {
  readonly bpm = BPM;
  started = false;

  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private lowpass: BiquadFilterNode | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private inside = false;
  private fallbackT0 = performance.now();
  private audioT0 = 0;
  private nextStep = 0;
  private nextStepTime = 0;
  private padOsc: OscillatorNode[] = [];

  /** Startet den Audio-Kontext (muss nach einer Nutzeraktion passieren). */
  ensure(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
      return;
    }
    this.started = true;
    this.fallbackT0 = performance.now();
    try {
      const AC: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0.34;
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 650;
      lowpass.Q.value = 0.8;
      const bus = ctx.createGain();
      bus.gain.value = 0.9;

      bus.connect(lowpass);
      lowpass.connect(master);
      master.connect(ctx.destination);
      this.bus = bus;
      this.lowpass = lowpass;
      this.master = master;

      // Rausch-Buffer für Hats/Snare.
      const len = Math.floor(ctx.sampleRate * 0.3);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noise = buf;

      // Dauerhaftes Pad (Akkord) mit langsamem Filter-LFO.
      for (const note of PAD) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = midi(note);
        const g = ctx.createGain();
        g.gain.value = 0.022;
        osc.connect(g);
        g.connect(bus);
        osc.start();
        this.padOsc.push(osc);
      }

      this.audioT0 = ctx.currentTime + 0.08;
      this.nextStep = 0;
      this.nextStepTime = this.audioT0;
      void ctx.resume().catch(() => undefined);
    } catch {
      this.ctx = null;
    }
  }

  /** Lowpass: innen klar, draussen dumpf. */
  setInside(inside: boolean): void {
    this.inside = inside;
    const ctx = this.ctx;
    if (!ctx || !this.lowpass || !this.master) return;
    const t = ctx.currentTime;
    this.lowpass.frequency.setTargetAtTime(inside ? 16000 : 650, t, 0.25);
    this.master.gain.setTargetAtTime(inside ? 0.4 : 0.22, t, 0.25);
  }

  get isInside(): boolean {
    return this.inside;
  }

  private clock(): number {
    const ctx = this.ctx;
    if (ctx && ctx.state === 'running') return ctx.currentTime - this.audioT0;
    return (performance.now() - this.fallbackT0) / 1000;
  }

  /** Aktueller Beat (fortlaufende Zahl, 1 Beat = 1 Schlag). */
  get beat(): number {
    return Math.max(0, this.clock() * (BPM / 60));
  }

  get beatPhase(): number {
    const b = this.beat;
    return b - Math.floor(b);
  }

  get barBeat(): number {
    const b = this.beat;
    return b % 4;
  }

  /** Plant die nächsten Schritte. Jeden Frame aufrufen. */
  update(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.bus) return;
    const horizon = ctx.currentTime + 0.22;
    let guard = 0;
    while (this.nextStepTime < horizon && guard++ < 16) {
      this.scheduleStep(this.nextStep, this.nextStepTime);
      this.nextStep = (this.nextStep + 1) % 16;
      this.nextStepTime += STEP_DUR;
    }
  }

  private scheduleStep(step: number, when: number): void {
    const ctx = this.ctx;
    const bus = this.bus;
    if (!ctx || !bus) return;

    if (KICK[step]) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140, when);
      osc.frequency.exponentialRampToValueAtTime(45, when + 0.14);
      g.gain.setValueAtTime(0.55, when);
      g.gain.exponentialRampToValueAtTime(0.001, when + 0.18);
      osc.connect(g);
      g.connect(bus);
      osc.start(when);
      osc.stop(when + 0.2);
    }
    if (HAT[step] && this.noise) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 7000;
      const g = ctx.createGain();
      const accent = step % 4 === 2 ? 0.16 : 0.09;
      g.gain.setValueAtTime(accent, when);
      g.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
      src.connect(hp);
      hp.connect(g);
      g.connect(bus);
      src.start(when);
      src.stop(when + 0.07);
    }
    const bassNote = BASS[step];
    if (bassNote) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = midi(bassNote);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      g.gain.setValueAtTime(0.001, when);
      g.gain.linearRampToValueAtTime(0.22, when + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, when + STEP_DUR * 1.8);
      osc.connect(lp);
      lp.connect(g);
      g.connect(bus);
      osc.start(when);
      osc.stop(when + STEP_DUR * 2);
    }
    const arpNote = ARP[step];
    if (arpNote) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = midi(arpNote);
      g.gain.setValueAtTime(0.001, when);
      g.gain.linearRampToValueAtTime(0.075, when + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, when + 0.16);
      osc.connect(g);
      g.connect(bus);
      osc.start(when);
      osc.stop(when + 0.18);
    }
  }

  /** Kurzer Ton für Treffer/Fehler im Minispiel. */
  blip(freq: number, kind: 'good' | 'bad' = 'good'): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master) return;
    try {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = kind === 'good' ? 'triangle' : 'square';
      osc.frequency.value = freq;
      const t = ctx.currentTime;
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + (kind === 'good' ? 0.16 : 0.22));
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.25);
    } catch {
      // Ton optional
    }
  }

  dispose(): void {
    for (const o of this.padOsc) {
      try {
        o.stop();
      } catch {
        // schon gestoppt
      }
    }
    this.padOsc = [];
    try {
      void this.ctx?.close();
    } catch {
      // egal
    }
    this.ctx = null;
    this.started = false;
  }
}
