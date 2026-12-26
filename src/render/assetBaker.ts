import type { FrogPalette, FrogSkin } from '../types';

export type FrogPose = 'idle' | 'crouch' | 'leap';

export interface FrogSpriteSet {
  idle: HTMLCanvasElement;
  crouch: HTMLCanvasElement;
  leap: HTMLCanvasElement;
  blink: HTMLCanvasElement;
}

export interface BakedAssets {
  causticsTile: HTMLCanvasElement;
  lilypads: HTMLCanvasElement[];
  receptorPad: HTMLCanvasElement;
  missedPad: HTMLCanvasElement;
  lotusBlossoms: HTMLCanvasElement[];
  shadowDisc: HTMLCanvasElement;
  frogCache: Map<string, FrogSpriteSet>;
}

function createOffscreen(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Generates a tileable water caustic light-web texture using soft wave interference.
 */
function bakeCausticsTile(size = 256): HTMLCanvasElement {
  const canvas = createOffscreen(size, size);
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const tau = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const ny = (y / size) * tau;
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * tau;
      const w1 = Math.sin(nx * 2 + Math.cos(ny * 2));
      const w2 = Math.cos(ny * 3 - Math.sin(nx * 2));
      const w3 = Math.sin((nx + ny) * 2 + Math.cos(nx - ny));
      const w4 = Math.cos((nx - ny) * 3 + Math.sin(ny * 2));
      const v = (w1 + w2 + w3 * 0.7 + w4 * 0.6) / 3.3;
      const ridge = Math.pow(Math.max(0, 1 - Math.abs(v) * 2.2), 2.5);
      const glow = Math.pow(Math.max(0, 1 - Math.abs(v) * 1.15), 3.0) * 0.34;
      const intensity = Math.min(1, ridge * 0.88 + glow);

      const idx = (y * size + x) * 4;
      data[idx] = 204;
      data[idx + 1] = 250;
      data[idx + 2] = 232;
      data[idx + 3] = Math.round(intensity * 92);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Soft elliptical contact shadow disc scaled dynamically for 3D leap height.
 */
function bakeShadowDisc(w = 160, h = 104): HTMLCanvasElement {
  const canvas = createOffscreen(w, h);
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
  grad.addColorStop(0, 'rgba(3, 18, 17, 0.68)');
  grad.addColorStop(0.5, 'rgba(3, 18, 17, 0.34)');
  grad.addColorStop(0.82, 'rgba(3, 18, 17, 0.08)');
  grad.addColorStop(1, 'rgba(3, 18, 17, 0)');
  ctx.save();
  ctx.scale(1, h / w);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(w / 2, w / 2, w / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  return canvas;
}

/**
 * Pre-bakes a lush 3D top-angled lotus flower blossom for pond bank framing.
 */
function bakeLotusBlossom(tint: 'blush' | 'ivory'): HTMLCanvasElement {
  const size = 148;
  const c = createOffscreen(size, size);
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size * 0.52;

  // Water contact shadow
  const sh = ctx.createRadialGradient(cx + 4, cy + 9, 6, cx + 4, cy + 9, 54);
  sh.addColorStop(0, 'rgba(4, 24, 22, 0.5)');
  sh.addColorStop(1, 'rgba(4, 24, 22, 0)');
  ctx.fillStyle = sh;
  ctx.beginPath();
  ctx.ellipse(cx + 4, cy + 9, 54, 42, 0, 0, Math.PI * 2);
  ctx.fill();

  const drawPetalRing = (count: number, rx: number, ry: number, rotOffset: number, innerColor: string, outerColor: string) => {
    for (let i = 0; i < count; i++) {
      const a = rotOffset + (i * Math.PI * 2) / count;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a);
      ctx.scale(1, 0.78);

      const g = ctx.createLinearGradient(0, -rx * 0.15, 0, -rx * 1.15);
      g.addColorStop(0, innerColor);
      g.addColorStop(0.65, outerColor);
      g.addColorStop(1, '#fff9fb');

      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, -4);
      ctx.quadraticCurveTo(ry, -rx * 0.55, 0, -rx);
      ctx.quadraticCurveTo(-ry, -rx * 0.55, 0, -4);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = tint === 'blush' ? 'rgba(195, 118, 138, 0.32)' : 'rgba(182, 168, 145, 0.32)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
  };

  if (tint === 'blush') {
    drawPetalRing(10, 56, 22, 0.2, '#b85a77', '#e8a2b8');
    drawPetalRing(8, 44, 18, 0.52, '#d47493', '#f5c6d4');
    drawPetalRing(6, 30, 14, 0.15, '#e89bb4', '#fff0f5');
  } else {
    drawPetalRing(10, 56, 22, 0.3, '#bfa989', '#ede4d5');
    drawPetalRing(8, 44, 18, 0.65, '#d6c6a8', '#f7f2e8');
    drawPetalRing(6, 30, 14, 0.1, '#e8dec9', '#ffffff');
  }

  // Golden stamen center
  const cg = ctx.createRadialGradient(cx - 2, cy - 3, 1, cx, cy, 14);
  cg.addColorStop(0, '#fff7ae');
  cg.addColorStop(0.55, '#eab308');
  cg.addColorStop(1, '#854d0e');
  ctx.fillStyle = cg;
  ctx.beginPath();
  ctx.ellipse(cx, cy - 1, 13, 10, 0, 0, Math.PI * 2);
  ctx.fill();

  return c;
}

function traceLilypadPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  notchAngle: number,
  notchWidth: number,
  seed: number
): void {
  const steps = 68;
  const start = notchAngle + notchWidth / 2;
  const end = notchAngle + Math.PI * 2 - notchWidth / 2;

  ctx.beginPath();
  ctx.moveTo(cx, cy + ry * 0.04);

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = start + (end - start) * t;
    const wobble =
      1 +
      Math.sin(a * 5 + seed * 1.7) * 0.024 +
      Math.cos(a * 9 - seed * 2.3) * 0.014 +
      Math.sin(a * 13 + seed) * 0.008;
    const edgeDist = Math.min(t, 1 - t);
    const notchTaper = edgeDist < 0.06 ? 0.92 + (edgeDist / 0.06) * 0.08 : 1;
    ctx.lineTo(
      cx + Math.cos(a) * rx * wobble * notchTaper,
      cy + Math.sin(a) * ry * wobble * notchTaper
    );
  }
  ctx.closePath();
}

/**
 * Bakes a 3D-extruded, veined, sunlit lilypad with real side thickness,
 * underside water reflection, meniscus rim glow, concave center AO, and dew drops.
 */
function bakeLilypad(
  variant: number,
  mode: 'normal' | 'receptor' | 'missed' = 'normal'
): HTMLCanvasElement {
  const size = 240;
  const canvas = createOffscreen(size, size);
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(variant * 97 + 19);

  const cx = size * 0.5;
  const cy = size * 0.45;
  const rx = 92;
  const ry = 58; // flatter ellipse for stronger 3D camera tilt
  const notchAngle =
    mode === 'receptor' ? Math.PI * 0.52 : -Math.PI * 0.45 + (variant - 1.5) * 0.25;
  const notchWidth = 0.42 + rand() * 0.14;

  // 1. Deep soft pond shadow beneath extruded pad
  ctx.save();
  ctx.shadowColor = mode === 'missed' ? 'rgba(42, 16, 16, 0.55)' : 'rgba(3, 24, 21, 0.65)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetX = 6;
  ctx.shadowOffsetY = 16;
  traceLilypadPath(ctx, cx, cy + 7, rx * 0.99, ry * 0.99, notchAngle, notchWidth, variant + 1);
  ctx.fillStyle = mode === 'missed' ? '#362220' : '#0f301e';
  ctx.fill();
  ctx.restore();

  // 2. 3D extruded wet leaf lip (stacked dark underside slices for real slab thickness)
  const thickness = mode === 'receptor' ? 11 : 9;
  for (let z = thickness; z >= 1; z--) {
    traceLilypadPath(ctx, cx + z * 0.12, cy + z, rx * 1.002, ry * 1.002, notchAngle, notchWidth, variant + 1);
    if (mode === 'missed') {
      ctx.fillStyle = z > 5 ? '#2b1917' : '#4a2e2a';
    } else if (mode === 'receptor') {
      ctx.fillStyle = z > 6 ? '#0d2b1c' : '#1b5033';
    } else {
      ctx.fillStyle = z > 5 ? '#0f2e1a' : '#20572d';
    }
    ctx.fill();
  }

  // 3. Soft translucent water meniscus rim around base
  ctx.save();
  traceLilypadPath(ctx, cx, cy + 5, rx + 4, ry + 3, notchAngle, notchWidth, variant + 1);
  ctx.strokeStyle =
    mode === 'missed'
      ? 'rgba(240, 145, 130, 0.16)'
      : mode === 'receptor'
        ? 'rgba(182, 250, 224, 0.34)'
        : 'rgba(182, 245, 212, 0.28)';
  ctx.lineWidth = 3.2;
  ctx.stroke();
  ctx.restore();

  // 4. Main top leaf surface with rich sunlit directional shading
  ctx.save();
  traceLilypadPath(ctx, cx, cy, rx, ry, notchAngle, notchWidth, variant + 1);
  ctx.clip();

  const bodyGrad = ctx.createRadialGradient(
    cx - rx * 0.34,
    cy - ry * 0.42,
    6,
    cx + rx * 0.12,
    cy + ry * 0.14,
    rx * 1.18
  );
  if (mode === 'missed') {
    bodyGrad.addColorStop(0, '#8e6258');
    bodyGrad.addColorStop(0.55, '#5f3d37');
    bodyGrad.addColorStop(1, '#2f1c1b');
  } else if (mode === 'receptor') {
    bodyGrad.addColorStop(0, '#78c979');
    bodyGrad.addColorStop(0.42, '#3d8f56');
    bodyGrad.addColorStop(0.84, '#1b5435');
    bodyGrad.addColorStop(1, '#0e3320');
  } else {
    const warm = (variant % 2) * 0.05;
    bodyGrad.addColorStop(0, warm > 0 ? '#92d466' : '#80ca5c');
    bodyGrad.addColorStop(0.38, '#4a9644');
    bodyGrad.addColorStop(0.8, '#24592d');
    bodyGrad.addColorStop(1, '#14381d');
  }
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(0, 0, size, size);

  // Subtle subsurface sunlight glow near the V-notch
  const sss = ctx.createRadialGradient(cx, cy - ry * 0.2, 4, cx, cy, rx * 0.72);
  sss.addColorStop(0, mode === 'missed' ? 'rgba(180, 120, 95, 0.12)' : 'rgba(204, 255, 130, 0.2)');
  sss.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = sss;
  ctx.fillRect(0, 0, size, size);

  // Organic chlorophyll mottling
  for (let i = 0; i < 18; i++) {
    const a = rand() * Math.PI * 2;
    const d = 0.14 + rand() * 0.74;
    const bx = cx + Math.cos(a) * rx * d;
    const by = cy + Math.sin(a) * ry * d;
    const br = 8 + rand() * 20;
    const g = ctx.createRadialGradient(bx, by, 1, bx, by, br);
    g.addColorStop(
      0,
      rand() > 0.45
        ? mode === 'missed'
          ? 'rgba(165, 105, 85, 0.14)'
          : 'rgba(195, 245, 130, 0.14)'
        : 'rgba(10, 34, 16, 0.18)'
    );
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  }

  // Concave cupped bowl AO in the center (sells 3D curvature!)
  const cupAO = ctx.createRadialGradient(cx, cy + 4, 2, cx, cy + 4, rx * 0.42);
  cupAO.addColorStop(0, 'rgba(8, 32, 16, 0.36)');
  cupAO.addColorStop(1, 'rgba(8, 32, 16, 0)');
  ctx.fillStyle = cupAO;
  ctx.fillRect(0, 0, size, size);

  // Radial branching veins with recessed shadow & sunlit ridge
  const veinCount = 15;
  const vStart = notchAngle + notchWidth / 2 + 0.1;
  const vEnd = notchAngle + Math.PI * 2 - notchWidth / 2 - 0.1;

  for (let i = 0; i < veinCount; i++) {
    const t = i / (veinCount - 1);
    const a = vStart + (vEnd - vStart) * t;
    const midA = a + (rand() - 0.5) * 0.1;
    const ex = cx + Math.cos(a) * rx * 0.93;
    const ey = cy + Math.sin(a) * ry * 0.93;
    const mx = cx + Math.cos(midA) * rx * 0.5;
    const my = cy + Math.sin(midA) * ry * 0.5;

    ctx.strokeStyle = mode === 'missed' ? 'rgba(42, 20, 18, 0.42)' : 'rgba(12, 42, 18, 0.42)';
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(cx, cy + 3);
    ctx.quadraticCurveTo(mx + 1, my + 2.2, ex, ey + 1.8);
    ctx.stroke();

    ctx.strokeStyle = mode === 'missed' ? 'rgba(195, 138, 118, 0.25)' : 'rgba(202, 248, 152, 0.36)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(cx, cy + 3);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();
  }

  // Strong 3D upper-left specular waxy lip highlight
  const rimGrad = ctx.createLinearGradient(cx - rx, cy - ry, cx + rx * 0.55, cy + ry * 0.55);
  rimGrad.addColorStop(0, mode === 'missed' ? 'rgba(235, 195, 180, 0.35)' : 'rgba(242, 255, 214, 0.7)');
  rimGrad.addColorStop(0.45, 'rgba(220, 255, 210, 0.12)');
  rimGrad.addColorStop(1, 'rgba(0,0,0,0)');
  traceLilypadPath(ctx, cx, cy, rx - 1.5, ry - 1.5, notchAngle, notchWidth, variant + 1);
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = 3.8;
  ctx.stroke();

  // Glistening dew droplets
  if (mode !== 'missed') {
    const dropCount = mode === 'receptor' ? 3 : 4;
    for (let i = 0; i < dropCount; i++) {
      const a = vStart + 0.35 + (vEnd - vStart - 0.7) * ((i + rand() * 0.45) / dropCount);
      const dist = 0.42 + rand() * 0.36;
      const dx = cx + Math.cos(a) * rx * dist;
      const dy = cy + Math.sin(a) * ry * dist;
      const dr = 2.8 + rand() * 2.8;

      ctx.fillStyle = 'rgba(8, 30, 14, 0.38)';
      ctx.beginPath();
      ctx.ellipse(dx + 1.6, dy + 2.4, dr * 1.1, dr * 0.78, 0, 0, Math.PI * 2);
      ctx.fill();

      const dg = ctx.createRadialGradient(dx - dr * 0.3, dy - dr * 0.3, 0.4, dx, dy, dr);
      dg.addColorStop(0, 'rgba(255,255,255,0.92)');
      dg.addColorStop(0.45, 'rgba(215,255,235,0.48)');
      dg.addColorStop(1, 'rgba(72,158,98,0.72)');
      ctx.fillStyle = dg;
      ctx.beginPath();
      ctx.ellipse(dx, dy, dr, dr * 0.8, -0.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(dx - dr * 0.32, dy - dr * 0.28, dr * 0.28, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();

  traceLilypadPath(ctx, cx, cy, rx, ry, notchAngle, notchWidth, variant + 1);
  ctx.strokeStyle = mode === 'missed' ? 'rgba(36, 16, 14, 0.6)' : 'rgba(10, 38, 18, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  return canvas;
}

function drawWebbedFoot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  scale: number,
  color: string,
  highlight: string
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(-13, 8, -14, 18);
  ctx.quadraticCurveTo(-6, 15, 0, 22);
  ctx.quadraticCurveTo(6, 15, 14, 18);
  ctx.quadraticCurveTo(13, 8, 0, 0);
  ctx.fill();

  for (const [tx, ty] of [
    [-11, 16],
    [0, 20],
    [11, 16],
  ]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    ctx.fillStyle = highlight;
    ctx.beginPath();
    ctx.arc(tx, ty, 2.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawFrogPatterns(ctx: CanvasRenderingContext2D, p: FrogPalette): void {
  ctx.fillStyle = p.patternColor;
  ctx.strokeStyle = p.patternColor;

  switch (p.patternStyle) {
    case 'classic': {
      ctx.globalAlpha = 0.6;
      for (const [x, y, rx, ry, rot] of [
        [-14, -4, 6.2, 4.6, -0.3],
        [15, -2, 6.5, 4.8, 0.2],
        [-12, 16, 7.6, 5.2, 0.2],
        [13, 18, 6.8, 5, -0.2],
        [0, 9, 5.2, 4, 0],
        [-6, -18, 4, 3, -0.4],
        [7, -16, 4.2, 3, 0.3],
      ]) {
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = p.bodyHighlight;
      ctx.globalAlpha = 0.52;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-14, -18);
      ctx.quadraticCurveTo(-23, 6, -15, 30);
      ctx.moveTo(14, -18);
      ctx.quadraticCurveTo(23, 6, 15, 30);
      ctx.stroke();
      break;
    }
    case 'dart': {
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.ellipse(-12, 12, 4.5, 9, 0.25, 0, Math.PI * 2);
      ctx.ellipse(13, 10, 4.5, 9, -0.25, 0, Math.PI * 2);
      ctx.ellipse(0, -10, 3.8, 6, 0, 0, Math.PI * 2);
      ctx.ellipse(-17, -6, 3.2, 4.5, -0.3, 0, Math.PI * 2);
      ctx.ellipse(17, -6, 3.2, 4.5, 0.3, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'moss': {
      ctx.globalAlpha = 0.65;
      for (const [x, y, rx, ry, rot] of [
        [-14, 2, 11, 7, 0.4],
        [14, 14, 12, 8, -0.3],
        [4, -12, 9, 6, 0.2],
        [-8, 22, 10, 6, -0.2],
      ]) {
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = p.bodyHighlight;
      ctx.globalAlpha = 0.55;
      for (let i = 0; i < 20; i++) {
        const a = (i * 2.4) % (Math.PI * 2);
        const r = 6 + ((i * 11) % 21);
        ctx.beginPath();
        ctx.arc(Math.cos(a) * r, Math.sin(a) * r + 4, 1.8 + (i % 2) * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'glass': {
      const g = ctx.createRadialGradient(0, 6, 3, 0, 6, 26);
      g.addColorStop(0, 'rgba(255, 130, 102, 0.68)');
      g.addColorStop(0.6, 'rgba(255, 195, 175, 0.36)');
      g.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = g;
      ctx.globalAlpha = 0.92;
      ctx.beginPath();
      ctx.ellipse(0, 6, 25, 30, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff5e6';
      ctx.globalAlpha = 0.6;
      for (const [x, y] of [
        [-10, -8],
        [9, -6],
        [-13, 14],
        [12, 16],
        [0, 22],
        [-4, 4],
        [7, 4],
      ]) {
        ctx.beginPath();
        ctx.arc(x, y, 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'koi': {
      ctx.fillStyle = p.patternColor;
      ctx.globalAlpha = 0.94;
      ctx.beginPath();
      ctx.ellipse(-9, -10, 12, 10, -0.35, 0, Math.PI * 2);
      ctx.ellipse(12, 12, 13, 12, 0.3, 0, Math.PI * 2);
      ctx.ellipse(-10, 24, 9, 7, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1f1d1a';
      ctx.beginPath();
      ctx.ellipse(12, -12, 6, 5, 0.2, 0, Math.PI * 2);
      ctx.ellipse(-14, 8, 5, 7, -0.25, 0, Math.PI * 2);
      ctx.ellipse(2, 26, 4.5, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'obsidian': {
      ctx.strokeStyle = p.patternColor;
      ctx.lineWidth = 2.0;
      ctx.globalAlpha = 0.78;
      ctx.beginPath();
      ctx.moveTo(0, -24);
      ctx.quadraticCurveTo(-8, -4, -14, 24);
      ctx.moveTo(0, -24);
      ctx.quadraticCurveTo(8, -4, 14, 24);
      ctx.moveTo(-4, 0);
      ctx.quadraticCurveTo(-18, 6, -22, 14);
      ctx.moveTo(4, 0);
      ctx.quadraticCurveTo(18, 6, 22, 14);
      ctx.stroke();
      ctx.fillStyle = '#e0efff';
      ctx.globalAlpha = 0.82;
      for (const [x, y, r] of [
        [-10, -14, 1.3],
        [12, -6, 1.5],
        [0, 12, 1.6],
        [-7, 19, 1.2],
        [16, 19, 1.1],
      ]) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'sapphire': {
      ctx.fillStyle = p.patternColor;
      ctx.globalAlpha = 0.88;
      for (const [x, y, rx, ry] of [
        [0, -14, 5, 3.8],
        [-13, -4, 5.5, 4.5],
        [13, -2, 6, 4.5],
        [-7, 10, 6.5, 5],
        [10, 12, 5.8, 4.8],
        [0, 24, 6.2, 4.5],
        [-15, 22, 4.5, 4],
        [15, 23, 4.5, 4],
      ]) {
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, 0.15, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'jewel': {
      const irid = ctx.createLinearGradient(-24, -24, 24, 28);
      irid.addColorStop(0, 'rgba(130, 255, 230, 0.78)');
      irid.addColorStop(0.5, 'rgba(196, 132, 252, 0.68)');
      irid.addColorStop(1, 'rgba(99, 102, 241, 0.62)');
      ctx.fillStyle = irid;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.moveTo(0, -28);
      ctx.bezierCurveTo(18, -14, 22, 10, 0, 30);
      ctx.bezierCurveTo(-22, 10, -18, -14, 0, -28);
      ctx.fill();
      ctx.strokeStyle = '#e8fffb';
      ctx.lineWidth = 2.0;
      ctx.globalAlpha = 0.78;
      ctx.beginPath();
      ctx.moveTo(0, -24);
      ctx.lineTo(0, 26);
      ctx.moveTo(-14, -6);
      ctx.quadraticCurveTo(0, 4, 14, -6);
      ctx.moveTo(-16, 10);
      ctx.quadraticCurveTo(0, 18, 16, 10);
      ctx.stroke();
      break;
    }
  }
}

function drawFrogEye(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  p: FrogPalette,
  blink: boolean
): void {
  // Raised 3D eye socket mound
  ctx.fillStyle = p.bodyShadow;
  ctx.beginPath();
  ctx.ellipse(x, y + 1.8, 10.6, 9.6, 0, 0, Math.PI * 2);
  ctx.fill();

  if (blink) {
    ctx.fillStyle = p.bodyBase;
    ctx.beginPath();
    ctx.ellipse(x, y, 8.8, 7.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = p.bodyShadow;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 7, y + 1);
    ctx.quadraticCurveTo(x, y + 3.5, x + 7, y + 1);
    ctx.stroke();
    return;
  }

  const ig = ctx.createRadialGradient(x - 2.6, y - 3.0, 0.8, x, y, 9.4);
  ig.addColorStop(0, '#ffffff');
  ig.addColorStop(0.24, p.eyeIris);
  ig.addColorStop(0.84, p.eyeIris);
  ig.addColorStop(1, '#090d0b');
  ctx.fillStyle = ig;
  ctx.beginPath();
  ctx.ellipse(x, y, 9.0, 8.2, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#070a09';
  ctx.beginPath();
  ctx.ellipse(x, y, 5.1, 3.1, 0, 0, Math.PI * 2);
  ctx.fill();

  // Sharp glass dome reflections
  ctx.fillStyle = p.eyeHighlight;
  ctx.beginPath();
  ctx.ellipse(x - 3.0, y - 3.1, 3.0, 1.9, -0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 0.72;
  ctx.beginPath();
  ctx.arc(x + 3.0, y + 2.4, 1.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

/**
 * Draws a sculpted, 3D-shaded frog facing slightly upward (-Y) with
 * volume rim-lighting, water bounce-light, specular wetness, and grounded anatomy.
 */
export function drawFrogSprite(
  ctx: CanvasRenderingContext2D,
  skin: FrogSkin,
  pose: FrogPose,
  size: number,
  blink = false
): void {
  const p = skin.palette;
  ctx.save();
  ctx.translate(size / 2, size * 0.52);
  const scale = size / 140;
  ctx.scale(scale, scale);

  const isLeap = pose === 'leap';
  const isCrouch = pose === 'crouch';
  const bodySy = isLeap ? 1.13 : isCrouch ? 0.84 : 1.0;
  const bodySx = isLeap ? 0.9 : isCrouch ? 1.1 : 1.0;

  // 1. Subtle puffed underside / belly anchor (sells 3D thickness beneath torso)
  ctx.save();
  ctx.scale(bodySx, bodySy);
  ctx.fillStyle = p.bodyShadow;
  ctx.beginPath();
  ctx.ellipse(1, 10, 28, 32, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = p.belly;
  ctx.globalAlpha = 0.35;
  ctx.beginPath();
  ctx.ellipse(0, -18, 22, 16, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 2. Muscular Hind Legs
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);

    if (isLeap) {
      const lg = ctx.createLinearGradient(12, 22, 30, 56);
      lg.addColorStop(0, p.bodyHighlight);
      lg.addColorStop(0.5, p.bodyBase);
      lg.addColorStop(1, p.bodyShadow);
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.ellipse(21, 37, 10.5, 17, -0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = p.bodyShadow;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      drawWebbedFoot(ctx, 26, 51, -0.22, 0.98, p.limbDark, p.bodyHighlight);
    } else {
      const crouchOff = isCrouch ? 7 : 0;
      const thGrad = ctx.createRadialGradient(22, 15 + crouchOff, 2, 25, 25 + crouchOff, 26);
      thGrad.addColorStop(0, p.bodyHighlight);
      thGrad.addColorStop(0.52, p.bodyBase);
      thGrad.addColorStop(1, p.bodyShadow);
      ctx.fillStyle = thGrad;
      ctx.beginPath();
      ctx.ellipse(24, 21 + crouchOff, 15, 19, -0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = p.bodyShadow;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Knee specular highlight
      ctx.fillStyle = p.specularTint;
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.ellipse(20, 14 + crouchOff, 4, 8, -0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;

      ctx.fillStyle = p.limbDark;
      ctx.beginPath();
      ctx.ellipse(30, 30 + crouchOff, 7.8, 13.5, 0.42, 0, Math.PI * 2);
      ctx.fill();
      drawWebbedFoot(ctx, 32, 34 + crouchOff, -0.92, 0.88, p.limbDark, p.bodyBase);
    }
    ctx.restore();
  }

  // 3. Forelegs
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);

    const fGrad = ctx.createRadialGradient(21, -16, 2, 24, -10, 16);
    fGrad.addColorStop(0, p.bodyHighlight);
    fGrad.addColorStop(0.6, p.bodyBase);
    fGrad.addColorStop(1, p.bodyShadow);
    ctx.fillStyle = fGrad;

    if (isLeap) {
      ctx.beginPath();
      ctx.ellipse(25, -14, 6.5, 14, 0.55, 0, Math.PI * 2);
      ctx.fill();
      drawWebbedFoot(ctx, 30, -25, 2.7, 0.65, p.limbDark, p.bodyHighlight);
    } else {
      const cy = isCrouch ? -6 : -11;
      ctx.beginPath();
      ctx.ellipse(24, cy, 7.5, 13, -0.68, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = p.bodyShadow;
      ctx.lineWidth = 1.3;
      ctx.stroke();
      drawWebbedFoot(ctx, 29, cy - 11, 2.4, 0.72, p.limbDark, p.bodyHighlight);
    }
    ctx.restore();
  }

  // 4. Sculpted 3D Torso & Snout
  ctx.save();
  ctx.scale(bodySx, bodySy);

  const traceBody = () => {
    ctx.beginPath();
    ctx.moveTo(0, -42);
    ctx.bezierCurveTo(19, -39, 29, -22, 28, -5);
    ctx.bezierCurveTo(31, 12, 28, 29, 13, 36);
    ctx.quadraticCurveTo(0, 40, -13, 36);
    ctx.bezierCurveTo(-28, 29, -31, 12, -28, -5);
    ctx.bezierCurveTo(-29, -22, -19, -39, 0, -42);
    ctx.closePath();
  };

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 6;
  traceBody();
  ctx.fillStyle = p.bodyShadow;
  ctx.fill();
  ctx.restore();

  ctx.save();
  traceBody();
  ctx.clip();

  // Primary directional sunlit skin gradient
  const skinGrad = ctx.createRadialGradient(-11, -20, 4, 4, 6, 52);
  skinGrad.addColorStop(0, p.bodyHighlight);
  skinGrad.addColorStop(0.45, p.bodyBase);
  skinGrad.addColorStop(1, p.bodyShadow);
  ctx.fillStyle = skinGrad;
  ctx.fillRect(-42, -52, 84, 104);

  // Subtle emerald water bounce light on lower-right edge (huge 3D realism boost!)
  const bounce = ctx.createRadialGradient(22, 26, 2, 22, 26, 28);
  bounce.addColorStop(0, 'rgba(130, 240, 210, 0.28)');
  bounce.addColorStop(1, 'rgba(130, 240, 210, 0)');
  ctx.fillStyle = bounce;
  ctx.fillRect(-42, -52, 84, 104);

  drawFrogPatterns(ctx, p);
  ctx.globalAlpha = 1;

  // Sculpted dorsal spine convexity shading
  const spineAO = ctx.createLinearGradient(-30, 0, 30, 0);
  spineAO.addColorStop(0, 'rgba(0, 0, 0, 0.4)');
  spineAO.addColorStop(0.28, 'rgba(0, 0, 0, 0)');
  spineAO.addColorStop(0.48, 'rgba(255, 255, 255, 0.2)');
  spineAO.addColorStop(0.72, 'rgba(0, 0, 0, 0)');
  spineAO.addColorStop(1, 'rgba(0, 0, 0, 0.42)');
  ctx.fillStyle = spineAO;
  ctx.fillRect(-35, -46, 70, 92);

  // Damp glossy specular skin sheen
  ctx.fillStyle = p.specularTint;
  ctx.globalAlpha = 0.38;
  ctx.beginPath();
  ctx.ellipse(-9, -4, 7.5, 18, -0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 0.48;
  ctx.beginPath();
  ctx.ellipse(-5, -26, 5.5, 8, -0.32, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 0.26;
  ctx.beginPath();
  ctx.ellipse(6, 18, 4.2, 9.5, 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.restore();

  traceBody();
  ctx.strokeStyle = p.bodyShadow;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Snout ridge & nostrils
  ctx.fillStyle = p.bodyShadow;
  ctx.beginPath();
  ctx.ellipse(-5.5, -34.5, 1.6, 1.1, -0.4, 0, Math.PI * 2);
  ctx.ellipse(5.5, -34.5, 1.6, 1.1, 0.4, 0, Math.PI * 2);
  ctx.fill();

  drawFrogEye(ctx, -14.8, -21.5, p, blink);
  drawFrogEye(ctx, 14.8, -21.5, p, blink);

  ctx.restore();
  ctx.restore();
}

export function bakeFrogSprites(skin: FrogSkin): FrogSpriteSet {
  const size = 160;
  const make = (pose: FrogPose, blink = false) => {
    const c = createOffscreen(size, size);
    const ctx = c.getContext('2d')!;
    drawFrogSprite(ctx, skin, pose, size, blink);
    return c;
  };
  return {
    idle: make('idle', false),
    crouch: make('crouch', false),
    leap: make('leap', false),
    blink: make('idle', true),
  };
}

export function renderFrogPreview(canvas: HTMLCanvasElement, skin: FrogSkin): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 120;
  const h = canvas.clientHeight || 120;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const bg = ctx.createRadialGradient(w * 0.4, h * 0.34, 4, w * 0.5, h * 0.5, w * 0.48);
  bg.addColorStop(0, 'rgba(72, 142, 108, 0.36)');
  bg.addColorStop(1, 'rgba(10, 38, 36, 0.12)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  drawFrogSprite(ctx, skin, 'idle', Math.min(w, h) * 0.96, false);
}

export function createBakedAssets(initialFrog: FrogSkin): BakedAssets {
  const assets: BakedAssets = {
    causticsTile: bakeCausticsTile(256),
    lilypads: [
      bakeLilypad(0, 'normal'),
      bakeLilypad(1, 'normal'),
      bakeLilypad(2, 'normal'),
      bakeLilypad(3, 'normal'),
    ],
    receptorPad: bakeLilypad(4, 'receptor'),
    missedPad: bakeLilypad(2, 'missed'),
    lotusBlossoms: [bakeLotusBlossom('blush'), bakeLotusBlossom('ivory')],
    shadowDisc: bakeShadowDisc(160, 104),
    frogCache: new Map<string, FrogSpriteSet>(),
  };
  assets.frogCache.set(initialFrog.id, bakeFrogSprites(initialFrog));
  return assets;
}

export function getOrBakeFrog(assets: BakedAssets, skin: FrogSkin): FrogSpriteSet {
  let set = assets.frogCache.get(skin.id);
  if (!set) {
    set = bakeFrogSprites(skin);
    assets.frogCache.set(skin.id, set);
  }
  return set;
}
