// ---------------------------------------------------------------------------
// WALLY Procedural Web Audio Engine
// Physics-aware planetary acoustics:
//  - Vacuum / Space (CRUISE, ORBIT, Luna, Mercurio): Electromagnetic / plasma
//    sonification + chassis structural vibration (conduction through frame).
//  - Atmosphere (Tierra, Marte, Venus, Titán, Europa plumes): Rain patter &
//    hull droplets, sweeping wind & sandstorms, thermal heat shimmer/cooling,
//    Geiger-Müller radiation clicks, and muffled interior hangar acoustics.
//  - Operational SFX: Track motor, arm/head servos, hydraulic ramp/airlock,
//    LIBS scan & discovery chimes, binocular shutter, and danger alerts.
// ---------------------------------------------------------------------------

import type { DangerLevel, MissionPhase, WeatherCondition } from '../engine/wallyEngine';

export type AudioListeningMode = 'SCIENTIFIC_SONIFICATION' | 'HUMAN_EAR';

export interface AudioTelemetryInput {
  planetName: string;
  phase: MissionPhase;
  weather: WeatherCondition;
  weatherIntensity: number;
  windSpeedMs: number;
  ambientTempC: number;
  internalTempC: number;
  isSheltered: boolean;
  airlockSealed: boolean;
  inLavaTube?: boolean;
  dangerLevel: DangerLevel;
  driveSpeedNorm: number; // 0..1
  wheelSlipPct: number;
}

export type AcousticMedium = 'VACUUM_EM' | 'THIN_ATMO' | 'DENSE_ATMO' | 'HANGAR_PRESSURIZED';

export function describeAcousticMedium(
  input: AudioTelemetryInput,
  mode: AudioListeningMode = 'SCIENTIFIC_SONIFICATION'
): {
  medium: AcousticMedium;
  label: string;
} {
  if (input.isSheltered) {
    return {
      medium: 'HANGAR_PRESSURIZED',
      label: input.airlockSealed ? 'Hangar Sellado (Aislado)' : 'Bahía Presurizada',
    };
  }
  const isVacuumBody =
    input.phase === 'CRUISE' ||
    input.phase === 'ORBIT' ||
    input.planetName === 'luna' ||
    input.planetName === 'mercurio' ||
    input.planetName === 'europa';

  if (mode === 'HUMAN_EAR' && isVacuumBody) {
    return {
      medium: 'VACUUM_EM',
      label: 'Oído Humano · Silencio en Vacío (Solo Chasis)',
    };
  }
  if (input.inLavaTube) {
    return {
      medium: isVacuumBody ? 'VACUUM_EM' : 'THIN_ATMO',
      label: 'Tubo de Lava · Aislado de Tormenta y Radiación',
    };
  }
  if (input.phase === 'CRUISE' || input.phase === 'ORBIT') {
    return {
      medium: 'VACUUM_EM',
      label: 'Espacio · Sonificación EM + Chasis',
    };
  }
  if (input.planetName === 'luna' || input.planetName === 'mercurio' || input.planetName === 'europa') {
    if (input.weather === 'CLEAR') {
      return {
        medium: 'VACUUM_EM',
        label: 'Vacío · Conducción Estructural + EM',
      };
    }
    return {
      medium: 'THIN_ATMO',
      label: 'Exosfera · Plasma + Chasis',
    };
  }
  if (input.planetName === 'marte') {
    return {
      medium: 'THIN_ATMO',
      label: mode === 'HUMAN_EAR' ? 'Oído Humano · Atmósfera CO₂ Tenue (Marte)' : 'Atmósfera Tenue CO₂ (Marte)',
    };
  }
  return {
    medium: 'DENSE_ATMO',
    label: `Atmósfera Densa (${input.planetName.toUpperCase()})`,
  };
}

class WallyAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBuffer: Uint8Array<ArrayBuffer> | null = null;
  private enabled = false;
  private volume = 0.55;
  private listeningMode: AudioListeningMode = 'SCIENTIFIC_SONIFICATION';

  // Continuous ambience nodes
  private rainGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;

  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windLfo: OscillatorNode | null = null;
  private windLfoGain: GainNode | null = null;

  private sandGain: GainNode | null = null;
  private sandFilter: BiquadFilterNode | null = null;

  private heatGain: GainNode | null = null;
  private heatFilter: BiquadFilterNode | null = null;
  private heatFanOsc: OscillatorNode | null = null;
  private heatFanGain: GainNode | null = null;

  private spaceGain: GainNode | null = null;
  private spaceOsc1: OscillatorNode | null = null;
  private spaceOsc2: OscillatorNode | null = null;
  private spaceFilter: BiquadFilterNode | null = null;

  private hangarGain: GainNode | null = null;

  private motorGain: GainNode | null = null;
  private motorOsc: OscillatorNode | null = null;
  private motorSubOsc: OscillatorNode | null = null;
  private motorFilter: BiquadFilterNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;

  // Event timers / throttling
  private lastServoSoundMs = 0;
  private lastAlertSoundMs = 0;
  private lastDropletMs = 0;
  private lastGeigerMs = 0;
  private lastHeatTickMs = 0;
  private prevDangerLevel: DangerLevel = 'SEGURO';

  private lastState: AudioTelemetryInput | null = null;

  isEnabled(): boolean {
    return this.enabled;
  }

  getVolume(): number {
    return this.volume;
  }

  getListeningMode(): AudioListeningMode {
    return this.listeningMode;
  }

  setListeningMode(mode: AudioListeningMode): void {
    this.listeningMode = mode;
    if (this.lastState) {
      this.updateFromState(this.lastState);
    }
  }

  getSpectrumData(bins = 24): number[] {
    const out = new Array<number>(bins).fill(0);
    if (!this.enabled || !this.analyser || !this.freqBuffer) {
      return out;
    }
    this.analyser.getByteFrequencyData(this.freqBuffer);
    const len = this.freqBuffer.length;
    if (len === 0) return out;
    const usable = Math.max(bins, Math.floor(len * 0.72));
    const step = usable / bins;
    for (let i = 0; i < bins; i++) {
      const start = Math.floor(i * step);
      const end = Math.max(start + 1, Math.floor((i + 1) * step));
      let sum = 0;
      for (let j = start; j < end && j < len; j++) {
        sum += this.freqBuffer[j];
      }
      out[i] = Math.min(1, sum / ((end - start) * 255));
    }
    return out;
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.ctx && this.masterGain && this.enabled) {
      this.masterGain.gain.setTargetAtTime(this.volume * 0.8, this.ctx.currentTime, 0.08);
    }
  }

  async toggle(): Promise<boolean> {
    if (this.enabled) {
      this.disable();
      return false;
    }
    return this.enable();
  }

  async enable(): Promise<boolean> {
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return false;
        this.ctx = new AudioCtx();
        this.buildGraph(this.ctx);
      }
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      this.enabled = true;
      if (this.masterGain) {
        this.masterGain.gain.setTargetAtTime(this.volume * 0.8, this.ctx.currentTime, 0.12);
      }
      if (this.lastState) {
        this.updateFromState(this.lastState);
      }
      // Subtle activation chime so user confirms audio is live
      this.playTelemetryBlip(580, 0.08, 0.08);
      return true;
    } catch {
      return false;
    }
  }

  disable(): void {
    this.enabled = false;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    }
  }

  private createPinkNoiseBuffer(ctx: AudioContext, seconds = 3): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.085;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  private makeLoopNoise(ctx: AudioContext): AudioBufferSourceNode {
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer!;
    src.loop = true;
    src.start();
    return src;
  }

  private buildGraph(ctx: AudioContext): void {
    this.noiseBuffer = this.createPinkNoiseBuffer(ctx, 3.5);

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 128;
    this.analyser.smoothingTimeConstant = 0.78;
    this.freqBuffer = new Uint8Array(this.analyser.frequencyBinCount);

    // Soft limiter / compressor so overlapping effects never clip
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.connect(this.masterGain);
    this.masterGain.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    // 1. Rain layer (filtered pink noise)
    const rainSrc = this.makeLoopNoise(ctx);
    this.rainFilter = ctx.createBiquadFilter();
    this.rainFilter.type = 'bandpass';
    this.rainFilter.frequency.value = 1600;
    this.rainFilter.Q.value = 0.55;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    rainSrc.connect(this.rainFilter);
    this.rainFilter.connect(this.rainGain);
    this.rainGain.connect(compressor);

    // 2. Wind layer (sweeping resonant bandpass noise)
    const windSrc = this.makeLoopNoise(ctx);
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 340;
    this.windFilter.Q.value = 2.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;

    this.windLfo = ctx.createOscillator();
    this.windLfo.type = 'sine';
    this.windLfo.frequency.value = 0.18;
    this.windLfoGain = ctx.createGain();
    this.windLfoGain.gain.value = 140;
    this.windLfo.connect(this.windLfoGain);
    this.windLfoGain.connect(this.windFilter.frequency);
    this.windLfo.start();

    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(compressor);

    // 3. Sandstorm grit layer (high-frequency abrasive hiss)
    const sandSrc = this.makeLoopNoise(ctx);
    this.sandFilter = ctx.createBiquadFilter();
    this.sandFilter.type = 'highpass';
    this.sandFilter.frequency.value = 2400;
    this.sandGain = ctx.createGain();
    this.sandGain.gain.value = 0;
    sandSrc.connect(this.sandFilter);
    this.sandFilter.connect(this.sandGain);
    this.sandGain.connect(compressor);

    // 4. Heat / Thermal convection + cooling fan
    const heatSrc = this.makeLoopNoise(ctx);
    this.heatFilter = ctx.createBiquadFilter();
    this.heatFilter.type = 'bandpass';
    this.heatFilter.frequency.value = 780;
    this.heatFilter.Q.value = 1.8;
    this.heatGain = ctx.createGain();
    this.heatGain.gain.value = 0;
    heatSrc.connect(this.heatFilter);
    this.heatFilter.connect(this.heatGain);
    this.heatGain.connect(compressor);

    this.heatFanOsc = ctx.createOscillator();
    this.heatFanOsc.type = 'triangle';
    this.heatFanOsc.frequency.value = 145;
    this.heatFanGain = ctx.createGain();
    this.heatFanGain.gain.value = 0;
    this.heatFanOsc.connect(this.heatFanGain);
    this.heatFanGain.connect(compressor);
    this.heatFanOsc.start();

    // 5. Space EM / Plasma sonification drone
    this.spaceOsc1 = ctx.createOscillator();
    this.spaceOsc1.type = 'sine';
    this.spaceOsc1.frequency.value = 54;
    this.spaceOsc2 = ctx.createOscillator();
    this.spaceOsc2.type = 'triangle';
    this.spaceOsc2.frequency.value = 81.2; // fifth harmonic beat
    this.spaceFilter = ctx.createBiquadFilter();
    this.spaceFilter.type = 'lowpass';
    this.spaceFilter.frequency.value = 240;
    this.spaceGain = ctx.createGain();
    this.spaceGain.gain.value = 0;

    this.spaceOsc1.connect(this.spaceFilter);
    this.spaceOsc2.connect(this.spaceFilter);
    this.spaceFilter.connect(this.spaceGain);
    this.spaceGain.connect(compressor);
    this.spaceOsc1.start();
    this.spaceOsc2.start();

    // 6. Pressurized Hangar Life-Support Hum
    const hangarOsc = ctx.createOscillator();
    hangarOsc.type = 'sine';
    hangarOsc.frequency.value = 68;
    this.hangarGain = ctx.createGain();
    this.hangarGain.gain.value = 0;
    hangarOsc.connect(this.hangarGain);
    this.hangarGain.connect(compressor);
    hangarOsc.start();

    // 7. Rover track drive motor (conduction through chassis -> audible even in vacuum!)
    this.motorOsc = ctx.createOscillator();
    this.motorOsc.type = 'sawtooth';
    this.motorOsc.frequency.value = 72;
    this.motorSubOsc = ctx.createOscillator();
    this.motorSubOsc.type = 'triangle';
    this.motorSubOsc.frequency.value = 36;
    this.motorFilter = ctx.createBiquadFilter();
    this.motorFilter.type = 'lowpass';
    this.motorFilter.frequency.value = 220;
    this.motorGain = ctx.createGain();
    this.motorGain.gain.value = 0;

    this.motorOsc.connect(this.motorFilter);
    this.motorSubOsc.connect(this.motorFilter);
    this.motorFilter.connect(this.motorGain);
    this.motorGain.connect(compressor);
    this.motorOsc.start();
    this.motorSubOsc.start();
  }

  updateFromState(input: AudioTelemetryInput): void {
    this.lastState = input;
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const nowMs = performance.now();
    const { medium } = describeAcousticMedium(input, this.listeningMode);
    const sheltered = input.isSheltered;
    const inTube = Boolean(input.inLavaTube);
    const isVacuumBody =
      input.phase === 'CRUISE' ||
      input.phase === 'ORBIT' ||
      input.planetName === 'luna' ||
      input.planetName === 'mercurio' ||
      input.planetName === 'europa';
    const airSilenced = this.listeningMode === 'HUMAN_EAR' && !sheltered && isVacuumBody;
    const hullAtten = inTube ? 0.03 : input.airlockSealed ? 0.14 : sheltered ? 0.28 : 1.0;

    // 1. Rain soundscape (water, methane on Titan, acid mist on Venus)
    if (this.rainGain && this.rainFilter) {
      if (!airSilenced && !inTube && input.weather === 'RAIN') {
        const baseFreq = sheltered ? 380 : input.planetName === 'titan' ? 1150 : 1950;
        const level = (0.14 + input.weatherIntensity * 0.26) * hullAtten;
        this.rainFilter.frequency.setTargetAtTime(baseFreq, now, 0.15);
        this.rainGain.gain.setTargetAtTime(level, now, 0.15);

        // Individual metallic raindrop pings on chassis/solar panels
        const dropInterval = sheltered ? 260 : Math.max(45, 220 - input.weatherIntensity * 165);
        if (nowMs - this.lastDropletMs > dropInterval) {
          this.lastDropletMs = nowMs;
          this.triggerRaindrop(sheltered ? 0.015 : 0.045 * input.weatherIntensity, sheltered);
        }
      } else {
        this.rainGain.gain.setTargetAtTime(0, now, 0.2);
      }
    }

    // 2. Wind & Sandstorm soundscape
    const hasAirForWind = medium !== 'VACUUM_EM' || input.weather === 'WIND' || input.weather === 'SANDSTORM';
    if (this.windGain && this.windFilter && this.windLfo && this.windLfoGain) {
      if (
        !airSilenced &&
        hasAirForWind &&
        (input.weather === 'WIND' || input.weather === 'SANDSTORM' || input.weather === 'RAIN')
      ) {
        const speedNorm = Math.min(1, input.windSpeedMs / 44);
        const densityScale = input.planetName === 'marte' ? 0.72 : input.planetName === 'venus' || input.planetName === 'titan' ? 1.15 : 1.0;
        const targetFreq = inTube ? 130 : sheltered ? 190 : (210 + speedNorm * 480) * densityScale;
        const level =
          (input.weather === 'WIND'
            ? 0.15 + speedNorm * 0.25
            : input.weather === 'SANDSTORM'
            ? 0.12 + speedNorm * 0.22
            : 0.05 + speedNorm * 0.10) * hullAtten;
        this.windFilter.frequency.setTargetAtTime(targetFreq, now, 0.2);
        this.windGain.gain.setTargetAtTime(level, now, 0.2);
        this.windLfo.frequency.setTargetAtTime(0.14 + speedNorm * 0.28, now, 0.3);
        this.windLfoGain.gain.setTargetAtTime(sheltered || inTube ? 28 : 90 + speedNorm * 180, now, 0.2);
      } else {
        this.windGain.gain.setTargetAtTime(0, now, 0.25);
      }
    }

    if (this.sandGain && this.sandFilter) {
      if (!airSilenced && !inTube && input.weather === 'SANDSTORM') {
        this.sandFilter.frequency.setTargetAtTime(sheltered ? 700 : 2300, now, 0.15);
        this.sandGain.gain.setTargetAtTime((0.06 + input.weatherIntensity * 0.16) * hullAtten, now, 0.15);
      } else {
        this.sandGain.gain.setTargetAtTime(0, now, 0.2);
      }
    }

    // 3. Heat & Thermal Stress (Venus 464°C, Mercury 167°C, high core temp, or radiation)
    const heatFactor = Math.max(
      0,
      Math.min(1, (Math.max(input.ambientTempC, input.internalTempC * 1.4) - 42) / 140)
    );
    if (this.heatGain && this.heatFilter && this.heatFanGain && this.heatFanOsc) {
      if (heatFactor > 0.04) {
        const thermalLevel = airSilenced || inTube ? 0 : heatFactor * (sheltered ? 0.04 : 0.18);
        this.heatFilter.frequency.setTargetAtTime(650 + heatFactor * 1100, now, 0.25);
        this.heatGain.gain.setTargetAtTime(thermalLevel, now, 0.25);
        // Active thermal radiator / cooling fan conducts through chassis even in vacuum!
        this.heatFanOsc.frequency.setTargetAtTime(115 + heatFactor * 135, now, 0.2);
        this.heatFanGain.gain.setTargetAtTime(0.015 + heatFactor * 0.045, now, 0.2);

        if (!sheltered && !airSilenced && !inTube && heatFactor > 0.35 && nowMs - this.lastHeatTickMs > 900 - heatFactor * 550) {
          this.lastHeatTickMs = nowMs;
          this.triggerHeatExpandTick(heatFactor * 0.04);
        }
      } else {
        this.heatGain.gain.setTargetAtTime(0, now, 0.25);
        this.heatFanGain.gain.setTargetAtTime(0, now, 0.25);
      }
    }

    // 4. Radiation Geiger-Müller counter clicks (blocked inside lava tubes; silenced in Human Ear airless exterior)
    if (!inTube && !airSilenced && (input.weather === 'RADIATION' || (input.planetName === 'europa' && !sheltered))) {
      const radStrength =
        input.weather === 'RADIATION' ? input.weatherIntensity : 0.32;
      const effRad = radStrength * (input.airlockSealed ? 0.08 : sheltered ? 0.22 : 1.0);
      const geigerInterval = Math.max(38, 420 - effRad * 360);
      if (effRad > 0.05 && nowMs - this.lastGeigerMs > geigerInterval * (0.45 + Math.random())) {
        this.lastGeigerMs = nowMs;
        this.triggerGeigerClick(0.03 + effRad * 0.06);
      }
    }

    // 5. Space Vacuum Electromagnetic Sonification & Pressurized Hangar Hum
    if (this.spaceGain && this.spaceFilter && this.spaceOsc1 && this.spaceOsc2) {
      if (medium === 'VACUUM_EM' && this.listeningMode === 'SCIENTIFIC_SONIFICATION') {
        const isCruise = input.phase === 'CRUISE' || input.phase === 'ORBIT';
        this.spaceOsc1.frequency.setTargetAtTime(isCruise ? 58 : 48, now, 0.4);
        this.spaceOsc2.frequency.setTargetAtTime(isCruise ? 87.3 : 72.15, now, 0.4);
        this.spaceFilter.frequency.setTargetAtTime(isCruise ? 280 : 190, now, 0.4);
        this.spaceGain.gain.setTargetAtTime(isCruise ? 0.08 : 0.055, now, 0.4);
      } else {
        this.spaceGain.gain.setTargetAtTime(0, now, 0.35);
      }
    }

    if (this.hangarGain) {
      this.hangarGain.gain.setTargetAtTime(sheltered ? 0.055 : 0, now, 0.25);
    }

    // 6. Rover track motor hum (chassis conduction works in both vacuum and atmosphere!)
    if (this.motorGain && this.motorOsc && this.motorSubOsc && this.motorFilter) {
      const spd = Math.max(0, Math.min(1, input.driveSpeedNorm));
      if (spd > 0.02) {
        const slipMod = 1 + (input.wheelSlipPct / 100) * 0.35;
        const baseFreq = (58 + spd * 64) * slipMod;
        this.motorOsc.frequency.setTargetAtTime(baseFreq, now, 0.06);
        this.motorSubOsc.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.06);
        const motorCut = airSilenced ? 125 : medium === 'VACUUM_EM' ? 160 : inTube ? 200 : 280 + spd * 180;
        this.motorFilter.frequency.setTargetAtTime(motorCut, now, 0.08);
        this.motorGain.gain.setTargetAtTime(0.05 + spd * 0.065, now, 0.06);
      } else {
        this.motorGain.gain.setTargetAtTime(0, now, 0.08);
      }
    }

    // 7. Danger escalation alert
    if (
      (input.dangerLevel === 'CRÍTICO' || input.dangerLevel === 'PELIGROSO') &&
      this.prevDangerLevel !== input.dangerLevel &&
      nowMs - this.lastAlertSoundMs > 4500
    ) {
      this.lastAlertSoundMs = nowMs;
      this.playDangerAlert(input.dangerLevel === 'CRÍTICO');
    }
    this.prevDangerLevel = input.dangerLevel;
  }

  private triggerRaindrop(gainAmt: number, muffled: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    const baseHz = muffled ? 420 + Math.random() * 280 : 1100 + Math.random() * 1900;
    osc.frequency.setValueAtTime(baseHz, t);
    osc.frequency.exponentialRampToValueAtTime(baseHz * 0.58, t + 0.045);

    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gainAmt, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  private triggerGeigerClick(gainAmt: number): void {
    if (!this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1600 + Math.random() * 900, t);
    g.gain.setValueAtTime(gainAmt, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.012);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.014);
  }

  private triggerHeatExpandTick(gainAmt: number): void {
    if (!this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(2200 + Math.random() * 1400, t);
    osc.frequency.exponentialRampToValueAtTime(900, t + 0.03);
    g.gain.setValueAtTime(gainAmt, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.032);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.035);
  }

  playTelemetryBlip(freq = 640, duration = 0.08, gainAmt = 0.09): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(gainAmt, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + duration + 0.01);
  }

  playServoTick(): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastServoSoundMs < 75) return;
    this.lastServoSoundMs = nowMs;

    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.linearRampToValueAtTime(430, t + 0.045);
    g.gain.setValueAtTime(0.04, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.055);
  }

  playPhotoShutter(): void {
    if (!this.enabled || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 1800;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.24, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(t);
    src.stop(t + 0.08);
  }

  playGrabSample(mineralRich: boolean): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const notes = mineralRich ? [440, 660, 880] : [360, 480];
    notes.forEach((hz, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const st = t + idx * 0.075;
      osc.frequency.setValueAtTime(hz, st);
      g.gain.setValueAtTime(0.09, st);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.16);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(st);
      osc.stop(st + 0.17);
    });
  }

  playDiscoveryChime(rare = false): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const notes = rare ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
    notes.forEach((hz, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const st = t + idx * 0.09;
      osc.frequency.setValueAtTime(hz, st);
      g.gain.setValueAtTime(0.085, st);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.28);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(st);
      osc.stop(st + 0.3);
    });
  }

  playBeaconDrop(): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    // Magnetic thud
    const thud = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(140, t);
    thud.frequency.exponentialRampToValueAtTime(48, t + 0.16);
    tg.gain.setValueAtTime(0.14, t);
    tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    thud.connect(tg);
    tg.connect(this.masterGain);
    thud.start(t);
    thud.stop(t + 0.2);

    // Dual RF ping
    [740, 980].forEach((hz, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const st = t + 0.08 + i * 0.09;
      osc.frequency.setValueAtTime(hz, st);
      g.gain.setValueAtTime(0.075, st);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.14);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(st);
      osc.stop(st + 0.15);
    });
  }

  playLaunchSequence(): void {
    if (!this.enabled || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;
    // Thrust noise roar
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(180, t);
    filter.frequency.exponentialRampToValueAtTime(1100, t + 1.4);
    filter.frequency.exponentialRampToValueAtTime(340, t + 2.8);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, t);
    g.gain.linearRampToValueAtTime(0.32, t + 0.45);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.9);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(t);
    src.stop(t + 2.95);

    // Sub-bass rocket rumble
    const sub = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    sub.type = 'sawtooth';
    sub.frequency.setValueAtTime(42, t);
    sub.frequency.linearRampToValueAtTime(76, t + 1.8);
    sg.gain.setValueAtTime(0.02, t);
    sg.gain.linearRampToValueAtTime(0.14, t + 0.35);
    sg.gain.exponentialRampToValueAtTime(0.0001, t + 2.5);
    sub.connect(sg);
    sg.connect(this.masterGain);
    sub.start(t);
    sub.stop(t + 2.55);

    // Orbital insertion confirmation chime
    [523.25, 659.25, 783.99, 1046.5].forEach((hz, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const cg = this.ctx.createGain();
      osc.type = 'triangle';
      const st = t + 1.6 + i * 0.11;
      osc.frequency.setValueAtTime(hz, st);
      cg.gain.setValueAtTime(0.08, st);
      cg.gain.exponentialRampToValueAtTime(0.0001, st + 0.32);
      osc.connect(cg);
      cg.connect(this.masterGain);
      osc.start(st);
      osc.stop(st + 0.35);
    });
  }

  playRampAirlock(open: boolean): void {
    if (!this.enabled || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const t = this.ctx.currentTime;
    // Hydraulic hiss
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(open ? 900 : 1400, t);
    filter.frequency.linearRampToValueAtTime(open ? 420 : 600, t + 0.35);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.18, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(t);
    src.stop(t + 0.4);

    // Metallic latch clunk
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(open ? 130 : 95, t + 0.12);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.28);
    og.gain.setValueAtTime(0.14, t + 0.12);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(t + 0.12);
    osc.stop(t + 0.32);
  }

  playDangerAlert(critical: boolean): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const count = critical ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      const st = t + i * 0.16;
      osc.frequency.setValueAtTime(critical ? 780 : 540, st);
      g.gain.setValueAtTime(0.045, st);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.11);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(st);
      osc.stop(st + 0.12);
    }
  }

  playRepairComplete(): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    [392, 523.25, 783.99].forEach((hz, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const st = t + i * 0.08;
      osc.frequency.setValueAtTime(hz, st);
      g.gain.setValueAtTime(0.08, st);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.22);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(st);
      osc.stop(st + 0.24);
    });
  }
}

export const wallyAudio = new WallyAudioEngine();
