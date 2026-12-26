import { createBakedAssets, getOrBakeFrog, type BakedAssets } from './assetBaker';
import { DropletPool, PollenPool, RipplePool } from './particlePool';
import { formatKeyLabel } from '../input/inputManager';
import type { FrogSkin, GraphicsQuality, LaneIndex, ResolvedQuality, RuntimeNote } from '../types';
import type { HitEvent, RhythmSimulation } from '../game/simulation';

interface PondKoi {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  color: string;
}

interface PondStone {
  x: number;
  y: number;
  rx: number;
  ry: number;
  rot: number;
  shade: string;
}

interface BankLotus {
  x: number;
  y: number;
  scale: number;
  rot: number;
  variant: 0 | 1;
  padScale: number;
  padVariant: number;
}

export interface RenderTelemetry {
  fps: number;
  frameMs: number;
  activeNotes: number;
  quality: ResolvedQuality;
}

const FONT_HUD = "'Futura', 'Jost', 'Montserrat', 'Century Gothic', sans-serif";

const JUDGMENT_COLORS = {
  perfect: '#f6ecc4',
  great: '#b9ead3',
  good: '#b9dfea',
  miss: '#e8a4a0',
} as const;

export class PondRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private assets: BakedAssets;
  private ripples = new RipplePool(76);
  private droplets = new DropletPool(160);
  private pollen = new PollenPool(26);

  private width = 1280;
  private height = 720;
  private dpr = 1;
  private time = 0;

  private qualitySetting: GraphicsQuality = 'auto';
  private resolvedQuality: ResolvedQuality = 'high';
  private autoLowFrames = 0;
  private autoHighFrames = 0;

  private activeFrogs: [FrogSkin, FrogSkin, FrogSkin, FrogSkin];
  private keyLabels: [string, string, string, string] = ['D', 'F', 'J', 'K'];

  private stones: PondStone[] = [];
  private koi: PondKoi[] = [];
  private bankLotuses: BankLotus[] = [];
  private causticPattern: CanvasPattern | null = null;
  private pondBgCanvas: HTMLCanvasElement = document.createElement('canvas');
  private pondBgDirty = true;

  // Sparkle glints across sunlit pond surface
  private sparkles: Array<{ u: number; v: number; phase: number; speed: number }> = [];

  // Cached perspective highway geometry for pointer hit-testing
  private laneCentersX: [number, number, number, number] = [0, 0, 0, 0];
  private receptorY = 580;
  private highwayTopY = 52;
  private bottomLaneW = 132;
  private topLaneW = 58;

  constructor(canvas: HTMLCanvasElement, initialFrog: FrogSkin) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.activeFrogs = [initialFrog, initialFrog, initialFrog, initialFrog];
    this.assets = createBakedAssets(initialFrog);
    this.causticPattern = this.ctx.createPattern(this.assets.causticsTile, 'repeat');

    this.initAmbientPond();
    this.resize();
  }

  private initAmbientPond(): void {
    this.stones = [
      { x: 0.11, y: 0.34, rx: 56, ry: 28, rot: 0.25, shade: 'rgba(10, 44, 42, 0.52)' },
      { x: 0.08, y: 0.72, rx: 78, ry: 38, rot: -0.18, shade: 'rgba(8, 38, 37, 0.56)' },
      { x: 0.18, y: 0.89, rx: 48, ry: 24, rot: 0.5, shade: 'rgba(14, 52, 48, 0.44)' },
      { x: 0.89, y: 0.32, rx: 64, ry: 30, rot: -0.32, shade: 'rgba(10, 42, 40, 0.5)' },
      { x: 0.92, y: 0.67, rx: 62, ry: 34, rot: 0.38, shade: 'rgba(8, 38, 36, 0.52)' },
      { x: 0.82, y: 0.9, rx: 54, ry: 26, rot: -0.12, shade: 'rgba(14, 48, 45, 0.46)' },
    ];

    this.koi = [
      { x: 0.14, y: 0.48, vx: 0.011, vy: -0.006, size: 23, phase: 0.2, color: 'rgba(228, 128, 72, 0.24)' },
      { x: 0.86, y: 0.42, vx: -0.009, vy: 0.007, size: 20, phase: 2.3, color: 'rgba(246, 224, 198, 0.19)' },
      { x: 0.77, y: 0.79, vx: -0.012, vy: -0.004, size: 17, phase: 4.1, color: 'rgba(218, 102, 58, 0.18)' },
    ];

    // Framing lotus blossoms & resting pads outside the active lanes
    this.bankLotuses = [
      { x: 0.075, y: 0.17, scale: 0.55, rot: 0.4, variant: 0, padScale: 1.0, padVariant: 0 },
      { x: 0.055, y: 0.58, scale: 0.8, rot: -0.3, variant: 1, padScale: 1.32, padVariant: 2 },
      { x: 0.925, y: 0.19, scale: 0.58, rot: -0.5, variant: 1, padScale: 1.04, padVariant: 1 },
      { x: 0.945, y: 0.56, scale: 0.82, rot: 0.2, variant: 0, padScale: 1.35, padVariant: 3 },
      { x: 0.12, y: 0.86, scale: 0.65, rot: 0.7, variant: 0, padScale: 1.15, padVariant: 1 },
      { x: 0.88, y: 0.86, scale: 0.62, rot: -0.8, variant: 1, padScale: 1.12, padVariant: 2 },
    ];

    for (let i = 0; i < 20; i++) {
      this.sparkles.push({
        u: (i * 0.371) % 1,
        v: 0.08 + ((i * 0.619) % 0.82),
        phase: i * 1.3,
        speed: 1.6 + (i % 4) * 0.55,
      });
    }
  }

  setFrogSkin(skin: FrogSkin): void {
    this.setFrogSkins([skin, skin, skin, skin]);
  }

  setFrogSkins(skins: [FrogSkin, FrogSkin, FrogSkin, FrogSkin]): void {
    this.activeFrogs = [skins[0], skins[1], skins[2], skins[3]];
    for (const s of skins) {
      getOrBakeFrog(this.assets, s);
    }
  }

  setKeyBindings(codes: [string, string, string, string]): void {
    this.keyLabels = [
      formatKeyLabel(codes[0]),
      formatKeyLabel(codes[1]),
      formatKeyLabel(codes[2]),
      formatKeyLabel(codes[3]),
    ];
  }

  setQuality(quality: GraphicsQuality): void {
    this.qualitySetting = quality;
    this.resolvedQuality = quality === 'auto' ? 'high' : quality;
    this.resize();
  }

  /** Retained as a no-op hook for compatibility; corner debug box intentionally removed. */
  setShowFps(_show: boolean): void {}

  clearEffects(): void {
    this.ripples.clear();
    this.droplets.clear();
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    const w = parent ? parent.clientWidth : window.innerWidth;
    const h = parent ? parent.clientHeight : window.innerHeight;
    this.width = Math.max(320, w);
    this.height = Math.max(320, h);

    const rawDpr = window.devicePixelRatio || 1;
    const dprCap =
      this.resolvedQuality === 'low' ? 1.0 : this.resolvedQuality === 'medium' ? 1.5 : 2.0;
    this.dpr = Math.min(rawDpr, dprCap);

    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.pondBgDirty = true;

    // Strong 3D angled camera layout
    this.receptorY = this.height * 0.79;
    this.highwayTopY = Math.max(38, this.height * 0.08);

    const maxBottomHW = Math.min(620, this.width * 0.88);
    this.bottomLaneW = maxBottomHW / 4;
    this.topLaneW = this.bottomLaneW * 0.44; // dramatic receding 3D perspective

    const cx = this.width / 2;
    for (let i = 0; i < 4; i++) {
      this.laneCentersX[i] = cx + (i - 1.5) * this.bottomLaneW;
    }
  }

  private projectLane(
    laneFrac: number,
    progress: number
  ): { x: number; y: number; scale: number; laneW: number } {
    // True perspective-like foreshortening curve (slower in distance, accelerates near camera)
    const p = Math.max(0, Math.min(1.45, progress));
    const curved = Math.pow(p, 1.52);
    const y = this.highwayTopY + curved * (this.receptorY - this.highwayTopY);
    const laneW = this.topLaneW + curved * (this.bottomLaneW - this.topLaneW);
    const x = this.width / 2 + (laneFrac - 1.5) * laneW;
    const scale = 0.46 + curved * 0.54;
    return { x, y, scale, laneW };
  }

  hitTestLane(clientX: number, clientY: number): LaneIndex | null {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (y < this.highwayTopY) return null;

    const totalBottomW = this.bottomLaneW * 4;
    const left = this.width / 2 - totalBottomW / 2 - 28;
    const right = this.width / 2 + totalBottomW / 2 + 28;
    if (x < left || x > right) return null;

    const raw = (x - (this.width / 2 - totalBottomW / 2)) / this.bottomLaneW;
    return Math.max(0, Math.min(3, Math.floor(raw))) as LaneIndex;
  }

  onHitEvents(events: HitEvent[]): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const lx = this.laneCentersX[ev.lane];
      const ly = this.receptorY;
      if (ev.judgment === 'miss') {
        this.ripples.spawn(lx, ly + 4, 18, this.bottomLaneW * 0.58, 0.44, 2.0, 2);
      } else {
        const strong = ev.judgment === 'perfect';
        this.ripples.spawn(
          lx,
          ly + 4,
          18,
          this.bottomLaneW * (strong ? 0.96 : 0.78),
          strong ? 0.78 : 0.58,
          strong ? 2.8 : 2.2,
          0
        );
        this.ripples.spawn(lx, ly + 4, 12, this.bottomLaneW * 0.62, strong ? 0.62 : 0.42, 1.8, 1);
        const dropCount = this.resolvedQuality === 'low' ? 4 : strong ? 10 : 6;
        this.droplets.burst(lx, ly - 8, dropCount, strong ? 150 : 112, strong);
      }
    }
  }

  spawnAmbientTapRipple(lane: LaneIndex): void {
    const lx = this.laneCentersX[lane];
    this.ripples.spawn(lx, this.receptorY + 4, 14, this.bottomLaneW * 0.56, 0.36, 1.8, 0);
  }

  render(
    dt: number,
    sim: RhythmSimulation,
    songTime: number,
    scrollSpeed: number,
    bassEnergy: number,
    midEnergy: number,
    isPlaying: boolean,
    frameMs: number
  ): RenderTelemetry {
    this.time += dt;
    const fps = 1000 / Math.max(1, frameMs);

    if (this.qualitySetting === 'auto' && isPlaying) {
      if (fps < 44) {
        this.autoLowFrames++;
        this.autoHighFrames = 0;
        if (this.autoLowFrames > 45 && this.resolvedQuality !== 'low') {
          this.resolvedQuality = this.resolvedQuality === 'high' ? 'medium' : 'low';
          this.autoLowFrames = 0;
          this.resize();
        }
      } else if (fps > 57) {
        this.autoHighFrames++;
        this.autoLowFrames = 0;
        if (this.autoHighFrames > 180 && this.resolvedQuality !== 'high') {
          this.resolvedQuality = this.resolvedQuality === 'low' ? 'medium' : 'high';
          this.autoHighFrames = 0;
          this.resize();
        }
      }
    }

    this.ripples.update(dt);
    this.droplets.update(dt);
    this.pollen.update(dt);
    this.updateKoi(dt);

    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    // 1. Pre-baked atmospheric 3D pond floor + sunlit horizon mist + stones
    if (this.pondBgDirty) {
      this.bakePondBackground();
    }
    ctx.drawImage(this.pondBgCanvas, 0, 0, w, h);

    // 2. Drifting submerged koi beneath the surface
    if (this.resolvedQuality !== 'low') {
      this.drawPondKoi(ctx, w, h);
    }

    // 3. Perspective water caustics
    this.drawCaustics(ctx, w, h, bassEnergy, midEnergy);

    // 4. Framing lotus blossoms & bank pads outside the playfield
    if (this.resolvedQuality !== 'low') {
      this.drawBankLotuses(ctx, w, h);
    }

    // 5. Perspective receding lane current lines
    this.drawLaneGuides(ctx, sim, bassEnergy);

    // 6. Sunlit water surface glints
    this.drawWaterSparkles(ctx, w, h);

    // 7. Refractive dual-ring ripples
    this.drawRipples(ctx);

    // 8. Receptor 3D lilypads at the foreground strike line
    this.drawReceptorPads(ctx, sim, bassEnergy);

    // 9. Incoming scrolling 3D lilypads & hold ribbons
    const activeNotes = this.drawNoteLilypads(ctx, sim.notes, songTime, scrollSpeed);

    // 10. Quartet of 4 dancing frogs — one perched on each receptor lilypad!
    this.drawFrogQuartet(ctx, sim, bassEnergy);

    // 11. Flat understated Futura key prompts directly below targets (no boxes!)
    this.drawFlatKeyPrompts(ctx, sim);

    // 12. Splash droplets
    this.drawDroplets(ctx);

    // 13. Soft sunlit atmospheric shafts & distant horizon mist
    if (this.resolvedQuality === 'high') {
      this.drawSunbeams(ctx, w, h, bassEnergy);
    }
    this.drawHorizonMist(ctx, w, h);
    this.drawPollen(ctx, w, h);

    // 14. Overhanging subtle corner reed blades (depth foreground framing)
    if (this.resolvedQuality !== 'low') {
      this.drawCornerReeds(ctx, w, h);
    }

    // 15. Minimalist Futura judgment text & hairline hit-error meter
    this.drawFeedbackHud(ctx, sim);

    return { fps, frameMs, activeNotes, quality: this.resolvedQuality };
  }

  private bakePondBackground(): void {
    const w = this.width;
    const h = this.height;
    this.pondBgCanvas.width = w;
    this.pondBgCanvas.height = h;
    const bctx = this.pondBgCanvas.getContext('2d')!;

    // Deep sunlit atmospheric pond gradient (warmer sunlit jade near horizon, deep teal near camera)
    const bg = bctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#366f68');
    bg.addColorStop(0.16, '#1f5c58');
    bg.addColorStop(0.5, '#104446');
    bg.addColorStop(0.84, '#082b30');
    bg.addColorStop(1, '#041a1e');
    bctx.fillStyle = bg;
    bctx.fillRect(0, 0, w, h);

    // Soft warm sunlight pool glowing from upper-left horizon
    const sunPool = bctx.createRadialGradient(w * 0.42, h * 0.06, 20, w * 0.45, h * 0.14, Math.max(w, h) * 0.65);
    sunPool.addColorStop(0, 'rgba(218, 240, 198, 0.28)');
    sunPool.addColorStop(0.4, 'rgba(130, 202, 178, 0.11)');
    sunPool.addColorStop(1, 'rgba(12, 48, 48, 0)');
    bctx.fillStyle = sunPool;
    bctx.fillRect(0, 0, w, h);

    // Submerged river stones
    for (let i = 0; i < this.stones.length; i++) {
      const s = this.stones[i];
      bctx.save();
      bctx.translate(s.x * w, s.y * h);
      bctx.rotate(s.rot);
      bctx.fillStyle = s.shade;
      bctx.beginPath();
      bctx.ellipse(0, 0, s.rx, s.ry, 0, 0, Math.PI * 2);
      bctx.fill();
      bctx.fillStyle = 'rgba(145, 212, 194, 0.06)';
      bctx.beginPath();
      bctx.ellipse(-s.rx * 0.2, -s.ry * 0.22, s.rx * 0.5, s.ry * 0.36, 0, 0, Math.PI * 2);
      bctx.fill();
      bctx.restore();
    }

    // Subtle dark outer bank vignette for theatrical 3D focus on the sunlit lane pond
    const vig = bctx.createRadialGradient(w / 2, h * 0.52, Math.min(w, h) * 0.3, w / 2, h * 0.52, Math.max(w, h) * 0.72);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(2, 14, 17, 0.48)');
    bctx.fillStyle = vig;
    bctx.fillRect(0, 0, w, h);

    this.pondBgDirty = false;
  }

  private drawPondKoi(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    for (let i = 0; i < this.koi.length; i++) {
      const k = this.koi[i];
      const angle = Math.atan2(k.vy, k.vx);
      const sway = Math.sin(this.time * 4.0 + k.phase) * 0.22;
      ctx.save();
      ctx.translate(k.x * w, k.y * h);
      ctx.rotate(angle);
      ctx.fillStyle = k.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, k.size, k.size * 0.36, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-k.size * 0.85, 0);
      ctx.lineTo(-k.size * 1.55, Math.sin(sway * 5) * 6 - 5);
      ctx.lineTo(-k.size * 1.55, Math.sin(sway * 5) * 6 + 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  private updateKoi(dt: number): void {
    for (let i = 0; i < this.koi.length; i++) {
      const k = this.koi[i];
      k.x += k.vx * dt;
      k.y += k.vy * dt;
      if (k.x < -0.06) k.x = 1.06;
      if (k.x > 1.06) k.x = -0.06;
      if (k.y < -0.08) k.y = 1.08;
      if (k.y > 1.08) k.y = -0.08;
    }
  }

  private drawCaustics(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    bass: number,
    mid: number
  ): void {
    if (!this.causticPattern) return;
    const t = this.time;

    ctx.save();
    ctx.globalAlpha = 0.28 + bass * 0.18;
    const ox1 = (t * 13) % 256;
    const oy1 = (t * 9) % 256;
    ctx.translate(ox1, oy1);
    ctx.fillStyle = this.causticPattern;
    ctx.fillRect(-ox1, -oy1, w + 256, h + 256);
    ctx.restore();

    if (this.resolvedQuality === 'high') {
      ctx.save();
      ctx.globalAlpha = 0.13 + mid * 0.1;
      const scale = 1.42;
      const ox2 = (-t * 10) % 256;
      const oy2 = (t * 12) % 256;
      ctx.scale(scale, scale);
      ctx.translate(ox2, oy2);
      ctx.fillStyle = this.causticPattern;
      ctx.fillRect(-ox2, -oy2, w / scale + 256, h / scale + 256);
      ctx.restore();
    }
  }

  private drawBankLotuses(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    for (let i = 0; i < this.bankLotuses.length; i++) {
      const b = this.bankLotuses[i];
      // Skip if viewport is too narrow to keep banks cleanly clear of playfield
      if (w < 680) continue;
      const bx = b.x * w;
      const by = b.y * h + Math.sin(this.time * 1.15 + i * 1.7) * 2.5;
      const padSize = 112 * b.padScale;

      ctx.save();
      ctx.globalAlpha = b.y < 0.28 ? 0.62 : 0.85;
      ctx.drawImage(
        this.assets.lilypads[b.padVariant],
        bx - padSize / 2,
        by - padSize / 2,
        padSize,
        padSize
      );

      const flower = this.assets.lotusBlossoms[b.variant];
      const fSize = 78 * b.scale;
      ctx.translate(bx + (b.x < 0.5 ? 10 : -10), by - 4);
      ctx.rotate(b.rot + Math.sin(this.time * 0.7 + i) * 0.04);
      ctx.drawImage(flower, -fSize / 2, -fSize / 2, fSize, fSize);
      ctx.restore();
    }
  }

  private drawLaneGuides(ctx: CanvasRenderingContext2D, sim: RhythmSimulation, bass: number): void {
    const topL = this.projectLane(-0.5, 0);
    const topR = this.projectLane(3.5, 0);
    const botL = this.projectLane(-0.5, 1.28);
    const botR = this.projectLane(3.5, 1.28);

    // Subtle shaded water channel giving strong 3D leading lines
    const corGrad = ctx.createLinearGradient(0, this.highwayTopY, 0, this.height);
    corGrad.addColorStop(0, 'rgba(18, 52, 50, 0.0)');
    corGrad.addColorStop(0.28, 'rgba(4, 24, 26, 0.16)');
    corGrad.addColorStop(0.88, 'rgba(3, 18, 22, 0.28)');
    corGrad.addColorStop(1, 'rgba(2, 14, 18, 0.36)');
    ctx.fillStyle = corGrad;
    ctx.beginPath();
    ctx.moveTo(topL.x, topL.y);
    ctx.lineTo(topR.x, topR.y);
    ctx.lineTo(botR.x, botR.y);
    ctx.lineTo(botL.x, botL.y);
    ctx.closePath();
    ctx.fill();

    // Very delicate receding current lines
    ctx.strokeStyle = `rgba(210, 242, 228, ${0.075 + bass * 0.05})`;
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const a = this.projectLane(i - 0.5, 0);
      const b = this.projectLane(i - 0.5, 1.24);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // Active press water sheen
    for (let i = 0; i < 4; i++) {
      const flash = Math.max(sim.laneFlashes[i], sim.lanePressed[i] ? 0.38 : 0);
      if (flash < 0.02) continue;

      const tl = this.projectLane(i - 0.5, 0.28);
      const tr = this.projectLane(i + 0.5, 0.28);
      const bl = this.projectLane(i - 0.5, 1.06);
      const br = this.projectLane(i + 0.5, 1.06);

      const lg = ctx.createLinearGradient(0, this.receptorY + 24, 0, tl.y);
      lg.addColorStop(0, this.hexToRgba(this.activeFrogs[i].palette.rippleColor, flash * 0.2));
      lg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.moveTo(tl.x, tl.y);
      ctx.lineTo(tr.x, tr.y);
      ctx.lineTo(br.x, br.y);
      ctx.lineTo(bl.x, bl.y);
      ctx.closePath();
      ctx.fill();
    }

    // Subtle waterline horizon strike line across receptor lilypads
    ctx.strokeStyle = `rgba(220, 246, 232, ${0.18 + bass * 0.1})`;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(this.width / 2 - this.bottomLaneW * 2.02, this.receptorY + 4);
    ctx.lineTo(this.width / 2 + this.bottomLaneW * 2.02, this.receptorY + 4);
    ctx.stroke();
  }

  private drawWaterSparkles(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    ctx.fillStyle = 'rgba(248, 255, 236, 0.9)';
    for (let i = 0; i < this.sparkles.length; i++) {
      const s = this.sparkles[i];
      const glint = Math.max(0, Math.sin(this.time * s.speed + s.phase));
      if (glint < 0.72) continue;
      const alpha = ((glint - 0.72) / 0.28) * 0.55;
      const x = s.u * w;
      const y = s.v * h;
      const r = 1.1 + alpha * 2.8;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.ellipse(x, y, r * 2.4, r * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private drawReceptorPads(ctx: CanvasRenderingContext2D, sim: RhythmSimulation, bass: number): void {
    const padSizeBase = this.bottomLaneW * 0.94;
    for (let i = 0; i < 4; i++) {
      const f = sim.frogs[i];
      const cx = this.laneCentersX[i];
      const bob = Math.sin(this.time * 2.0 + i * 1.45) * 1.8;
      const bounceSink = f.padBounce * 7.5;
      const pressed = sim.lanePressed[i];
      const flash = sim.laneFlashes[i];
      const scale = (pressed ? 0.94 : 1.0) + flash * 0.04 + bass * 0.014;
      const drawW = padSizeBase * scale;
      const drawH = padSizeBase * scale * 0.88;
      const cy = this.receptorY + bob + bounceSink + (pressed ? 2.5 : 0);

      // Subtle concentric glow ring on press
      if (pressed || flash > 0.08) {
        ctx.save();
        ctx.globalAlpha = Math.max(pressed ? 0.42 : 0, flash * 0.62);
        ctx.strokeStyle = this.activeFrogs[i].palette.rippleColor;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 4, drawW * 0.47, drawH * 0.3, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.globalAlpha = 0.92;
      ctx.drawImage(this.assets.receptorPad, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
      ctx.restore();
    }
  }

  private drawNoteLilypads(
    ctx: CanvasRenderingContext2D,
    notes: RuntimeNote[],
    songTime: number,
    scrollSpeed: number
  ): number {
    const travelHeight = Math.max(260, this.receptorY - this.highwayTopY);
    const approachTime = travelHeight / Math.max(280, scrollSpeed);
    let activeCount = 0;

    for (let i = notes.length - 1; i >= 0; i--) {
      const note = notes[i];
      if (note.hit && !note.holding) continue;

      const headProgress = 1 - (note.time - songTime) / approachTime;
      const tailProgress = 1 - (note.endTime - songTime) / approachTime;

      if (note.duration > 0) {
        if (headProgress < -0.06 || tailProgress > 1.24) continue;
      } else {
        if (headProgress < -0.05 || headProgress > 1.2) continue;
      }

      activeCount++;

      // Sustained hold lotus-stem trail with soft 3D shading
      if (note.duration > 0) {
        const clampedHeadP = Math.max(0, note.holding ? 1 : headProgress);
        const clampedTailP = Math.max(0, tailProgress);
        const hp = this.projectLane(note.lane, clampedHeadP);
        const tp = this.projectLane(note.lane, clampedTailP);

        ctx.save();
        const alphaFade = note.missed ? 0.38 : 0.88;
        ctx.globalAlpha = alphaFade;

        // Water shadow beneath stem
        ctx.strokeStyle = note.missed ? 'rgba(42, 16, 16, 0.45)' : 'rgba(6, 30, 20, 0.58)';
        ctx.lineWidth = Math.max(12, hp.laneW * 0.2);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tp.x + 2, tp.y + 4);
        ctx.lineTo(hp.x + 2, hp.y + 5);
        ctx.stroke();

        // Main glossy stem ribbon
        const stemGrad = ctx.createLinearGradient(tp.x, tp.y, hp.x, hp.y);
        if (note.missed) {
          stemGrad.addColorStop(0, 'rgba(130, 74, 68, 0.22)');
          stemGrad.addColorStop(1, 'rgba(175, 102, 92, 0.7)');
        } else if (note.holding) {
          stemGrad.addColorStop(0, 'rgba(246, 236, 196, 0.4)');
          stemGrad.addColorStop(1, this.activeFrogs[note.lane].palette.rippleColor);
        } else {
          stemGrad.addColorStop(0, 'rgba(116, 202, 134, 0.24)');
          stemGrad.addColorStop(1, 'rgba(178, 240, 152, 0.86)');
        }
        ctx.strokeStyle = stemGrad;
        ctx.lineWidth = Math.max(7, hp.laneW * 0.12);
        ctx.beginPath();
        ctx.moveTo(tp.x, tp.y);
        ctx.lineTo(hp.x, hp.y);
        ctx.stroke();

        // Specular highlight thread along stem
        if (!note.missed) {
          ctx.strokeStyle = 'rgba(240, 255, 224, 0.5)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(tp.x - 1, tp.y);
          ctx.lineTo(hp.x - 1, hp.y);
          ctx.stroke();
        }

        // Tail bud pad
        if (tailProgress >= 0 && tailProgress <= 1.18) {
          const tailW = tp.laneW * 0.52;
          const tailImg = note.missed
            ? this.assets.missedPad
            : this.assets.lilypads[(note.padVariant + 1) % 4];
          ctx.drawImage(tailImg, tp.x - tailW / 2, tp.y - tailW * 0.44, tailW, tailW * 0.88);
        }
        ctx.restore();
      }

      const drawP = note.holding ? 1 : headProgress;
      const proj = this.projectLane(note.lane, drawP);
      const bob = Math.sin(this.time * 2.8 + note.id * 1.1) * 2.2 * proj.scale;
      const sink = note.depression * 6;
      const padW = proj.laneW * (note.holding ? 0.96 : 0.9);
      const padH = padW * 0.88;

      // Atmospheric depth fog fade-in from far horizon
      const depthFade = Math.min(1, Math.max(0, (drawP + 0.02) * 3.8));
      const exitFade = note.missed ? Math.max(0.18, 1 - (drawP - 1.0) * 3.8) : 1;
      const sprite = note.missed ? this.assets.missedPad : this.assets.lilypads[note.padVariant];

      ctx.save();
      ctx.globalAlpha = depthFade * exitFade;

      if (!note.missed && !note.holding && drawP > 0.72 && drawP < 1.07) {
        const proximity = 1 - Math.abs(1 - drawP) / 0.28;
        if (proximity > 0) {
          ctx.strokeStyle = this.hexToRgba(this.activeFrogs[note.lane].palette.rippleColor, proximity * 0.48);
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.ellipse(proj.x, proj.y + bob + 4, padW * 0.44, padH * 0.28, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      ctx.drawImage(sprite, proj.x - padW / 2, proj.y + bob + sink - padH / 2, padW, padH);

      // Small luminous dew-bud marker on hold notes
      if (note.duration > 0 && !note.missed) {
        ctx.fillStyle = note.holding ? '#f6ecc4' : '#f4fff0';
        ctx.beginPath();
        ctx.arc(proj.x, proj.y + bob + sink - 4, Math.max(3.5, padW * 0.072), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    return activeCount;
  }

  /**
   * Renders the quartet of 4 dancing frogs — one perched on each lilypad lane.
   */
  private drawFrogQuartet(ctx: CanvasRenderingContext2D, sim: RhythmSimulation, bass: number): void {
    const baseSize = Math.min(116, this.bottomLaneW * 0.88);

    for (let i = 0; i < 4; i++) {
      const f = sim.frogs[i];
      const skin = this.activeFrogs[i];
      const spriteSet = getOrBakeFrog(this.assets, skin);
      const cx = this.laneCentersX[i];
      const padBob = Math.sin(this.time * 2.0 + i * 1.45) * 1.8;
      const baseY = this.receptorY + padBob + f.padBounce * 6 - 4;

      const breath = f.jumpProgress >= 1 ? Math.sin(this.time * 3.2 + f.dancePhase) * 0.026 : 0;
      const jumpLift = f.jumpHeight * Math.min(88, this.bottomLaneW * 0.68);
      const crouchSink = f.crouch * 7;
      const frogSize = baseSize * f.sizeScale;

      // 1. Height-scaled grounded cast shadow on the lilypad
      const shadowScale = Math.max(0.48, 1 - f.jumpHeight * 0.36);
      const shadowAlpha = Math.max(0.18, 0.62 - f.jumpHeight * 0.34);
      ctx.save();
      ctx.globalAlpha = shadowAlpha;
      const sw = frogSize * 0.82 * shadowScale;
      const sh = frogSize * 0.5 * shadowScale;
      ctx.drawImage(
        this.assets.shadowDisc,
        cx - sw / 2 + f.jumpHeight * 11,
        baseY + 8 - sh / 2 + f.jumpHeight * 13,
        sw,
        sh
      );
      ctx.restore();

      // 2. Choose pose sprite
      const sprite =
        f.jumpHeight > 0.16
          ? spriteSet.leap
          : f.crouch > 0.22
            ? spriteSet.crouch
            : f.isBlinking
              ? spriteSet.blink
              : spriteSet.idle;

      const sx = (1 / Math.sqrt(Math.max(0.62, f.squash))) * (1 + breath + f.crouch * 0.09);
      const sy = f.squash * (1 - breath - f.crouch * 0.15);
      // Slight 3D scale boost as frog leaps upward toward the camera
      const zScale = 1 + f.jumpHeight * 0.22 + bass * 0.012;

      ctx.save();
      ctx.translate(cx, baseY - jumpLift + crouchSink);
      ctx.rotate(f.tiltAngle + f.spinOffset);
      ctx.scale(sx * zScale, sy * zScale);

      if (sim.combo >= 20 && this.resolvedQuality === 'high' && f.jumpHeight > 0.25) {
        ctx.save();
        ctx.globalAlpha = Math.min(0.28, (sim.combo - 15) / 110);
        ctx.fillStyle = skin.palette.glowColor;
        ctx.beginPath();
        ctx.arc(0, 0, frogSize * 0.42, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.drawImage(sprite, -frogSize / 2, -frogSize / 2, frogSize, frogSize);
      ctx.restore();
    }
  }

  /**
   * Flat, understated Futura key prompts directly below each receptor lilypad.
   * No boxes, no borders, no pills.
   */
  private drawFlatKeyPrompts(ctx: CanvasRenderingContext2D, sim: RhythmSimulation): void {
    const ky = this.receptorY + Math.max(46, this.bottomLaneW * 0.42);
    ctx.save();
    ctx.font = `600 13px ${FONT_HUD}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < 4; i++) {
      const pressed = sim.lanePressed[i];
      const flash = sim.laneFlashes[i];
      const alpha = pressed ? 0.96 : 0.48 + flash * 0.35;
      ctx.fillStyle = pressed
        ? this.activeFrogs[i].palette.rippleColor
        : `rgba(222, 240, 229, ${alpha})`;
      ctx.fillText(this.keyLabels[i], this.laneCentersX[i], ky);
    }
    ctx.restore();
  }

  private drawRipples(ctx: CanvasRenderingContext2D): void {
    const r = this.ripples;
    const accent = this.activeFrogs[0].palette.rippleColor;

    for (let i = 0; i < r.capacity; i++) {
      if (r.active[i] === 0) continue;
      ctx.save();
      ctx.globalAlpha = r.alpha[i];
      // Soft dark outer refraction ring
      ctx.strokeStyle = 'rgba(4, 24, 22, 0.42)';
      ctx.lineWidth = r.lineWidth[i] + 1.4;
      ctx.beginPath();
      ctx.ellipse(r.x[i], r.y[i] + 2, r.radius[i], r.radius[i] * 0.56, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Bright meniscus inner highlight ring
      ctx.strokeStyle =
        r.kind[i] === 2 ? '#e8a4a0' : r.kind[i] === 1 ? accent : 'rgba(228, 250, 238, 0.9)';
      ctx.lineWidth = r.lineWidth[i];
      ctx.beginPath();
      ctx.ellipse(r.x[i], r.y[i], r.radius[i], r.radius[i] * 0.56, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawDroplets(ctx: CanvasRenderingContext2D): void {
    const d = this.droplets;
    const accent = this.activeFrogs[0].palette.dropletColor;
    for (let i = 0; i < d.capacity; i++) {
      if (d.active[i] === 0) continue;
      const t = d.life[i] / d.maxLife[i];
      ctx.globalAlpha = (1 - t) * 0.9;
      ctx.fillStyle = d.accented[i] === 1 ? accent : '#e6fff7';
      ctx.beginPath();
      ctx.arc(d.x[i], d.y[i], d.size[i] * (1 - t * 0.45), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private drawSunbeams(ctx: CanvasRenderingContext2D, w: number, h: number, bass: number): void {
    ctx.save();
    const sway = Math.sin(this.time * 0.32) * 26;
    const beams = [
      { x: w * 0.14 + sway, width: 140, alpha: 0.055 + bass * 0.02 },
      { x: w * 0.45 - sway * 0.5, width: 200, alpha: 0.045 + bass * 0.018 },
      { x: w * 0.78 + sway * 0.35, width: 120, alpha: 0.036 },
    ];
    for (const b of beams) {
      const g = ctx.createLinearGradient(b.x, 0, b.x + 150, h * 0.85);
      g.addColorStop(0, `rgba(246, 244, 212, ${b.alpha})`);
      g.addColorStop(1, 'rgba(246, 244, 212, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(b.x, 0);
      ctx.lineTo(b.x + b.width, 0);
      ctx.lineTo(b.x + b.width + 200, h);
      ctx.lineTo(b.x + 130, h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private drawHorizonMist(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const mist = ctx.createLinearGradient(0, 0, 0, h * 0.2);
    mist.addColorStop(0, 'rgba(176, 214, 198, 0.22)');
    mist.addColorStop(0.5, 'rgba(104, 158, 146, 0.08)');
    mist.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = mist;
    ctx.fillRect(0, 0, w, h * 0.2);
  }

  private drawPollen(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const p = this.pollen;
    ctx.fillStyle = '#f8f2cf';
    for (let i = 0; i < p.count; i++) {
      const alpha = 0.16 + Math.sin(p.phase[i]) * 0.11;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(p.u[i] * w, p.v[i] * h, p.r[i], 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /** Soft overhanging silhouette reed blades in top corners for cinematic 3D depth. */
  private drawCornerReeds(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const sway = Math.sin(this.time * 0.9) * 8;
    ctx.save();
    ctx.fillStyle = 'rgba(4, 22, 20, 0.55)';

    // Left bank reeds
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(w * 0.08 + sway, h * 0.06, w * 0.14 + sway, h * 0.18);
    ctx.quadraticCurveTo(w * 0.05 + sway * 0.5, h * 0.07, 0, h * 0.05);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, h * 0.06);
    ctx.quadraticCurveTo(w * 0.05 - sway * 0.4, h * 0.12, w * 0.09 - sway * 0.4, h * 0.26);
    ctx.quadraticCurveTo(w * 0.025, h * 0.14, 0, h * 0.12);
    ctx.closePath();
    ctx.fill();

    // Right bank reeds
    ctx.beginPath();
    ctx.moveTo(w, 0);
    ctx.quadraticCurveTo(w * 0.92 - sway, h * 0.05, w * 0.86 - sway, h * 0.16);
    ctx.quadraticCurveTo(w * 0.95 - sway * 0.5, h * 0.06, w, h * 0.04);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  private drawFeedbackHud(ctx: CanvasRenderingContext2D, sim: RhythmSimulation): void {
    const cx = this.width / 2;

    if (sim.combo >= 4) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = `500 58px ${FONT_HUD}`;
      ctx.fillStyle = 'rgba(232, 244, 236, 0.2)';
      ctx.fillText(String(sim.combo), cx, this.height * 0.24);
      ctx.restore();
    }

    const jb = sim.judgmentBanner;
    if (jb.alpha > 0.03) {
      const lift = jb.age * 32;
      ctx.save();
      ctx.globalAlpha = jb.alpha;
      ctx.textAlign = 'center';
      ctx.font = `600 20px ${FONT_HUD}`;
      ctx.letterSpacing = '0.16em';
      ctx.fillStyle = 'rgba(4, 20, 19, 0.55)';
      ctx.fillText(jb.text, cx, this.height * 0.33 - lift + 1.5);
      ctx.fillStyle = JUDGMENT_COLORS[jb.judgment];
      ctx.fillText(jb.text, cx, this.height * 0.33 - lift);
      ctx.restore();
    }

    // Ultra-subtle hairline hit-error timing guide beneath the key prompts
    const meterW = 144;
    const my = this.receptorY + Math.max(66, this.bottomLaneW * 0.56);
    ctx.fillStyle = 'rgba(220, 242, 230, 0.13)';
    ctx.fillRect(cx - meterW / 2, my, meterW, 1.5);
    ctx.fillStyle = 'rgba(220, 242, 230, 0.42)';
    ctx.fillRect(cx - 0.75, my - 3.5, 1.5, 8.5);

    for (let i = 0; i < sim.recentErrors.length; i++) {
      const err = sim.recentErrors[i];
      const clamped = Math.max(-125, Math.min(125, err.offsetMs));
      const ex = cx + (clamped / 125) * (meterW / 2);
      ctx.globalAlpha = ((i + 1) / sim.recentErrors.length) * 0.78;
      ctx.fillStyle = JUDGMENT_COLORS[err.judgment];
      ctx.fillRect(ex - 1, my - 3, 2, 7.5);
    }
    ctx.globalAlpha = 1;
  }

  private hexToRgba(hex: string, alpha: number): string {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return `rgba(183, 245, 210, ${alpha})`;
    const n = parseInt(clean, 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
}
