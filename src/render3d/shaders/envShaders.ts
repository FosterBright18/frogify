import * as THREE from 'three';

/**
 * Misty sunlit morning sky dome blending seamlessly into FogExp2 horizon.
 */
export function createSkyDomeMaterial(
  horizonColor: THREE.Color,
  zenithColor: THREE.Color,
  sunDirection: THREE.Vector3
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uHorizon: { value: horizonColor.clone() },
      uZenith: { value: zenithColor.clone() },
      uSunDir: { value: sunDirection.clone().normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uHorizon;
      uniform vec3 uZenith;
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;

      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uZenith, pow(h, 0.52));

        // Soft glowing morning sun disc & atmospheric scattering halo
        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
        col += vec3(0.95, 0.88, 0.65) * pow(sunAmt, 12.0) * 0.28;
        col += vec3(1.6, 1.48, 1.1) * pow(sunAmt, 160.0) * 0.85;

        // Subtle warm mist band near waterline
        float mist = exp(-abs(d.y) * 14.0);
        col = mix(col, uHorizon * 1.08, mist * 0.5);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Volumetric sunlit god-ray shaft shader (additive, soft edge-fade, subtle dust noise).
 */
export function createGodRayMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uBass: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDirW = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBass;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;

      void main() {
        // Soft horizontal edge bell curve (eliminates hard plane borders)
        float edgeX = sin(vUv.x * 3.14159265);
        edgeX = pow(max(0.0, edgeX), 2.1);

        // Soft top/bottom fade
        float fadeY = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.12, vUv.y);

        // Subtle Fresnel attenuation at grazing angle
        float viewFade = pow(abs(dot(vNormalW, vViewDirW)), 0.7);

        // Soft drifting dust-streak modulation
        float streak = 0.72 + 0.28 * sin(vUv.x * 16.0 + uTime * 0.35 + vUv.y * 4.0);
        float alpha = edgeX * fadeY * viewFade * streak * (0.048 + uBass * 0.018);

        vec3 col = vec3(0.95, 0.96, 0.78);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Wind-swaying shoreline reed/cattail material driven by uTime in vertex shader.
 */
export function createReedMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uFogColor: { value: new THREE.Color('#7ca398') },
      uFogDensity: { value: 0.036 },
      uSunDir: { value: new THREE.Vector3(-0.35, 0.55, -0.75).normalize() },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying float vHeight;
      varying float vDist;
      varying vec3 vNormalW;

      void main() {
        vHeight = uv.y;
        vec4 instPos = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          float instSeed = instanceMatrix[3][0] * 0.71 + instanceMatrix[3][2] * 0.43;
          float swayAmt = pow(uv.y, 1.8) * (0.18 + 0.08 * sin(uTime * 1.45 + instSeed));
          instPos.x += swayAmt * sin(uTime * 0.95 + instSeed);
          instPos.z += swayAmt * 0.45 * cos(uTime * 0.8 + instSeed);
          vec4 wp = modelMatrix * instanceMatrix * instPos;
          vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        #else
          vec4 wp = modelMatrix * instPos;
          vNormalW = normalize(mat3(modelMatrix) * normal);
        #endif
        vDist = length(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uSunDir;
      varying float vHeight;
      varying float vDist;
      varying vec3 vNormalW;

      void main() {
        vec3 baseCol = mix(vec3(0.06, 0.16, 0.10), vec3(0.24, 0.44, 0.22), vHeight);
        float diff = 0.55 + 0.45 * max(0.0, dot(normalize(vNormalW), normalize(uSunDir)));
        vec3 col = baseCol * diff;
        float fogF = 1.0 - exp(-pow(vDist * uFogDensity, 2.0));
        col = mix(col, uFogColor, clamp(fogF, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Realistic carangiform swimming 3D koi material:
 * - head stays steady while travelling sine wave whips rear body & forked tail
 * - subtle alternating pectoral fin flutter
 * - classic procedural koi scale texture (Kohaku / Sanke / Ogon)
 */
export function createKoiSwimMaterial(map: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    uniforms: {
      uTime: { value: 0 },
      uPhase: { value: 0 },
      uMap: { value: map },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPhase;
      varying vec2 vUv;
      varying float vBodyT;
      varying float vFinMask;
      varying vec3 vNormalV;

      void main() {
        vUv = uv;
        vec3 pos = position;
        // 0 at snout (+0.62), 1 at forked tail tip (-1.0)
        float headToTail = clamp((0.62 - pos.z) / 1.62, 0.0, 1.0);
        vBodyT = headToTail;
        vFinMask = smoothstep(0.84, 0.96, uv.y);

        // Carangiform spine wave (steady head, sweeping tail!)
        float wave = sin(uTime * 5.8 - headToTail * 5.2 + uPhase);
        pos.x += wave * pow(headToTail, 1.85) * 0.26;

        // Subtle pectoral fin flutter
        float pecZone = smoothstep(0.16, 0.34, abs(pos.x)) * (1.0 - smoothstep(0.45, 0.65, headToTail));
        pos.y += sin(uTime * 8.5 + uPhase + sign(pos.x) * 0.6) * pecZone * 0.045;

        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying float vBodyT;
      varying float vFinMask;
      varying vec3 vNormalV;

      void main() {
        vec3 texCol = texture2D(uMap, vUv).rgb;
        vec3 finTint = vec3(0.95, 0.92, 0.86);
        vec3 col = mix(texCol, finTint, vFinMask * 0.72);

        float diff = 0.56 + 0.44 * max(0.0, vNormalV.y);
        // Subtle sunlit underwater shimmer on dorsal scales
        float spec = pow(max(0.0, vNormalV.y), 10.0) * 0.22;
        float alpha = mix(0.94, 0.62, vFinMask);
        gl_FragColor = vec4(col * diff + vec3(spec * 0.85, spec, spec * 0.92), alpha);
      }
    `,
  });
}

/**
 * Injects thin-leaf backlit subsurface scattering (SSS) into a lilypad MeshStandardMaterial.
 */
export function patchLilypadSSS(
  material: THREE.MeshStandardMaterial,
  sunDirection: THREE.Vector3
): void {
  const sDir = sunDirection.clone().normalize();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = { value: sDir };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPadLocalPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPadLocalPos = position;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        varying vec3 vPadLocalPos;`
      )
      .replace(
        '#include <dithering_fragment>',
        `
        vec3 sssLight = normalize(uSunDir);
        vec3 sssView = normalize(vViewPosition);
        float edgeMask = smoothstep(0.32, 0.96, length(vPadLocalPos.xz));
        float backGlow = pow(clamp(dot(sssView, -normalize(sssLight + normal * 0.45)), 0.0, 1.0), 2.8);
        gl_FragColor.rgb += vec3(0.46, 0.72, 0.18) * backGlow * (0.14 + edgeMask * 0.28);
        #include <dithering_fragment>`
      );
  };
  material.customProgramCacheKey = () => 'frogify-lilypad-sss-v1';
}
