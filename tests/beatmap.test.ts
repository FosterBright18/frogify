import { describe, expect, it } from 'vitest';
import {
  analyzeSamples,
  estimateBpmFromOnsets,
  fftRadix2,
  quantizeTime,
} from '../src/audio/beatmapGenerator';

describe('BeatmapGenerator', () => {
  it('computes accurate Radix-2 FFT magnitude peak for a pure sine wave', () => {
    const n = 256;
    const sampleRate = 4096;
    const targetBin = 16; // 256 Hz
    const re = new Float32Array(n);
    const im = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      re[i] = Math.sin((2 * Math.PI * targetBin * i) / n);
    }
    fftRadix2(re, im);

    let peakBin = 0;
    let peakMag = 0;
    for (let k = 0; k < n / 2; k++) {
      const mag = Math.hypot(re[k], im[k]);
      if (mag > peakMag) {
        peakMag = mag;
        peakBin = k;
      }
    }
    expect(peakBin).toBe(targetBin);
    expect(peakMag).toBeGreaterThan(n * 0.4);
    expect(sampleRate / n).toBe(16);
  });

  it('estimates BPM accurately from regular onset intervals', () => {
    const bpm = 128;
    const beatSec = 60 / bpm;
    const onsets = Array.from({ length: 16 }, (_, i) => 0.5 + i * beatSec);
    expect(Math.abs(estimateBpmFromOnsets(onsets) - bpm)).toBeLessThanOrEqual(2);
  });

  it('quantizes close onsets toward the rhythmic grid without forcing far off-grid hits', () => {
    const bpm = 120; // beat = 0.5s, 16th = 0.125s
    const snapped = quantizeTime(1.018, bpm, 0, 4, 1.0);
    expect(snapped).toBeCloseTo(1.0, 4);

    // Partial blend strength moves halfway toward grid
    const blended = quantizeTime(1.02, bpm, 0, 4, 0.5);
    expect(blended).toBeCloseTo(1.01, 4);
  });

  it('generates sorted, non-overlapping charts with increasing difficulty density', () => {
    const sampleRate = 22050;
    const duration = 12;
    const buf = new Float32Array(sampleRate * duration);
    const beatSec = 0.5; // 120 BPM

    // Synthesize kick on every beat + crisp hat on off-beats + mid pluck on bar accents
    for (let t = 0.6; t < duration - 0.5; t += beatSec) {
      const start = Math.floor(t * sampleRate);
      for (let i = 0; i < sampleRate * 0.15; i++) {
        const u = i / sampleRate;
        if (start + i < buf.length) {
          buf[start + i] += Math.sin(2 * Math.PI * (65 + 90 * Math.exp(-u * 25)) * u) * Math.exp(-u * 22);
        }
      }
      // Offbeat bright tick
      const offStart = Math.floor((t + 0.25) * sampleRate);
      for (let i = 0; i < sampleRate * 0.04; i++) {
        const u = i / sampleRate;
        if (offStart + i < buf.length) {
          buf[offStart + i] += Math.sin(2 * Math.PI * 3800 * u) * Math.exp(-u * 60) * 0.45;
        }
      }
    }

    const easy = analyzeSamples(buf, sampleRate, 'easy');
    const normal = analyzeSamples(buf, sampleRate, 'normal');
    const hard = analyzeSamples(buf, sampleRate, 'hard');

    expect(Math.abs(normal.bpm - 120)).toBeLessThanOrEqual(4);
    expect(easy.notes.length).toBeGreaterThan(0);
    expect(hard.notes.length).toBeGreaterThanOrEqual(easy.notes.length);

    for (const chart of [easy, normal, hard]) {
      for (let i = 1; i < chart.notes.length; i++) {
        expect(chart.notes[i].time).toBeGreaterThanOrEqual(chart.notes[i - 1].time);
      }
      // Check no same-lane hold overlaps
      for (let i = 0; i < chart.notes.length; i++) {
        const n = chart.notes[i];
        expect(n.lane).toBeGreaterThanOrEqual(0);
        expect(n.lane).toBeLessThanOrEqual(3);
        if (n.duration) {
          for (let j = i + 1; j < chart.notes.length; j++) {
            if (chart.notes[j].lane === n.lane) {
              expect(chart.notes[j].time).toBeGreaterThan(n.time + n.duration);
              break;
            }
          }
        }
      }
    }
  });
});
