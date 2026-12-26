import { describe, expect, it } from 'vitest';
import { FROG_CATALOG, STARTER_SONG_IDS } from '../src/game/frogCatalog';
import {
  createDefaultState,
  equipFrogAllLanes,
  equipFrogInLane,
  getFrogUnlockProgress,
  loadProgression,
  recordRunResult,
  saveProgression,
  STORAGE_KEY,
  type StorageLike,
} from '../src/game/progressionStore';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

describe('ProgressionStore', () => {
  it('starts with only the Emerald Pond Frog unlocked on all 4 lanes', () => {
    const state = createDefaultState();
    expect(state.unlockedFrogIds).toEqual(['emerald-pond']);
    expect(state.selectedFrogId).toBe('emerald-pond');
    expect(state.selectedFrogIds).toEqual([
      'emerald-pond',
      'emerald-pond',
      'emerald-pond',
      'emerald-pond',
    ]);
    expect(FROG_CATALOG.length).toBe(8);
  });

  it('migrates legacy selectedFrogId and persists 4 different colored frogs across lanes', () => {
    const storage = createMemoryStorage();
    // Simulate legacy save with only single selectedFrogId
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        selectedFrogId: 'golden-dart',
        unlockedFrogIds: ['emerald-pond', 'golden-dart', 'mossy-bark', 'coral-glass'],
        totalSongsCleared: 2,
        lifetimeMaxCombo: 28,
        lifetimeBestScore: 14000,
        songRecords: {},
      })
    );

    const migrated = loadProgression(storage);
    expect(migrated.selectedFrogIds).toEqual([
      'golden-dart',
      'golden-dart',
      'golden-dart',
      'golden-dart',
    ]);

    // Equip 4 distinct unlocked frogs simultaneously
    expect(equipFrogInLane(migrated, 0, 'emerald-pond')).toBe(true);
    expect(equipFrogInLane(migrated, 1, 'golden-dart')).toBe(true);
    expect(equipFrogInLane(migrated, 2, 'mossy-bark')).toBe(true);
    expect(equipFrogInLane(migrated, 3, 'coral-glass')).toBe(true);
    // Locked frog cannot be equipped
    expect(equipFrogInLane(migrated, 3, 'iridescent-jewel')).toBe(false);

    saveProgression(migrated, storage);
    const reloaded = loadProgression(storage);
    expect(reloaded.selectedFrogIds).toEqual([
      'emerald-pond',
      'golden-dart',
      'mossy-bark',
      'coral-glass',
    ]);

    // Apply all helper sets all 4 slots cleanly
    expect(equipFrogAllLanes(reloaded, 'coral-glass')).toBe(true);
    expect(reloaded.selectedFrogIds).toEqual([
      'coral-glass',
      'coral-glass',
      'coral-glass',
      'coral-glass',
    ]);
  });

  it('unlocks frogs progressively on clears, combos, grades, and score thresholds', () => {
    const state = createDefaultState();

    // Autoplay does NOT unlock frogs or record clears
    const autoRes = recordRunResult(
      state,
      {
        songId: 'sunlit-ripples',
        songTitle: 'Sunlit Ripples',
        difficulty: 'normal',
        score: 25000,
        accuracy: 100,
        grade: 'S+',
        maxCombo: 90,
        counts: { perfect: 90, great: 0, good: 0, miss: 0 },
        meanOffsetMs: 0,
        completed: true,
      },
      true
    );
    expect(autoRes.newlyUnlockedFrogIds).toEqual([]);
    expect(state.totalSongsCleared).toBe(0);

    // Real run unlocks Golden Dart (1 clear), Mossy Bark (A+ grade), Coral Glass (25 combo), Midnight Obsidian (18k score)
    const realRes = recordRunResult(
      state,
      {
        songId: 'sunlit-ripples',
        songTitle: 'Sunlit Ripples',
        difficulty: 'normal',
        score: 19200,
        accuracy: 95.4,
        grade: 'S',
        maxCombo: 34,
        counts: { perfect: 30, great: 4, good: 0, miss: 0 },
        meanOffsetMs: -3.2,
        completed: true,
      },
      false
    );
    expect(realRes.isNewBest).toBe(true);
    expect(realRes.newlyUnlockedFrogIds).toContain('golden-dart');
    expect(realRes.newlyUnlockedFrogIds).toContain('mossy-bark');
    expect(realRes.newlyUnlockedFrogIds).toContain('coral-glass');
    expect(realRes.newlyUnlockedFrogIds).toContain('midnight-obsidian');

    // Clear all remaining starter songs with A+ to unlock Koi, Sapphire, and Jewel
    for (const id of STARTER_SONG_IDS.slice(1)) {
      recordRunResult(
        state,
        {
          songId: id,
          songTitle: id,
          difficulty: 'normal',
          score: 14000,
          accuracy: 94,
          grade: 'S',
          maxCombo: 22,
          counts: { perfect: 22, great: 2, good: 0, miss: 0 },
          meanOffsetMs: 1.5,
          completed: true,
        },
        false
      );
    }

    expect(state.unlockedFrogIds).toContain('koi-bullfrog');
    expect(state.unlockedFrogIds).toContain('sapphire-stream');
    expect(state.unlockedFrogIds).toContain('iridescent-jewel');
    expect(state.unlockedFrogIds.length).toBe(FROG_CATALOG.length);
  });

  it('persists unlocked frogs and settings across reloads', () => {
    const storage = createMemoryStorage();
    const state = createDefaultState();
    state.settings.audioOffsetMs = -18;
    state.settings.scrollSpeed = 720;

    recordRunResult(
      state,
      {
        songId: 'lilypad-bounce',
        songTitle: 'Lilypad Bounce',
        difficulty: 'easy',
        score: 8500,
        accuracy: 90,
        grade: 'A',
        maxCombo: 18,
        counts: { perfect: 18, great: 3, good: 1, miss: 0 },
        meanOffsetMs: 4,
        completed: true,
      },
      false
    );
    equipFrogAllLanes(state, 'golden-dart');
    saveProgression(state, storage);

    const reloaded = loadProgression(storage);
    expect(reloaded.selectedFrogId).toBe('golden-dart');
    expect(reloaded.unlockedFrogIds).toContain('golden-dart');
    expect(reloaded.unlockedFrogIds).toContain('mossy-bark');
    expect(reloaded.settings.audioOffsetMs).toBe(-18);
    expect(reloaded.settings.scrollSpeed).toBe(720);

    const koi = FROG_CATALOG.find((f) => f.id === 'koi-bullfrog')!;
    const prog = getFrogUnlockProgress(reloaded, koi);
    expect(prog.unlocked).toBe(false);
    expect(prog.current).toBe(1);
    expect(prog.target).toBe(3);
  });
});
