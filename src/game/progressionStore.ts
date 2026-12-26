import { FROG_CATALOG } from './frogCatalog';
import { compareGrades } from './simulation';
import type {
  FrogSkin,
  ProgressionState,
  RankGrade,
  RunSummary,
  SongBestRecord,
  UserSettings,
} from '../types';

export const STORAGE_KEY = 'frogify_progression_v1';

export const DEFAULT_SETTINGS: UserSettings = {
  scrollSpeed: 590,
  audioOffsetMs: 0,
  quality: 'auto',
  hitSounds: true,
  showFps: false,
  autoplay: false,
  volume: 0.85,
  keyBindings: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'],
  lastDifficulty: 'normal',
};

export function createDefaultState(): ProgressionState {
  const starterId = FROG_CATALOG[0].id;
  return {
    version: 1,
    selectedFrogId: starterId,
    selectedFrogIds: [starterId, starterId, starterId, starterId],
    unlockedFrogIds: [starterId],
    totalSongsCleared: 0,
    lifetimeMaxCombo: 0,
    lifetimeBestScore: 0,
    songRecords: {},
    settings: { ...DEFAULT_SETTINGS, keyBindings: [...DEFAULT_SETTINGS.keyBindings] as [string, string, string, string] },
  };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function loadProgression(storage?: StorageLike): ProgressionState {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return createDefaultState();

  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw) as Partial<ProgressionState>;
    const def = createDefaultState();
    const fallbackId = FROG_CATALOG[0].id;

    const unlockedSet = new Set<string>([fallbackId]);
    if (Array.isArray(parsed.unlockedFrogIds)) {
      for (const id of parsed.unlockedFrogIds) {
        if (FROG_CATALOG.some((f) => f.id === id)) unlockedSet.add(id);
      }
    }

    const legacySelected =
      parsed.selectedFrogId && unlockedSet.has(parsed.selectedFrogId)
        ? parsed.selectedFrogId
        : fallbackId;

    // Migrate cleanly from single selectedFrogId -> 4-slot selectedFrogIds tuple
    const selectedFrogIds: [string, string, string, string] = [
      legacySelected,
      legacySelected,
      legacySelected,
      legacySelected,
    ];
    if (Array.isArray(parsed.selectedFrogIds) && parsed.selectedFrogIds.length === 4) {
      for (let i = 0; i < 4; i++) {
        const cand = parsed.selectedFrogIds[i];
        selectedFrogIds[i] = typeof cand === 'string' && unlockedSet.has(cand) ? cand : fallbackId;
      }
    }

    const mergedSettings: UserSettings = {
      ...def.settings,
      ...(parsed.settings ?? {}),
      keyBindings:
        Array.isArray(parsed.settings?.keyBindings) && parsed.settings!.keyBindings.length === 4
          ? ([...parsed.settings!.keyBindings] as [string, string, string, string])
          : [...def.settings.keyBindings] as [string, string, string, string],
    };

    return {
      version: 1,
      selectedFrogId: selectedFrogIds[0],
      selectedFrogIds,
      unlockedFrogIds: Array.from(unlockedSet),
      totalSongsCleared: Math.max(0, Number(parsed.totalSongsCleared ?? 0)),
      lifetimeMaxCombo: Math.max(0, Number(parsed.lifetimeMaxCombo ?? 0)),
      lifetimeBestScore: Math.max(0, Number(parsed.lifetimeBestScore ?? 0)),
      songRecords: parsed.songRecords && typeof parsed.songRecords === 'object' ? parsed.songRecords : {},
      settings: mergedSettings,
    };
  } catch {
    return createDefaultState();
  }
}

export function equipFrogInLane(
  state: ProgressionState,
  lane: number,
  frogId: string
): boolean {
  if (lane < 0 || lane > 3) return false;
  if (!state.unlockedFrogIds.includes(frogId)) return false;
  state.selectedFrogIds[lane] = frogId;
  state.selectedFrogId = state.selectedFrogIds[0];
  return true;
}

export function equipFrogAllLanes(state: ProgressionState, frogId: string): boolean {
  if (!state.unlockedFrogIds.includes(frogId)) return false;
  state.selectedFrogIds = [frogId, frogId, frogId, frogId];
  state.selectedFrogId = frogId;
  return true;
}

export function saveProgression(state: ProgressionState, storage?: StorageLike): void {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors gracefully
  }
}

export interface UnlockProgressInfo {
  unlocked: boolean;
  current: number;
  target: number;
  percent: number;
  label: string;
}

function countDistinctClearedSongs(state: ProgressionState): number {
  return Object.values(state.songRecords).filter((r) => r.clears > 0).length;
}

function countDistinctSongsWithMinGrade(state: ProgressionState, minGrade: RankGrade): number {
  return Object.values(state.songRecords).filter(
    (r) => r.clears > 0 && compareGrades(r.bestGrade, minGrade) >= 0
  ).length;
}

export function getFrogUnlockProgress(state: ProgressionState, frog: FrogSkin): UnlockProgressInfo {
  if (state.unlockedFrogIds.includes(frog.id)) {
    return { unlocked: true, current: 1, target: 1, percent: 100, label: 'Unlocked' };
  }

  const rule = frog.rule;
  switch (rule.kind) {
    case 'starter':
      return { unlocked: true, current: 1, target: 1, percent: 100, label: 'Unlocked' };

    case 'songsCleared': {
      const current = countDistinctClearedSongs(state);
      const percent = Math.min(100, Math.round((current / rule.target) * 100));
      return {
        unlocked: current >= rule.target,
        current,
        target: rule.target,
        percent,
        label: `${Math.min(current, rule.target)} / ${rule.target} songs`,
      };
    }

    case 'gradeCount': {
      const current = countDistinctSongsWithMinGrade(state, rule.minGrade);
      const percent = Math.min(100, Math.round((current / rule.target) * 100));
      return {
        unlocked: current >= rule.target,
        current,
        target: rule.target,
        percent,
        label: `${Math.min(current, rule.target)} / ${rule.target} (${rule.minGrade}+)`,
      };
    }

    case 'maxCombo': {
      const current = state.lifetimeMaxCombo;
      const percent = Math.min(100, Math.round((current / rule.target) * 100));
      return {
        unlocked: current >= rule.target,
        current,
        target: rule.target,
        percent,
        label: `${Math.min(current, rule.target)} / ${rule.target} combo`,
      };
    }

    case 'singleScore': {
      const current = state.lifetimeBestScore;
      const percent = Math.min(100, Math.round((current / rule.target) * 100));
      return {
        unlocked: current >= rule.target,
        current,
        target: rule.target,
        percent,
        label: `${Math.min(current, rule.target).toLocaleString()} / ${rule.target.toLocaleString()}`,
      };
    }

    case 'starterGradeMastery': {
      const done = rule.starterIds.filter((id) => {
        const rec = state.songRecords[id];
        return rec && rec.clears > 0 && compareGrades(rec.bestGrade, rule.minGrade) >= 0;
      }).length;
      const altComboHit = state.lifetimeMaxCombo >= 75;
      const percent = altComboHit
        ? 100
        : Math.min(100, Math.round((done / rule.starterIds.length) * 100));
      return {
        unlocked: done >= rule.starterIds.length || altComboHit,
        current: done,
        target: rule.starterIds.length,
        percent,
        label: altComboHit
          ? 'Combo milestone reached'
          : `${done} / ${rule.starterIds.length} starter ${rule.minGrade}+`,
      };
    }
  }
}

export function evaluateNewUnlocks(state: ProgressionState): string[] {
  const newlyUnlocked: string[] = [];
  for (const frog of FROG_CATALOG) {
    if (state.unlockedFrogIds.includes(frog.id)) continue;
    const prog = getFrogUnlockProgress(state, frog);
    if (prog.unlocked) {
      state.unlockedFrogIds.push(frog.id);
      newlyUnlocked.push(frog.id);
    }
  }
  return newlyUnlocked;
}

/**
 * Records a completed song run (non-autoplay) and evaluates any new frog unlocks.
 */
export function recordRunResult(
  state: ProgressionState,
  summary: Omit<RunSummary, 'isNewBest' | 'newlyUnlockedFrogIds'>,
  isAutoplay: boolean
): { isNewBest: boolean; newlyUnlockedFrogIds: string[] } {
  if (isAutoplay) {
    return { isNewBest: false, newlyUnlockedFrogIds: [] };
  }

  const prev = state.songRecords[summary.songId];
  const roundedScore = Math.round(summary.score);
  const isNewBest = !prev || roundedScore > prev.bestScore;

  const updatedRecord: SongBestRecord = prev
    ? {
        ...prev,
        bestScore: Math.max(prev.bestScore, roundedScore),
        bestAccuracy: Math.max(prev.bestAccuracy, summary.accuracy),
        bestGrade:
          compareGrades(summary.grade, prev.bestGrade) > 0 ? summary.grade : prev.bestGrade,
        bestCombo: Math.max(prev.bestCombo, summary.maxCombo),
        clears: prev.clears + (summary.completed ? 1 : 0),
        difficultyCleared: { ...prev.difficultyCleared },
        lastPlayedAt: new Date().toISOString(),
      }
    : {
        songId: summary.songId,
        bestScore: roundedScore,
        bestAccuracy: summary.accuracy,
        bestGrade: summary.grade,
        bestCombo: summary.maxCombo,
        clears: summary.completed ? 1 : 0,
        difficultyCleared: {},
        lastPlayedAt: new Date().toISOString(),
      };

  if (summary.completed) {
    const prevDiffGrade = updatedRecord.difficultyCleared[summary.difficulty];
    if (!prevDiffGrade || compareGrades(summary.grade, prevDiffGrade) > 0) {
      updatedRecord.difficultyCleared[summary.difficulty] = summary.grade;
    }
    state.totalSongsCleared += 1;
  }

  state.songRecords[summary.songId] = updatedRecord;
  state.lifetimeMaxCombo = Math.max(state.lifetimeMaxCombo, summary.maxCombo);
  state.lifetimeBestScore = Math.max(state.lifetimeBestScore, roundedScore);

  const newlyUnlockedFrogIds = evaluateNewUnlocks(state);
  return { isNewBest, newlyUnlockedFrogIds };
}
