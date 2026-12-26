export type Difficulty = 'easy' | 'normal' | 'hard';

export type RankGrade = 'S+' | 'S' | 'A' | 'B' | 'C' | 'D';

export type JudgmentType = 'perfect' | 'great' | 'good' | 'miss';

export type GraphicsQuality = 'auto' | 'low' | 'medium' | 'high';

export type ResolvedQuality = 'low' | 'medium' | 'high';

export type LaneIndex = 0 | 1 | 2 | 3;

export interface BeatmapNote {
  /** Hit time in seconds from track start */
  time: number;
  /** Lane index 0..3 */
  lane: LaneIndex;
  /** Optional hold duration in seconds (> 0 for sustained float pad) */
  duration?: number;
  /** Optional onset strength metadata */
  strength?: number;
}

export interface GeneratedBeatmap {
  schemaVersion: '2.0';
  bpm: number;
  difficulty: Difficulty;
  noteCount: number;
  notes: BeatmapNote[];
}

export interface SongCharts {
  easy: GeneratedBeatmap;
  normal: GeneratedBeatmap;
  hard: GeneratedBeatmap;
}

export interface SongMeta {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  durationSec: number;
  mood: string;
  accentColor: string;
  source: 'builtin' | 'youtube' | 'local';
  audioUrl: string;
  thumbnailUrl?: string;
  difficultyRatings: Record<Difficulty, number>;
  chartsUrl?: string;
  videoId?: string;
}

export interface StarterManifest {
  version: string;
  songs: SongMeta[];
}

export interface RuntimeNote {
  id: number;
  time: number;
  lane: LaneIndex;
  duration: number;
  endTime: number;
  padVariant: number;
  hit: boolean;
  missed: boolean;
  holding: boolean;
  holdCompleted: boolean;
  holdProgress: number;
  judgment?: JudgmentType;
  hitOffsetMs?: number;
  depression: number;
}

export interface FrogPalette {
  bodyBase: string;
  bodyHighlight: string;
  bodyShadow: string;
  belly: string;
  limbDark: string;
  patternColor: string;
  patternStyle: 'classic' | 'dart' | 'moss' | 'glass' | 'koi' | 'obsidian' | 'sapphire' | 'jewel';
  eyeIris: string;
  eyeHighlight: string;
  specularTint: string;
  rippleColor: string;
  dropletColor: string;
  glowColor: string;
}

export type UnlockRule =
  | { kind: 'starter' }
  | { kind: 'songsCleared'; target: number }
  | { kind: 'gradeCount'; minGrade: RankGrade; target: number }
  | { kind: 'maxCombo'; target: number }
  | { kind: 'singleScore'; target: number }
  | { kind: 'starterGradeMastery'; minGrade: RankGrade; starterIds: string[] };

export interface FrogSkin {
  id: string;
  name: string;
  species: string;
  rarity: 'Common' | 'Uncommon' | 'Rare' | 'Epic' | 'Mythic';
  description: string;
  unlockText: string;
  rule: UnlockRule;
  palette: FrogPalette;
}

export interface SongBestRecord {
  songId: string;
  bestScore: number;
  bestAccuracy: number;
  bestGrade: RankGrade;
  bestCombo: number;
  clears: number;
  difficultyCleared: Partial<Record<Difficulty, RankGrade>>;
  lastPlayedAt: string;
}

export interface UserSettings {
  scrollSpeed: number;
  audioOffsetMs: number;
  quality: GraphicsQuality;
  hitSounds: boolean;
  showFps: boolean;
  autoplay: boolean;
  volume: number;
  keyBindings: [string, string, string, string];
  lastDifficulty: Difficulty;
}

export interface ProgressionState {
  version: 1;
  selectedFrogId: string;
  selectedFrogIds: [string, string, string, string];
  unlockedFrogIds: string[];
  totalSongsCleared: number;
  lifetimeMaxCombo: number;
  lifetimeBestScore: number;
  songRecords: Record<string, SongBestRecord>;
  settings: UserSettings;
}

export interface RunSummary {
  songId: string;
  songTitle: string;
  difficulty: Difficulty;
  score: number;
  accuracy: number;
  grade: RankGrade;
  maxCombo: number;
  counts: Record<JudgmentType, number>;
  meanOffsetMs: number;
  completed: boolean;
  isNewBest: boolean;
  newlyUnlockedFrogIds: string[];
}

export interface HitErrorTick {
  offsetMs: number;
  judgment: JudgmentType;
}

export interface JudgmentBannerState {
  text: string;
  subtext: string;
  judgment: JudgmentType;
  alpha: number;
  age: number;
}
