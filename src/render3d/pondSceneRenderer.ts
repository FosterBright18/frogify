import * as THREE from 'three';
import type { FrogSkin, GraphicsQuality, LaneIndex, ResolvedQuality, RuntimeNote } from '../types';
import type { HitEvent, RhythmSimulation } from '../game/simulation';
import { formatKeyLabel } from '../input/inputManager';
import {
  createFloatingLogGeometry,
  createKoiGeometry,
  createLilypadGeometry,
  createLogCapGeometry,
  createLotusGroup,
  createReedBladeGeometry,
} from './geometry';
import { createFrogRig, createSharedFrogGeometries, FrogMapCache, type FrogRigInstance, type SharedFrogGeometries } from './frogRig';
import { createGodRayMaterial, createKoiSwimMaterial, createReedMaterial, createSkyDomeMaterial, patchLilypadSSS } from './shaders/envShaders';
import { createWaterShaderMaterial, MAX_RIPPLES } from './shaders/waterShader';
import {
  createBarkPBRMaps,
  createKoiTexture,
  createLilypadPBRMaps,
  createPondEnvironmentMap,
  createRiverbedPBRMaps,
  disposeBarkMaps,
  disposeLilypadMaps,
  disposeRiverbedMaps,
  type BarkPBRMaps,
  type LilypadPBRMaps,
  type RiverbedPBRMaps,
} from './textures';

export interface KeyProjection {
  x: number;
  y: number;
  label: string;
  active: boolean;
}

export interface RenderTelemetry3D {
  fps: number;
  frameMs: number;
  activeNotes: number;
  quality: ResolvedQuality;
  drawCalls: number;
  triangles: number;
  mode: '3d' | '2d';
}

interface PadSpring {
  y: number;
  vy: number;
  pitch: number;
  vPitch: number;
  roll: number;
  vRoll: number;
}

interface SplashDrop {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  scale: number;
}

interface KoiSwimmer {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  x: number;
  z: number;
  heading: number;
  targetHeading: number;
  speed: number;
  turnRate: number;
  turnTimer: number;
  phase: number;
}

const LANE_X = [-2.85, -0.95, 0.95, 2.85] as const;
const RECEPTOR_Z = 2.2;
const SPAWN_Z = -24.0;
const NOTE_POOL_CAP = 96;
const MISSED_POOL_CAP = 24;
const HOLD_POOL_CAP = 32;
const DROPLET_POOL_CAP = 110;

// Module-level scratch objects -> zero per-frame heap allocations
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _vec3 = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _projVec = new THREE.Vector3();
const _hitPoint = new THREE.Vector3();
const _pondPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _padBaseColor = new THREE.Color('#ffffff');
const _padMadColor = new THREE.Color('#d97d76');
const _padMadEmissive = new THREE.Color('#7a211d');
const _ringTmpColor = new THREE.Color();
const _ringMadColor = new THREE.Color('#e06f68');

export class PondSceneRenderer3D {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private raycaster = new THREE.Raycaster();
  private ndcPointer = new THREE.Vector2();

  private width = 1280;
  private height = 720;
  private dpr = 1;
  private time = 0;

  private qualitySetting: GraphicsQuality = 'auto';
  private resolvedQuality: ResolvedQuality = 'high';
  private autoLowFrames = 0;
  private autoHighFrames = 0;

  // Lighting & environment
  private sunLight: THREE.DirectionalLight;
  private envMap: THREE.Texture;
  private lilyMaps: LilypadPBRMaps;
  private bedMaps: RiverbedPBRMaps;
  private barkMaps: BarkPBRMaps;
  private koiTextures: THREE.CanvasTexture[] = [];
  private frogMaps = new FrogMapCache();
  private sharedFrogGeos: SharedFrogGeometries;

  // Water & planar reflection
  private waterMesh: THREE.Mesh;
  private waterMat: THREE.ShaderMaterial;
  private rippleCursor = 0;
  private reflectTarget: THREE.WebGLRenderTarget | null = null;
  private reflectCamera: THREE.PerspectiveCamera;
  private reflectTexMatrix = new THREE.Matrix4();

  // Animated shader materials
  private reedMat: THREE.ShaderMaterial;
  private godRayMat: THREE.ShaderMaterial;
  private holdMat: THREE.MeshStandardMaterial;
  private holdActiveMat: THREE.MeshStandardMaterial;

  // Environment groups
  private koiSwimmers: KoiSwimmer[] = [];
  private lotusGroups: Array<{ group: THREE.Group; baseY: number; phase: number }> = [];
  private pollenPoints: THREE.Points;

  // Gameplay receptor pads, 4 independently styled frogs, & fly targets
  private receptorPads: THREE.Mesh[] = [];
  private receptorPadMats: THREE.MeshStandardMaterial[] = [];
  private padSprings: [PadSpring, PadSpring, PadSpring, PadSpring] = [
    { y: 0, vy: 0, pitch: 0, vPitch: 0, roll: 0, vRoll: 0 },
    { y: 0, vy: 0, pitch: 0, vPitch: 0, roll: 0, vRoll: 0 },
    { y: 0, vy: 0, pitch: 0, vPitch: 0, roll: 0, vRoll: 0 },
    { y: 0, vy: 0, pitch: 0, vPitch: 0, roll: 0, vRoll: 0 },
  ];
  private padGlowRings: THREE.Mesh[] = [];
  private frogs: FrogRigInstance[] = [];
  private activeFrogSkins: [FrogSkin, FrogSkin, FrogSkin, FrogSkin];

  private keyLabels: [string, string, string, string] = ['D', 'F', 'J', 'K'];
  private onKeyProjections?: (coords: KeyProjection[]) => void;

  // Zero-GC InstancedMesh note pools & 3D floating mossy log pools for hold notes
  private notePadPool: THREE.InstancedMesh;
  private missedPadPool: THREE.InstancedMesh;
  private holdStemPool: THREE.InstancedMesh;
  private holdActivePool: THREE.InstancedMesh;
  private holdMissedPool: THREE.InstancedMesh;
  private logCapPool: THREE.InstancedMesh;
  private dropletPool: THREE.InstancedMesh;
  private drops: SplashDrop[] = [];
  private dropCursor = 0;

  private readonly baseCamPos = new THREE.Vector3(0, 5.15, 9.75);
  private readonly baseCamTarget = new THREE.Vector3(0, 0.08, -1.65);

  private disposed = false;
  private contextLostHandler: (e: Event) => void;

  constructor(
    canvas: HTMLCanvasElement,
    initialFrog: FrogSkin,
    options: {
      initialSkins?: [FrogSkin, FrogSkin, FrogSkin, FrogSkin];
      onContextLost?: () => void;
      onKeyProjections?: (coords: KeyProjection[]) => void;
    } = {}
  ) {
    this.canvas = canvas;
    this.activeFrogSkins = options.initialSkins
      ? [...options.initialSkins] as [FrogSkin, FrogSkin, FrogSkin, FrogSkin]
      : [initialFrog, initialFrog, initialFrog, initialFrog];
    this.onKeyProjections = options.onKeyProjections;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.contextLostHandler = (e: Event) => {
      e.preventDefault();
      options.onContextLost?.();
    };
    canvas.addEventListener('webglcontextlost', this.contextLostHandler, false);

    const horizonColor = new THREE.Color('#7ca398');
    const zenithColor = new THREE.Color('#3e7377');
    const sunDirection = new THREE.Vector3(-0.38, 0.5, -0.78).normalize();
    const sunColor = new THREE.Color('#fff2cf');
    const fogDensity = 0.032;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(horizonColor.getHex(), fogDensity);

    this.envMap = createPondEnvironmentMap(this.renderer);
    this.scene.environment = this.envMap;

    const skyGeo = new THREE.SphereGeometry(55, 28, 16);
    const skyMat = createSkyDomeMaterial(horizonColor, zenithColor, sunDirection);
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));

    this.camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 120);
    this.camera.position.copy(this.baseCamPos);
    this.camera.lookAt(this.baseCamTarget);
    this.reflectCamera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 120);

    this.sunLight = new THREE.DirectionalLight(sunColor, 2.05);
    this.sunLight.position.set(-5.2, 8.8, -6.5);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 28;
    this.sunLight.shadow.camera.left = -7.5;
    this.sunLight.shadow.camera.right = 7.5;
    this.sunLight.shadow.camera.top = 12;
    this.sunLight.shadow.camera.bottom = -8;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.sunLight.target.position.set(0, 0, -1.5);

    const hemi = new THREE.HemisphereLight('#b8e6da', '#10342f', 0.92);
    this.scene.add(hemi);

    const rim = new THREE.DirectionalLight('#9ad9ff', 0.72);
    rim.position.set(4.5, 3.2, 6.8);
    this.scene.add(rim);

    // Procedural PBR textures
    this.lilyMaps = createLilypadPBRMaps(512);
    this.bedMaps = createRiverbedPBRMaps(512);
    this.barkMaps = createBarkPBRMaps(256);

    // Submerged riverbed
    const bedGeo = new THREE.PlaneGeometry(36, 46, 28, 28);
    bedGeo.rotateX(-Math.PI / 2);
    const bedPos = bedGeo.attributes.position;
    for (let i = 0; i < bedPos.count; i++) {
      const bx = bedPos.getX(i);
      const bz = bedPos.getZ(i);
      const depth = -1.42 + Math.min(1.0, Math.abs(bx) / 11) * 0.95 + Math.sin(bz * 0.18) * 0.08;
      bedPos.setY(i, depth);
    }
    bedGeo.computeVertexNormals();
    const bedMat = new THREE.MeshStandardMaterial({
      map: this.bedMaps.map,
      normalMap: this.bedMaps.normalMap,
      roughnessMap: this.bedMaps.roughnessMap,
      roughness: 0.92,
      color: '#5b8278',
    });
    const bedMesh = new THREE.Mesh(bedGeo, bedMat);
    bedMesh.position.z = -9;
    bedMesh.receiveShadow = true;
    this.scene.add(bedMesh);

    // Real-time Gerstner + ripple water shader
    const waterGeo = new THREE.PlaneGeometry(38, 48, 96, 96);
    waterGeo.rotateX(-Math.PI / 2);
    this.waterMat = createWaterShaderMaterial({
      sunDirection,
      sunColor,
      fogColor: horizonColor,
      fogDensity,
      highQuality: true,
    });
    this.waterMat.uniforms.uBedMap.value = this.bedMaps.map;
    this.waterMat.uniforms.uHasBedMap.value = 1.0;

    this.waterMesh = new THREE.Mesh(waterGeo, this.waterMat);
    this.waterMesh.position.z = -9;
    this.waterMesh.renderOrder = 1;
    this.scene.add(this.waterMesh);

    this.reflectTarget = new THREE.WebGLRenderTarget(640, 360, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: THREE.UnsignedByteType,
    });

    // Environment details
    this.buildBankStones();
    this.reedMat = createReedMaterial();
    this.reedMat.uniforms.uFogColor.value.copy(horizonColor);
    this.reedMat.uniforms.uFogDensity.value = fogDensity;
    this.reedMat.uniforms.uSunDir.value.copy(sunDirection);
    this.buildShorelineReeds();

    this.buildSculptedKoiSchool();

    const padGeo = createLilypadGeometry(0.88, 40, 7);
    const padMat = new THREE.MeshStandardMaterial({
      map: this.lilyMaps.map,
      normalMap: this.lilyMaps.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: this.lilyMaps.roughnessMap,
      aoMap: this.lilyMaps.aoMap,
      aoMapIntensity: 0.65,
      roughness: 0.56,
      metalness: 0.04,
      color: '#ffffff',
    });
    patchLilypadSSS(padMat, sunDirection);

    this.buildBankLotuses(padGeo, padMat);

    this.godRayMat = createGodRayMaterial();
    this.buildGodRays();

    this.pollenPoints = this.buildPollen();
    this.scene.add(this.pollenPoints);

    // Receptor pads + lane guides
    this.buildReceptorPads(padGeo, padMat);
    this.buildLaneGuides();

    // 4 independent articulated 3D frogs (one skin per lane!)
    this.sharedFrogGeos = createSharedFrogGeometries();
    for (let i = 0; i < 4; i++) {
      const skin = this.activeFrogSkins[i];
      const maps = this.frogMaps.getOrCreate(skin);
      const rig = createFrogRig(skin, this.sharedFrogGeos, maps, true);
      rig.root.position.set(LANE_X[i], 0.06, RECEPTOR_Z);
      rig.root.rotation.y = Math.PI + (i - 1.5) * -0.14;
      this.scene.add(rig.root);
      this.frogs.push(rig);
    }

    // Zero-GC InstancedMesh note pools & flat glowing wake ribbons for hold notes
    this.notePadPool = new THREE.InstancedMesh(padGeo, padMat, NOTE_POOL_CAP);
    this.notePadPool.castShadow = true;
    this.notePadPool.receiveShadow = true;
    this.notePadPool.count = 0;
    this.notePadPool.frustumCulled = false;
    this.scene.add(this.notePadPool);

    const missedMat = new THREE.MeshStandardMaterial({
      map: this.lilyMaps.map,
      normalMap: this.lilyMaps.normalMap,
      roughness: 0.78,
      color: '#7a5248',
      transparent: true,
      opacity: 0.78,
    });
    this.missedPadPool = new THREE.InstancedMesh(padGeo, missedMat, MISSED_POOL_CAP);
    this.missedPadPool.count = 0;
    this.missedPadPool.frustumCulled = false;
    this.scene.add(this.missedPadPool);

    // Floating mossy wooden logs for hold notes (instantly distinguishable from tap lilypads!)
    const logGeo = createFloatingLogGeometry();
    const logCapGeo = createLogCapGeometry();

    this.holdMat = new THREE.MeshStandardMaterial({
      map: this.barkMaps.map,
      normalMap: this.barkMaps.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      color: '#d4a678',
      roughness: 0.72,
      metalness: 0.04,
      emissive: '#38200c',
      emissiveIntensity: 0.14,
    });
    this.holdActiveMat = new THREE.MeshStandardMaterial({
      map: this.barkMaps.map,
      normalMap: this.barkMaps.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      color: '#ffe0a3',
      roughness: 0.48,
      metalness: 0.08,
      emissive: '#c48a35',
      emissiveIntensity: 0.45,
    });
    const holdMissedMat = new THREE.MeshStandardMaterial({
      map: this.barkMaps.map,
      color: '#6e4c46',
      roughness: 0.85,
      transparent: true,
      opacity: 0.62,
    });
    const logCapMat = new THREE.MeshStandardMaterial({
      map: this.barkMaps.endMap,
      color: '#f2d3a8',
      roughness: 0.65,
      side: THREE.DoubleSide,
    });

    this.holdStemPool = new THREE.InstancedMesh(logGeo, this.holdMat, HOLD_POOL_CAP);
    this.holdStemPool.castShadow = true;
    this.holdStemPool.receiveShadow = true;
    this.holdStemPool.count = 0;
    this.holdStemPool.frustumCulled = false;
    this.scene.add(this.holdStemPool);

    this.holdActivePool = new THREE.InstancedMesh(logGeo, this.holdActiveMat, HOLD_POOL_CAP);
    this.holdActivePool.castShadow = true;
    this.holdActivePool.receiveShadow = true;
    this.holdActivePool.count = 0;
    this.holdActivePool.frustumCulled = false;
    this.scene.add(this.holdActivePool);

    this.holdMissedPool = new THREE.InstancedMesh(logGeo, holdMissedMat, HOLD_POOL_CAP);
    this.holdMissedPool.count = 0;
    this.holdMissedPool.frustumCulled = false;
    this.scene.add(this.holdMissedPool);

    // Growth-ring wood end caps at front & back of every floating log
    this.logCapPool = new THREE.InstancedMesh(logCapGeo, logCapMat, HOLD_POOL_CAP * 2);
    this.logCapPool.receiveShadow = true;
    this.logCapPool.count = 0;
    this.logCapPool.frustumCulled = false;
    this.scene.add(this.logCapPool);

    // 3D splash droplets
    const dropGeo = new THREE.SphereGeometry(0.055, 7, 6);
    const dropMat = new THREE.MeshPhysicalMaterial({
      color: '#e6fff7',
      roughness: 0.06,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.88,
    });
    this.dropletPool = new THREE.InstancedMesh(dropGeo, dropMat, DROPLET_POOL_CAP);
    this.dropletPool.count = 0;
    this.dropletPool.frustumCulled = false;
    this.scene.add(this.dropletPool);
    for (let i = 0; i < DROPLET_POOL_CAP; i++) {
      this.drops.push({
        active: false,
        x: 0,
        y: -5,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 0.4,
        scale: 1,
      });
    }

    this.resize();
    this.renderer.compile(this.scene, this.camera);
  }

  private buildBankStones(): void {
    const stoneGeo = new THREE.DodecahedronGeometry(0.7, 1);
    const stoneMat = new THREE.MeshStandardMaterial({
      color: '#324840',
      roughness: 0.86,
      metalness: 0.05,
    });
    const positions = [
      [-6.8, -0.15, -2, 1.5, 0.7, 1.2],
      [-7.6, -0.08, -7, 2.0, 0.85, 1.4],
      [-6.2, -0.22, -13, 1.6, 0.75, 1.3],
      [-8.4, 0.02, 2.5, 1.8, 0.9, 1.4],
      [6.6, -0.18, -1.5, 1.6, 0.72, 1.2],
      [7.8, -0.06, -8, 2.1, 0.9, 1.6],
      [6.4, -0.2, -14, 1.7, 0.75, 1.4],
      [8.2, -0.04, 2.8, 1.9, 0.85, 1.5],
      [-4.8, -0.5, 4.6, 1.1, 0.5, 0.9],
      [4.9, -0.5, 4.7, 1.0, 0.5, 0.85],
    ];
    const mesh = new THREE.InstancedMesh(stoneGeo, stoneMat, positions.length);
    mesh.receiveShadow = true;
    positions.forEach(([x, y, z, sx, sy, sz], i) => {
      _vec3.set(x, y, z);
      _euler.set(0.1 * i, i * 1.1, 0.08 * i);
      _quat.setFromEuler(_euler);
      _scale.set(sx, sy, sz);
      _mat4.compose(_vec3, _quat, _scale);
      mesh.setMatrixAt(i, _mat4);
    });
    mesh.instanceMatrix.needsUpdate = true;
    this.scene.add(mesh);
  }

  private buildShorelineReeds(): void {
    const bladeGeo = createReedBladeGeometry();
    const count = 90;
    const mesh = new THREE.InstancedMesh(bladeGeo, this.reedMat, count);
    mesh.frustumCulled = false;

    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const cluster = (i % 9) * 0.25;
      const z = -22 + Math.floor(i / 2) * 0.62 + Math.sin(i * 5.7) * 0.4;
      const x = side * (6.2 + cluster + Math.abs(Math.sin(i * 3.1)) * 2.8);
      _vec3.set(x, -0.35, z);
      _euler.set(0, Math.sin(i * 4.3) * 1.4, Math.cos(i * 2.9) * 0.14);
      _quat.setFromEuler(_euler);
      const s = 0.72 + Math.abs(Math.sin(i * 7.2)) * 0.88;
      _scale.set(s, s * 1.05, s);
      _mat4.compose(_vec3, _quat, _scale);
      mesh.setMatrixAt(i, _mat4);
    }
    mesh.instanceMatrix.needsUpdate = true;
    this.scene.add(mesh);
  }

  /**
   * Builds 5 sculpted 3D koi fish with real forked tails, arched dorsal & pectoral fins,
   * procedural Kohaku/Sanke/Ogon scale textures, and smooth steering yaw.
   */
  private buildSculptedKoiSchool(): void {
    const geo = createKoiGeometry();
    const texKohaku = createKoiTexture('kohaku', 256);
    const texSanke = createKoiTexture('sanke', 256);
    const texOgon = createKoiTexture('ogon', 256);
    this.koiTextures = [texKohaku, texSanke, texOgon];

    const specs = [
      { x: -4.2, z: -2.4, heading: 0.7, speed: 0.72, scale: 1.08, tex: texKohaku, phase: 0.2 },
      { x: 4.5, z: -4.8, heading: -2.2, speed: 0.68, scale: 1.02, tex: texSanke, phase: 1.9 },
      { x: -3.2, z: -9.6, heading: 1.2, speed: 0.76, scale: 0.94, tex: texOgon, phase: 3.4 },
      { x: 3.8, z: -1.1, heading: -1.4, speed: 0.64, scale: 1.12, tex: texKohaku, phase: 4.8 },
      { x: 0.4, z: -6.8, heading: -0.6, speed: 0.7, scale: 0.96, tex: texSanke, phase: 2.6 },
    ];

    for (const s of specs) {
      const mat = createKoiSwimMaterial(s.tex);
      mat.uniforms.uPhase.value = s.phase;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.setScalar(s.scale);
      mesh.position.set(s.x, -0.44, s.z);
      mesh.rotation.y = s.heading;
      this.scene.add(mesh);

      this.koiSwimmers.push({
        mesh,
        mat,
        x: s.x,
        z: s.z,
        heading: s.heading,
        targetHeading: s.heading,
        speed: s.speed,
        turnRate: 0.9,
        turnTimer: 2 + Math.random() * 3,
        phase: s.phase,
      });
    }
  }

  private buildBankLotuses(padGeo: THREE.BufferGeometry, padMat: THREE.MeshStandardMaterial): void {
    const placements: Array<{ x: number; z: number; tint: 'blush' | 'ivory'; scale: number }> = [
      { x: -5.6, z: 0.9, tint: 'blush', scale: 1.08 },
      { x: 5.5, z: 0.4, tint: 'ivory', scale: 1.12 },
      { x: -5.9, z: -5.8, tint: 'ivory', scale: 0.95 },
      { x: 6.1, z: -6.6, tint: 'blush', scale: 1.0 },
      { x: -5.2, z: -12.2, tint: 'blush', scale: 0.9 },
      { x: 5.4, z: -13.0, tint: 'ivory', scale: 0.88 },
    ];

    placements.forEach((p, idx) => {
      const group = new THREE.Group();
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.scale.setScalar(p.scale * 1.18);
      pad.rotation.y = idx * 1.3;
      pad.receiveShadow = true;
      group.add(pad);

      const lotus = createLotusGroup(p.tint);
      lotus.position.set(p.x < 0 ? 0.18 : -0.18, 0.03, 0.05);
      lotus.scale.setScalar(p.scale * 0.92);
      lotus.rotation.y = idx * 0.9;
      group.add(lotus);

      group.position.set(p.x, 0.04, p.z);
      this.scene.add(group);
      this.lotusGroups.push({ group, baseY: 0.04, phase: idx * 1.7 });
    });
  }

  private buildGodRays(): void {
    const rayGeo = new THREE.PlaneGeometry(5.5, 16);
    for (const p of [
      { x: -5.4, y: 6.4, z: -10, rz: -0.34 },
      { x: 0.2, y: 6.8, z: -13, rz: -0.28 },
      { x: 5.2, y: 6.4, z: -11, rz: -0.32 },
    ]) {
      const mesh = new THREE.Mesh(rayGeo, this.godRayMat);
      mesh.position.set(p.x, p.y, p.z);
      mesh.rotation.z = p.rz;
      mesh.rotation.y = 0.22;
      this.scene.add(mesh);
    }
  }

  private buildPollen(): THREE.Points {
    const count = 80;
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      arr[i * 3] = (Math.random() - 0.5) * 16;
      arr[i * 3 + 1] = 0.5 + Math.random() * 4.5;
      arr[i * 3 + 2] = -14 + Math.random() * 19;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const mat = new THREE.PointsMaterial({
      color: '#f9f2cb',
      size: 0.09,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return new THREE.Points(geo, mat);
  }

  private buildReceptorPads(padGeo: THREE.BufferGeometry, padMat: THREE.MeshStandardMaterial): void {
    const dewGeo = new THREE.SphereGeometry(0.055, 10, 8);
    dewGeo.scale(1, 0.72, 1);
    const dewMat = new THREE.MeshPhysicalMaterial({
      color: '#e8fffb',
      roughness: 0.04,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      transparent: true,
      opacity: 0.78,
    });

    const ringGeo = new THREE.RingGeometry(0.84, 0.94, 42);
    ringGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < 4; i++) {
      // Lightweight cloned material per receptor pad so mistakes softly blush only that pad red
      const rPadMat = padMat.clone();
      rPadMat.emissive.set('#000000');
      rPadMat.emissiveIntensity = 0;
      this.receptorPadMats.push(rPadMat);

      const pad = new THREE.Mesh(padGeo, rPadMat);
      pad.position.set(LANE_X[i], 0.06, RECEPTOR_Z);
      pad.rotation.y = (i - 1.5) * 0.16;
      pad.receiveShadow = true;
      pad.castShadow = true;

      for (const [dx, dz, ds] of [
        [-0.46, 0.14, 1.0],
        [0.44, -0.22, 0.85],
        [-0.22, -0.42, 0.72],
      ]) {
        const drop = new THREE.Mesh(dewGeo, dewMat);
        drop.position.set(dx, 0.065, dz);
        drop.scale.multiplyScalar(ds);
        pad.add(drop);
      }

      this.scene.add(pad);
      this.receptorPads.push(pad);

      const ringMat = new THREE.MeshBasicMaterial({
        color: this.activeFrogSkins[i].palette.rippleColor,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(LANE_X[i], 0.075, RECEPTOR_Z);
      this.scene.add(ring);
      this.padGlowRings.push(ring);
    }
  }

  private buildLaneGuides(): void {
    const lineMat = new THREE.MeshBasicMaterial({
      color: '#cce8da',
      transparent: true,
      opacity: 0.09,
      depthWrite: false,
    });
    const stripGeo = new THREE.PlaneGeometry(0.022, 27);
    stripGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i <= 4; i++) {
      const strip = new THREE.Mesh(stripGeo, lineMat);
      strip.position.set(-3.8 + i * 1.9, 0.015, -10.5);
      this.scene.add(strip);
    }

    const strikeGeo = new THREE.PlaneGeometry(7.7, 0.032);
    strikeGeo.rotateX(-Math.PI / 2);
    const strikeMat = new THREE.MeshBasicMaterial({
      color: '#d8f2e4',
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    const strike = new THREE.Mesh(strikeGeo, strikeMat);
    strike.position.set(0, 0.018, RECEPTOR_Z);
    this.scene.add(strike);
  }

  private pushRipple(x: number, z: number, amplitude: number): void {
    const arr = this.waterMat.uniforms.uRipples.value as THREE.Vector4[];
    arr[this.rippleCursor].set(x, z, this.time, amplitude);
    this.rippleCursor = (this.rippleCursor + 1) % MAX_RIPPLES;
  }

  private spawnSplash(x: number, z: number, count: number, speed: number, yStart = 0.16): void {
    for (let k = 0; k < count; k++) {
      const d = this.drops[this.dropCursor];
      this.dropCursor = (this.dropCursor + 1) % DROPLET_POOL_CAP;
      const angle = (Math.PI * 2 * k) / count + (Math.random() - 0.5) * 0.5;
      const spd = speed * (0.45 + Math.random() * 0.72);
      d.active = true;
      d.x = x + Math.cos(angle) * 0.3;
      d.y = yStart;
      d.z = z + Math.sin(angle) * 0.3;
      d.vx = Math.cos(angle) * spd;
      d.vy = 1.9 + Math.random() * 1.7;
      d.vz = Math.sin(angle) * spd;
      d.life = 0;
      d.maxLife = 0.36 + Math.random() * 0.25;
      d.scale = 0.6 + Math.random() * 0.7;
    }
  }

  setFrogSkin(skin: FrogSkin): void {
    this.setFrogSkins([skin, skin, skin, skin]);
  }

  setFrogSkins(skins: [FrogSkin, FrogSkin, FrogSkin, FrogSkin]): void {
    this.activeFrogSkins = [skins[0], skins[1], skins[2], skins[3]];
    for (let i = 0; i < 4; i++) {
      const s = this.activeFrogSkins[i];
      const maps = this.frogMaps.getOrCreate(s);
      this.frogs[i].setSkin(s, maps);
      (this.padGlowRings[i].material as THREE.MeshBasicMaterial).color.set(s.palette.rippleColor);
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
    this.applyQualityTier();
  }

  private applyQualityTier(): void {
    const q = this.resolvedQuality;
    this.waterMat.uniforms.uHighQuality.value = q === 'high' ? 1.0 : 0.0;

    if (q === 'low') {
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
    } else if (q === 'medium') {
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(1024, 1024);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    } else {
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(2048, 2048);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
    this.resize();
  }

  setShowFps(_show: boolean): void {}

  clearEffects(): void {
    for (const d of this.drops) d.active = false;
    this.dropletPool.count = 0;
    const arr = this.waterMat.uniforms.uRipples.value as THREE.Vector4[];
    for (let i = 0; i < MAX_RIPPLES; i++) {
      arr[i].set(0, 0, -100, 0);
    }
  }

  resize(): void {
    if (this.disposed) return;
    const parent = this.canvas.parentElement;
    const w = Math.max(320, parent ? parent.clientWidth : window.innerWidth);
    const h = Math.max(320, parent ? parent.clientHeight : window.innerHeight);
    this.width = w;
    this.height = h;

    const rawDpr = window.devicePixelRatio || 1;
    const cap = this.resolvedQuality === 'low' ? 1.0 : this.resolvedQuality === 'medium' ? 1.5 : 2.0;
    this.dpr = Math.min(rawDpr, cap);

    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.reflectCamera.aspect = w / h;
    this.reflectCamera.updateProjectionMatrix();

    // Gently pull camera back on narrower aspect ratios so all 4 frogs stay comfortably framed
    const extraBack = this.camera.aspect < 1.38 ? (1.38 - this.camera.aspect) * 6.8 : 0;
    this.baseCamPos.set(0, 5.15 + extraBack * 0.36, 9.75 + extraBack);
  }

  hitTestLane(clientX: number, clientY: number): LaneIndex | null {
    const rect = this.canvas.getBoundingClientRect();
    this.ndcPointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndcPointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndcPointer, this.camera);
    if (!this.raycaster.ray.intersectPlane(_pondPlane, _hitPoint)) return null;
    if (_hitPoint.x < -4.2 || _hitPoint.x > 4.2) return null;
    const lane = Math.floor((_hitPoint.x + 3.8) / 1.9);
    return Math.max(0, Math.min(3, lane)) as LaneIndex;
  }

  onHitEvents(events: HitEvent[]): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const x = LANE_X[ev.lane];
      const sp = this.padSprings[ev.lane];
      if (ev.isHoldComplete) {
        // Soft joyful landing ripple & splash when floating frog touches back down
        this.spawnSplash(x, RECEPTOR_Z, 8, 1.5, 0.25);
        this.pushRipple(x, RECEPTOR_Z, 0.72);
        sp.vy -= 1.3;
      } else if (ev.isHoldReleaseEarly) {
        this.pushRipple(x, RECEPTOR_Z, 0.35);
      } else if (ev.judgment === 'miss') {
        this.pushRipple(x, RECEPTOR_Z, 0.45);
      } else {
        const strong = ev.judgment === 'perfect';
        this.pushRipple(x, RECEPTOR_Z, strong ? 1.0 : 0.72);
        sp.vy -= strong ? 2.1 : 1.4;
        sp.vPitch += strong ? 1.1 : 0.7;
        this.spawnSplash(x, RECEPTOR_Z, strong ? 10 : 6, strong ? 2.1 : 1.6);
      }
    }
  }

  spawnAmbientTapRipple(lane: LaneIndex): void {
    const x = LANE_X[lane];
    this.pushRipple(x, RECEPTOR_Z, 0.78);
    this.spawnSplash(x, RECEPTOR_Z, 6, 1.7);
    this.padSprings[lane].vy -= 1.45;
  }

  render(
    dt: number,
    sim: RhythmSimulation,
    songTime: number,
    scrollSpeed: number,
    bassEnergy: number,
    _midEnergy: number,
    isPlaying: boolean,
    frameMs: number
  ): RenderTelemetry3D {
    if (this.disposed) {
      return {
        fps: 60,
        frameMs,
        activeNotes: 0,
        quality: this.resolvedQuality,
        drawCalls: 0,
        triangles: 0,
        mode: '3d',
      };
    }

    this.time += dt;
    const fps = 1000 / Math.max(1, frameMs);

    if (this.qualitySetting === 'auto' && isPlaying) {
      if (fps < 38) {
        this.autoLowFrames++;
        this.autoHighFrames = 0;
        if (this.autoLowFrames > 55 && this.resolvedQuality !== 'low') {
          this.resolvedQuality = this.resolvedQuality === 'high' ? 'medium' : 'low';
          this.autoLowFrames = 0;
          this.applyQualityTier();
        }
      } else if (fps > 56) {
        this.autoHighFrames++;
        this.autoLowFrames = 0;
        if (this.autoHighFrames > 200 && this.resolvedQuality !== 'high') {
          this.resolvedQuality = this.resolvedQuality === 'low' ? 'medium' : 'high';
          this.autoHighFrames = 0;
          this.applyQualityTier();
        }
      }
    }

    this.waterMat.uniforms.uTime.value = this.time;
    this.waterMat.uniforms.uBass.value = bassEnergy;
    this.reedMat.uniforms.uTime.value = this.time;
    this.godRayMat.uniforms.uTime.value = this.time;
    this.godRayMat.uniforms.uBass.value = bassEnergy;

    // Gentle parallel camera sway keeps D/F/J/K dead-level
    const camSwayX = Math.sin(this.time * 0.36) * 0.06;
    this.camera.position.set(
      this.baseCamPos.x + camSwayX,
      this.baseCamPos.y + Math.cos(this.time * 0.3) * 0.05 - bassEnergy * 0.09,
      this.baseCamPos.z - bassEnergy * 0.1
    );
    _vec3.set(this.baseCamTarget.x + camSwayX * 0.96, this.baseCamTarget.y, this.baseCamTarget.z);
    this.camera.lookAt(_vec3);

    // Update sculpted koi swimmers with smooth turning & banking yaw
    for (let i = 0; i < this.koiSwimmers.length; i++) {
      const k = this.koiSwimmers[i];
      k.mat.uniforms.uTime.value = this.time;

      k.turnTimer -= dt;
      if (k.turnTimer <= 0) {
        k.turnTimer = 2.8 + Math.random() * 3.5;
        k.targetHeading += (Math.random() - 0.5) * 1.1;
      }

      // Gently steer back toward pond interior before reaching banks
      if (Math.abs(k.x) > 5.8 || k.z > 2.2 || k.z < -14.5) {
        k.targetHeading = Math.atan2(-k.x, -6.0 - k.z);
      }

      let diff = k.targetHeading - k.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const steer = Math.max(-k.turnRate * dt, Math.min(k.turnRate * dt, diff));
      k.heading += steer;

      k.x += Math.sin(k.heading) * k.speed * dt;
      k.z += Math.cos(k.heading) * k.speed * dt;
      k.mesh.position.set(k.x, -0.44 + Math.sin(this.time * 0.8 + k.phase) * 0.04, k.z);
      k.mesh.rotation.y = k.heading;
      k.mesh.rotation.z = -steer * 2.2;
    }

    // Bob bank lotuses
    for (let i = 0; i < this.lotusGroups.length; i++) {
      const b = this.lotusGroups[i];
      b.group.position.y = b.baseY + Math.sin(this.time * 1.15 + b.phase) * 0.032;
      b.group.rotation.z = Math.sin(this.time * 0.9 + b.phase) * 0.025;
    }

    // Populate note pools & update hovering 3D flies for hold notes
    const activeNotes = this.updateNoteAndFlyPools(sim.notes, songTime, scrollSpeed);

    // Update receptor lilypad buoyancy springs + grounded 4 frogs + elastic 3D tongue!
    const keyCoords: KeyProjection[] = [];
    for (let i = 0; i < 4; i++) {
      const f = sim.frogs[i];
      const sp = this.padSprings[i];

      const targetY = -f.padBounce * 0.08 - f.crouch * 0.03;
      sp.vy += (targetY - sp.y) * 58 * dt;
      sp.vy *= Math.pow(0.06, dt);
      sp.y += sp.vy * dt;

      sp.vPitch += (f.crouch * 0.09 - sp.pitch) * 44 * dt;
      sp.vPitch *= Math.pow(0.05, dt);
      sp.pitch += sp.vPitch * dt;

      sp.vRoll += (-f.tiltAngle * 0.22 - sp.roll) * 44 * dt;
      sp.vRoll *= Math.pow(0.05, dt);
      sp.roll += sp.vRoll * dt;

      // Clamp tilt angles tightly so pad rim can never slice through a frog's limbs
      const safePitch = Math.max(-0.085, Math.min(0.085, sp.pitch));
      const safeRoll = Math.max(-0.085, Math.min(0.085, sp.roll));

      const waveBob = Math.sin(this.time * 1.9 + i * 1.4) * 0.02;
      // Baseline +0.06 keeps the center bowl clearly above Gerstner wave crests
      const padY = 0.06 + waveBob + sp.y;
      const pad = this.receptorPads[i];
      pad.position.y = padY;
      pad.rotation.x = safePitch;
      pad.rotation.z = safeRoll;

      // Soft red lilypad blush & subtle emissive warmth when the frog is mad after a mistake
      const mad = f.madTimer;
      const rMat = this.receptorPadMats[i];
      if (rMat) {
        rMat.color.copy(_padBaseColor).lerp(_padMadColor, mad * 0.82);
        rMat.emissive.copy(_padMadEmissive);
        rMat.emissiveIntensity = mad * 0.42;
      }

      const ringMat = this.padGlowRings[i].material as THREE.MeshBasicMaterial;
      _ringTmpColor.set(this.activeFrogSkins[i].palette.rippleColor);
      ringMat.color.copy(_ringTmpColor).lerp(_ringMadColor, mad);
      ringMat.opacity = Math.max(sim.lanePressed[i] ? 0.55 : 0, sim.laneFlashes[i] * 0.72, mad * 0.58);
      this.padGlowRings[i].position.y = padY + 0.015;

      const rig = this.frogs[i];
      // Match frog root height & gentle tilt directly to its pad surface plane (zero clipping!)
      rig.root.position.y = padY;
      rig.root.rotation.x = safePitch * 0.65;
      rig.root.rotation.z = safeRoll * 0.65;
      rig.updateFromState(f, this.time, bassEnergy);

      _projVec.set(LANE_X[i], -0.02, RECEPTOR_Z + 1.05);
      _projVec.project(this.camera);
      keyCoords.push({
        x: (_projVec.x * 0.5 + 0.5) * this.width,
        y: Math.min(this.height - 26, (-_projVec.y * 0.5 + 0.5) * this.height),
        label: this.keyLabels[i],
        active: sim.lanePressed[i] || sim.laneFlashes[i] > 0.25,
      });
    }
    this.onKeyProjections?.(keyCoords);

    // Update 3D splash droplets
    let activeDrops = 0;
    for (let i = 0; i < DROPLET_POOL_CAP; i++) {
      const d = this.drops[i];
      if (!d.active) continue;
      d.life += dt;
      if (d.life >= d.maxLife || d.y < -0.1) {
        d.active = false;
        continue;
      }
      d.vy -= 9.2 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      const t = 1 - d.life / d.maxLife;
      _vec3.set(d.x, d.y, d.z);
      _quat.identity();
      _scale.setScalar(d.scale * (0.4 + 0.6 * t));
      _mat4.compose(_vec3, _quat, _scale);
      this.dropletPool.setMatrixAt(activeDrops++, _mat4);
    }
    this.dropletPool.count = activeDrops;
    this.dropletPool.instanceMatrix.needsUpdate = true;

    this.pollenPoints.position.y = Math.sin(this.time * 0.6) * 0.2;
    this.pollenPoints.position.x = Math.cos(this.time * 0.35) * 0.4;

    if (this.resolvedQuality === 'high' && this.reflectTarget) {
      this.renderPlanarReflection();
      this.waterMat.uniforms.uReflectionMap.value = this.reflectTarget.texture;
      this.waterMat.uniforms.uHasReflection.value = 1.0;
    } else {
      this.waterMat.uniforms.uHasReflection.value = 0.0;
    }

    this.renderer.render(this.scene, this.camera);

    return {
      fps,
      frameMs,
      activeNotes,
      quality: this.resolvedQuality,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      mode: '3d',
    };
  }

  private renderPlanarReflection(): void {
    if (!this.reflectTarget) return;
    this.reflectCamera.position.set(
      this.camera.position.x,
      -this.camera.position.y,
      this.camera.position.z
    );
    _vec3.set(this.baseCamTarget.x, -this.baseCamTarget.y, this.baseCamTarget.z);
    this.reflectCamera.lookAt(_vec3);
    this.reflectCamera.updateMatrixWorld();

    this.reflectTexMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    this.reflectTexMatrix.multiply(this.reflectCamera.projectionMatrix);
    this.reflectTexMatrix.multiply(this.reflectCamera.matrixWorldInverse);
    this.waterMat.uniforms.uTextureMatrix.value.copy(this.reflectTexMatrix);

    this.waterMesh.visible = false;
    this.renderer.setRenderTarget(this.reflectTarget);
    this.renderer.clear();
    this.renderer.render(this.scene, this.reflectCamera);
    this.renderer.setRenderTarget(null);
    this.waterMesh.visible = true;
  }

  private updateNoteAndFlyPools(notes: RuntimeNote[], songTime: number, scrollSpeed: number): number {
    const zRange = RECEPTOR_Z - SPAWN_Z;
    const approachTime = zRange / Math.max(4.5, scrollSpeed / 58);

    let padCount = 0;
    let missCount = 0;
    let holdCount = 0;
    let holdActCount = 0;
    let holdMissCount = 0;
    let capCount = 0;

    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (n.hit && !n.holding) continue;

      const headP = 1 - (n.time - songTime) / approachTime;
      const tailP = 1 - (n.endTime - songTime) / approachTime;

      if (n.duration > 0) {
        if (headP < -0.05 || tailP > 1.2) continue;
      } else {
        if (headP < -0.04 || headP > 1.18) continue;
      }

      const x = LANE_X[n.lane];
      const clampedHeadP = n.holding ? 1 : headP;
      const z = SPAWN_Z + clampedHeadP * zRange;
      const bob = Math.sin(this.time * 2.8 + n.id * 1.1) * 0.025;
      const sink = n.depression * 0.08;

      if (n.duration > 0) {
        // Hold notes render as unmistakable 3D floating mossy wooden logs (no lilypad!)
        const startZ = Math.max(SPAWN_Z, SPAWN_Z + tailP * zRange);
        const endZ = Math.min(RECEPTOR_Z + 0.55, z + 0.25);
        const len = Math.max(0.55, endZ - startZ);
        const midZ = (startZ + endZ) * 0.5;
        const logY = 0.08 + bob * 0.8 - sink;

        _vec3.set(x, logY, midZ);
        _quat.identity();
        _scale.set(1.0, 1.0, len);
        _mat4.compose(_vec3, _quat, _scale);

        if (n.missed) {
          if (holdMissCount < HOLD_POOL_CAP) {
            this.holdMissedPool.setMatrixAt(holdMissCount++, _mat4);
          }
        } else if (n.holding) {
          if (holdActCount < HOLD_POOL_CAP) {
            this.holdActivePool.setMatrixAt(holdActCount++, _mat4);
          }
        } else if (holdCount < HOLD_POOL_CAP) {
          this.holdStemPool.setMatrixAt(holdCount++, _mat4);
        }

        // Growth-ring wood end caps at both ends of non-missed logs
        if (!n.missed && capCount + 1 < HOLD_POOL_CAP * 2) {
          _scale.setScalar(1.0);
          _vec3.set(x, logY, endZ);
          _mat4.compose(_vec3, _quat, _scale);
          this.logCapPool.setMatrixAt(capCount++, _mat4);

          _vec3.set(x, logY, startZ);
          _mat4.compose(_vec3, _quat, _scale);
          this.logCapPool.setMatrixAt(capCount++, _mat4);
        }
      } else {
        // Tap notes render as extruded 3D lilypads
        _vec3.set(x, 0.055 + bob - sink, z);
        _euler.set(0, n.padVariant * 0.65, 0);
        _quat.setFromEuler(_euler);
        _scale.set(0.88, 1, 0.88);
        _mat4.compose(_vec3, _quat, _scale);

        if (n.missed) {
          if (missCount < MISSED_POOL_CAP) {
            this.missedPadPool.setMatrixAt(missCount++, _mat4);
          }
        } else if (padCount < NOTE_POOL_CAP) {
          this.notePadPool.setMatrixAt(padCount++, _mat4);
        }
      }
    }

    this.notePadPool.count = padCount;
    this.missedPadPool.count = missCount;
    this.holdStemPool.count = holdCount;
    this.holdActivePool.count = holdActCount;
    this.holdMissedPool.count = holdMissCount;
    this.logCapPool.count = capCount;

    this.notePadPool.instanceMatrix.needsUpdate = true;
    this.missedPadPool.instanceMatrix.needsUpdate = true;
    this.holdStemPool.instanceMatrix.needsUpdate = true;
    this.holdActivePool.instanceMatrix.needsUpdate = true;
    this.holdMissedPool.instanceMatrix.needsUpdate = true;
    this.logCapPool.instanceMatrix.needsUpdate = true;

    return padCount + missCount + holdCount + holdActCount + holdMissCount;
  }

  dispose(): void {
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.contextLostHandler);
    this.reflectTarget?.dispose();
    this.envMap.dispose();
    this.koiTextures.forEach((t) => t.dispose());
    this.receptorPadMats.forEach((m) => m.dispose());
    disposeLilypadMaps(this.lilyMaps);
    disposeRiverbedMaps(this.bedMaps);
    disposeBarkMaps(this.barkMaps);
    this.frogMaps.disposeAll();
    this.sharedFrogGeos.dispose();
    this.renderer.dispose();
  }
}
