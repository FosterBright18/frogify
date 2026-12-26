import * as THREE from 'three';

/**
 * Builds an extruded organic 3D lilypad BufferGeometry with:
 * - wobbly natural radial silhouette + genuine V-notch cutout
 * - concave center bowl where frogs rest
 * - curled beveled upward outer rim
 * - extruded underside thickness skirt dipping beneath the waterline
 * - polar UVs aligned directly with the 512x512 radial-vein PBR maps
 */
export function createLilypadGeometry(radius = 0.88, radialSegs = 44, ringSegs = 8): THREE.BufferGeometry {
  const notchAngle = Math.PI * 0.52;
  const notchWidth = 0.42;
  const startA = notchAngle + notchWidth / 2;
  const endA = notchAngle + Math.PI * 2 - notchWidth / 2;
  const skirtDepth = 0.068;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const getOuterR = (a: number): number => {
    const wobble =
      1 +
      Math.sin(a * 5 + 0.7) * 0.032 +
      Math.cos(a * 9 - 1.3) * 0.018 +
      Math.sin(a * 13 + 0.4) * 0.008;
    return radius * wobble;
  };

  const getHeight = (t: number): number => {
    // Concave bowl dip near center, slight dome shoulder, then upward curled waxy rim
    const bowl = -0.022 * Math.pow(1 - t, 1.8);
    const shoulder = 0.026 * Math.sin(t * Math.PI * 0.82);
    const rimCurl = 0.032 * Math.pow(Math.max(0, (t - 0.72) / 0.28), 2.1);
    return bowl + shoulder + rimCurl;
  };

  // Top surface vertices: rings 0..ringSegs, segments 0..radialSegs
  for (let r = 0; r <= ringSegs; r++) {
    const t = r / ringSegs;
    for (let s = 0; s <= radialSegs; s++) {
      const u = s / radialSegs;
      const a = startA + (endA - startA) * u;
      // Subtle inward taper along notch walls
      const edgeDist = Math.min(u, 1 - u);
      const notchTaper = edgeDist < 0.05 ? 0.9 + (edgeDist / 0.05) * 0.1 : 1;
      const rad = getOuterR(a) * t * notchTaper;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      const y = getHeight(t) + 0.022;

      positions.push(x, y, z);
      uvs.push(0.5 + (x / (radius * 2.08)), 0.5 - (z / (radius * 2.08)));
    }
  }

  const rowLen = radialSegs + 1;
  for (let r = 0; r < ringSegs; r++) {
    for (let s = 0; s < radialSegs; s++) {
      const i0 = r * rowLen + s;
      const i1 = i0 + 1;
      const i2 = i0 + rowLen;
      const i3 = i2 + 1;
      indices.push(i0, i1, i2);
      indices.push(i1, i3, i2);
    }
  }

  // Extruded outer rim skirt dropping into the pond water
  const skirtTopStart = positions.length / 3;
  for (let s = 0; s <= radialSegs; s++) {
    const u = s / radialSegs;
    const a = startA + (endA - startA) * u;
    const edgeDist = Math.min(u, 1 - u);
    const notchTaper = edgeDist < 0.05 ? 0.9 + (edgeDist / 0.05) * 0.1 : 1;
    const rad = getOuterR(a) * notchTaper;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    const yTop = getHeight(1) + 0.022;
    positions.push(x, yTop, z);
    uvs.push(0.5 + (x / (radius * 2.08)), 0.5 - (z / (radius * 2.08)));
  }

  const skirtBotStart = positions.length / 3;
  for (let s = 0; s <= radialSegs; s++) {
    const u = s / radialSegs;
    const a = startA + (endA - startA) * u;
    const edgeDist = Math.min(u, 1 - u);
    const notchTaper = edgeDist < 0.05 ? 0.9 + (edgeDist / 0.05) * 0.1 : 1;
    const rad = getOuterR(a) * notchTaper * 0.955;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    positions.push(x, -skirtDepth, z);
    uvs.push(0.5 + (x / (radius * 2.08)), 0.5 - (z / (radius * 2.08)));
  }

  for (let s = 0; s < radialSegs; s++) {
    const t0 = skirtTopStart + s;
    const t1 = t0 + 1;
    const b0 = skirtBotStart + s;
    const b1 = b0 + 1;
    indices.push(t0, b0, t1);
    indices.push(t1, b0, b1);
  }

  // Close the two V-notch side walls cleanly
  for (const sideIdx of [0, radialSegs]) {
    const u = sideIdx / radialSegs;
    const a = startA + (endA - startA) * u;
    const rad = getOuterR(a) * 0.9;
    const ox = Math.cos(a) * rad;
    const oz = Math.sin(a) * rad;
    const base = positions.length / 3;
    positions.push(0, 0.0, 0);
    positions.push(0, -skirtDepth, 0);
    positions.push(ox, getHeight(1) + 0.022, oz);
    positions.push(ox, -skirtDepth, oz);
    uvs.push(0.5, 0.5, 0.5, 0.5, 0.9, 0.5, 0.9, 0.5);
    if (sideIdx === 0) {
      indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    } else {
      indices.push(base, base + 2, base + 1, base + 2, base + 3, base + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.setAttribute('uv2', new THREE.Float32BufferAttribute(uvs.slice(), 2));
  return geo;
}

/**
 * Simple indexed/non-indexed BufferGeometry combiner for merging multi-petal lotus meshes
 * into a single draw call (slashes bank lotus draw calls from 132 -> 12).
 */
function mergeGeometriesSimple(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  for (const g of geos) {
    const nonIdx = g.index ? g.toNonIndexed() : g;
    totalVerts += nonIdx.attributes.position.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  let offset = 0;

  for (const g of geos) {
    const nonIdx = g.index ? g.toNonIndexed() : g;
    const p = nonIdx.attributes.position;
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    const n = nonIdx.attributes.normal;
    positions.set(p.array as Float32Array, offset * 3);
    normals.set(n.array as Float32Array, offset * 3);
    offset += p.count;
    if (g.index) nonIdx.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return merged;
}

/**
 * Builds a multi-ring cupped 3D lotus flower group merged to 2 draw calls total
 * (1 petal mesh + 1 golden stamen center).
 */
export function createLotusGroup(tint: 'blush' | 'ivory'): THREE.Group {
  const group = new THREE.Group();

  const petalMat = new THREE.MeshPhysicalMaterial({
    color: tint === 'blush' ? 0xf2b6c7 : 0xf4eee2,
    roughness: 0.44,
    metalness: 0.0,
    sheen: 0.4,
    sheenColor: new THREE.Color(tint === 'blush' ? '#ffe0ea' : '#fffdf5'),
    side: THREE.DoubleSide,
  });

  // Curved petal shape
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.22, 0.18, 0.14, 0.56);
  shape.quadraticCurveTo(0, 0.72, -0.14, 0.56);
  shape.quadraticCurveTo(-0.22, 0.18, 0, 0);
  const basePetalGeo = new THREE.ShapeGeometry(shape, 7);
  const pos = basePetalGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const cupZ = px * px * 2.2 + Math.pow(py / 0.72, 2.0) * 0.14;
    pos.setZ(i, cupZ);
  }
  basePetalGeo.computeVertexNormals();

  const transformedPetals: THREE.BufferGeometry[] = [];
  const mat = new THREE.Matrix4();
  const rotY = new THREE.Matrix4();
  const trans = new THREE.Matrix4();
  const rotX = new THREE.Matrix4();
  const scl = new THREE.Matrix4();

  const rings = [
    { count: 9, tilt: 1.18, scale: 1.0, rotOff: 0, y: 0.05 },
    { count: 7, tilt: 0.85, scale: 0.78, rotOff: 0.42, y: 0.09 },
    { count: 5, tilt: 0.52, scale: 0.54, rotOff: 0.15, y: 0.12 },
  ];
  for (const r of rings) {
    for (let i = 0; i < r.count; i++) {
      const a = r.rotOff + (i / r.count) * Math.PI * 2;
      const clone = basePetalGeo.clone();
      rotY.makeRotationY(a);
      trans.makeTranslation(0, r.y, 0.12 * r.scale);
      rotX.makeRotationX(r.tilt);
      scl.makeScale(r.scale, r.scale, r.scale);
      mat.copy(rotY).multiply(trans).multiply(rotX).multiply(scl);
      clone.applyMatrix4(mat);
      transformedPetals.push(clone);
    }
  }

  const mergedPetals = mergeGeometriesSimple(transformedPetals);
  transformedPetals.forEach((g) => g.dispose());
  basePetalGeo.dispose();
  group.add(new THREE.Mesh(mergedPetals, petalMat));

  const centerMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    roughness: 0.65,
    emissive: 0x713f12,
    emissiveIntensity: 0.18,
  });
  const centerGeo = new THREE.SphereGeometry(0.18, 12, 8);
  centerGeo.scale(1, 0.6, 1);
  const center = new THREE.Mesh(centerGeo, centerMat);
  center.position.y = 0.16;
  group.add(center);

  return group;
}

/**
 * Builds a unit-length horizontal weathered wooden log cylinder aligned along Z
 * (slightly wider than tall so it floats solidly half-submerged in the pond).
 */
export function createFloatingLogGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.46, 0.48, 1.0, 16, 1, true);
  geo.rotateX(Math.PI / 2);
  // Subtle organic bark flattening on top & broad buoyant profile
  geo.scale(1.18, 0.62, 1.0);
  geo.computeVertexNormals();
  return geo;
}

/** Flat slightly domed end-grain cap disc aligned with the floating log ends. */
export function createLogCapGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CircleGeometry(0.465, 16);
  geo.scale(1.18, 0.62, 1.0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Curved tapered reed blade for instanced wind-swaying shoreline clusters.
 */
export function createReedBladeGeometry(): THREE.BufferGeometry {
  const segs = 7;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const width = (1 - t * 0.92) * 0.075;
    const y = t * 2.85;
    const archZ = t * t * 0.32;
    positions.push(-width, y, archZ);
    positions.push(width, y, archZ);
    uvs.push(0, t, 1, t);
  }
  for (let i = 0; i < segs; i++) {
    const b = i * 2;
    indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a recognizable sculpted 3D koi fish BufferGeometry merged to 1 draw call:
 * - streamlined fusiform body facing +Z (blunt snout at +0.62, tail base at -0.5)
 * - arched dorsal fin along the spine
 * - swept paired pectoral & pelvic fins
 * - broad fan-shaped forked caudal (tail) fin extending to -1.02
 * Vertex color alpha/channel is encoded simply via UVs: body UVs map to scale texture,
 * fin tips use translucent sheen edges handled in koiSwimShader.
 */
export function createKoiGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // 1. Streamlined laterally compressed koi body (+Z head, -Z tail)
  const body = new THREE.SphereGeometry(0.5, 22, 16);
  const bPos = body.attributes.position;
  for (let i = 0; i < bPos.count; i++) {
    const x = bPos.getX(i);
    const y = bPos.getY(i);
    const z = bPos.getZ(i);
    // t = 0 at tail peduncle, t = 1 at snout
    const t = Math.max(0, Math.min(1, z + 0.5));
    // Thick shoulder near t=0.68, gracefully narrowing to tail base
    const widthProfile =
      0.06 + 0.38 * Math.sin(Math.pow(t, 0.68) * Math.PI) * (0.65 + 0.35 * t);
    const heightProfile =
      0.11 + 0.34 * Math.sin(Math.pow(t, 0.72) * Math.PI) * (0.72 + 0.28 * t);
    // Slight ventral flatness
    const yAdj = y < 0 ? y * heightProfile * 0.78 : y * heightProfile * 1.15;
    bPos.setXYZ(i, x * widthProfile * 1.55, yAdj, z * 1.24);
  }
  body.computeVertexNormals();
  parts.push(body);

  // Helper to orient a shaped thin fin cleanly into the merged mesh
  const makeFin = (shape: THREE.Shape, rx: number, ry: number, rz: number, tx: number, ty: number, tz: number) => {
    const fin = new THREE.ShapeGeometry(shape, 5);
    const mat = new THREE.Matrix4();
    const rot = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz));
    const trans = new THREE.Matrix4().makeTranslation(tx, ty, tz);
    mat.multiplyMatrices(trans, rot);
    fin.applyMatrix4(mat);
    fin.computeVertexNormals();
    // Ensure fin UVs sit in a bright pearl edge band
    const uv = fin.attributes.uv;
    if (uv) {
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, 0.5, 0.92);
      }
    }
    return fin;
  };

  // 2. Broad fan-shaped forked caudal (tail) fin extending back toward -Z
  const tailShape = new THREE.Shape();
  tailShape.moveTo(0, 0);
  tailShape.quadraticCurveTo(0.28, -0.14, 0.34, -0.44);
  tailShape.quadraticCurveTo(0.14, -0.34, 0.0, -0.24);
  tailShape.quadraticCurveTo(-0.14, -0.34, -0.34, -0.44);
  tailShape.quadraticCurveTo(-0.28, -0.14, 0, 0);
  parts.push(makeFin(tailShape, Math.PI / 2, 0, 0, 0, 0.01, -0.56));
  // Vertical tail blade orientation
  parts.push(makeFin(tailShape, Math.PI / 2, 0, Math.PI / 2, 0, 0.01, -0.56));

  // 3. Arched dorsal fin running along top spine
  const dorsalShape = new THREE.Shape();
  dorsalShape.moveTo(0, 0);
  dorsalShape.quadraticCurveTo(0.16, 0.24, 0.32, 0.14);
  dorsalShape.quadraticCurveTo(0.46, 0.04, 0.56, 0);
  dorsalShape.closePath();
  parts.push(makeFin(dorsalShape, 0, Math.PI / 2, 0, 0, 0.15, 0.16));

  // 4. Swept paired pectoral fins (iconic graceful koi silhouette from above!)
  const pecShape = new THREE.Shape();
  pecShape.moveTo(0, 0);
  pecShape.quadraticCurveTo(0.26, 0.06, 0.36, -0.18);
  pecShape.quadraticCurveTo(0.22, -0.32, 0.06, -0.22);
  pecShape.closePath();
  parts.push(makeFin(pecShape, Math.PI / 2, 0.06, 0.12, 0.19, -0.04, 0.26));
  parts.push(makeFin(pecShape, Math.PI / 2, Math.PI - 0.06, -0.12, -0.19, -0.04, 0.26));

  // 5. Smaller pelvic fins
  const pelvShape = new THREE.Shape();
  pelvShape.moveTo(0, 0);
  pelvShape.quadraticCurveTo(0.15, 0.02, 0.2, -0.12);
  pelvShape.quadraticCurveTo(0.1, -0.18, 0.02, -0.12);
  pelvShape.closePath();
  parts.push(makeFin(pelvShape, Math.PI / 2, 0.1, 0.18, 0.12, -0.07, -0.08));
  parts.push(makeFin(pelvShape, Math.PI / 2, Math.PI - 0.1, -0.18, -0.12, -0.07, -0.08));

  const merged = mergeGeometriesSimpleWithUv(parts);
  parts.forEach((g) => g.dispose());
  return merged;
}

function mergeGeometriesSimpleWithUv(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  for (const g of geos) {
    const nonIdx = g.index ? g.toNonIndexed() : g;
    totalVerts += nonIdx.attributes.position.count;
    if (g.index) nonIdx.dispose();
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  let offset = 0;

  for (const g of geos) {
    const nonIdx = g.index ? g.toNonIndexed() : g;
    const p = nonIdx.attributes.position;
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    const n = nonIdx.attributes.normal;
    const uv = nonIdx.attributes.uv;

    positions.set(p.array as Float32Array, offset * 3);
    normals.set(n.array as Float32Array, offset * 3);
    if (uv) {
      uvs.set(uv.array as Float32Array, offset * 2);
    }
    offset += p.count;
    if (g.index) nonIdx.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return merged;
}
