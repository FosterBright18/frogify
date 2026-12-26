import { describe, expect, it } from 'vitest';
import {
  classifyHitOffset,
  computeAccuracy,
  computeGrade,
  HIT_WINDOWS,
  RhythmSimulation,
} from '../src/game/simulation';

describe('RhythmSimulation', () => {
  it('classifies hit windows accurately', () => {
    expect(classifyHitOffset(0.01)).toBe('perfect');
    expect(classifyHitOffset(HIT_WINDOWS.perfect)).toBe('perfect');
    expect(classifyHitOffset(0.055)).toBe('great');
    expect(classifyHitOffset(0.11)).toBe('good');
    expect(classifyHitOffset(0.16)).toBeNull();
  });

  it('tracks combo, multiplier, accuracy, and rank grades', () => {
    const sim = new RhythmSimulation();
    sim.loadNotes([
      { time: 1.0, lane: 0 },
      { time: 1.5, lane: 1 },
      { time: 2.0, lane: 2 },
    ]);

    const h1 = sim.pressLane(0, 1.005, true);
    expect(h1?.judgment).toBe('perfect');
    expect(sim.combo).toBe(1);

    const h2 = sim.pressLane(1, 1.56, true);
    expect(h2?.judgment).toBe('great');
    expect(sim.combo).toBe(2);

    const events = sim.step(0.016, 2.2, true, false);
    expect(events.some((e) => e.judgment === 'miss')).toBe(true);
    expect(sim.combo).toBe(0);
    expect(sim.maxCombo).toBe(2);

    expect(computeAccuracy(sim.counts)).toBeCloseTo(((1.0 + 0.72 + 0) / 3) * 100, 1);
    expect(computeGrade(98.5, 0)).toBe('S+');
    expect(computeGrade(95, 1)).toBe('S');
    expect(computeGrade(88, 2)).toBe('A');
    expect(computeGrade(78, 3)).toBe('B');
    expect(computeGrade(68, 4)).toBe('C');
    expect(computeGrade(50, 5)).toBe('D');
  });

  it('keeps frogs grounded with gentle bounce when idle (no automatic idle jumping)', () => {
    const sim = new RhythmSimulation();
    sim.loadNotes([], 120);

    let sawIdleBounce = false;
    for (let i = 0; i < 60; i++) {
      sim.step(0.05, i * 0.05, false, false);
      for (const f of sim.frogs) {
        expect(f.jumpHeight).toBe(0);
        expect(f.jumpProgress).toBe(1);
        if (f.idleBounce > 0 || f.padBounce > 0) sawIdleBounce = true;
      }
    }
    expect(sawIdleBounce).toBe(true);
  });

  it('unfurls frog wings and floats smoothly above the lilypad during hold notes', () => {
    const sim = new RhythmSimulation();
    sim.loadNotes([{ time: 1.0, lane: 2, duration: 0.6 }]);

    const start = sim.pressLane(2, 1.0, true);
    expect(start?.isHoldStart).toBe(true);
    expect(sim.notes[0].holding).toBe(true);
    expect(sim.frogs[2].holding).toBe(true);

    // Advance several frames -> wings unfurl & frog lifts up floating
    for (let i = 0; i < 8; i++) {
      sim.step(0.03, 1.03 + i * 0.03, true, false);
    }
    expect(sim.frogs[2].wingSpread).toBeGreaterThan(0.8);
    expect(sim.frogs[2].floatHeight).toBeGreaterThan(0.75);

    // Complete hold -> frog stops holding and gently drifts back down with folded wings
    const endEvents = sim.step(0.02, 1.6, true, false);
    expect(endEvents.some((e) => e.isHoldComplete)).toBe(true);
    expect(sim.notes[0].holdCompleted).toBe(true);
    expect(sim.frogs[2].holding).toBe(false);
    expect(sim.score).toBeGreaterThan(300);

    // Player lets go -> frog folds wings and drifts gently back down
    sim.releaseLane(2);
    for (let i = 0; i < 20; i++) {
      sim.step(0.05, 1.65 + i * 0.05, true, false);
    }
    expect(sim.frogs[2].wingSpread).toBe(0);
    expect(sim.frogs[2].floatHeight).toBe(0);
  });

  it('folds wings and lands gracefully on early hold release', () => {
    const sim = new RhythmSimulation();
    sim.loadNotes([{ time: 1.0, lane: 1, duration: 0.8 }]);

    sim.pressLane(1, 1.0, true);
    for (let i = 0; i < 6; i++) {
      sim.step(0.03, 1.03 + i * 0.03, true, false);
    }
    sim.releaseLane(1);

    const earlyEvents = sim.step(0.02, 1.25, true, false);
    expect(earlyEvents.some((e) => e.isHoldReleaseEarly)).toBe(true);
    expect(sim.frogs[1].holding).toBe(false);
  });

  it('marks the frog mad on both empty off-note jumps and missed notes', () => {
    const sim = new RhythmSimulation();
    sim.loadNotes([{ time: 2.0, lane: 2 }], 120);

    // Incorrect empty jump during gameplay triggers madTimer
    expect(sim.pressLane(0, 0.5, true)).toBeNull();
    expect(sim.frogs[0].madTimer).toBe(1.0);

    // Missing note on lane 2 triggers madTimer
    sim.step(0.02, 2.2, true, false);
    expect(sim.frogs[2].madTimer).toBe(1.0);

    // Decays smoothly back to calm
    for (let i = 0; i < 30; i++) {
      sim.step(0.05, 2.25 + i * 0.05, true, false);
    }
    expect(sim.frogs[0].madTimer).toBe(0);
    expect(sim.frogs[2].madTimer).toBe(0);
  });

  it('lets the player freely jump and fly with wings anytime without a note', () => {
    const sim = new RhythmSimulation();
    sim.loadNotes([], 120);

    // Dry tap triggers a full joyful jump
    const hit = sim.pressLane(0, 0.5, true);
    expect(hit).toBeNull();
    expect(sim.frogs[0].jumpProgress).toBe(0);
    sim.step(0.05, 0.55, true, false);
    expect(sim.frogs[0].jumpHeight).toBeGreaterThan(0);

    // Holding down the button without a note unfurls wings & floats
    for (let i = 0; i < 12; i++) {
      sim.step(0.04, 0.6 + i * 0.04, true, false);
    }
    expect(sim.frogs[0].wingSpread).toBeGreaterThan(0.8);
    expect(sim.frogs[0].floatHeight).toBeGreaterThan(0.75);

    // Releasing glides back down and folds wings
    sim.releaseLane(0);
    for (let i = 0; i < 20; i++) {
      sim.step(0.05, 1.2 + i * 0.05, true, false);
    }
    expect(sim.frogs[0].wingSpread).toBe(0);
    expect(sim.frogs[0].floatHeight).toBe(0);
  });

  it('jumps only the hit lane frog while neighbors stay grounded with subtle nudge', () => {
    const sim = new RhythmSimulation();
    sim.loadNotes([{ time: 1.0, lane: 3 }], 120);
    sim.pressLane(3, 1.0, true);
    expect(sim.frogs[3].jumpProgress).toBe(0);
    // Neighbor frogs stay firmly grounded on their lilypads
    expect(sim.frogs[2].jumpProgress).toBe(1);
    expect(sim.frogs[2].jumpHeight).toBe(0);
    expect(sim.frogs[2].idleBounce).toBeGreaterThan(0);

    sim.step(0.05, 1.05, true, false);
    expect(sim.frogs[3].jumpHeight).toBeGreaterThan(0);
  });
});
