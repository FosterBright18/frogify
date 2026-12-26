import type { BeatmapNote, Difficulty, GeneratedBeatmap, LaneIndex, SongCharts } from '../types';

export interface BeatmapOptions {
  difficulty?: Difficulty;
  sensitivity?: number;
  minSpacingMs?: number;
  quantizeStrength?: number;
  allowChords?: boolean;
  detectHolds?: boolean;
}

const DIFFICULTY_PRESETS: Record<
  Difficulty,
  { sensitivity: number; minSpacingMs: number; quantizeStrength: number; allowChords: boolean; detectHolds: boolean; subdivision: number }
> = {
  easy: {
    sensitivity: 1.72,
    minSpacingMs: 360,
    quantizeStrength: 0.72,
    allowChords: false,
    detectHolds: true,
    subdivision: 2, // 8th notes
  },
  normal: {
    sensitivity: 1.28,
    minSpacingMs: 215,
    quantizeStrength: 0.65,
    allowChords: false,
    detectHolds: true,
    subdivision: 4, // 16th notes
  },
  hard: {
    sensitivity: 0.96,
    minSpacingMs: 145,
    quantizeStrength: 0.58,
    allowChords: true,
    detectHolds: true,
    subdivision: 4, // 16th notes
  },
};

/**
 * In-place iterative Radix-2 Cooley-Tukey FFT.
 */
export function fftRadix2(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < halfLen; k++) {
        const uRe = re[i + k];
        const uIm = im[i + k];
        const vRe = re[i + k + halfLen] * wRe - im[i + k + halfLen] * wIm;
        const vIm = re[i + k + halfLen] * wIm + im[i + k + halfLen] * wRe;

        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + halfLen] = uRe - vRe;
        im[i + k + halfLen] = uIm - vIm;

        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
}

export function estimateBpmFromOnsets(onsetTimes: number[]): number {
  if (onsetTimes.length < 4) return 120;

  const histogram = new Map<number, number>();
  const maxPairs = Math.min(onsetTimes.length, 400);

  for (let i = 0; i < maxPairs; i++) {
    for (let j = i + 1; j < Math.min(maxPairs, i + 5); j++) {
      const ioi = onsetTimes[j] - onsetTimes[i];
      if (ioi < 0.24 || ioi > 1.35) continue;
      let bpm = 60 / ioi;
      while (bpm < 80) bpm *= 2;
      while (bpm > 176) bpm /= 2;
      const bucket = Math.round(bpm);
      const weight = j === i + 1 ? 1.5 : 0.7;
      histogram.set(bucket, (histogram.get(bucket) ?? 0) + weight);
    }
  }

  let bestBpm = 120;
  let bestScore = -1;
  for (const [bpm, score] of histogram.entries()) {
    const smoothScore =
      score +
      (histogram.get(bpm - 1) ?? 0) * 0.45 +
      (histogram.get(bpm + 1) ?? 0) * 0.45;
    if (smoothScore > bestScore) {
      bestScore = smoothScore;
      bestBpm = bpm;
    }
  }
  return bestBpm;
}

export function quantizeTime(
  timeSec: number,
  bpm: number,
  phaseOffsetSec: number,
  subdivision = 4,
  strength = 0.65
): number {
  if (bpm <= 0 || strength <= 0) return timeSec;
  const gridSec = 60 / bpm / subdivision;
  const relative = timeSec - phaseOffsetSec;
  const nearest = Math.round(relative / gridSec) * gridSec + phaseOffsetSec;
  const dist = Math.abs(nearest - timeSec);
  // Only snap onsets that are reasonably close to a rhythmic grid line
  if (dist > gridSec * 0.42) return timeSec;
  return timeSec + (nearest - timeSec) * Math.min(1, Math.max(0, strength));
}

function estimatePhaseOffset(onsetTimes: number[], bpm: number): number {
  if (onsetTimes.length < 3 || bpm <= 0) return 0;
  const beatSec = 60 / bpm;
  const bins = 24;
  const hist = new Float32Array(bins);
  for (const t of onsetTimes) {
    const phase = ((t % beatSec) + beatSec) % beatSec;
    const idx = Math.floor((phase / beatSec) * bins) % bins;
    hist[idx] += 1;
  }
  let bestIdx = 0;
  for (let i = 1; i < bins; i++) {
    if (hist[i] > hist[bestIdx]) bestIdx = i;
  }
  return (bestIdx / bins) * beatSec;
}

interface SpectralAnalysis {
  sampleRate: number;
  hopSize: number;
  numFrames: number;
  fluxPerBand: [Float32Array, Float32Array, Float32Array, Float32Array];
  energyPerBand: [Float32Array, Float32Array, Float32Array, Float32Array];
  bpm: number;
  phaseOffsetSec: number;
}

/**
 * Computes log-compressed spectral flux and sustained band energies once per audio buffer.
 * Fixes the overlapping-band prevMag overwrite bug from the original repo by updating
 * prevMag strictly once per FFT frame.
 */
function computeSpectralAnalysis(mono: Float32Array, sampleRate: number): SpectralAnalysis {
  const frameSize = 1024;
  const hopSize = 512;
  const numFrames = Math.max(0, Math.floor((mono.length - frameSize) / hopSize));

  const empty = (): [Float32Array, Float32Array, Float32Array, Float32Array] => [
    new Float32Array(numFrames),
    new Float32Array(numFrames),
    new Float32Array(numFrames),
    new Float32Array(numFrames),
  ];

  const fluxPerBand = empty();
  const energyPerBand = empty();

  if (numFrames <= 4) {
    return { sampleRate, hopSize, numFrames, fluxPerBand, energyPerBand, bpm: 120, phaseOffsetSec: 0 };
  }

  const hann = new Float32Array(frameSize);
  for (let i = 0; i < frameSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (frameSize - 1)));
  }

  const binHz = sampleRate / frameSize;
  const b0 = Math.max(1, Math.floor(30 / binHz));
  const b1 = Math.max(b0 + 1, Math.floor(165 / binHz));
  const b2 = Math.max(b1 + 1, Math.floor(680 / binHz));
  const b3 = Math.max(b2 + 1, Math.floor(2650 / binHz));
  const b4 = Math.min(frameSize / 2 - 1, Math.max(b3 + 1, Math.floor(11500 / binHz)));

  // Non-overlapping half-open ranges [minBin, maxBin)
  const bands: Array<[number, number]> = [
    [b0, b1],
    [b1, b2],
    [b2, b3],
    [b3, b4],
  ];

  const prevMag = new Float32Array(frameSize / 2);
  const re = new Float32Array(frameSize);
  const im = new Float32Array(frameSize);

  for (let f = 0; f < numFrames; f++) {
    const offset = f * hopSize;
    for (let i = 0; i < frameSize; i++) {
      re[i] = mono[offset + i] * hann[i];
      im[i] = 0;
    }

    fftRadix2(re, im);

    for (let b = 0; b < 4; b++) {
      const [lo, hi] = bands[b];
      let bandFlux = 0;
      let bandEnergy = 0;
      const count = Math.max(1, hi - lo);
      for (let k = lo; k < hi; k++) {
        const rawMag = Math.hypot(re[k], im[k]);
        const logMag = Math.log1p(rawMag * 2.5);
        const diff = logMag - prevMag[k];
        if (diff > 0) bandFlux += diff;
        bandEnergy += logMag;
        prevMag[k] = logMag;
      }
      fluxPerBand[b][f] = bandFlux;
      energyPerBand[b][f] = bandEnergy / count;
    }
  }

  // Rough low+snare onset list for BPM & phase estimation
  const bpmCandidates: number[] = [];
  const fps = sampleRate / hopSize;
  const win = Math.max(4, Math.floor(0.45 * fps));
  for (let f = 2; f < numFrames - 2; f++) {
    const val = fluxPerBand[0][f] * 1.15 + fluxPerBand[1][f] * 0.7;
    const prev = fluxPerBand[0][f - 1] * 1.15 + fluxPerBand[1][f - 1] * 0.7;
    const next = fluxPerBand[0][f + 1] * 1.15 + fluxPerBand[1][f + 1] * 0.7;
    if (val <= prev || val < next) continue;

    const s = Math.max(0, f - win);
    const e = Math.min(numFrames - 1, f + win);
    let sum = 0;
    for (let w = s; w <= e; w++) sum += fluxPerBand[0][w] * 1.15 + fluxPerBand[1][w] * 0.7;
    const mean = sum / (e - s + 1);
    if (val > mean * 1.75 && val > 1.0) {
      const t = (f * hopSize) / sampleRate;
      if (bpmCandidates.length === 0 || t - bpmCandidates[bpmCandidates.length - 1] > 0.2) {
        bpmCandidates.push(t);
      }
    }
  }

  const bpm = estimateBpmFromOnsets(bpmCandidates);
  const phaseOffsetSec = estimatePhaseOffset(bpmCandidates, bpm);

  return { sampleRate, hopSize, numFrames, fluxPerBand, energyPerBand, bpm, phaseOffsetSec };
}

function buildDifficultyFromAnalysis(
  analysis: SpectralAnalysis,
  difficulty: Difficulty,
  options: BeatmapOptions = {}
): GeneratedBeatmap {
  const preset = DIFFICULTY_PRESETS[difficulty];
  const sensitivity = options.sensitivity ?? preset.sensitivity;
  const minSpacingSec = (options.minSpacingMs ?? preset.minSpacingMs) / 1000;
  const quantizeStrength = options.quantizeStrength ?? preset.quantizeStrength;
  const allowChords = options.allowChords ?? preset.allowChords;
  const detectHolds = options.detectHolds ?? preset.detectHolds;
  const subdivision = preset.subdivision;

  const { sampleRate, hopSize, numFrames, fluxPerBand, energyPerBand, bpm, phaseOffsetSec } = analysis;
  if (numFrames <= 4) {
    return { schemaVersion: '2.0', bpm, difficulty, noteCount: 0, notes: [] };
  }

  const windowFrames = Math.max(6, Math.floor(0.45 * (sampleRate / hopSize)));
  const candidates: Array<{ time: number; lane: LaneIndex; strength: number; frame: number }> = [];
  const lastByBand = [-99, -99, -99, -99];

  for (let b = 0; b < 4; b++) {
    const flux = fluxPerBand[b];
    for (let f = 2; f < numFrames - 2; f++) {
      const val = flux[f];
      if (val <= flux[f - 1] || val < flux[f + 1]) continue;

      const startW = Math.max(0, f - windowFrames);
      const endW = Math.min(numFrames - 1, f + windowFrames);
      const count = endW - startW + 1;

      let sum = 0;
      for (let w = startW; w <= endW; w++) sum += flux[w];
      const mean = sum / count;

      let varSum = 0;
      for (let w = startW; w <= endW; w++) {
        const d = flux[w] - mean;
        varSum += d * d;
      }
      const stdDev = Math.sqrt(varSum / count);
      const threshold = mean + sensitivity * stdDev;

      if (val > threshold && val > 0.65) {
        const rawTime = (f * hopSize) / sampleRate;
        if (rawTime < 0.45) continue;

        if (rawTime - lastByBand[b] >= minSpacingSec * 0.9) {
          const zScore = stdDev > 0.0001 ? (val - mean) / stdDev : 1;
          candidates.push({
            time: rawTime,
            lane: b as LaneIndex,
            strength: zScore,
            frame: f,
          });
          lastByBand[b] = rawTime;
        }
      }
    }
  }

  candidates.sort((a, b) => a.time - b.time || b.strength - a.strength);

  // Cluster simultaneous onsets across bands, keeping top 1 (or top 2 for Hard chords)
  const emitted: BeatmapNote[] = [];
  const lastEmittedInLane = [-99, -99, -99, -99];
  const clusterWindow = Math.max(0.065, minSpacingSec * 0.45);
  let cluster: typeof candidates = [];

  const flush = () => {
    if (cluster.length === 0) return;
    cluster.sort((a, b) => b.strength - a.strength);
    const maxNotes = allowChords && cluster.length >= 2 && cluster[1].strength > sensitivity * 1.15 ? 2 : 1;
    const usedLanes = new Set<number>();

    for (let i = 0; i < cluster.length && usedLanes.size < maxNotes; i++) {
      const c = cluster[i];
      if (usedLanes.has(c.lane)) continue;
      const qTime = quantizeTime(c.time, bpm, phaseOffsetSec, subdivision, quantizeStrength);
      if (qTime - lastEmittedInLane[c.lane] < minSpacingSec) continue;

      let duration = 0;
      if (detectHolds && (c.lane === 2 || c.lane === 1)) {
        const eArr = energyPerBand[c.lane];
        const peakE = eArr[c.frame];
        if (peakE > 0.55) {
          let endFrame = c.frame;
          const minHoldFrames = Math.ceil((0.36 * sampleRate) / hopSize);
          const maxHoldFrames = Math.ceil((1.35 * sampleRate) / hopSize);
          while (
            endFrame < numFrames - 1 &&
            endFrame - c.frame < maxHoldFrames &&
            eArr[endFrame] > peakE * 0.52
          ) {
            endFrame++;
          }
          if (endFrame - c.frame >= minHoldFrames) {
            duration = ((endFrame - c.frame) * hopSize) / sampleRate;
          }
        }
      }

      const note: BeatmapNote = {
        time: Number(qTime.toFixed(4)),
        lane: c.lane,
        strength: Number(c.strength.toFixed(2)),
      };
      if (duration >= 0.36) {
        note.duration = Number(duration.toFixed(4));
      }
      emitted.push(note);
      usedLanes.add(c.lane);
      lastEmittedInLane[c.lane] = qTime + duration;
    }

    cluster = [];
  };

  for (const c of candidates) {
    if (cluster.length === 0 || c.time - cluster[0].time <= clusterWindow) {
      cluster.push(c);
    } else {
      flush();
      cluster.push(c);
    }
  }
  flush();

  emitted.sort((a, b) => a.time - b.time || a.lane - b.lane);

  // Prevent any hold note from overlapping a future note on the same lane
  for (let i = 0; i < emitted.length; i++) {
    const note = emitted[i];
    if (!note.duration || note.duration <= 0) continue;
    for (let j = i + 1; j < emitted.length; j++) {
      if (emitted[j].lane === note.lane) {
        const available = emitted[j].time - note.time - 0.14;
        if (available < 0.32) {
          delete note.duration;
        } else {
          note.duration = Number(Math.min(note.duration, available).toFixed(4));
        }
        break;
      }
    }
  }

  return {
    schemaVersion: '2.0',
    bpm,
    difficulty,
    noteCount: emitted.length,
    notes: emitted,
  };
}

/**
 * Pure PCM beatmap generator (usable in Node/Vitest and Web Workers).
 */
export function analyzeSamples(
  mono: Float32Array,
  sampleRate: number,
  difficulty: Difficulty = 'normal',
  options: BeatmapOptions = {}
): GeneratedBeatmap {
  const analysis = computeSpectralAnalysis(mono, sampleRate);
  return buildDifficultyFromAnalysis(analysis, difficulty, options);
}

/**
 * Generates Easy, Normal, and Hard charts in a single FFT pass over an AudioBuffer.
 */
export function generateAllDifficulties(audioBuffer: AudioBuffer): SongCharts {
  const rawL = audioBuffer.getChannelData(0);
  const rawR = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : rawL;
  const mono = new Float32Array(rawL.length);
  for (let i = 0; i < rawL.length; i++) {
    mono[i] = (rawL[i] + rawR[i]) * 0.5;
  }

  const analysis = computeSpectralAnalysis(mono, audioBuffer.sampleRate);
  return {
    easy: buildDifficultyFromAnalysis(analysis, 'easy'),
    normal: buildDifficultyFromAnalysis(analysis, 'normal'),
    hard: buildDifficultyFromAnalysis(analysis, 'hard'),
  };
}
