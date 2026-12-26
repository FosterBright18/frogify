import type {
  BeatmapNote,
  HitErrorTick,
  JudgmentBannerState,
  JudgmentType,
  LaneIndex,
  RankGrade,
  RuntimeNote,
} from '../types';

export const HIT_WINDOWS = {
  perfect: 0.038,
  great: 0.078,
  good: 0.125,
} as const;

export const JUDGMENT_POINTS: Record<JudgmentType, number> = {
  perfect: 300,
  great: 200,
  good: 100,
  miss: 0,
};

export const JUDGMENT_WEIGHTS: Record<JudgmentType, number> = {
  perfect: 1.0,
  great: 0.72,
  good: 0.35,
  miss: 0,
};

export const GRADE_ORDER: RankGrade[] = ['D', 'C', 'B', 'A', 'S', 'S+'];

export function compareGrades(a: RankGrade, b: RankGrade): number {
  return GRADE_ORDER.indexOf(a) - GRADE_ORDER.indexOf(b);
}

export function computeAccuracy(counts: Record<JudgmentType, number>): number {
  const total = counts.perfect + counts.great + counts.good + counts.miss;
  if (total === 0) return 100;
  const weighted =
    counts.perfect * JUDGMENT_WEIGHTS.perfect +
    counts.great * JUDGMENT_WEIGHTS.great +
    counts.good * JUDGMENT_WEIGHTS.good;
  return (weighted / total) * 100;
}

export function computeGrade(accuracy: number, missCount = 0): RankGrade {
  if (accuracy >= 97.5 && missCount === 0) return 'S+';
  if (accuracy >= 93.0) return 'S';
  if (accuracy >= 86.0) return 'A';
  if (accuracy >= 76.0) return 'B';
  if (accuracy >= 65.0) return 'C';
  return 'D';
}

export function classifyHitOffset(absDiffSec: number): JudgmentType | null {
  if (absDiffSec <= HIT_WINDOWS.perfect) return 'perfect';
  if (absDiffSec <= HIT_WINDOWS.great) return 'great';
  if (absDiffSec <= HIT_WINDOWS.good) return 'good';
  return null;
}

export interface FrogActorState {
  lane: LaneIndex;
  jumpProgress: number; // 0..1 (1 = landed on its pad)
  jumpDuration: number;
  jumpHeight: number; // 0..1 normalized arc height
  hopPeakScale: number;
  squash: number; // >1 stretched tall, <1 squashed flat
  crouch: number; // 0..1 anticipation crouch before next incoming note
  idleBounce: number; // 0..1 grounded rhythmic knee bounce on the beat
  holding: boolean;
  holdTime: number; // seconds the player has been physically holding this lane key
  wingSpread: number; // 0 = neatly tucked on back, 1 = fully unfurled & fluttering
  floatHeight: number; // 0..1 smooth airborne hover elevation during hold notes
  tiltAngle: number; // gentle rhythmic body sway
  lookYaw: number; // curious glance yaw while idling
  spinOffset: number; // subtle yaw kick on jump
  padBounce: number; // 0..1 depression transmitted to its receptor lilypad
  blinkTimer: number;
  isBlinking: boolean;
  madTimer: number; // >0 = grumpy scowl + head-shake + soft red pad blush after mistake
  dancePhase: number;
  sizeScale: number;
  glanceTimer: number;
  glanceTarget: number;
}

export interface HitEvent {
  lane: LaneIndex;
  judgment: JudgmentType;
  offsetMs: number | null;
  noteId: number;
  isHoldStart?: boolean;
  isHoldComplete?: boolean;
  isHoldReleaseEarly?: boolean;
}

function createFrogActor(lane: LaneIndex): FrogActorState {
  const sizes = [0.96, 1.02, 1.01, 0.96];
  const blinkSeeds = [1.8, 3.1, 2.4, 3.9];
  return {
    lane,
    jumpProgress: 1,
    jumpDuration: 0.24,
    jumpHeight: 0,
    hopPeakScale: 1,
    squash: 1,
    crouch: 0,
    idleBounce: 0,
    holding: false,
    holdTime: 0,
    wingSpread: 0,
    floatHeight: 0,
    tiltAngle: 0,
    lookYaw: 0,
    spinOffset: 0,
    padBounce: 0,
    blinkTimer: blinkSeeds[lane],
    isBlinking: false,
    madTimer: 0,
    dancePhase: lane * 0.95,
    sizeScale: sizes[lane],
    glanceTimer: 2.0 + lane * 1.1,
    glanceTarget: 0,
  };
}

/**
 * Pure rhythm simulation decoupled from rendering and DOM.
 * Frogs calmly breathe, bounce in place, blink, and glance when idle;
 * tap notes launch parabolic jumps, and hold notes unfurl translucent wings
 * so frogs hover/float gracefully above their lilypads.
 */
export class RhythmSimulation {
  notes: RuntimeNote[] = [];
  score = 0;
  combo = 0;
  maxCombo = 0;
  bpm = 120;
  counts: Record<JudgmentType, number> = { perfect: 0, great: 0, good: 0, miss: 0 };
  hitOffsetsMs: number[] = [];
  recentErrors: HitErrorTick[] = [];
  laneFlashes: [number, number, number, number] = [0, 0, 0, 0];
  lanePressed: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  judgmentBanner: JudgmentBannerState = {
    text: '',
    subtext: '',
    judgment: 'perfect',
    alpha: 0,
    age: 0,
  };

  readonly frogs: [FrogActorState, FrogActorState, FrogActorState, FrogActorState] = [
    createFrogActor(0),
    createFrogActor(1),
    createFrogActor(2),
    createFrogActor(3),
  ];

  private lastBeatIndex = -1;
  private elapsedIdle = 0;

  loadNotes(rawNotes: BeatmapNote[], bpm = 120): void {
    this.bpm = bpm > 40 ? bpm : 120;
    this.notes = rawNotes
      .slice()
      .sort((a, b) => a.time - b.time || a.lane - b.lane)
      .map((n, idx) => {
        const dur = n.duration && n.duration >= 0.25 ? n.duration : 0;
        return {
          id: idx,
          time: n.time,
          lane: n.lane,
          duration: dur,
          endTime: n.time + dur,
          padVariant: (idx * 7 + n.lane * 3) % 4,
          hit: false,
          missed: false,
          holding: false,
          holdCompleted: false,
          holdProgress: 0,
          depression: 0,
        };
      });
    this.resetStats();
  }

  resetStats(): void {
    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      n.hit = false;
      n.missed = false;
      n.holding = false;
      n.holdCompleted = false;
      n.holdProgress = 0;
      n.judgment = undefined;
      n.hitOffsetMs = undefined;
      n.depression = 0;
    }
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.counts = { perfect: 0, great: 0, good: 0, miss: 0 };
    this.hitOffsetsMs = [];
    this.recentErrors = [];
    this.laneFlashes = [0, 0, 0, 0];
    this.judgmentBanner.alpha = 0;
    this.lastBeatIndex = -1;

    for (let i = 0; i < 4; i++) {
      const f = this.frogs[i];
      f.jumpProgress = 1;
      f.jumpHeight = 0;
      f.hopPeakScale = 1;
      f.squash = 1;
      f.crouch = 0;
      f.idleBounce = 0;
      f.holding = false;
      f.holdTime = 0;
      f.wingSpread = 0;
      f.floatHeight = 0;
      f.tiltAngle = 0;
      f.lookYaw = 0;
      f.spinOffset = 0;
      f.padBounce = 0;
      f.madTimer = 0;
    }
  }

  get accuracy(): number {
    return computeAccuracy(this.counts);
  }

  get grade(): RankGrade {
    return computeGrade(this.accuracy, this.counts.miss);
  }

  get meanOffsetMs(): number {
    if (this.hitOffsetsMs.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < this.hitOffsetsMs.length; i++) sum += this.hitOffsetsMs[i];
    return sum / this.hitOffsetsMs.length;
  }

  get multiplier(): number {
    return 1 + Math.min(3, Math.floor(this.combo / 10) * 0.25);
  }

  private launchFrogJump(
    lane: LaneIndex,
    peakScale: number,
    duration: number,
    tiltKick: number
  ): void {
    const f = this.frogs[lane];
    f.jumpProgress = 0;
    f.jumpDuration = duration;
    f.hopPeakScale = peakScale;
    f.crouch = 0;
    f.squash = 1 + 0.22 * Math.min(1, peakScale);
    f.padBounce = Math.min(1, peakScale * 0.85);
    f.spinOffset = tiltKick;
  }

  private triggerSympatheticNudge(hitLane: LaneIndex, strength: number): void {
    for (let i = 0; i < 4; i++) {
      if (i === hitLane) continue;
      const f = this.frogs[i];
      if (!f.holding && f.jumpProgress >= 0.98) {
        const leanToward = hitLane < i ? -0.09 : 0.09;
        f.tiltAngle += leanToward * strength;
        f.lookYaw += leanToward * 1.4;
        f.idleBounce = Math.max(f.idleBounce, 0.35 * strength);
        f.padBounce = Math.max(f.padBounce, 0.18 * strength);
      }
    }
  }

  private applyJudgment(note: RuntimeNote, judgment: JudgmentType, offsetMs: number | null): void {
    this.counts[judgment]++;
    note.judgment = judgment;
    if (offsetMs !== null) {
      note.hitOffsetMs = offsetMs;
      this.hitOffsetsMs.push(offsetMs);
      this.recentErrors.push({ offsetMs, judgment });
      if (this.recentErrors.length > 24) this.recentErrors.shift();
    }

    if (judgment === 'miss') {
      this.combo = 0;
      this.frogs[note.lane].holding = false;
      this.frogs[note.lane].tiltAngle = note.lane < 2 ? -0.14 : 0.14;
      this.frogs[note.lane].madTimer = 1.0;
    } else {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      this.score += Math.round(JUDGMENT_POINTS[judgment] * this.multiplier);
    }

    const labelMap: Record<JudgmentType, string> = {
      perfect: 'PERFECT',
      great: 'GREAT',
      good: 'GOOD',
      miss: 'MISS',
    };
    this.judgmentBanner = {
      text: labelMap[judgment],
      subtext: offsetMs === null ? '' : `${offsetMs >= 0 ? '+' : ''}${Math.round(offsetMs)} ms`,
      judgment,
      alpha: 1,
      age: 0,
    };
  }

  pressLane(lane: LaneIndex, songTime: number, isPlaying: boolean): HitEvent | null {
    this.lanePressed[lane] = true;
    this.laneFlashes[lane] = 1;
    this.frogs[lane].holdTime = 0;

    if (!isPlaying) {
      const sideKick = lane % 2 === 0 ? 0.14 : -0.14;
      this.launchFrogJump(lane, 0.85, 0.24, sideKick);
      return null;
    }

    let best: RuntimeNote | null = null;
    let bestAbs = Infinity;
    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.lane !== lane || n.hit || n.missed) continue;
      const diff = songTime - n.time;
      if (diff < -HIT_WINDOWS.good) break;
      const absDiff = Math.abs(diff);
      if (absDiff <= HIT_WINDOWS.good && absDiff < bestAbs) {
        bestAbs = absDiff;
        best = n;
      }
    }

    if (!best) {
      // Zero handholding: pressing a lane ALWAYS jumps freely,
      // and during gameplay marks the frog mad + softly reddens the pad!
      const kick = lane % 2 === 0 ? 0.14 : -0.14;
      this.launchFrogJump(lane, 0.82, 0.24, kick);
      this.frogs[lane].madTimer = 1.0;
      return null;
    }

    const judgment = classifyHitOffset(bestAbs)!;
    const offsetMs = (songTime - best.time) * 1000;
    best.hit = true;
    best.depression = 1;

    const isHold = best.duration > 0;
    this.applyJudgment(best, judgment, offsetMs);

    if (isHold) {
      // Hold note: unfurl wings and gently float upward off the lilypad!
      best.holding = true;
      best.holdProgress = 0;
      const f = this.frogs[lane];
      f.holding = true;
      f.crouch = 0;
      f.padBounce = 0.65;
      this.triggerSympatheticNudge(lane, 0.55);
    } else {
      const kick = lane === 0 ? 0.16 : lane === 3 ? -0.16 : lane === 1 ? 0.08 : -0.08;
      const peak = judgment === 'perfect' ? 1.0 : judgment === 'great' ? 0.82 : 0.65;
      this.launchFrogJump(lane, peak, 0.25, kick);
      this.triggerSympatheticNudge(lane, judgment === 'perfect' ? 0.85 : 0.45);
    }

    return {
      lane,
      judgment,
      offsetMs,
      noteId: best.id,
      isHoldStart: isHold,
    };
  }

  releaseLane(lane: LaneIndex): void {
    this.lanePressed[lane] = false;
  }

  step(dt: number, songTime: number, isPlaying: boolean, autoplay: boolean): HitEvent[] {
    const events: HitEvent[] = [];
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    this.elapsedIdle += safeDt;

    for (let i = 0; i < 4; i++) {
      if (this.laneFlashes[i] > 0) {
        this.laneFlashes[i] = Math.max(0, this.laneFlashes[i] - safeDt * 3.8);
      }
    }
    if (this.judgmentBanner.alpha > 0) {
      this.judgmentBanner.age += safeDt;
      this.judgmentBanner.alpha = Math.max(0, 1 - this.judgmentBanner.age / 0.65);
    }

    // Calm natural idle groove on the beat (in-place knee bounce & sway — NO airborne jumping)
    const beatFreq = this.bpm / 60;
    const grooveTime = isPlaying ? Math.max(0, songTime) : this.elapsedIdle * 0.55;
    const beatPos = grooveTime * beatFreq;
    const beatIdx = Math.floor(beatPos);

    if (beatIdx !== this.lastBeatIndex && beatIdx >= 0) {
      this.lastBeatIndex = beatIdx;
      for (let i = 0; i < 4; i++) {
        const f = this.frogs[i];
        if (!f.holding && f.jumpProgress >= 0.98) {
          const isAccent = i % 2 === beatIdx % 2;
          f.idleBounce = Math.max(f.idleBounce, isPlaying ? (isAccent ? 0.72 : 0.4) : 0.25);
          f.padBounce = Math.max(f.padBounce, isPlaying ? 0.14 : 0.06);
        }
      }
    }

    for (let i = 0; i < 4; i++) {
      const f = this.frogs[i];

      if (f.jumpProgress < 1) {
        f.jumpProgress = Math.min(1, f.jumpProgress + safeDt / Math.max(0.08, f.jumpDuration));
        const t = f.jumpProgress;
        f.jumpHeight = Math.sin(t * Math.PI) * f.hopPeakScale;
        if (t >= 1) {
          f.jumpHeight = 0;
          f.squash = 0.8 + (1 - Math.min(1, f.hopPeakScale)) * 0.12;
          f.padBounce = Math.max(f.padBounce, 0.52 * Math.min(1, f.hopPeakScale));
        } else {
          f.squash = 1.0 + f.jumpHeight * 0.2;
        }
      } else {
        f.idleBounce = Math.max(0, f.idleBounce - safeDt * 3.4);
        const bounceSq = f.holding ? 1.04 : 1 - f.idleBounce * 0.095;
        f.squash += (bounceSq - f.squash) * Math.min(1, safeDt * 14);
      }

      // Track free player key-hold duration (fly anytime when held past ~0.11s!)
      if (this.lanePressed[i]) {
        f.holdTime += safeDt;
      } else {
        f.holdTime = 0;
      }
      const wantsFly = f.holding || (this.lanePressed[i] && f.holdTime >= 0.11);

      // Smooth wing unfurl & graceful airborne hover float (on hold notes OR free key holds!)
      const targetWing = wantsFly ? 1 : 0;
      const targetFloat = wantsFly ? 1 : 0;
      f.wingSpread += (targetWing - f.wingSpread) * Math.min(1, safeDt * (wantsFly ? 12 : 7.5));
      f.floatHeight += (targetFloat - f.floatHeight) * Math.min(1, safeDt * (wantsFly ? 9.5 : 6.5));
      if (!wantsFly && f.wingSpread < 0.01) f.wingSpread = 0;
      if (!wantsFly && f.floatHeight < 0.01) f.floatHeight = 0;

      const targetSway = Math.sin(beatPos * Math.PI + f.dancePhase * 0.5) * (isPlaying ? 0.065 : 0.032);
      f.tiltAngle += (targetSway - f.tiltAngle) * Math.min(1, safeDt * 8);
      f.spinOffset *= Math.pow(0.06, safeDt);
      f.padBounce = Math.max(0, f.padBounce - safeDt * 3.6);
      if (f.madTimer > 0) {
        f.madTimer = Math.max(0, f.madTimer - safeDt * 1.15);
      }

      f.glanceTimer -= safeDt;
      if (f.glanceTimer <= 0) {
        f.glanceTimer = 2.4 + Math.random() * 3.2;
        f.glanceTarget = (Math.random() - 0.5) * 0.28;
      }
      const targetYaw = wantsFly ? 0 : f.glanceTarget;
      f.lookYaw += (targetYaw - f.lookYaw) * Math.min(1, safeDt * 4.5);

      f.blinkTimer -= safeDt;
      if (f.blinkTimer <= 0) {
        if (f.isBlinking) {
          f.isBlinking = false;
          f.blinkTimer = 2.2 + Math.random() * 3.1;
        } else {
          f.isBlinking = true;
          f.blinkTimer = 0.13;
        }
      }
    }

    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.depression > 0) {
        n.depression = Math.max(0, n.depression - safeDt * 4.5);
      }
    }

    if (!isPlaying) return events;

    const heldLanes = [false, false, false, false];
    const nearestDistByLane = [Infinity, Infinity, Infinity, Infinity];

    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];

      if (n.holding && !n.holdCompleted) {
        const progress = Math.min(1, Math.max(0, (songTime - n.time) / Math.max(0.01, n.duration)));
        n.holdProgress = progress;
        n.depression = 0.55;

        const stillPressed = autoplay || this.lanePressed[n.lane];

        if (songTime >= n.endTime - 0.04) {
          n.holding = false;
          n.holdCompleted = true;
          this.score += Math.round(120 * this.multiplier);
          this.frogs[n.lane].holding = false;
          this.frogs[n.lane].padBounce = 0.58;
          events.push({
            lane: n.lane,
            judgment: 'perfect',
            offsetMs: 0,
            noteId: n.id,
            isHoldComplete: true,
          });
        } else if (!stillPressed && progress > 0.12) {
          n.holding = false;
          n.holdCompleted = true;
          if (progress >= 0.65) {
            this.score += Math.round(60 * this.multiplier);
          }
          this.frogs[n.lane].holding = false;
          events.push({
            lane: n.lane,
            judgment: 'good',
            offsetMs: 0,
            noteId: n.id,
            isHoldReleaseEarly: true,
          });
        } else {
          heldLanes[n.lane] = true;
        }
        continue;
      }

      if (n.hit || n.missed) continue;

      const dtToNote = n.time - songTime;
      if (dtToNote > 0 && dtToNote < nearestDistByLane[n.lane]) {
        nearestDistByLane[n.lane] = dtToNote;
      }

      if (autoplay && dtToNote <= 0.005) {
        n.hit = true;
        n.depression = 1;
        this.laneFlashes[n.lane] = 1;
        const isHold = n.duration > 0;
        this.applyJudgment(n, 'perfect', 0);

        if (isHold) {
          n.holding = true;
          n.holdProgress = 0;
          this.frogs[n.lane].holding = true;
          this.frogs[n.lane].padBounce = 0.6;
          this.triggerSympatheticNudge(n.lane, 0.5);
        } else {
          const kick = n.lane < 2 ? 0.14 : -0.14;
          this.launchFrogJump(n.lane, 0.94, 0.24, kick);
          this.triggerSympatheticNudge(n.lane, 0.8);
        }

        events.push({
          lane: n.lane,
          judgment: 'perfect',
          offsetMs: 0,
          noteId: n.id,
          isHoldStart: isHold,
        });
        continue;
      }

      if (songTime - n.time > HIT_WINDOWS.good) {
        n.missed = true;
        this.applyJudgment(n, 'miss', null);
        events.push({
          lane: n.lane,
          judgment: 'miss',
          offsetMs: null,
          noteId: n.id,
        });
      }
    }

    for (let i = 0; i < 4; i++) {
      const f = this.frogs[i];
      f.holding = heldLanes[i];
      const nd = nearestDistByLane[i];
      const targetCrouch =
        f.jumpProgress >= 0.9 && !heldLanes[i] && nd < 0.17 && nd > 0.01
          ? (1 - nd / 0.17) * 0.55
          : 0;
      f.crouch += (targetCrouch - f.crouch) * Math.min(1, safeDt * 18);
    }

    return events;
  }
}
