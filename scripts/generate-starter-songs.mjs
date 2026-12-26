import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..', 'public', 'songs');
const SAMPLE_RATE = 22050;

fs.mkdirSync(OUT_DIR, { recursive: true });

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function addSample(buf, idx, val) {
  if (idx >= 0 && idx < buf.length) {
    buf[idx] += val;
  }
}

function addKick(buf, tSec, gain = 0.85, pitchTop = 148, pitchEnd = 46, decay = 0.19) {
  const start = Math.floor(tSec * SAMPLE_RATE);
  const len = Math.floor(decay * SAMPLE_RATE);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const u = i / SAMPLE_RATE;
    const freq = pitchEnd + (pitchTop - pitchEnd) * Math.exp(-u * 26);
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const env = Math.exp(-u * (1 / (decay * 0.32)));
    const click = u < 0.008 ? Math.sin(u * 2400) * (1 - u / 0.008) * 0.25 : 0;
    addSample(buf, start + i, (Math.sin(phase) * env + click) * gain);
  }
}

function addSnare(buf, tSec, rand, gain = 0.48, decay = 0.15, toneHz = 195) {
  const start = Math.floor(tSec * SAMPLE_RATE);
  const len = Math.floor(decay * SAMPLE_RATE);
  let prevNoise = 0;
  for (let i = 0; i < len; i++) {
    const u = i / SAMPLE_RATE;
    const env = Math.exp(-u * 22);
    const n = rand() * 2 - 1;
    // simple high-pass flavor
    const hp = n - prevNoise * 0.65;
    prevNoise = n;
    const body = Math.sin(2 * Math.PI * toneHz * u) * Math.exp(-u * 30) * 0.45;
    addSample(buf, start + i, (hp * 0.72 + body) * env * gain);
  }
}

function addHat(buf, tSec, rand, gain = 0.2, decay = 0.05) {
  const start = Math.floor(tSec * SAMPLE_RATE);
  const len = Math.floor(decay * SAMPLE_RATE);
  let prev = 0;
  for (let i = 0; i < len; i++) {
    const u = i / SAMPLE_RATE;
    const n = rand() * 2 - 1;
    const hp = n - prev * 0.88;
    prev = n;
    const env = Math.exp(-u / (decay * 0.35));
    addSample(buf, start + i, hp * env * gain);
  }
}

function addTone(buf, tSec, freq, dur, wave = 'sine', gain = 0.25, attack = 0.012, detune = 0) {
  const start = Math.floor(tSec * SAMPLE_RATE);
  const len = Math.floor((dur + 0.08) * SAMPLE_RATE);
  let phase = 0;
  let phase2 = 0;
  const f2 = freq * Math.pow(2, detune / 1200);
  for (let i = 0; i < len; i++) {
    const u = i / SAMPLE_RATE;
    const envA = Math.min(1, u / attack);
    const envR = u < dur ? Math.exp(-u / (dur * 0.9)) : Math.exp(-(u - dur) / 0.03) * Math.exp(-1 / 0.9);
    const env = envA * envR;

    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    phase2 += (2 * Math.PI * f2) / SAMPLE_RATE;
    let s = 0;
    if (wave === 'sine') {
      s = Math.sin(phase) * 0.85 + Math.sin(phase * 2) * 0.15;
    } else if (wave === 'marimba') {
      s = Math.sin(phase) + Math.sin(phase * 4) * 0.22 * Math.exp(-u * 18);
    } else if (wave === 'epiano') {
      const mod = Math.sin(phase * 2) * 1.4 * Math.exp(-u * 6.5);
      s = Math.sin(phase + mod) * 0.72 + Math.sin(phase2) * 0.28;
    } else if (wave === 'pad') {
      s = Math.sin(phase) * 0.5 + Math.sin(phase2) * 0.4 + Math.sin(phase * 0.5) * 0.2;
    } else if (wave === 'pluck') {
      const tri = (2 / Math.PI) * Math.asin(Math.sin(phase));
      s = tri * 0.65 + Math.sin(phase * 2) * 0.35 * Math.exp(-u * 12);
    } else if (wave === 'bass') {
      s = Math.sin(phase) * 0.78 + Math.tanh(Math.sin(phase * 2) * 1.6) * 0.22;
    } else if (wave === 'bell') {
      s = Math.sin(phase) * 0.65 + Math.sin(phase * 2.01) * 0.22 * Math.exp(-u * 4) + Math.sin(phase * 3.01) * 0.14 * Math.exp(-u * 9);
    } else if (wave === 'synth') {
      const saw = 2 * ((phase / (2 * Math.PI)) % 1) - 1;
      const saw2 = 2 * ((phase2 / (2 * Math.PI)) % 1) - 1;
      s = Math.tanh((saw + saw2) * 0.55);
    }
    addSample(buf, start + i, s * env * gain);
  }
}

function addSoftDelay(buf, delaySec, feedback = 0.28, mix = 0.22) {
  const delaySamples = Math.floor(delaySec * SAMPLE_RATE);
  for (let i = delaySamples; i < buf.length; i++) {
    const delayed = buf[i - delaySamples];
    buf[i] += delayed * mix;
    if (i + delaySamples < buf.length) {
      buf[i + delaySamples] += delayed * mix * feedback;
    }
  }
}

function normalizeAndApplyFades(buf) {
  const fadeIn = Math.floor(0.18 * SAMPLE_RATE);
  const fadeOut = Math.floor(1.4 * SAMPLE_RATE);
  for (let i = 0; i < fadeIn; i++) buf[i] *= i / fadeIn;
  for (let i = 0; i < fadeOut; i++) {
    buf[buf.length - 1 - i] *= i / fadeOut;
  }

  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
  }
  const scale = peak > 0.001 ? 0.88 / peak : 1;
  for (let i = 0; i < buf.length; i++) {
    buf[i] = Math.tanh(buf[i] * scale * 1.12) * 0.92;
  }
}

function writeWav(filePath, samples) {
  const numSamples = samples.length;
  const buffer = Buffer.alloc(44 + numSamples * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + numSamples * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(numSamples * 2, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buffer);
}

function makeChartsFromEvents(events, bpm) {
  const dedupeAndSort = (list, minGap, allowChords) => {
    const sorted = [...list].sort((a, b) => a.time - b.time || a.lane - b.lane);
    const out = [];
    const lastByLane = [-99, -99, -99, -99];
    let lastGlobal = -99;
    let chordCount = 0;

    for (const ev of sorted) {
      const t = Number(ev.time.toFixed(4));
      if (t < 0.75) continue;
      if (t - lastByLane[ev.lane] < minGap) continue;

      if (t - lastGlobal < 0.03) {
        if (!allowChords || chordCount >= 2) continue;
        chordCount++;
      } else {
        if (t - lastGlobal < minGap * 0.85) continue;
        chordCount = 1;
        lastGlobal = t;
      }

      const note = { time: t, lane: ev.lane };
      if (ev.duration && ev.duration >= 0.36) {
        note.duration = Number(ev.duration.toFixed(4));
        lastByLane[ev.lane] = t + note.duration;
      } else {
        lastByLane[ev.lane] = t;
      }
      out.push(note);
    }

    // Prevent holds from colliding with same-lane notes
    for (let i = 0; i < out.length; i++) {
      if (!out[i].duration) continue;
      for (let j = i + 1; j < out.length; j++) {
        if (out[j].lane === out[i].lane) {
          const maxDur = out[j].time - out[i].time - 0.14;
          if (maxDur < 0.3) {
            delete out[i].duration;
          } else {
            out[i].duration = Number(Math.min(out[i].duration, maxDur).toFixed(4));
          }
          break;
        }
      }
    }

    return out;
  };

  const easy = dedupeAndSort(
    events.filter((e) => e.priority <= 1),
    0.42,
    false
  );
  const normal = dedupeAndSort(
    events.filter((e) => e.priority <= 2),
    0.22,
    false
  );
  const hard = dedupeAndSort(events, 0.16, true);

  return {
    easy: { schemaVersion: '2.0', bpm, difficulty: 'easy', noteCount: easy.length, notes: easy },
    normal: { schemaVersion: '2.0', bpm, difficulty: 'normal', noteCount: normal.length, notes: normal },
    hard: { schemaVersion: '2.0', bpm, difficulty: 'hard', noteCount: hard.length, notes: hard },
  };
}

function buildTrack(spec) {
  const { id, bpm, bars, seed, chords, melodyPattern, bassPattern, style } = spec;
  const rand = seededRandom(seed);
  const beatSec = 60 / bpm;
  const stepSec = beatSec / 4; // 16th note
  const totalSteps = bars * 16;
  const introOffset = 0.8;
  const durationSec = Number((introOffset + totalSteps * stepSec + 2.2).toFixed(2));
  const buf = new Float32Array(Math.floor(durationSec * SAMPLE_RATE));
  const events = [];

  for (let bar = 0; bar < bars; bar++) {
    const chord = chords[bar % chords.length];
    const barTime = introOffset + bar * 16 * stepSec;
    const isIntro = bar < 1;
    const isChorus = bar >= 4 && bar < bars - 2;
    const isOutro = bar >= bars - 2;
    const energy = isIntro ? 0.55 : isChorus ? 1.0 : isOutro ? 0.72 : 0.84;

    // Sustained pad chord
    if (style !== 'monsoon' || bar % 2 === 0) {
      for (let c = 0; c < Math.min(3, chord.length); c++) {
        addTone(
          buf,
          barTime,
          midiToHz(chord[c]),
          beatSec * 3.85,
          style === 'twilight' ? 'pad' : 'epiano',
          (style === 'twilight' ? 0.11 : 0.065) * energy,
          0.08,
          c === 1 ? 6 : -4
        );
      }
    }

    for (let step = 0; step < 16; step++) {
      const t = barTime + step * stepSec;

      // Drums
      if (style === 'sunlit') {
        if (step === 0 || step === 8 || (isChorus && step === 10)) {
          addKick(buf, t, 0.7 * energy, 132, 48, 0.19);
          events.push({ time: t, lane: 0, priority: step === 0 ? 1 : 2 });
        }
        if (step === 4 || step === 12) {
          addSnare(buf, t, rand, 0.34 * energy, 0.13, 185);
          events.push({ time: t, lane: 1, priority: 1 });
        }
        if (step % 2 === 0 && !isIntro) {
          addHat(buf, t, rand, (step % 4 === 2 ? 0.14 : 0.09) * energy, 0.045);
          if (step === 6 || step === 14) events.push({ time: t, lane: 3, priority: 3 });
        }
      } else if (style === 'bounce') {
        if (step % 4 === 0) {
          addKick(buf, t, 0.8 * energy, 150, 48, 0.18);
          events.push({ time: t, lane: 0, priority: step === 0 || step === 8 ? 1 : 2 });
        }
        if (step === 4 || step === 12) {
          addSnare(buf, t, rand, 0.44 * energy, 0.14, 210);
          events.push({ time: t, lane: 1, priority: 1 });
        }
        if (step % 2 === 0) {
          addHat(buf, t, rand, (step % 4 === 2 ? 0.2 : 0.1) * energy, step % 4 === 2 ? 0.07 : 0.04);
          if (step % 4 === 2 && !isIntro) events.push({ time: t, lane: 3, priority: isChorus ? 2 : 3 });
        }
      } else if (style === 'bamboo') {
        if (step === 0 || step === 6 || step === 10) {
          addKick(buf, t, 0.78 * energy, 158, 52, 0.16);
          events.push({ time: t, lane: 0, priority: step === 0 ? 1 : 2 });
        }
        if (step === 4 || step === 12 || (isChorus && step === 15)) {
          addSnare(buf, t, rand, 0.42 * energy, 0.13, 240);
          events.push({ time: t, lane: 1, priority: step === 15 ? 3 : 1 });
        }
        if (step % 2 === 1 && !isIntro) {
          addHat(buf, t, rand, 0.14 * energy, 0.042);
        }
      } else if (style === 'twilight') {
        if (step === 0 || step === 10) {
          addKick(buf, t, 0.68 * energy, 120, 42, 0.24);
          events.push({ time: t, lane: 0, priority: 1 });
        }
        if (step === 8) {
          addSnare(buf, t, rand, 0.28 * energy, 0.19, 175);
          events.push({ time: t, lane: 1, priority: 1 });
        }
        if (step % 4 === 2 && !isIntro) {
          addHat(buf, t, rand, 0.11 * energy, 0.06);
        }
      } else if (style === 'monsoon') {
        if (step === 0 || step === 4 || step === 8 || step === 12 || (isChorus && step === 14)) {
          addKick(buf, t, 0.88 * energy, 168, 46, 0.17);
          events.push({ time: t, lane: 0, priority: step % 8 === 0 ? 1 : step % 4 === 0 ? 2 : 3 });
        }
        if (step === 4 || step === 12) {
          addSnare(buf, t, rand, 0.52 * energy, 0.14, 215);
          events.push({ time: t, lane: 1, priority: step === 4 ? 1 : 2 });
        }
        if (step % 2 === 0 || (isChorus && step % 1 === 0 && step >= 12)) {
          addHat(buf, t, rand, (step % 4 === 2 ? 0.22 : 0.12) * energy, 0.04);
          if (step === 2 || step === 6 || step === 10 || step === 14) {
            events.push({ time: t, lane: 3, priority: step === 6 || step === 14 ? 2 : 3 });
          }
        }
      }

      // Bassline
      const bassStep = bassPattern[step];
      if (bassStep !== null) {
        const midi = chord[0] - 12 + bassStep;
        addTone(
          buf,
          t,
          midiToHz(midi),
          stepSec * (style === 'twilight' ? 5.5 : 2.6),
          'bass',
          0.24 * energy,
          0.015
        );
      }

      // Melody / Lead
      const mel = melodyPattern[(bar * 16 + step) % melodyPattern.length];
      if (mel !== null) {
        const degree = chord[mel.c % chord.length];
        const midi = degree + mel.oct * 12 + (mel.shift || 0);
        const dur = beatSec * mel.len;
        const wave =
          style === 'sunlit' ? 'marimba'
            : style === 'bounce' ? 'epiano'
              : style === 'bamboo' ? 'pluck'
                : style === 'twilight' ? 'bell'
                  : 'synth';
        addTone(buf, t, midiToHz(midi), dur, wave, (mel.vel ?? 0.24) * energy, 0.01, style === 'monsoon' ? 8 : 3);

        const lane = mel.lane ?? (mel.c % 2 === 0 ? 2 : 3);
        const isHold = dur >= 0.42 && !isOutro;
        events.push({
          time: t,
          lane,
          priority: mel.p ?? 2,
          duration: isHold ? Math.min(dur * 0.86, beatSec * 1.6) : 0,
        });
      }
    }
  }

  addSoftDelay(buf, beatSec * 0.75, 0.25, style === 'twilight' ? 0.3 : 0.16);
  normalizeAndApplyFades(buf);

  const wavPath = path.join(OUT_DIR, `${id}.wav`);
  writeWav(wavPath, buf);

  const charts = makeChartsFromEvents(events, bpm);
  const chartsPath = path.join(OUT_DIR, `${id}.beatmap.json`);
  fs.writeFileSync(chartsPath, JSON.stringify(charts));

  const sizeMb = (fs.statSync(wavPath).size / (1024 * 1024)).toFixed(2);
  console.log(
    `Generated ${id}: ${durationSec}s, ${sizeMb} MB | E:${charts.easy.noteCount} N:${charts.normal.noteCount} H:${charts.hard.noteCount}`
  );

  return { durationSec };
}

const tracks = [
  {
    id: 'sunlit-ripples',
    title: 'Sunlit Ripples',
    artist: 'Pond Studio',
    bpm: 108,
    bars: 15,
    seed: 101,
    style: 'sunlit',
    mood: 'Warm Marimba',
    accentColor: '#34d399',
    difficultyRatings: { easy: 1, normal: 2, hard: 4 },
    chords: [
      [62, 66, 69, 73], // Dmaj7
      [59, 62, 66, 69], // Bm7
      [55, 59, 62, 66], // Gmaj7
      [57, 61, 64, 67], // A7
    ],
    bassPattern: [0, null, null, null, null, null, 0, null, 0, null, null, null, 7, null, null, null],
    melodyPattern: [
      { c: 0, oct: 1, len: 0.7, lane: 2, p: 2 }, null, { c: 1, oct: 1, len: 0.5, lane: 3, p: 3 }, null,
      null, null, { c: 2, oct: 1, len: 1.0, lane: 2, p: 1 }, null,
      { c: 3, oct: 1, len: 0.6, lane: 3, p: 2 }, null, { c: 2, oct: 1, len: 0.5, lane: 2, p: 3 }, null,
      null, null, { c: 1, oct: 1, len: 0.9, lane: 3, p: 2 }, null,
      { c: 2, oct: 1, len: 0.8, lane: 2, p: 2 }, null, null, null,
      { c: 3, oct: 1, len: 0.6, lane: 3, p: 2 }, null, { c: 0, oct: 2, len: 1.1, lane: 2, p: 1 }, null,
      null, null, { c: 2, oct: 1, len: 0.5, lane: 3, p: 3 }, null,
      { c: 1, oct: 1, len: 0.7, lane: 2, p: 2 }, null, null, null,
    ],
  },
  {
    id: 'lilypad-bounce',
    title: 'Lilypad Bounce',
    artist: 'Pond Studio',
    bpm: 122,
    bars: 18,
    seed: 202,
    style: 'bounce',
    mood: 'Sunny Groove',
    accentColor: '#fbbf24',
    difficultyRatings: { easy: 2, normal: 4, hard: 6 },
    chords: [
      [55, 59, 62, 66], // Gmaj7
      [52, 55, 59, 62], // Em7
      [60, 64, 67, 71], // Cmaj7
      [57, 60, 64, 67], // Am7
    ],
    bassPattern: [0, null, 0, null, null, null, 7, null, 0, null, 0, null, 5, null, 7, null],
    melodyPattern: [
      { c: 0, oct: 1, len: 0.45, lane: 2, p: 2 }, null, { c: 2, oct: 1, len: 0.45, lane: 3, p: 2 }, null,
      { c: 1, oct: 1, len: 0.5, lane: 2, p: 3 }, null, { c: 3, oct: 1, len: 0.9, lane: 3, p: 1 }, null,
      null, null, { c: 2, oct: 1, len: 0.5, lane: 2, p: 2 }, null,
      { c: 1, oct: 1, len: 0.45, lane: 3, p: 2 }, null, { c: 0, oct: 1, len: 0.5, lane: 2, p: 3 }, null,
      { c: 2, oct: 1, len: 0.5, lane: 3, p: 2 }, null, { c: 3, oct: 1, len: 0.4, lane: 2, p: 3 }, { c: 2, oct: 1, len: 0.4, lane: 3, p: 3 },
      null, null, { c: 1, oct: 1, len: 0.95, lane: 2, p: 1 }, null,
      { c: 0, oct: 1, len: 0.45, lane: 3, p: 2 }, null, { c: 2, oct: 1, len: 0.65, lane: 2, p: 2 }, null,
      { c: 3, oct: 1, len: 0.45, lane: 3, p: 3 }, null, null, null,
    ],
  },
  {
    id: 'bamboo-brook',
    title: 'Bamboo Brook',
    artist: 'Pond Studio',
    bpm: 132,
    bars: 18,
    seed: 303,
    style: 'bamboo',
    mood: 'Crisp Plucks',
    accentColor: '#38bdf8',
    difficultyRatings: { easy: 3, normal: 5, hard: 7 },
    chords: [
      [57, 60, 64, 67], // Am7
      [55, 59, 62, 67], // G6
      [53, 57, 60, 64], // Fmaj7
      [52, 55, 59, 64], // Em7
    ],
    bassPattern: [0, null, null, 0, null, null, 7, null, 0, null, 5, null, null, 7, null, null],
    melodyPattern: [
      { c: 0, oct: 1, len: 0.35, lane: 2, p: 2 }, null, { c: 1, oct: 1, len: 0.35, lane: 3, p: 3 }, { c: 2, oct: 1, len: 0.5, lane: 2, p: 2 },
      null, null, { c: 3, oct: 1, len: 0.85, lane: 3, p: 1 }, null,
      { c: 2, oct: 1, len: 0.35, lane: 2, p: 2 }, null, { c: 1, oct: 1, len: 0.35, lane: 3, p: 3 }, null,
      { c: 0, oct: 2, len: 0.45, lane: 3, p: 2 }, null, { c: 2, oct: 1, len: 0.4, lane: 2, p: 3 }, null,
      { c: 1, oct: 1, len: 0.35, lane: 2, p: 2 }, { c: 2, oct: 1, len: 0.35, lane: 3, p: 3 }, null, { c: 3, oct: 1, len: 0.65, lane: 2, p: 2 },
      null, null, { c: 1, oct: 1, len: 0.8, lane: 3, p: 1 }, null,
      { c: 0, oct: 1, len: 0.35, lane: 2, p: 2 }, null, { c: 3, oct: 1, len: 0.35, lane: 3, p: 3 }, null,
      { c: 2, oct: 1, len: 0.6, lane: 2, p: 2 }, null, null, null,
    ],
  },
  {
    id: 'twilight-fireflies',
    title: 'Twilight Fireflies',
    artist: 'Pond Studio',
    bpm: 96,
    bars: 14,
    seed: 404,
    style: 'twilight',
    mood: 'Dreamy Dusk',
    accentColor: '#c084fc',
    difficultyRatings: { easy: 1, normal: 3, hard: 5 },
    chords: [
      [53, 57, 60, 64], // Fmaj7
      [57, 60, 64, 67], // Am7
      [50, 53, 57, 60], // Dm7
      [55, 58, 62, 65], // Gm7
    ],
    bassPattern: [0, null, null, null, null, null, null, null, 7, null, null, null, 5, null, null, null],
    melodyPattern: [
      { c: 0, oct: 1, len: 1.5, lane: 2, p: 1, vel: 0.22 }, null, null, null,
      null, null, { c: 2, oct: 1, len: 1.2, lane: 3, p: 2, vel: 0.22 }, null,
      null, null, { c: 3, oct: 1, len: 0.9, lane: 2, p: 2, vel: 0.2 }, null,
      { c: 1, oct: 1, len: 1.3, lane: 3, p: 1, vel: 0.22 }, null, null, null,
      null, null, { c: 0, oct: 2, len: 1.1, lane: 3, p: 2, vel: 0.21 }, null,
      { c: 2, oct: 1, len: 0.6, lane: 2, p: 3, vel: 0.19 }, null, { c: 1, oct: 1, len: 1.2, lane: 2, p: 2, vel: 0.2 }, null,
      null, null, { c: 3, oct: 1, len: 0.7, lane: 3, p: 3, vel: 0.18 }, null,
      { c: 2, oct: 1, len: 0.9, lane: 2, p: 2, vel: 0.2 }, null, null, null,
    ],
  },
  {
    id: 'monsoon-sprint',
    title: 'Monsoon Sprint',
    artist: 'Pond Studio',
    bpm: 146,
    bars: 18,
    seed: 505,
    style: 'monsoon',
    mood: 'High-Energy Rush',
    accentColor: '#fb7185',
    difficultyRatings: { easy: 4, normal: 6, hard: 9 },
    chords: [
      [52, 55, 59, 62], // Em7
      [48, 52, 55, 59], // Cmaj7
      [50, 54, 57, 62], // D
      [47, 50, 54, 59], // Bm7
    ],
    bassPattern: [0, 0, null, 0, 0, null, 7, null, 0, 0, null, 5, 0, null, 7, null],
    melodyPattern: [
      { c: 0, oct: 1, len: 0.35, lane: 2, p: 2, vel: 0.18 }, null, { c: 2, oct: 1, len: 0.35, lane: 3, p: 2, vel: 0.18 }, { c: 3, oct: 1, len: 0.35, lane: 2, p: 3, vel: 0.16 },
      { c: 1, oct: 1, len: 0.55, lane: 3, p: 1, vel: 0.2 }, null, { c: 2, oct: 1, len: 0.32, lane: 2, p: 3, vel: 0.16 }, null,
      { c: 3, oct: 1, len: 0.35, lane: 3, p: 2, vel: 0.18 }, { c: 2, oct: 1, len: 0.32, lane: 2, p: 3, vel: 0.16 }, { c: 1, oct: 1, len: 0.45, lane: 3, p: 2, vel: 0.18 }, null,
      { c: 0, oct: 2, len: 0.7, lane: 2, p: 1, vel: 0.22 }, null, { c: 2, oct: 1, len: 0.32, lane: 3, p: 3, vel: 0.16 }, { c: 1, oct: 1, len: 0.32, lane: 2, p: 3, vel: 0.16 },
      { c: 0, oct: 1, len: 0.35, lane: 3, p: 2, vel: 0.18 }, null, { c: 1, oct: 1, len: 0.35, lane: 2, p: 3, vel: 0.16 }, { c: 2, oct: 1, len: 0.35, lane: 3, p: 3, vel: 0.16 },
      { c: 3, oct: 1, len: 0.55, lane: 2, p: 2, vel: 0.2 }, null, { c: 2, oct: 1, len: 0.32, lane: 3, p: 3, vel: 0.16 }, null,
      { c: 1, oct: 1, len: 0.35, lane: 2, p: 2, vel: 0.18 }, null, { c: 0, oct: 1, len: 0.45, lane: 3, p: 2, vel: 0.18 }, null,
      { c: 3, oct: 1, len: 0.32, lane: 2, p: 3, vel: 0.17 }, { c: 2, oct: 1, len: 0.32, lane: 3, p: 3, vel: 0.17 }, null, null,
    ],
  },
];

const manifestSongs = [];
for (const track of tracks) {
  const { durationSec } = buildTrack(track);
  manifestSongs.push({
    id: track.id,
    title: track.title,
    artist: track.artist,
    bpm: track.bpm,
    durationSec,
    mood: track.mood,
    accentColor: track.accentColor,
    source: 'builtin',
    audioUrl: `./songs/${track.id}.wav`,
    chartsUrl: `./songs/${track.id}.beatmap.json`,
    difficultyRatings: track.difficultyRatings,
  });
}

fs.writeFileSync(
  path.join(OUT_DIR, 'manifest.json'),
  JSON.stringify({ version: '1.0', songs: manifestSongs }, null, 2)
);
console.log(`Wrote manifest.json with ${manifestSongs.length} starter songs.`);
