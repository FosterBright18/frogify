import * as THREE from 'three';
import type { FrogPalette, FrogSkin } from '../types';

export interface LilypadPBRMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  aoMap: THREE.CanvasTexture;
}

export interface RiverbedPBRMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface FrogPBRMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  eyeMap: THREE.CanvasTexture;
}

function makeCanvas(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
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
 * Converts a scalar heightfield (Float32Array 0..1) into a tangent-space RGB normal CanvasTexture.
 */
function heightfieldToNormalTexture(
  height: Float32Array,
  size: number,
  strength: number,
  wrap = false
): THREE.CanvasTexture {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const sample = (x: number, y: number): number => {
    const sx = wrap ? ((x % size) + size) % size : Math.max(0, Math.min(size - 1, x));
    const sy = wrap ? ((y % size) + size) % size : Math.max(0, Math.min(size - 1, y));
    return height[sy * size + sx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);
      const nx = -dX * strength;
      const ny = dY * strength;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  if (wrap) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates 512x512 procedural PBR maps for 3D sculpted lilypads.
 * Polar UV mapping aligns directly with the disc geometry (center = 0.5, 0.5).
 */
export function createLilypadPBRMaps(size = 512): LilypadPBRMaps {
  const albedoC = makeCanvas(size);
  const roughC = makeCanvas(size);
  const aoC = makeCanvas(size);
  const actx = albedoC.getContext('2d')!;
  const rctx = roughC.getContext('2d')!;
  const octx = aoC.getContext('2d')!;

  const cx = size / 2;
  const cy = size / 2;
  const rad = size * 0.48;
  const rand = seededRand(42);

  // Rich chlorophyll base gradient
  const ag = actx.createRadialGradient(cx * 0.9, cy * 0.85, 8, cx, cy, rad);
  ag.addColorStop(0, '#629c46');
  ag.addColorStop(0.32, '#47843b');
  ag.addColorStop(0.76, '#2f6b30');
  ag.addColorStop(0.95, '#3b7433');
  ag.addColorStop(1, '#1e4a22');
  actx.fillStyle = ag;
  actx.fillRect(0, 0, size, size);

  // Roughness: waxy semi-gloss outer rim, slightly softer matte center
  const rg = rctx.createRadialGradient(cx, cy, 8, cx, cy, rad);
  rg.addColorStop(0, '#888888');
  rg.addColorStop(0.65, '#606060');
  rg.addColorStop(0.95, '#3a3a3a');
  rg.addColorStop(1, '#525252');
  rctx.fillStyle = rg;
  rctx.fillRect(0, 0, size, size);

  // Cupped center AO
  const og = octx.createRadialGradient(cx, cy, 6, cx, cy, rad);
  og.addColorStop(0, '#9a9a9a');
  og.addColorStop(0.38, '#d4d4d4');
  og.addColorStop(0.88, '#ffffff');
  og.addColorStop(1, '#c8c8c8');
  octx.fillStyle = og;
  octx.fillRect(0, 0, size, size);

  // Organic chlorophyll mottling
  for (let i = 0; i < 65; i++) {
    const a = rand() * Math.PI * 2;
    const d = Math.sqrt(rand()) * rad * 0.92;
    const x = cx + Math.cos(a) * d;
    const y = cy + Math.sin(a) * d;
    const r = 10 + rand() * 34;
    const warm = rand() > 0.45;
    const g = actx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, warm ? 'rgba(132, 188, 78, 0.16)' : 'rgba(22, 62, 26, 0.2)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    actx.fillStyle = g;
    actx.beginPath();
    actx.arc(x, y, r, 0, Math.PI * 2);
    actx.fill();

    // Slight roughness variation per blotch
    rctx.fillStyle = warm ? 'rgba(70,70,70,0.18)' : 'rgba(145,145,145,0.16)';
    rctx.beginPath();
    rctx.arc(x, y, r * 0.8, 0, Math.PI * 2);
    rctx.fill();
  }

  // Height canvas for crisp radial veins -> tangent-space normal map
  const hCanvas = makeCanvas(size);
  const hctx = hCanvas.getContext('2d')!;
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, size, size);

  // 18 branching primary & secondary veins
  const veinCount = 18;
  for (let i = 0; i < veinCount; i++) {
    const a = (i / veinCount) * Math.PI * 2;
    const midA = a + (rand() - 0.5) * 0.08;
    const ex = cx + Math.cos(a) * rad * 0.97;
    const ey = cy + Math.sin(a) * rad * 0.97;
    const mx = cx + Math.cos(midA) * rad * 0.48;
    const my = cy + Math.sin(midA) * rad * 0.48;

    // Albedo lighter vein ridge
    actx.strokeStyle = 'rgba(148, 206, 102, 0.42)';
    actx.lineWidth = 2.6;
    actx.beginPath();
    actx.moveTo(cx, cy);
    actx.quadraticCurveTo(mx, my, ex, ey);
    actx.stroke();

    // Slight AO beside vein
    octx.strokeStyle = 'rgba(145, 145, 145, 0.32)';
    octx.lineWidth = 5;
    octx.beginPath();
    octx.moveTo(cx, cy);
    octx.quadraticCurveTo(mx, my, ex, ey);
    octx.stroke();

    // Heightfield raised vein ridge
    hctx.strokeStyle = '#c8c8c8';
    hctx.lineWidth = 4.2;
    hctx.beginPath();
    hctx.moveTo(cx, cy);
    hctx.quadraticCurveTo(mx, my, ex, ey);
    hctx.stroke();

    // Secondary fork near outer rim
    const forkA = a + (i % 2 === 0 ? 0.14 : -0.14);
    const fx = cx + Math.cos(forkA) * rad * 0.92;
    const fy = cy + Math.sin(forkA) * rad * 0.92;
    const sx = (mx + ex) * 0.5;
    const sy = (my + ey) * 0.5;

    actx.strokeStyle = 'rgba(138, 198, 96, 0.28)';
    actx.lineWidth = 1.6;
    actx.beginPath();
    actx.moveTo(sx, sy);
    actx.lineTo(fx, fy);
    actx.stroke();

    hctx.strokeStyle = '#aeaeae';
    hctx.lineWidth = 2.4;
    hctx.beginPath();
    hctx.moveTo(sx, sy);
    hctx.lineTo(fx, fy);
    hctx.stroke();
  }

  // Subtle leaf pore micro-grain on heightfield
  const hData = hctx.getImageData(0, 0, size, size).data;
  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    const grain = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    height[i] = hData[i * 4] / 255 + (grain - 0.5) * 0.04;
  }

  const map = new THREE.CanvasTexture(albedoC);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughC);
  roughnessMap.colorSpace = THREE.NoColorSpace;

  const aoMap = new THREE.CanvasTexture(aoC);
  aoMap.colorSpace = THREE.NoColorSpace;

  const normalMap = heightfieldToNormalTexture(height, size, 3.2, false);

  return { map, normalMap, roughnessMap, aoMap };
}

/**
 * Generates seamless tileable riverbed pebble/silt PBR textures.
 */
export function createRiverbedPBRMaps(size = 512): RiverbedPBRMaps {
  const albedoC = makeCanvas(size);
  const roughC = makeCanvas(size);
  const hCanvas = makeCanvas(size);
  const actx = albedoC.getContext('2d')!;
  const rctx = roughC.getContext('2d')!;
  const hctx = hCanvas.getContext('2d')!;
  const rand = seededRand(88);

  // Dark mossy pond silt base
  actx.fillStyle = '#18332f';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#c8c8c8';
  rctx.fillRect(0, 0, size, size);
  hctx.fillStyle = '#404040';
  hctx.fillRect(0, 0, size, size);

  // Seamless wrapped river pebbles
  for (let i = 0; i < 210; i++) {
    const px = rand() * size;
    const py = rand() * size;
    const rx = 8 + rand() * 26;
    const ry = rx * (0.62 + rand() * 0.34);
    const rot = rand() * Math.PI;
    const huePick = rand();
    const tone =
      huePick < 0.4
        ? '#26443d'
        : huePick < 0.72
          ? '#32463d'
          : huePick < 0.9
            ? '#3e4d42'
            : '#2c4c47';

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const x = px + ox;
        const y = py + oy;
        if (x + rx < 0 || x - rx > size || y + ry < 0 || y - ry > size) continue;

        actx.save();
        actx.translate(x, y);
        actx.rotate(rot);
        const pg = actx.createRadialGradient(-rx * 0.2, -ry * 0.2, 2, 0, 0, rx);
        pg.addColorStop(0, '#4f685c');
        pg.addColorStop(0.55, tone);
        pg.addColorStop(1, '#122422');
        actx.fillStyle = pg;
        actx.beginPath();
        actx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        actx.fill();
        actx.restore();

        hctx.save();
        hctx.translate(x, y);
        hctx.rotate(rot);
        const hg = hctx.createRadialGradient(0, 0, 1, 0, 0, rx);
        hg.addColorStop(0, '#f0f0f0');
        hg.addColorStop(0.7, '#9e9e9e');
        hg.addColorStop(1, '#303030');
        hctx.fillStyle = hg;
        hctx.beginPath();
        hctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        hctx.fill();
        hctx.restore();

        rctx.save();
        rctx.translate(x, y);
        rctx.rotate(rot);
        rctx.fillStyle = 'rgba(130, 130, 130, 0.5)';
        rctx.beginPath();
        rctx.ellipse(0, 0, rx * 0.9, ry * 0.9, 0, 0, Math.PI * 2);
        rctx.fill();
        rctx.restore();
      }
    }
  }

  const hData = hctx.getImageData(0, 0, size, size).data;
  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    height[i] = hData[i * 4] / 255;
  }

  const map = new THREE.CanvasTexture(albedoC);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(5, 6);

  const roughnessMap = new THREE.CanvasTexture(roughC);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(5, 6);

  const normalMap = heightfieldToNormalTexture(height, size, 3.8, true);
  normalMap.repeat.set(5, 6);

  return { map, normalMap, roughnessMap };
}

/**
 * Generates glossy curved amphibian eye iris texture with horizontal pupil slit.
 */
function createEyeIrisTexture(p: FrogPalette): THREE.CanvasTexture {
  const size = 256;
  const c = makeCanvas(size);
  const ctx = c.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  // Base iris tint
  const g = ctx.createRadialGradient(cx, cy, 10, cx, cy, size * 0.5);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.28, p.eyeIris);
  g.addColorStop(0.75, p.eyeIris);
  g.addColorStop(1, '#090d0b');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // Subtle organic metallic iris flecks
  const rand = seededRand(77);
  for (let i = 0; i < 90; i++) {
    const a = rand() * Math.PI * 2;
    const r = 40 + rand() * 80;
    ctx.strokeStyle = rand() > 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(10,12,10,0.28)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    ctx.lineTo(cx + Math.cos(a) * (r + 14), cy + Math.sin(a) * (r + 14));
    ctx.stroke();
  }

  // Dark scleral rim
  ctx.strokeStyle = '#090c0b';
  ctx.lineWidth = 24;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.45, 0, Math.PI * 2);
  ctx.stroke();

  // Horizontal glossy pupil slit
  ctx.fillStyle = '#040606';
  ctx.beginPath();
  ctx.ellipse(cx, cy, 62, 30, 0, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates per-species 512x512 procedural amphibian skin PBR maps.
 */
export function createFrogPBRMaps(skin: FrogSkin, size = 512): FrogPBRMaps {
  const p = skin.palette;
  const albedoC = makeCanvas(size);
  const roughC = makeCanvas(size);
  const hCanvas = makeCanvas(size);
  const actx = albedoC.getContext('2d')!;
  const rctx = roughC.getContext('2d')!;
  const hctx = hCanvas.getContext('2d')!;
  const rand = seededRand(skin.id.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7));

  // Base gradient (belly lighter, dorsal richer)
  const bg = actx.createLinearGradient(0, 0, 0, size);
  bg.addColorStop(0, p.bodyHighlight);
  bg.addColorStop(0.5, p.bodyBase);
  bg.addColorStop(0.88, p.bodyShadow);
  bg.addColorStop(1, p.belly);
  actx.fillStyle = bg;
  actx.fillRect(0, 0, size, size);

  // Roughness base per species
  const baseRough =
    p.patternStyle === 'moss'
      ? '#a8a8a8'
      : p.patternStyle === 'koi'
        ? '#383838'
        : p.patternStyle === 'obsidian'
          ? '#424242'
          : '#5a5a5a';
  rctx.fillStyle = baseRough;
  rctx.fillRect(0, 0, size, size);

  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, size, size);

  // Species markings
  actx.fillStyle = p.patternColor;
  switch (p.patternStyle) {
    case 'classic': {
      actx.globalAlpha = 0.65;
      for (let i = 0; i < 24; i++) {
        const x = size * (0.14 + rand() * 0.72);
        const y = size * (0.14 + rand() * 0.68);
        const rx = 14 + rand() * 22;
        const ry = 10 + rand() * 16;
        actx.beginPath();
        actx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
        actx.fill();
      }
      break;
    }
    case 'dart': {
      actx.globalAlpha = 0.88;
      for (let i = 0; i < 12; i++) {
        const x = size * (0.18 + rand() * 0.64);
        const y = size * (0.16 + rand() * 0.62);
        actx.beginPath();
        actx.ellipse(x, y, 16 + rand() * 22, 22 + rand() * 28, rand() * 0.8, 0, Math.PI * 2);
        actx.fill();
      }
      break;
    }
    case 'moss': {
      actx.globalAlpha = 0.7;
      for (let i = 0; i < 36; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const r = 10 + rand() * 28;
        actx.beginPath();
        actx.ellipse(x, y, r, r * 0.7, rand() * Math.PI, 0, Math.PI * 2);
        actx.fill();
        hctx.fillStyle = rand() > 0.5 ? '#c6c6c6' : '#585858';
        hctx.beginPath();
        hctx.arc(x, y, r * 0.45, 0, Math.PI * 2);
        hctx.fill();
      }
      break;
    }
    case 'glass': {
      const gg = actx.createRadialGradient(size / 2, size * 0.42, 12, size / 2, size * 0.42, size * 0.36);
      gg.addColorStop(0, 'rgba(255, 146, 118, 0.78)');
      gg.addColorStop(1, 'rgba(255, 146, 118, 0)');
      actx.fillStyle = gg;
      actx.fillRect(0, 0, size, size);
      actx.fillStyle = '#fff3e6';
      actx.globalAlpha = 0.55;
      for (let i = 0; i < 30; i++) {
        actx.beginPath();
        actx.arc(rand() * size, rand() * size * 0.85, 4 + rand() * 6, 0, Math.PI * 2);
        actx.fill();
      }
      break;
    }
    case 'koi': {
      actx.globalAlpha = 0.92;
      for (let i = 0; i < 7; i++) {
        actx.fillStyle = p.patternColor;
        actx.beginPath();
        actx.ellipse(rand() * size, rand() * size * 0.8, 36 + rand() * 44, 28 + rand() * 34, rand() * Math.PI, 0, Math.PI * 2);
        actx.fill();
      }
      actx.fillStyle = '#1d1b18';
      for (let i = 0; i < 9; i++) {
        actx.beginPath();
        actx.ellipse(rand() * size, rand() * size * 0.8, 14 + rand() * 20, 12 + rand() * 18, rand() * Math.PI, 0, Math.PI * 2);
        actx.fill();
      }
      break;
    }
    case 'obsidian': {
      actx.strokeStyle = p.patternColor;
      actx.lineWidth = 7;
      actx.globalAlpha = 0.85;
      for (let i = 0; i < 6; i++) {
        const startX = size * (0.15 + i * 0.14);
        actx.beginPath();
        actx.moveTo(startX, 0);
        actx.bezierCurveTo(startX - 30, size * 0.3, startX + 35, size * 0.6, startX - 10, size);
        actx.stroke();
      }
      actx.fillStyle = '#e5f2ff';
      for (let i = 0; i < 28; i++) {
        actx.beginPath();
        actx.arc(rand() * size, rand() * size, 2.5 + rand() * 3, 0, Math.PI * 2);
        actx.fill();
      }
      break;
    }
    case 'sapphire': {
      actx.globalAlpha = 0.9;
      for (let i = 0; i < 26; i++) {
        actx.beginPath();
        actx.ellipse(rand() * size, rand() * size * 0.85, 16 + rand() * 18, 14 + rand() * 16, rand() * Math.PI, 0, Math.PI * 2);
        actx.fill();
      }
      break;
    }
    case 'jewel': {
      const ig = actx.createLinearGradient(0, 0, size, size);
      ig.addColorStop(0, '#5efce8');
      ig.addColorStop(0.5, '#c084fc');
      ig.addColorStop(1, '#34d399');
      actx.fillStyle = ig;
      actx.globalAlpha = 0.8;
      actx.fillRect(0, 0, size, size);
      actx.strokeStyle = '#ffffff';
      actx.globalAlpha = 0.45;
      actx.lineWidth = 4;
      for (let i = 0; i < 5; i++) {
        const y = size * (0.2 + i * 0.15);
        actx.beginPath();
        actx.moveTo(0, y);
        actx.quadraticCurveTo(size / 2, y + 40, size, y);
        actx.stroke();
      }
      break;
    }
  }
  actx.globalAlpha = 1;

  // Fine organic amphibian micro-pore bumps for realism
  const bumpStrength = p.patternStyle === 'moss' ? 4.4 : 2.1;
  for (let i = 0; i < 320; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 2 + rand() * 6;
    hctx.fillStyle = rand() > 0.45 ? 'rgba(210,210,210,0.35)' : 'rgba(90,90,90,0.28)';
    hctx.beginPath();
    hctx.arc(x, y, r, 0, Math.PI * 2);
    hctx.fill();
  }

  const hData = hctx.getImageData(0, 0, size, size).data;
  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    height[i] = hData[i * 4] / 255;
  }

  const map = new THREE.CanvasTexture(albedoC);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughC);
  roughnessMap.colorSpace = THREE.NoColorSpace;

  const normalMap = heightfieldToNormalTexture(height, size, bumpStrength, false);
  const eyeMap = createEyeIrisTexture(p);

  return { map, normalMap, roughnessMap, eyeMap };
}

/**
 * Generates a procedural HDR-like sunlit pond environment map using PMREMGenerator.
 * Gives wet frog skin, glossy eyes, dewdrops, and water crisp realistic reflections.
 */
export function createPondEnvironmentMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();

  // Gradient sky sphere (warm morning sky zenith, soft jade horizon, emerald pond bounce below)
  const skyGeo = new THREE.SphereGeometry(20, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {},
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 zenith = vec3(0.42, 0.72, 0.76);
        vec3 horizon = vec3(0.84, 0.90, 0.80);
        vec3 pondBounce = vec3(0.06, 0.24, 0.22);
        vec3 col = d.y >= 0.0
          ? mix(horizon, zenith, pow(d.y, 0.6))
          : mix(horizon * 0.45, pondBounce, pow(-d.y, 0.5));
        // Soft golden morning sun lobe
        vec3 sunDir = normalize(vec3(-0.38, 0.46, -0.80));
        float sunAmt = max(dot(d, sunDir), 0.0);
        col += vec3(1.8, 1.55, 1.1) * pow(sunAmt, 42.0);
        col += vec3(0.6, 0.55, 0.35) * pow(sunAmt, 6.0);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const rt = pmrem.fromScene(envScene, 0.035);
  skyGeo.dispose();
  skyMat.dispose();
  pmrem.dispose();
  return rt.texture;
}

export function disposeLilypadMaps(maps: LilypadPBRMaps): void {
  maps.map.dispose();
  maps.normalMap.dispose();
  maps.roughnessMap.dispose();
  maps.aoMap.dispose();
}

export function disposeRiverbedMaps(maps: RiverbedPBRMaps): void {
  maps.map.dispose();
  maps.normalMap.dispose();
  maps.roughnessMap.dispose();
}

export type KoiVariant = 'kohaku' | 'sanke' | 'ogon';

/**
 * Generates a 256x256 procedural koi skin texture with overlapping scale arcs
 * and classic Kohaku, Sanke, or Ogon markings.
 */
export function createKoiTexture(variant: KoiVariant, size = 256): THREE.CanvasTexture {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d')!;
  const rand = seededRand(variant === 'kohaku' ? 11 : variant === 'sanke' ? 23 : 37);

  if (variant === 'ogon') {
    const g = ctx.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, '#f5c451');
    g.addColorStop(0.5, '#d9911f');
    g.addColorStop(1, '#fff0b3');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, '#f7f3eb');
    g.addColorStop(0.65, '#ede7db');
    g.addColorStop(1, '#d8d0c2');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);

    // Vermilion hi-markings (dorsal koi blotches)
    ctx.fillStyle = '#d94520';
    for (let i = 0; i < 6; i++) {
      const cx = size * (0.12 + rand() * 0.76);
      const cy = size * (0.2 + rand() * 0.56);
      const rx = 24 + rand() * 34;
      const ry = 18 + rand() * 26;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }

    if (variant === 'sanke') {
      // Classic sumi ink-black accents
      ctx.fillStyle = '#181a1c';
      for (let i = 0; i < 7; i++) {
        const cx = size * (0.14 + rand() * 0.72);
        const cy = size * (0.18 + rand() * 0.62);
        ctx.beginPath();
        ctx.ellipse(cx, cy, 10 + rand() * 16, 8 + rand() * 12, rand() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Overlapping fish-scale micro-arcs
  ctx.strokeStyle = variant === 'ogon' ? 'rgba(130, 78, 8, 0.25)' : 'rgba(42, 34, 28, 0.14)';
  ctx.lineWidth = 1.2;
  const stepX = 16;
  const stepY = 14;
  for (let row = 0; row <= size / stepY + 1; row++) {
    const offX = (row % 2) * (stepX * 0.5);
    for (let col = -1; col <= size / stepX + 1; col++) {
      const sx = col * stepX + offX;
      const sy = row * stepY;
      ctx.beginPath();
      ctx.arc(sx, sy, 8.5, -Math.PI * 0.35, Math.PI * 0.35);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface BarkPBRMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  endMap: THREE.CanvasTexture;
}

/**
 * Generates weathered river-log bark PBR textures + concentric wood-ring end grain.
 */
export function createBarkPBRMaps(size = 256): BarkPBRMaps {
  const albedoC = makeCanvas(size);
  const hCanvas = makeCanvas(size);
  const actx = albedoC.getContext('2d')!;
  const hctx = hCanvas.getContext('2d')!;
  const rand = seededRand(151);

  // Rich warm cedar-brown base (pops unmistakably against green lilypads & teal water!)
  actx.fillStyle = '#6c482d';
  actx.fillRect(0, 0, size, size);
  hctx.fillStyle = '#707070';
  hctx.fillRect(0, 0, size, size);

  // Longitudinal bark ridges running along log length
  for (let i = 0; i < 68; i++) {
    const x = rand() * size;
    const w = 3 + rand() * 9;
    const dark = rand() > 0.48;
    actx.fillStyle = dark ? 'rgba(48, 28, 16, 0.55)' : 'rgba(148, 102, 62, 0.42)';
    actx.fillRect(x, 0, w, size);

    hctx.fillStyle = dark ? 'rgba(45, 45, 45, 0.65)' : 'rgba(215, 215, 215, 0.55)';
    hctx.fillRect(x, 0, w, size);
  }

  // Subtle cross cracks & knots
  for (let i = 0; i < 24; i++) {
    const x = rand() * size;
    const y = rand() * size;
    actx.strokeStyle = 'rgba(34, 18, 10, 0.48)';
    actx.lineWidth = 1.5;
    actx.beginPath();
    actx.moveTo(x, y);
    actx.lineTo(x + (rand() - 0.5) * 18, y + 12 + rand() * 24);
    actx.stroke();
  }

  // Subtle damp moss flecks along top edges
  for (let i = 0; i < 18; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 6 + rand() * 14;
    const mg = actx.createRadialGradient(x, y, 1, x, y, r);
    mg.addColorStop(0, 'rgba(94, 134, 62, 0.42)');
    mg.addColorStop(1, 'rgba(94, 134, 62, 0)');
    actx.fillStyle = mg;
    actx.beginPath();
    actx.arc(x, y, r, 0, Math.PI * 2);
    actx.fill();
  }

  const hData = hctx.getImageData(0, 0, size, size).data;
  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    height[i] = hData[i * 4] / 255;
  }

  const map = new THREE.CanvasTexture(albedoC);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, 2);

  const normalMap = heightfieldToNormalTexture(height, size, 3.6, true);
  normalMap.repeat.set(1, 2);

  // Concentric wood growth-ring end-grain cap texture
  const endC = makeCanvas(size);
  const ectx = endC.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  const eg = ectx.createRadialGradient(cx, cy, 4, cx, cy, size * 0.5);
  eg.addColorStop(0, '#c89b66');
  eg.addColorStop(0.55, '#b6834c');
  eg.addColorStop(0.86, '#875730');
  eg.addColorStop(1, '#4a2c17');
  ectx.fillStyle = eg;
  ectx.fillRect(0, 0, size, size);

  for (let r = 10; r < size * 0.46; r += 9 + (r % 5)) {
    ectx.strokeStyle = 'rgba(72, 42, 18, 0.42)';
    ectx.lineWidth = 2.0;
    ectx.beginPath();
    ectx.ellipse(cx, cy, r, r * 0.94, 0.15, 0, Math.PI * 2);
    ectx.stroke();
  }

  const endMap = new THREE.CanvasTexture(endC);
  endMap.colorSpace = THREE.SRGBColorSpace;

  return { map, normalMap, endMap };
}

export function disposeBarkMaps(maps: BarkPBRMaps): void {
  maps.map.dispose();
  maps.normalMap.dispose();
  maps.endMap.dispose();
}

export function disposeFrogMaps(maps: FrogPBRMaps): void {
  maps.map.dispose();
  maps.normalMap.dispose();
  maps.roughnessMap.dispose();
  maps.eyeMap.dispose();
}
