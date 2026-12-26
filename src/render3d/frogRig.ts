import * as THREE from 'three';
import type { FrogActorState } from '../game/simulation';
import type { FrogSkin } from '../types';
import { createFrogPBRMaps, disposeFrogMaps, type FrogPBRMaps } from './textures';

export interface FrogRigInstance {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  vocalSac: THREE.Mesh;
  leftEyelid: THREE.Mesh;
  rightEyelid: THREE.Mesh;
  leftWingPivot: THREE.Group;
  rightWingPivot: THREE.Group;
  leftHindHip: THREE.Group;
  rightHindHip: THREE.Group;
  leftHindKnee: THREE.Group;
  rightHindKnee: THREE.Group;
  leftFrontShoulder: THREE.Group;
  rightFrontShoulder: THREE.Group;
  skinMaterial: THREE.MeshPhysicalMaterial;
  bellyMaterial: THREE.MeshPhysicalMaterial;
  wingMaterial: THREE.MeshPhysicalMaterial;
  eyeMaterial: THREE.MeshPhysicalMaterial;
  feetLocalMinY: number;
  updateFromState: (state: FrogActorState, time: number, bass: number) => void;
  setSkin: (skin: FrogSkin, sharedMaps: FrogPBRMaps) => void;
}

export interface SharedFrogGeometries {
  torso: THREE.BufferGeometry;
  vocalSac: THREE.BufferGeometry;
  eyeTurret: THREE.BufferGeometry;
  eyeball: THREE.BufferGeometry;
  eyelid: THREE.BufferGeometry;
  wing: THREE.BufferGeometry;
  thigh: THREE.BufferGeometry;
  calf: THREE.BufferGeometry;
  hindFoot: THREE.BufferGeometry;
  upperArm: THREE.BufferGeometry;
  frontFoot: THREE.BufferGeometry;
  dispose: () => void;
}

function buildSculptedTorsoGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.46, 28, 22);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const forward = -z / 0.46;
    z *= 1.18;

    if (forward > 0) {
      const taper = 1 - Math.pow(forward, 1.55) * 0.46;
      x *= taper;
      y *= 1 - Math.pow(forward, 1.9) * 0.36;
      y += Math.pow(forward, 2.2) * 0.05;
    } else {
      x *= 1 + Math.sin(Math.min(1, -forward) * Math.PI) * 0.16;
    }

    if (y < 0) {
      y *= 0.6;
    } else {
      const spine = Math.exp(-x * x * 42) * 0.025;
      y = y * 0.86 + 0.04 + spine;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Graceful translucent curved faerie/dragonfly wing shape anchored at shoulder (0,0,0). */
function buildWingGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(0.24, 0.24, 0.72, 0.36, 0.92, 0.14);
  shape.bezierCurveTo(0.98, 0.02, 0.82, -0.18, 0.56, -0.22);
  shape.bezierCurveTo(0.32, -0.24, 0.12, -0.1, 0, 0);

  const geo = new THREE.ShapeGeometry(shape, 12);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    // Gentle concave aerodynamic arch along wing span
    const zCurve = Math.sin(Math.min(1, px / 0.92) * Math.PI) * 0.06 - py * 0.04;
    pos.setZ(i, zCurve);
  }
  geo.rotateX(-Math.PI / 2); // lay flat across XZ plane extending outward along +X
  geo.computeVertexNormals();
  return geo;
}

function buildWebbedFootGeo(scale = 1): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.11 * scale, -0.09 * scale, 0.12 * scale, -0.22 * scale);
  shape.quadraticCurveTo(0.05 * scale, -0.17 * scale, 0, -0.26 * scale);
  shape.quadraticCurveTo(-0.05 * scale, -0.17 * scale, -0.12 * scale, -0.22 * scale);
  shape.quadraticCurveTo(-0.11 * scale, -0.09 * scale, 0, 0);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.024 * scale,
    bevelEnabled: true,
    bevelThickness: 0.012 * scale,
    bevelSize: 0.012 * scale,
    bevelSegments: 2,
  });
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

export function createSharedFrogGeometries(): SharedFrogGeometries {
  const torso = buildSculptedTorsoGeometry();
  const vocalSac = new THREE.SphereGeometry(0.155, 16, 12);
  vocalSac.scale(1.15, 0.65, 0.92);

  const eyeTurret = new THREE.SphereGeometry(0.135, 16, 12);
  const eyeball = new THREE.SphereGeometry(0.105, 18, 14);
  const eyelid = new THREE.SphereGeometry(0.114, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.54);
  const wing = buildWingGeometry();

  const thigh = new THREE.SphereGeometry(0.2, 16, 12);
  thigh.scale(0.84, 0.62, 1.35);
  const calf = new THREE.SphereGeometry(0.115, 14, 10);
  calf.scale(0.75, 0.62, 1.6);

  const hindFoot = buildWebbedFootGeo(1.0);
  const upperArm = new THREE.SphereGeometry(0.092, 14, 10);
  upperArm.scale(0.76, 0.72, 1.48);
  const frontFoot = buildWebbedFootGeo(0.66);

  return {
    torso,
    vocalSac,
    eyeTurret,
    eyeball,
    eyelid,
    wing,
    thigh,
    calf,
    hindFoot,
    upperArm,
    frontFoot,
    dispose: () => {
      torso.dispose();
      vocalSac.dispose();
      eyeTurret.dispose();
      eyeball.dispose();
      eyelid.dispose();
      wing.dispose();
      thigh.dispose();
      calf.dispose();
      hindFoot.dispose();
      upperArm.dispose();
      frontFoot.dispose();
    },
  };
}

function configureSkinMaterial(mat: THREE.MeshPhysicalMaterial, skin: FrogSkin, maps: FrogPBRMaps): void {
  const p = skin.palette;
  mat.map = maps.map;
  mat.normalMap = maps.normalMap;
  mat.roughnessMap = maps.roughnessMap;
  mat.normalScale.set(p.patternStyle === 'moss' ? 1.35 : 0.75, p.patternStyle === 'moss' ? 1.35 : 0.75);
  mat.color.set('#ffffff');

  mat.roughness =
    p.patternStyle === 'moss' ? 0.68 : p.patternStyle === 'koi' ? 0.22 : p.patternStyle === 'jewel' ? 0.24 : 0.38;
  mat.metalness = p.patternStyle === 'jewel' ? 0.35 : p.patternStyle === 'obsidian' ? 0.16 : 0.03;
  mat.clearcoat = p.patternStyle === 'moss' ? 0.26 : 0.82;
  mat.clearcoatRoughness = p.patternStyle === 'moss' ? 0.42 : p.patternStyle === 'koi' ? 0.1 : 0.18;

  if (p.patternStyle === 'glass') {
    mat.transparent = true;
    mat.opacity = 0.86;
    mat.sheen = 0.65;
    mat.sheenColor.set('#ffbfa8');
    mat.emissive.set('#ff8f70');
    mat.emissiveIntensity = 0.16;
  } else if (p.patternStyle === 'jewel') {
    mat.transparent = false;
    mat.opacity = 1;
    mat.iridescence = 1.0;
    mat.iridescenceIOR = 1.65;
    mat.emissive.set('#3b1d78');
    mat.emissiveIntensity = 0.16;
  } else if (p.patternStyle === 'obsidian') {
    mat.transparent = false;
    mat.opacity = 1;
    mat.iridescence = 0.42;
    mat.iridescenceIOR = 1.45;
    mat.emissive.set('#285ea8');
    mat.emissiveIntensity = 0.22;
  } else {
    mat.transparent = false;
    mat.opacity = 1;
    mat.iridescence = 0;
    mat.emissive.set('#000000');
    mat.emissiveIntensity = 0;
  }
  mat.needsUpdate = true;
}

export function createFrogRig(
  skin: FrogSkin,
  sharedGeos: SharedFrogGeometries,
  maps: FrogPBRMaps,
  castShadow = true
): FrogRigInstance {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const skinMaterial = new THREE.MeshPhysicalMaterial();
  configureSkinMaterial(skinMaterial, skin, maps);

  const bellyMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(skin.palette.belly),
    roughness: 0.44,
    clearcoat: 0.45,
    clearcoatRoughness: 0.25,
  });

  const wingMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(skin.palette.specularTint),
    emissive: new THREE.Color(skin.palette.rippleColor),
    emissiveIntensity: 0.28,
    roughness: 0.14,
    metalness: 0.1,
    iridescence: 1.0,
    iridescenceIOR: 1.45,
    transparent: true,
    opacity: 0.62,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const eyeMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(skin.palette.eyeIris),
    roughness: 0.08,
    metalness: 0.28,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
  });

  const pupilMat = new THREE.MeshStandardMaterial({ color: '#060808', roughness: 0.12 });
  const glintMat = new THREE.MeshBasicMaterial({ color: '#fffef4' });
  const pupilGeo = new THREE.SphereGeometry(0.056, 12, 10);
  pupilGeo.scale(1.28, 0.62, 0.46);
  const glintGeo = new THREE.SphereGeometry(0.022, 8, 6);

  const setShadow = (m: THREE.Mesh) => {
    m.castShadow = castShadow;
    m.receiveShadow = castShadow;
  };

  // Smooth clean sculpted dorsal torso (no mouth seam!)
  const torso = new THREE.Mesh(sharedGeos.torso, skinMaterial);
  setShadow(torso);
  bodyPivot.add(torso);

  // Subtle breathing vocal sac underneath chin
  const vocalSac = new THREE.Mesh(sharedGeos.vocalSac, bellyMaterial);
  vocalSac.position.set(0, -0.1, -0.27);
  setShadow(vocalSac);
  bodyPivot.add(vocalSac);

  // Iridescent fluttering 3D wings perched cleanly on the frog's shoulders
  const leftWingPivot = new THREE.Group();
  leftWingPivot.position.set(-0.22, 0.24, 0.06);
  leftWingPivot.rotation.y = Math.PI; // extend outward toward -X
  const leftWingMesh = new THREE.Mesh(sharedGeos.wing, wingMaterial);
  leftWingPivot.add(leftWingMesh);
  bodyPivot.add(leftWingPivot);

  const rightWingPivot = new THREE.Group();
  rightWingPivot.position.set(0.22, 0.24, 0.06);
  const rightWingMesh = new THREE.Mesh(sharedGeos.wing, wingMaterial);
  rightWingPivot.add(rightWingMesh);
  bodyPivot.add(rightWingPivot);

  // Raised 3D golden-iris eyes with crisp horizontal pupil & glossy catchlight
  const addEye = (side: -1 | 1): THREE.Mesh => {
    const turret = new THREE.Mesh(sharedGeos.eyeTurret, skinMaterial);
    turret.position.set(side * 0.225, 0.29, -0.25);
    setShadow(turret);
    bodyPivot.add(turret);

    const ball = new THREE.Mesh(sharedGeos.eyeball, eyeMaterial);
    ball.position.set(side * 0.235, 0.315, -0.315);
    bodyPivot.add(ball);

    const pupil = new THREE.Mesh(pupilGeo, pupilMat);
    pupil.position.set(0, 0.014, -0.09);
    pupil.rotation.y = side * -0.16;
    pupil.rotation.x = -0.2;
    ball.add(pupil);

    const glint = new THREE.Mesh(glintGeo, glintMat);
    glint.position.set(-0.032, 0.045, -0.095);
    ball.add(glint);

    const lid = new THREE.Mesh(sharedGeos.eyelid, skinMaterial);
    lid.position.copy(ball.position);
    lid.rotation.x = -Math.PI * 0.58;
    bodyPivot.add(lid);
    return lid;
  };

  const leftEyelid = addEye(-1);
  const rightEyelid = addEye(1);

  // Articulated Hind Legs
  const addHindLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.24, -0.02, 0.22);
    bodyPivot.add(hip);

    const thigh = new THREE.Mesh(sharedGeos.thigh, skinMaterial);
    thigh.position.set(side * 0.14, -0.02, 0.07);
    thigh.rotation.y = side * 0.62;
    setShadow(thigh);
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(side * 0.25, -0.05, 0.15);
    hip.add(knee);

    const calf = new THREE.Mesh(sharedGeos.calf, skinMaterial);
    calf.position.set(side * 0.02, -0.04, 0.12);
    calf.rotation.y = side * -0.3;
    setShadow(calf);
    knee.add(calf);

    const foot = new THREE.Mesh(sharedGeos.hindFoot, skinMaterial);
    foot.position.set(side * 0.08, -0.09, 0.22);
    foot.rotation.y = side * -0.45;
    setShadow(foot);
    knee.add(foot);

    return { hip, knee };
  };

  const leftHind = addHindLeg(-1);
  const rightHind = addHindLeg(1);

  // Articulated Forelegs
  const addFrontLeg = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.29, -0.02, -0.16);
    bodyPivot.add(shoulder);

    const arm = new THREE.Mesh(sharedGeos.upperArm, skinMaterial);
    arm.position.set(side * 0.08, -0.09, -0.06);
    arm.rotation.x = 0.62;
    arm.rotation.z = side * 0.22;
    setShadow(arm);
    shoulder.add(arm);

    const hand = new THREE.Mesh(sharedGeos.frontFoot, skinMaterial);
    hand.position.set(side * 0.12, -0.18, -0.16);
    hand.rotation.y = side * -0.25;
    setShadow(hand);
    shoulder.add(hand);

    return shoulder;
  };

  const leftFrontShoulder = addFrontLeg(-1);
  const rightFrontShoulder = addFrontLeg(1);

  // Measure rest-pose bottom Y before wings unfurl (tuck wings first so Box3 reflects feet!)
  leftWingPivot.scale.setScalar(0.32);
  rightWingPivot.scale.setScalar(0.32);
  bodyPivot.updateMatrixWorld(true);
  const restBox = new THREE.Box3().setFromObject(bodyPivot);
  const feetLocalMinY = restBox.min.y;
  bodyPivot.position.y = -feetLocalMinY + 0.04;

  const instance: FrogRigInstance = {
    root,
    bodyPivot,
    vocalSac,
    leftEyelid,
    rightEyelid,
    leftWingPivot,
    rightWingPivot,
    leftHindHip: leftHind.hip,
    rightHindHip: rightHind.hip,
    leftHindKnee: leftHind.knee,
    rightHindKnee: rightHind.knee,
    leftFrontShoulder,
    rightFrontShoulder,
    skinMaterial,
    bellyMaterial,
    wingMaterial,
    eyeMaterial,
    feetLocalMinY,

    updateFromState(state: FrogActorState, time: number, bass: number): void {
      const jumpH = state.jumpHeight;
      const floatH = state.floatHeight;
      const crouch = state.crouch;
      const idleBreath = Math.sin(time * 2.9 + state.dancePhase) * 0.025;

      // Volume-preserving squash & stretch — feet stay anchored on top of pad when grounded!
      const sy = Math.max(0.76, Math.min(1.32, state.squash * (1 - idleBreath - crouch * 0.14)));
      const sxz = (1 / Math.sqrt(sy)) * state.sizeScale;
      const scaledSy = sy * state.sizeScale;
      bodyPivot.scale.set(sxz, scaledSy, sxz);

      const groundedY = -feetLocalMinY * scaledSy + 0.048;
      const leapY = jumpH * 1.15;
      const hoverBob = floatH > 0.02 ? Math.sin(time * 9.5 + state.dancePhase) * 0.11 * floatH : 0;
      const hoverLift = floatH * 1.18 + hoverBob;
      bodyPivot.position.y = groundedY + Math.max(leapY, hoverLift);

      // Gentle rhythmic sway, curious idle glance, grumpy head-shake when mad, and leap/hover pitch
      const mad = state.madTimer;
      const headShake = mad > 0 ? Math.sin(time * 30 + state.dancePhase) * 0.16 * mad : 0;
      bodyPivot.rotation.z =
        state.tiltAngle + (floatH > 0.02 ? Math.sin(time * 5.2 + state.dancePhase) * 0.06 * floatH : 0);
      bodyPivot.rotation.y = state.spinOffset + state.lookYaw + headShake;
      bodyPivot.rotation.x = -jumpH * 0.24 - floatH * 0.14 + crouch * 0.12 + mad * 0.08;

      // Wings tucked neatly on back at rest -> unfurl wide & flutter rapidly while floating!
      const spread = state.wingSpread;
      const wingScale = 0.28 + spread * 0.88;
      const wingFlap = spread > 0.04 ? Math.sin(time * 32 + state.dancePhase) * 0.65 * spread : Math.sin(time * 2.2 + state.dancePhase) * 0.05;
      wingMaterial.opacity = 0.36 + spread * 0.44;
      wingMaterial.emissiveIntensity = 0.18 + spread * 0.48;

      leftWingPivot.scale.set(wingScale, wingScale, wingScale);
      leftWingPivot.rotation.y = Math.PI + (1 - spread) * -0.95; // sweep back when folded
      leftWingPivot.rotation.z = -0.35 * (1 - spread) + wingFlap;

      rightWingPivot.scale.set(wingScale, wingScale, wingScale);
      rightWingPivot.rotation.y = (1 - spread) * 0.95;
      rightWingPivot.rotation.z = 0.35 * (1 - spread) + wingFlap;

      // Breathing vocal sac + indignant puff when mad
      const madPuff = mad > 0 ? mad * 0.24 : 0;
      const sacPulse = 1 + Math.max(0, Math.sin(time * 2.5 + state.dancePhase)) * 0.13 + bass * 0.18 + madPuff;
      vocalSac.scale.set(sacPulse, 0.72 * sacPulse, sacPulse);

      // Blinking eyelids + angry V-shaped furrowed scowl when mad!
      const lidBase = state.isBlinking ? 0.14 : mad > 0 ? -0.38 - (1 - mad) * 0.6 : -Math.PI * 0.56;
      leftEyelid.rotation.x += (lidBase - leftEyelid.rotation.x) * 0.45;
      rightEyelid.rotation.x = leftEyelid.rotation.x;
      // Angle inner brow corners sharply downward into a cute furious scowl
      leftEyelid.rotation.z = mad * 0.52;
      rightEyelid.rotation.z = -mad * 0.52;

      // Subtle warm-red irritated skin tint flush while mad (fades smoothly back to normal)
      skinMaterial.color.setRGB(1.0, 1.0 - mad * 0.28, 1.0 - mad * 0.32);

      // Legs relax/dangle slightly downward when floating with wings, or kick back on tap jumps
      const legKick = Math.max(jumpH * 1.12, floatH * 0.72);
      leftHind.hip.rotation.x = -legKick * 0.68;
      rightHind.hip.rotation.x = -legKick * 0.68;
      leftHind.knee.rotation.x = -legKick * 0.48;
      rightHind.knee.rotation.x = -legKick * 0.48;

      const balance = Math.sin(time * 2.6 + state.dancePhase) * 0.04;
      leftFrontShoulder.rotation.x = -legKick * 0.42 + balance;
      rightFrontShoulder.rotation.x = -legKick * 0.42 - balance;
      leftFrontShoulder.rotation.z = -legKick * 0.22;
      rightFrontShoulder.rotation.z = legKick * 0.22;
    },

    setSkin(newSkin: FrogSkin, sharedMaps: FrogPBRMaps): void {
      configureSkinMaterial(skinMaterial, newSkin, sharedMaps);
      bellyMaterial.color.set(newSkin.palette.belly);
      eyeMaterial.color.set(newSkin.palette.eyeIris);
      wingMaterial.color.set(newSkin.palette.specularTint);
      wingMaterial.emissive.set(newSkin.palette.rippleColor);
      eyeMaterial.needsUpdate = true;
      wingMaterial.needsUpdate = true;
    },
  };

  return instance;
}

export class FrogMapCache {
  private map = new Map<string, FrogPBRMaps>();

  getOrCreate(skin: FrogSkin): FrogPBRMaps {
    let entry = this.map.get(skin.id);
    if (!entry) {
      entry = createFrogPBRMaps(skin, 512);
      this.map.set(skin.id, entry);
    }
    return entry;
  }

  disposeAll(): void {
    for (const m of this.map.values()) {
      disposeFrogMaps(m);
    }
    this.map.clear();
  }
}
