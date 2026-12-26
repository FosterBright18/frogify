import { AudioEngine } from '../audio/audioEngine';
import { generateAllDifficulties } from '../audio/beatmapGenerator';
import { FROG_CATALOG, getFrogById } from '../game/frogCatalog';
import {
  equipFrogAllLanes,
  equipFrogInLane,
  getFrogUnlockProgress,
  loadProgression,
  recordRunResult,
  saveProgression,
} from '../game/progressionStore';
import { RhythmSimulation } from '../game/simulation';
import { formatKeyLabel, InputManager } from '../input/inputManager';
import { renderFrogPreview } from '../render/assetBaker';
import { PondRenderer } from '../render/pondRenderer';
import { sharedFrogPreview3D } from '../render3d/frogPreview3d';
import { PondSceneRenderer3D, type KeyProjection } from '../render3d/pondSceneRenderer';
import type {
  Difficulty,
  GraphicsQuality,
  LaneIndex,
  ProgressionState,
  ResolvedQuality,
  SongCharts,
  SongMeta,
  StarterManifest,
} from '../types';

interface UnifiedRenderer {
  setFrogSkin: (skin: ReturnType<typeof getFrogById>) => void;
  setFrogSkins: (skins: [ReturnType<typeof getFrogById>, ReturnType<typeof getFrogById>, ReturnType<typeof getFrogById>, ReturnType<typeof getFrogById>]) => void;
  setKeyBindings: (codes: [string, string, string, string]) => void;
  setQuality: (q: GraphicsQuality) => void;
  setShowFps: (show: boolean) => void;
  clearEffects: () => void;
  resize: () => void;
  hitTestLane: (x: number, y: number) => LaneIndex | null;
  onHitEvents: (events: ReturnType<RhythmSimulation['step']>) => void;
  spawnAmbientTapRipple: (lane: LaneIndex) => void;
  render: (
    dt: number,
    sim: RhythmSimulation,
    songTime: number,
    scrollSpeed: number,
    bass: number,
    mid: number,
    isPlaying: boolean,
    frameMs: number
  ) => {
    fps: number;
    frameMs: number;
    activeNotes: number;
    quality: ResolvedQuality;
    drawCalls?: number;
    triangles?: number;
    mode?: '3d' | '2d';
  };
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing DOM element: #${id}`);
  return node as T;
}

const JUDGMENT_COLORS: Record<string, string> = {
  perfect: '#f6ecc4',
  great: '#b9ead3',
  good: '#b9dfea',
  miss: '#e8a4a0',
};

export class FrogifyApp {
  private audio = new AudioEngine();
  private sim = new RhythmSimulation();
  private state: ProgressionState;
  private renderer: UnifiedRenderer;
  private using3D = false;
  private input: InputManager;
  private keyEls: HTMLElement[] = [];

  private starterSongs: SongMeta[] = [];
  private youtubeSongs: SongMeta[] = [];
  private chartsCache = new Map<string, SongCharts>();

  private activeSong: SongMeta | null = null;
  private activeDifficulty: Difficulty;
  private selectedLockerLane = 0;
  private runFinished = false;
  private modalOpen: string | null = null;
  private lastFramePerf = performance.now();
  private hudTick = 0;

  private ytReady = false;
  private ytHint = 'winget install yt-dlp.yt-dlp Gyan.FFmpeg';

  constructor() {
    this.state = loadProgression();
    this.activeDifficulty = this.state.settings.lastDifficulty || 'normal';

    this.keyEls = Array.from(document.querySelectorAll('.lane-key')) as HTMLElement[];

    const canvas = el<HTMLCanvasElement>('pondCanvas');
    const initialSkins = this.getSelectedSkins();

    this.renderer = this.createRendererWithFallback(canvas, initialSkins);
    this.renderer.setKeyBindings(this.state.settings.keyBindings);
    this.renderer.setQuality(this.state.settings.quality);

    this.audio.setVolume(this.state.settings.volume);
    this.audio.setHitSoundsEnabled(this.state.settings.hitSounds);

    this.input = new InputManager(
      canvas,
      this.state.settings.keyBindings,
      (x, y) => this.renderer.hitTestLane(x, y),
      {
        onLanePress: (lane) => this.handleLanePress(lane),
        onLaneRelease: (lane) => this.sim.releaseLane(lane),
        onTogglePlay: () => this.togglePlayPause(),
        onRestart: () => this.restartSong(true),
        onEscape: () => this.handleEscape(),
      }
    );

    window.addEventListener('resize', () => this.renderer.resize());

    this.bindUI();
    this.syncSettingsUI();
    this.updateMenuMeta();
    this.updateLiveHud();

    void this.loadStarterManifest();
    void this.checkYouTubeHealth();
    void this.refreshYouTubeLibrary();

    requestAnimationFrame((t) => this.loop(t));
  }

  private getSelectedSkins(): [
    ReturnType<typeof getFrogById>,
    ReturnType<typeof getFrogById>,
    ReturnType<typeof getFrogById>,
    ReturnType<typeof getFrogById>,
  ] {
    const ids = this.state.selectedFrogIds;
    return [getFrogById(ids[0]), getFrogById(ids[1]), getFrogById(ids[2]), getFrogById(ids[3])];
  }

  private createRendererWithFallback(
    canvas: HTMLCanvasElement,
    initialSkins: [
      ReturnType<typeof getFrogById>,
      ReturnType<typeof getFrogById>,
      ReturnType<typeof getFrogById>,
      ReturnType<typeof getFrogById>,
    ]
  ): UnifiedRenderer {
    try {
      if (typeof WebGL2RenderingContext === 'undefined') {
        throw new Error('WebGL2 unavailable');
      }

      const r3d = new PondSceneRenderer3D(canvas, initialSkins[0], {
        initialSkins,
        onKeyProjections: (coords) => this.updateProjectedKeys(coords),
        onContextLost: () => {
          console.warn('WebGL2 context lost; falling back to 2D Canvas renderer.');
          r3d.dispose();
          this.switchTo2DFallback(this.getSelectedSkins());
        },
      });
      this.using3D = true;
      el('laneKeysLayer').classList.remove('hidden');
      el('statRendererMode').textContent = 'WebGL2 3D';
      return r3d;
    } catch {
      this.using3D = false;
      el('laneKeysLayer').classList.add('hidden');
      el('statRendererMode').textContent = 'Canvas 2D';
      const r2d = new PondRenderer(canvas, initialSkins[0]);
      r2d.setFrogSkins(initialSkins);
      return r2d;
    }
  }

  private switchTo2DFallback(
    skins: [
      ReturnType<typeof getFrogById>,
      ReturnType<typeof getFrogById>,
      ReturnType<typeof getFrogById>,
      ReturnType<typeof getFrogById>,
    ]
  ): void {
    const oldCanvas = el<HTMLCanvasElement>('pondCanvas');
    const freshCanvas = oldCanvas.cloneNode(false) as HTMLCanvasElement;
    oldCanvas.parentElement?.replaceChild(freshCanvas, oldCanvas);

    this.using3D = false;
    el('laneKeysLayer').classList.add('hidden');
    el('statRendererMode').textContent = 'Canvas 2D';
    const r2d = new PondRenderer(freshCanvas, skins[0]);
    r2d.setFrogSkins(skins);
    this.renderer = r2d;
    this.renderer.setKeyBindings(this.state.settings.keyBindings);
    this.renderer.setQuality(this.state.settings.quality);

    this.input.destroy();
    this.input = new InputManager(
      freshCanvas,
      this.state.settings.keyBindings,
      (x, y) => this.renderer.hitTestLane(x, y),
      {
        onLanePress: (lane) => this.handleLanePress(lane),
        onLaneRelease: (lane) => this.sim.releaseLane(lane),
        onTogglePlay: () => this.togglePlayPause(),
        onRestart: () => this.restartSong(true),
        onEscape: () => this.handleEscape(),
      }
    );
  }

  private updateProjectedKeys(coords: KeyProjection[]): void {
    for (let i = 0; i < coords.length && i < this.keyEls.length; i++) {
      const c = coords[i];
      const node = this.keyEls[i];
      node.textContent = c.label;
      node.style.transform = `translate3d(${c.x.toFixed(1)}px, ${c.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      node.classList.toggle('active', c.active);
    }
  }

  private handleEscape(): void {
    if (this.modalOpen) {
      this.closeAllModals();
    } else {
      this.openModal('menuDrawer');
    }
  }

  private bindUI(): void {
    el('btnMenuToggle').addEventListener('click', () => {
      if (this.modalOpen === 'menuDrawer') {
        this.closeAllModals();
      } else {
        this.openModal('menuDrawer');
      }
    });

    el('btnPlayPause').addEventListener('click', () => {
      this.togglePlayPause();
      if (this.audio.isPlaying) this.closeAllModals();
    });
    el('btnRestart').addEventListener('click', () => {
      this.closeAllModals();
      this.restartSong(true);
    });

    el('btnOpenLibrary').addEventListener('click', () => this.openModal('libraryModal'));
    el('btnOpenLocker').addEventListener('click', () => {
      this.renderFrogLocker();
      this.openModal('lockerModal');
    });
    el('btnOpenSettings').addEventListener('click', () => this.openModal('settingsDrawer'));
    el('btnBackToMenu').addEventListener('click', () => this.openModal('menuDrawer'));

    el('btnHeroQuickPlay').addEventListener('click', () => {
      const first = this.starterSongs[0];
      if (first) void this.startSong(first, this.activeDifficulty);
    });
    el('btnHeroLibrary').addEventListener('click', () => this.openModal('libraryModal'));
    el('btnHeroLocker').addEventListener('click', () => {
      this.renderFrogLocker();
      this.openModal('lockerModal');
    });

    // Per-lane frog slot selector in Frog Locker
    document.querySelectorAll('.lane-slot-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedLockerLane = Number((btn as HTMLElement).dataset.slot) || 0;
        this.renderFrogLocker();
      });
    });

    el('btnApplyFrogAll').addEventListener('click', () => {
      const frogId = this.state.selectedFrogIds[this.selectedLockerLane];
      if (equipFrogAllLanes(this.state, frogId)) {
        saveProgression(this.state);
        this.renderer.setFrogSkins(this.getSelectedSkins());
        this.renderFrogLocker();
      }
    });

    el('backdrop').addEventListener('click', () => this.closeAllModals());
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => this.closeAllModals());
    });

    document.querySelectorAll('.diff-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const diff = (btn as HTMLElement).dataset.difficulty as Difficulty;
        this.activeDifficulty = diff;
        this.state.settings.lastDifficulty = diff;
        saveProgression(this.state);
        this.updateDifficultyTabs();
        this.renderStarterSongs();
        this.updateMenuMeta();
      });
    });

    el('btnResReplay').addEventListener('click', () => {
      this.closeAllModals();
      this.restartSong(true);
    });
    el('btnResLibrary').addEventListener('click', () => this.openModal('libraryModal'));
    el('btnResLocker').addEventListener('click', () => {
      this.renderFrogLocker();
      this.openModal('lockerModal');
    });

    el('btnYtImport').addEventListener('click', () => void this.handleYouTubeImport());
    el<HTMLInputElement>('ytUrlInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void this.handleYouTubeImport();
      }
    });

    const fileInput = el<HTMLInputElement>('localFileInput');
    const dropZone = el('localDropZone');
    fileInput.addEventListener('change', (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) void this.handleLocalFile(f);
      fileInput.value = '';
    });
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('dragover');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('dragover');
      const f = e.dataTransfer?.files?.[0];
      if (f) void this.handleLocalFile(f);
    });

    document.querySelectorAll('#qualitySegment button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = (btn as HTMLElement).dataset.quality as GraphicsQuality;
        this.state.settings.quality = q;
        saveProgression(this.state);
        this.renderer.setQuality(q);
        this.syncSettingsUI();
      });
    });

    const sScroll = el<HTMLInputElement>('sliderScrollSpeed');
    sScroll.addEventListener('input', () => {
      this.state.settings.scrollSpeed = Number(sScroll.value);
      el('valScrollSpeed').textContent = `${sScroll.value} px/s`;
      saveProgression(this.state);
    });

    const sOffset = el<HTMLInputElement>('sliderAudioOffset');
    sOffset.addEventListener('input', () => {
      this.state.settings.audioOffsetMs = Number(sOffset.value);
      el('valAudioOffset').textContent = `${sOffset.value} ms`;
      saveProgression(this.state);
    });

    const sVol = el<HTMLInputElement>('sliderVolume');
    sVol.addEventListener('input', () => {
      const v = Number(sVol.value) / 100;
      this.state.settings.volume = v;
      this.audio.setVolume(v);
      el('valVolume').textContent = `${sVol.value}%`;
      saveProgression(this.state);
    });

    const chkHits = el<HTMLInputElement>('chkHitSounds');
    chkHits.addEventListener('change', () => {
      this.state.settings.hitSounds = chkHits.checked;
      this.audio.setHitSoundsEnabled(chkHits.checked);
      saveProgression(this.state);
    });

    const chkAuto = el<HTMLInputElement>('chkAutoplay');
    chkAuto.addEventListener('change', () => {
      this.state.settings.autoplay = chkAuto.checked;
      saveProgression(this.state);
    });

    document.querySelectorAll('.keybind-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const lane = Number((btn as HTMLElement).dataset.lane);
        document.querySelectorAll('.keybind-btn').forEach((b) => b.classList.remove('listening'));
        btn.classList.add('listening');
        const kbd = btn.querySelector('kbd');
        if (kbd) kbd.textContent = '...';

        const code = await this.input.waitForNextKey();
        btn.classList.remove('listening');
        if (code !== 'Escape') {
          this.state.settings.keyBindings[lane] = code;
          this.input.setBindings(this.state.settings.keyBindings);
          this.renderer.setKeyBindings(this.state.settings.keyBindings);
          saveProgression(this.state);
        }
        this.syncSettingsUI();
      });
    });
  }

  private syncSettingsUI(): void {
    const s = this.state.settings;
    el<HTMLInputElement>('sliderScrollSpeed').value = String(s.scrollSpeed);
    el('valScrollSpeed').textContent = `${s.scrollSpeed} px/s`;
    el<HTMLInputElement>('sliderAudioOffset').value = String(s.audioOffsetMs);
    el('valAudioOffset').textContent = `${s.audioOffsetMs} ms`;
    el<HTMLInputElement>('sliderVolume').value = String(Math.round(s.volume * 100));
    el('valVolume').textContent = `${Math.round(s.volume * 100)}%`;
    el<HTMLInputElement>('chkHitSounds').checked = s.hitSounds;
    el<HTMLInputElement>('chkAutoplay').checked = s.autoplay;
    el('valQuality').textContent = s.quality[0].toUpperCase() + s.quality.slice(1);

    document.querySelectorAll('#qualitySegment button').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.quality === s.quality);
    });

    document.querySelectorAll('.keybind-btn').forEach((btn) => {
      const lane = Number((btn as HTMLElement).dataset.lane);
      const kbd = btn.querySelector('kbd');
      if (kbd) kbd.textContent = formatKeyLabel(s.keyBindings[lane]);
    });

    this.updateDifficultyTabs();
  }

  private updateDifficultyTabs(): void {
    document.querySelectorAll('.diff-tab').forEach((btn) => {
      btn.classList.toggle(
        'active',
        (btn as HTMLElement).dataset.difficulty === this.activeDifficulty
      );
    });
  }

  private openModal(id: string): void {
    this.closeAllModals(false);
    if (id === 'libraryModal') this.renderStarterSongs();
    this.modalOpen = id;
    el('backdrop').classList.add('open');
    el(id).classList.add('open');
    this.input.setEnabled(false);
    if (this.audio.isPlaying && id !== 'settingsDrawer') {
      this.audio.pause();
      el('btnPlayPause').textContent = 'RESUME';
    }
    this.updateMenuMeta();
  }

  private closeAllModals(resumeInput = true): void {
    this.modalOpen = null;
    el('backdrop').classList.remove('open');
    ['menuDrawer', 'libraryModal', 'lockerModal', 'resultsModal', 'settingsDrawer'].forEach((id) => {
      el(id).classList.remove('open');
    });
    if (resumeInput) this.input.setEnabled(true);
  }

  private updateMenuMeta(): void {
    el('menuLockerMeta').textContent = `${this.state.unlockedFrogIds.length} / ${FROG_CATALOG.length}`;
    el('menuDiffMeta').textContent =
      this.activeDifficulty[0].toUpperCase() + this.activeDifficulty.slice(1);
    el('menuTrackLabel').textContent = this.activeSong
      ? `${this.activeSong.title} · ${this.activeSong.bpm} BPM`
      : 'No song selected';
  }

  private async loadStarterManifest(): Promise<void> {
    try {
      const res = await fetch('./songs/manifest.json');
      const data = (await res.json()) as StarterManifest;
      this.starterSongs = data.songs.map((s) => ({
        ...s,
        audioUrl: s.audioUrl.startsWith('/songs/') ? `.${s.audioUrl}` : s.audioUrl,
        chartsUrl: s.chartsUrl?.startsWith('/songs/') ? `.${s.chartsUrl}` : s.chartsUrl,
      }));
      this.renderStarterSongs();
    } catch {
      el('starterSongList').innerHTML =
        '<div class="yt-feedback">Could not load built-in starter songs.</div>';
    }
  }

  private renderStarterSongs(): void {
    const list = el('starterSongList');
    list.innerHTML = '';

    for (const song of this.starterSongs) {
      const rec = this.state.songRecords[song.id];
      const rating = song.difficultyRatings[this.activeDifficulty];
      const row = document.createElement('div');
      row.className = 'song-row';

      row.innerHTML = `
        <div class="song-accent" style="background:${song.accentColor}"></div>
        <div class="song-info">
          <div class="song-title">${escapeHtml(song.title)}</div>
          <div class="song-meta">${escapeHtml(song.mood)} · ${song.bpm} BPM · ${formatDuration(song.durationSec)} · Lv ${rating}</div>
        </div>
        <div class="song-best">
          ${rec ? `<strong>${rec.bestGrade}</strong> · ${rec.bestScore.toLocaleString()}` : '—'}
        </div>
        <button class="btn btn-primary">PLAY</button>
      `;

      row.querySelector('button')!.addEventListener('click', () => {
        void this.startSong(song, this.activeDifficulty);
      });
      list.appendChild(row);
    }
  }

  private async checkYouTubeHealth(): Promise<void> {
    const status = el('ytStatusText');
    try {
      const res = await fetch('/api/health');
      if (!res.ok) throw new Error('offline');
      const data = await res.json();
      this.ytReady = Boolean(data.youtubeImportReady);
      if (data.installHints?.windows) this.ytHint = data.installHints.windows;
      if (this.ytReady) {
        status.textContent = 'Ready';
        status.className = 'status-text ok';
      } else {
        const missing = [];
        if (!data.ytDlp?.available) missing.push('yt-dlp');
        if (!data.ffmpeg?.available) missing.push('ffmpeg');
        status.textContent = `Needs ${missing.join(' + ')}`;
        status.className = 'status-text';
      }
    } catch {
      this.ytReady = false;
      status.textContent = 'Server offline';
      status.className = 'status-text err';
    }
  }

  private async refreshYouTubeLibrary(): Promise<void> {
    try {
      const res = await fetch('/api/youtube/library');
      if (!res.ok) return;
      const data = (await res.json()) as { songs: SongMeta[] };
      this.youtubeSongs = data.songs || [];
      this.renderCachedYouTubeSongs();
    } catch {
      // Optional backend
    }
  }

  private renderCachedYouTubeSongs(): void {
    const wrap = el('ytCachedList');
    wrap.innerHTML = '';
    for (const song of this.youtubeSongs) {
      const item = document.createElement('div');
      item.className = 'yt-cached-item';
      item.innerHTML = `
        <span title="${escapeHtml(song.title)}">${escapeHtml(song.title)}</span>
        <button class="btn" style="padding:5px 10px;font-size:0.68rem;">PLAY</button>
      `;
      item.querySelector('button')!.addEventListener('click', () => {
        void this.startSong(song, this.activeDifficulty);
      });
      wrap.appendChild(item);
    }
  }

  private showYtFeedback(msg: string, ok = false): void {
    const box = el('ytFeedback');
    box.textContent = msg;
    box.className = ok ? 'yt-feedback ok' : 'yt-feedback';
  }

  private async handleYouTubeImport(): Promise<void> {
    const input = el<HTMLInputElement>('ytUrlInput');
    const url = input.value.trim();
    const btn = el<HTMLButtonElement>('btnYtImport');
    const progWrap = el('ytProgressWrap');
    const progBar = el('ytProgressBar');
    const progMsg = el('ytProgressMsg');

    el('ytFeedback').classList.add('hidden');
    if (!url) {
      this.showYtFeedback('Paste a YouTube video link first.');
      return;
    }

    btn.disabled = true;
    try {
      const res = await fetch('/api/youtube/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (data.error === 'MISSING_BINARIES') {
          this.showYtFeedback(
            `${data.message} Windows: ${data.installHints?.windows || this.ytHint}`
          );
        } else {
          this.showYtFeedback(data.message || 'Could not import that link.');
        }
        btn.disabled = false;
        return;
      }

      if (data.cached && data.song) {
        this.showYtFeedback(`Loaded from cache: ${data.song.title}`, true);
        await this.refreshYouTubeLibrary();
        await this.startSong(data.song, this.activeDifficulty);
        btn.disabled = false;
        return;
      }

      progWrap.classList.remove('hidden');
      progBar.style.width = '10%';
      progMsg.textContent = 'Starting download...';

      const es = new EventSource(`/api/youtube/progress/${data.jobId}`);
      es.onmessage = async (event) => {
        const msg = JSON.parse(event.data);
        if (typeof msg.percent === 'number') {
          progBar.style.width = `${msg.percent}%`;
        }
        if (msg.message) progMsg.textContent = msg.message;

        if (msg.stage === 'error') {
          es.close();
          progWrap.classList.add('hidden');
          this.showYtFeedback(msg.message || 'Import failed.');
          btn.disabled = false;
        } else if (msg.stage === 'done' && msg.song) {
          es.close();
          progWrap.classList.add('hidden');
          input.value = '';
          this.showYtFeedback(`Loaded: ${msg.song.title}`, true);
          await this.refreshYouTubeLibrary();
          await this.startSong(msg.song, this.activeDifficulty);
          btn.disabled = false;
        }
      };
      es.onerror = () => {
        es.close();
        progWrap.classList.add('hidden');
        this.showYtFeedback('Lost connection to import server.');
        btn.disabled = false;
      };
    } catch {
      this.showYtFeedback('Import server offline. Run npm run dev:full or drop a local audio file.');
      btn.disabled = false;
    }
  }

  private async handleLocalFile(file: File): Promise<void> {
    const fb = el('localFeedback');
    fb.textContent = `Analyzing ${file.name}...`;
    fb.className = 'yt-feedback ok';

    try {
      const buf = await this.audio.loadFromFile(file);
      const charts = generateAllDifficulties(buf);
      const title = file.name.replace(/\.[^/.]+$/, '');
      const song: SongMeta = {
        id: `local-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`,
        title,
        artist: 'Local File',
        bpm: charts.normal.bpm,
        durationSec: buf.duration,
        mood: 'Local Audio',
        accentColor: '#9fd6b0',
        source: 'local',
        audioUrl: '',
        difficultyRatings: { easy: 3, normal: 5, hard: 7 },
      };
      this.chartsCache.set(song.id, charts);
      this.activeSong = song;
      this.runFinished = false;
      this.sim.loadNotes(charts[this.activeDifficulty].notes, charts[this.activeDifficulty].bpm);
      this.renderer.clearEffects();
      el('heroOverlay').classList.add('hidden');
      this.closeAllModals();
      this.enableTransportControls();
      this.updateMenuMeta();
      this.updateLiveHud();
      this.audio.play(() => this.onSongComplete());
      el('btnPlayPause').textContent = 'PAUSE';
    } catch {
      fb.textContent = 'Could not decode file. Use MP3, WAV, OGG, or M4A.';
      fb.className = 'yt-feedback';
    }
  }

  private async startSong(song: SongMeta, difficulty: Difficulty): Promise<void> {
    this.activeSong = song;
    this.activeDifficulty = difficulty;
    this.runFinished = false;
    el('heroOverlay').classList.add('hidden');
    this.closeAllModals();

    try {
      const buffer = await this.audio.loadFromUrl(song.audioUrl);

      let charts = this.chartsCache.get(song.id);
      if (!charts && song.chartsUrl) {
        const res = await fetch(song.chartsUrl);
        if (res.ok) {
          charts = (await res.json()) as SongCharts;
          this.chartsCache.set(song.id, charts);
        }
      }
      if (!charts) {
        charts = generateAllDifficulties(buffer);
        this.chartsCache.set(song.id, charts);
        song.bpm = charts.normal.bpm;
      }

      const activeChart = charts[difficulty];
      this.sim.loadNotes(activeChart.notes, activeChart.bpm || song.bpm);
      this.renderer.clearEffects();
      this.enableTransportControls();
      this.updateMenuMeta();
      this.updateLiveHud();

      this.audio.play(() => this.onSongComplete());
      el('btnPlayPause').textContent = 'PAUSE';
    } catch {
      el('heroOverlay').classList.remove('hidden');
    }
  }

  private enableTransportControls(): void {
    (el('btnPlayPause') as HTMLButtonElement).disabled = false;
    (el('btnRestart') as HTMLButtonElement).disabled = false;
  }

  private togglePlayPause(): void {
    if (!this.activeSong || !this.audio.buffer) return;
    if (this.audio.isPlaying) {
      this.audio.pause();
      el('btnPlayPause').textContent = 'RESUME';
    } else {
      if (this.runFinished) {
        this.restartSong(true);
        return;
      }
      this.audio.play(() => this.onSongComplete());
      el('btnPlayPause').textContent = 'PAUSE';
    }
  }

  private restartSong(autoPlay: boolean): void {
    if (!this.activeSong || !this.audio.buffer) return;
    this.audio.stop();
    this.sim.resetStats();
    this.renderer.clearEffects();
    this.runFinished = false;
    this.updateLiveHud();
    if (autoPlay) {
      this.audio.play(() => this.onSongComplete());
      el('btnPlayPause').textContent = 'PAUSE';
    } else {
      el('btnPlayPause').textContent = 'PLAY';
    }
  }

  private handleLanePress(lane: LaneIndex): void {
    const songTime = this.getCalibratedSongTime();
    const ev = this.sim.pressLane(lane, songTime, this.audio.isPlaying);
    if (ev) {
      this.renderer.onHitEvents([ev]);
      if (ev.judgment !== 'miss') {
        this.audio.playWaterPlop(ev.judgment, lane);
      }
      this.updateLiveHud();
    } else {
      this.renderer.spawnAmbientTapRipple(lane);
    }
  }

  private onSongComplete(): void {
    if (!this.activeSong || this.runFinished) return;
    this.runFinished = true;
    el('btnPlayPause').textContent = 'PLAY';

    const summaryBase = {
      songId: this.activeSong.id,
      songTitle: this.activeSong.title,
      difficulty: this.activeDifficulty,
      score: this.sim.score,
      accuracy: this.sim.accuracy,
      grade: this.sim.grade,
      maxCombo: this.sim.maxCombo,
      counts: { ...this.sim.counts },
      meanOffsetMs: this.sim.meanOffsetMs,
      completed: true,
    };

    const { isNewBest, newlyUnlockedFrogIds } = recordRunResult(
      this.state,
      summaryBase,
      this.state.settings.autoplay
    );
    saveProgression(this.state);
    this.updateMenuMeta();
    this.renderStarterSongs();

    el('resGrade').textContent = summaryBase.grade;
    el('resNewBest').style.display = isNewBest ? 'block' : 'none';
    el('resSongMeta').textContent = `${summaryBase.songTitle} · ${summaryBase.difficulty.toUpperCase()}`;
    el('resScore').textContent = Math.round(summaryBase.score).toLocaleString();
    el('resAccuracy').textContent = `${summaryBase.accuracy.toFixed(1)}%`;
    el('resCombo').textContent = String(summaryBase.maxCombo);
    const off = summaryBase.meanOffsetMs;
    el('resOffset').textContent = `${off >= 0 ? '+' : ''}${off.toFixed(1)} ms`;
    el('resPerfect').textContent = String(summaryBase.counts.perfect);
    el('resGreat').textContent = String(summaryBase.counts.great);
    el('resGood').textContent = String(summaryBase.counts.good);
    el('resMiss').textContent = String(summaryBase.counts.miss);

    const unlockBanner = el('resUnlockBanner');
    const unlockList = el('resUnlockList');
    unlockList.innerHTML = '';
    if (newlyUnlockedFrogIds.length > 0) {
      unlockBanner.classList.remove('hidden');
      for (const fid of newlyUnlockedFrogIds) {
        const frog = getFrogById(fid);
        const item = document.createElement('div');
        item.className = 'unlock-item';
        const preview = document.createElement('canvas');
        preview.width = 96;
        preview.height = 96;
        item.appendChild(preview);
        const info = document.createElement('div');
        info.style.flex = '1';
        info.innerHTML = `<strong>${escapeHtml(frog.name)}</strong><div style="font-size:0.72rem;color:var(--ink-soft)">${escapeHtml(frog.species)}</div>`;
        item.appendChild(info);
        const equipBtn = document.createElement('button');
        equipBtn.className = 'btn btn-primary';
        equipBtn.textContent = 'EQUIP';
        equipBtn.addEventListener('click', () => {
          this.selectFrog(frog.id);
          equipBtn.textContent = 'EQUIPPED';
          equipBtn.disabled = true;
        });
        item.appendChild(equipBtn);
        unlockList.appendChild(item);
        if (!sharedFrogPreview3D.renderToCanvas(preview, frog)) {
          renderFrogPreview(preview, frog);
        }
      }
    } else {
      unlockBanner.classList.add('hidden');
    }

    this.openModal('resultsModal');
  }

  private renderFrogLocker(): void {
    const grid = el('frogGrid');
    grid.innerHTML = '';
    const keys = this.state.settings.keyBindings.map((k) => formatKeyLabel(k));
    const activeSlotKey = keys[this.selectedLockerLane] || 'D';
    el('lockerSubtitle').textContent = `${this.state.unlockedFrogIds.length} of ${FROG_CATALOG.length} unlocked · placing onto pad ${activeSlotKey}`;

    // Sync top 4 lane-slot selector buttons
    document.querySelectorAll('.lane-slot-btn').forEach((btn, idx) => {
      btn.classList.toggle('active', idx === this.selectedLockerLane);
      const skin = getFrogById(this.state.selectedFrogIds[idx]);
      const dot = btn.querySelector('.slot-dot') as HTMLElement | null;
      const key = btn.querySelector('.slot-key') as HTMLElement | null;
      const name = btn.querySelector('.slot-name') as HTMLElement | null;
      if (dot) dot.style.background = skin.palette.bodyHighlight;
      if (key) key.textContent = keys[idx] || ['D', 'F', 'J', 'K'][idx];
      if (name) name.textContent = skin.name.split(' ')[0];
    });

    for (const frog of FROG_CATALOG) {
      const prog = getFrogUnlockProgress(this.state, frog);
      const assignedKeys = this.state.selectedFrogIds
        .map((id, idx) => (id === frog.id ? keys[idx] : null))
        .filter((v): v is string => Boolean(v));
      const isInActiveSlot = this.state.selectedFrogIds[this.selectedLockerLane] === frog.id;

      const card = document.createElement('div');
      card.className = `frog-card${isInActiveSlot ? ' equipped' : ''}${prog.unlocked ? '' : ' locked'}`;

      card.innerHTML = `
        <div class="frog-preview-wrap">
          ${assignedKeys.length ? `<span class="frog-slot-badges">${assignedKeys.join(' ')}</span>` : ''}
          <canvas class="frog-preview-canvas"></canvas>
          <span class="rarity-tag">${frog.rarity}</span>
        </div>
        <div class="frog-name">${escapeHtml(frog.name)}</div>
        <div class="frog-species">${escapeHtml(frog.species)}</div>
        <div class="frog-desc">${escapeHtml(frog.description)}</div>
        ${
          prog.unlocked
            ? `<button class="btn ${isInActiveSlot ? '' : 'btn-primary'}" ${isInActiveSlot ? 'disabled' : ''}>${isInActiveSlot ? `ON ${activeSlotKey}` : `PUT ON ${activeSlotKey}`}</button>`
            : `
              <div class="unlock-bar"><div class="unlock-bar-fill" style="width:${prog.percent}%"></div></div>
              <div class="unlock-meta"><span>${escapeHtml(frog.unlockText)}</span><span>${prog.label}</span></div>
            `
        }
      `;

      const preview = card.querySelector('canvas') as HTMLCanvasElement;
      const btn = card.querySelector('button');
      if (btn && !isInActiveSlot) {
        btn.addEventListener('click', () => {
          if (equipFrogInLane(this.state, this.selectedLockerLane, frog.id)) {
            saveProgression(this.state);
            this.renderer.setFrogSkins(this.getSelectedSkins());
            this.updateMenuMeta();
            this.renderFrogLocker();
          }
        });
      }

      grid.appendChild(card);
      requestAnimationFrame(() => {
        if (!sharedFrogPreview3D.renderToCanvas(preview, frog)) {
          renderFrogPreview(preview, frog);
        }
      });
    }
  }

  private selectFrog(frogId: string): void {
    if (!equipFrogAllLanes(this.state, frogId)) return;
    saveProgression(this.state);
    this.renderer.setFrogSkins(this.getSelectedSkins());
    this.updateMenuMeta();
  }

  private getCalibratedSongTime(): number {
    return this.audio.getSongTime() + this.state.settings.audioOffsetMs / 1000;
  }

  private updateLiveHud(): void {
    el('hudScore').textContent = Math.round(this.sim.score).toLocaleString();
    el('hudAccuracy').textContent = `${this.sim.accuracy.toFixed(1)}%`;
    el('hudCombo').textContent = `${this.sim.combo}x`;
  }

  private updateCenterOverlay(): void {
    if (!this.using3D) return;
    const comboEl = el('centerCombo');
    comboEl.textContent = this.sim.combo >= 4 ? String(this.sim.combo) : '';

    const jEl = el('centerJudgment');
    const jb = this.sim.judgmentBanner;
    if (jb.alpha > 0.04) {
      jEl.textContent = jb.text;
      jEl.style.color = JUDGMENT_COLORS[jb.judgment] ?? '#f6ecc4';
      jEl.style.opacity = jb.alpha.toFixed(2);
      jEl.style.transform = `translateY(${(-jb.age * 24).toFixed(1)}px)`;
    } else {
      jEl.style.opacity = '0';
    }
  }

  private loop(nowPerf: number): void {
    const frameMs = Math.max(1, nowPerf - this.lastFramePerf);
    const dt = Math.min(0.05, frameMs / 1000);
    this.lastFramePerf = nowPerf;

    const songTime = this.getCalibratedSongTime();
    const events = this.sim.step(dt, songTime, this.audio.isPlaying, this.state.settings.autoplay);
    if (events.length > 0) {
      this.renderer.onHitEvents(events);
      for (const ev of events) {
        if (this.state.settings.autoplay && ev.judgment !== 'miss') {
          this.audio.playWaterPlop('perfect', ev.lane);
        }
      }
      this.updateLiveHud();
    }

    const { bass, mid } = this.audio.sampleEnergies();
    const telemetry = this.renderer.render(
      dt,
      this.sim,
      songTime,
      this.state.settings.scrollSpeed,
      bass,
      mid,
      this.audio.isPlaying,
      frameMs
    );

    this.updateCenterOverlay();

    if (this.activeSong && this.audio.duration > 0) {
      const pct = Math.min(100, (this.audio.getSongTime() / this.audio.duration) * 100);
      el('songProgressFill').style.width = `${pct.toFixed(2)}%`;
    }

    this.hudTick++;
    if (this.hudTick % 12 === 0 && this.modalOpen === 'settingsDrawer') {
      el('statFps').textContent = `${Math.round(telemetry.fps)} fps`;
      el('statFrameMs').textContent = `${telemetry.frameMs.toFixed(1)} ms`;
      el('statDrawCalls').textContent = String(telemetry.drawCalls ?? '—');
      el('statTriangles').textContent =
        telemetry.triangles !== undefined ? telemetry.triangles.toLocaleString() : '—';
      el('statResolvedQ').textContent =
        telemetry.quality[0].toUpperCase() + telemetry.quality.slice(1);
      el('statActivePads').textContent = String(telemetry.activeNotes);
      el('statAudioClock').textContent = `${this.audio.contextTime.toFixed(2)} s`;
    }

    requestAnimationFrame((t) => this.loop(t));
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
