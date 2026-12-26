import * as THREE from 'three';

export const MAX_RIPPLES = 16;

export interface WaterShaderOptions {
  sunDirection: THREE.Vector3;
  sunColor: THREE.Color;
  fogColor: THREE.Color;
  fogDensity: number;
  highQuality: boolean;
}

/**
 * Custom GLSL 3D water surface shader featuring:
 * - 5-wave Gerstner (trochoidal) vertex displacement
 * - 16-slot GPU ripple ring buffer with analytical partial derivatives
 * - Dual-octave procedural fBM micro-ripple normals
 * - Beer–Lambert depth absorption over analytical pond bed contour
 * - Dual-phase Voronoi chromatic caustics
 * - Schlick Fresnel sky/environment + optional planar reflection RTT
 * - GGX specular sun glints & receptor meniscus contact ring
 */
export function createWaterShaderMaterial(opts: WaterShaderOptions): THREE.ShaderMaterial {
  const ripples: THREE.Vector4[] = [];
  for (let i = 0; i < MAX_RIPPLES; i++) {
    // (x, z, startTime, amplitude)
    ripples.push(new THREE.Vector4(0, 0, -100, 0));
  }

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uBass: { value: 0 },
      uSunDir: { value: opts.sunDirection.clone().normalize() },
      uSunColor: { value: opts.sunColor.clone() },
      uFogColor: { value: opts.fogColor.clone() },
      uFogDensity: { value: opts.fogDensity },
      uRipples: { value: ripples },
      uHighQuality: { value: opts.highQuality ? 1.0 : 0.0 },
      uReflectionMap: { value: null },
      uHasReflection: { value: 0.0 },
      uTextureMatrix: { value: new THREE.Matrix4() },
      uPadPositions: {
        value: [
          new THREE.Vector2(-2.85, 2.2),
          new THREE.Vector2(-0.95, 2.2),
          new THREE.Vector2(0.95, 2.2),
          new THREE.Vector2(2.85, 2.2),
        ],
      },
      uBedMap: { value: null },
      uHasBedMap: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      #define MAX_RIPPLES ${MAX_RIPPLES}

      uniform float uTime;
      uniform float uBass;
      uniform vec4 uRipples[MAX_RIPPLES];
      uniform mat4 uTextureMatrix;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vWaveHeight;
      varying vec4 vReflectUv;

      void addGerstner(
        vec2 xz,
        vec2 dir,
        float amp,
        float freq,
        float speed,
        float steepness,
        inout vec3 posOffset,
        inout vec3 tangent,
        inout vec3 binormal
      ) {
        vec2 d = normalize(dir);
        float phase = freq * dot(d, xz) + uTime * speed;
        float s = sin(phase);
        float c = cos(phase);
        float q = steepness / max(0.001, freq * amp * 5.0);

        posOffset.x += q * amp * d.x * c;
        posOffset.z += q * amp * d.y * c;
        posOffset.y += amp * s;

        tangent += vec3(
          -q * d.x * d.x * (freq * amp * s),
          d.x * (freq * amp * c),
          -q * d.x * d.y * (freq * amp * s)
        );
        binormal += vec3(
          -q * d.x * d.y * (freq * amp * s),
          d.y * (freq * amp * c),
          -q * d.y * d.y * (freq * amp * s)
        );
      }

      void main() {
        vec4 baseWorld = modelMatrix * vec4(position, 1.0);
        vec2 xz = baseWorld.xz;

        vec3 offset = vec3(0.0);
        vec3 tangent = vec3(1.0, 0.0, 0.0);
        vec3 binormal = vec3(0.0, 0.0, 1.0);

        float ampBoost = 1.0 + uBass * 0.28;
        // 5 non-harmonic gentle pond Gerstner waves (sum steepness < 0.45)
        addGerstner(xz, vec2(0.82, 0.57), 0.028 * ampBoost, 0.62, 1.15, 0.12, offset, tangent, binormal);
        addGerstner(xz, vec2(-0.46, 0.89), 0.020 * ampBoost, 0.94, -1.35, 0.09, offset, tangent, binormal);
        addGerstner(xz, vec2(0.24, -0.97), 0.014, 1.48, 1.72, 0.08, offset, tangent, binormal);
        addGerstner(xz, vec2(-0.91, -0.41), 0.011, 2.05, 1.95, 0.06, offset, tangent, binormal);
        addGerstner(xz, vec2(0.58, 0.81), 0.008, 2.85, -2.35, 0.05, offset, tangent, binormal);

        // GPU ring-buffer radial ripples with analytical partial derivatives
        float ripDhDx = 0.0;
        float ripDhDz = 0.0;
        float ripH = 0.0;
        for (int i = 0; i < MAX_RIPPLES; i++) {
          vec4 r = uRipples[i];
          float age = uTime - r.z;
          if (age <= 0.0 || age > 3.2 || r.w <= 0.001) continue;
          vec2 delta = xz - r.xy;
          float dist = length(delta) + 0.0001;
          float waveSpeed = 3.2;
          float front = age * waveSpeed;
          float distFromFront = dist - front;
          float envelope = exp(-distFromFront * distFromFront * 1.9) * exp(-age * 1.35) * r.w;
          float k = 9.5;
          float phase = distFromFront * k;
          ripH += sin(phase) * envelope * 0.085;
          float dPhase = cos(phase) * k * envelope * 0.085;
          vec2 dir = delta / dist;
          ripDhDx += dir.x * dPhase;
          ripDhDz += dir.y * dPhase;
        }

        offset.y += ripH;
        vec3 n = normalize(cross(binormal, tangent));
        n = normalize(n + vec3(-ripDhDx, 0.0, -ripDhDz));

        vec3 displaced = baseWorld.xyz + offset;
        vWorldPos = displaced;
        vWaveNormal = n;
        vWaveHeight = offset.y;
        vReflectUv = uTextureMatrix * vec4(displaced, 1.0);

        gl_Position = projectionMatrix * viewMatrix * vec4(displaced, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      #define MAX_RIPPLES ${MAX_RIPPLES}

      uniform float uTime;
      uniform float uBass;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uHighQuality;
      uniform vec4 uRipples[MAX_RIPPLES];
      uniform sampler2D uReflectionMap;
      uniform float uHasReflection;
      uniform vec2 uPadPositions[4];
      uniform sampler2D uBedMap;
      uniform float uHasBedMap;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vWaveHeight;
      varying vec4 vReflectUv;

      // Fast 2D hash & Voronoi cellular caustics
      vec2 hash22(vec2 p) {
        p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
        return fract(sin(p) * 43758.5453);
      }

      float voronoiCaustic(vec2 x, float phase) {
        vec2 n = floor(x);
        vec2 f = fract(x);
        float md = 8.0;
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 o = hash22(n + g);
            o = 0.5 + 0.42 * sin(phase + 6.2831 * o);
            vec2 r = g + o - f;
            float d = dot(r, r);
            md = min(md, d);
          }
        }
        return pow(clamp(1.0 - sqrt(md), 0.0, 1.0), 3.4);
      }

      // Procedural smooth noise for micro-ripples
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
        float b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
        float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
        float d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      vec3 microNormal(vec2 xz) {
        float eps = 0.08;
        vec2 p1 = xz * 1.45 + vec2(uTime * 0.22, uTime * 0.14);
        vec2 p2 = xz * 2.75 - vec2(uTime * 0.18, -uTime * 0.26);
        float hC = vnoise(p1) * 0.65 + vnoise(p2) * 0.35;
        float hX = vnoise(p1 + vec2(eps, 0.0)) * 0.65 + vnoise(p2 + vec2(eps, 0.0)) * 0.35;
        float hZ = vnoise(p1 + vec2(0.0, eps)) * 0.65 + vnoise(p2 + vec2(0.0, eps)) * 0.35;
        return normalize(vec3((hC - hX) * 1.8, 1.0, (hC - hZ) * 1.8));
      }

      // GGX specular distribution for crisp sunlit glints
      float distributionGGX(float NdotH, float rough) {
        float a = rough * rough;
        float a2 = a * a;
        float denom = (NdotH * NdotH * (a2 - 1.0) + 1.0);
        return a2 / max(0.0001, 3.14159265 * denom * denom);
      }

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        // Blend Gerstner + ripple normal with micro-ripple detail
        vec3 mN = microNormal(vWorldPos.xz);
        vec3 N = normalize(vWaveNormal + vec3(mN.x, 0.0, mN.z) * 0.24);
        float NdotV = max(dot(N, V), 0.001);

        // Schlick Fresnel reflection coefficient
        float F0 = 0.032;
        float fresnel = F0 + (1.0 - F0) * pow(1.0 - NdotV, 5.0);

        // Analytical pond depth (deeper in the center channel, shallower near banks)
        float bankDist = abs(vWorldPos.x);
        float bedDepth = clamp(1.38 - smoothstep(3.2, 10.5, bankDist) * 0.92 + sin(vWorldPos.z * 0.16) * 0.12, 0.24, 1.6);

        // Refracted submerged riverbed sampling
        vec2 bedUv = vWorldPos.xz * 0.16 + N.xz * 0.045;
        vec3 bedColor = uHasBedMap > 0.5
          ? texture2D(uBedMap, bedUv).rgb
          : vec3(0.07, 0.20, 0.18);

        // Chromatic dual-phase Voronoi caustics projected onto pond floor
        vec2 cUv = vWorldPos.xz * 0.58 + N.xz * 0.35;
        float causticPhase = uTime * 1.15;
        vec3 causticCol;
        if (uHighQuality > 0.5) {
          float cR = voronoiCaustic(cUv + vec2(0.02, 0.0), causticPhase) * 0.65 + voronoiCaustic(cUv * 1.55 - uTime * 0.08, -causticPhase * 0.7) * 0.45;
          float cG = voronoiCaustic(cUv, causticPhase) * 0.65 + voronoiCaustic(cUv * 1.55 - uTime * 0.08, -causticPhase * 0.7) * 0.45;
          float cB = voronoiCaustic(cUv - vec2(0.02, 0.015), causticPhase) * 0.65 + voronoiCaustic(cUv * 1.55 - uTime * 0.08, -causticPhase * 0.7) * 0.45;
          causticCol = vec3(cR * 0.85, cG * 1.05, cB * 0.96);
        } else {
          float c = voronoiCaustic(cUv, causticPhase);
          causticCol = vec3(c * 0.78, c * 1.0, c * 0.9);
        }

        bedColor += causticCol * (0.28 + uBass * 0.12) * exp(-bedDepth * 0.45);

        // Beer–Lambert spectral absorption (red attenuates faster than green/blue)
        vec3 absorption = exp(-vec3(1.15, 0.42, 0.46) * bedDepth * 1.28);
        vec3 deepWater = vec3(0.018, 0.105, 0.102);
        vec3 shallowTint = vec3(0.075, 0.28, 0.24);
        vec3 volumeColor = mix(shallowTint, deepWater, clamp(bedDepth * 0.65, 0.0, 1.0));
        vec3 refracted = mix(volumeColor, bedColor * 1.35, absorption * 0.78);

        // Sky reflection color fallback + optional planar reflection RTT
        vec3 R = reflect(-V, N);
        vec3 skyZenith = vec3(0.26, 0.56, 0.58);
        vec3 skyHorizon = vec3(0.68, 0.78, 0.70);
        vec3 reflCol = mix(skyHorizon, skyZenith, clamp(R.y * 1.4, 0.0, 1.0));
        if (uHasReflection > 0.5) {
          vec4 projUv = vReflectUv;
          projUv.xy += N.xz * 0.16 * projUv.w;
          vec2 uv = clamp(projUv.xy / max(0.0001, projUv.w), 0.002, 0.998);
          vec3 planar = texture2D(uReflectionMap, uv).rgb;
          reflCol = mix(reflCol, planar, 0.72);
        }

        // Compose refraction + Fresnel reflection
        vec3 col = mix(refracted, reflCol, clamp(fresnel * 0.88 + 0.05, 0.0, 0.86));

        // GGX specular sun glints
        vec3 H = normalize(L + V);
        float NdotH = max(dot(N, H), 0.0);
        float NdotL = max(dot(N, L), 0.0);
        float spec = distributionGGX(NdotH, 0.068) * NdotL * 0.34;
        col += uSunColor * spec;

        // Subtle receptor lilypad meniscus contact glow ring
        float meniscus = 0.0;
        for (int i = 0; i < 4; i++) {
          float d = length(vWorldPos.xz - uPadPositions[i]);
          float ring = exp(-pow((d - 0.82) * 8.5, 2.0));
          meniscus = max(meniscus, ring);
        }
        col += vec3(0.45, 0.82, 0.68) * meniscus * 0.18;

        // Subtle crisp ridge highlight on active ripple crests
        float crest = smoothstep(0.012, 0.06, vWaveHeight);
        col += vec3(0.55, 0.92, 0.82) * crest * 0.12;

        // Distance exponential fog into sunlit misty horizon
        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        // Semi-transparent near the shallow banks so submerged koi & stones stay rich
        float alpha = clamp(0.76 + fresnel * 0.22 + fogFactor * 0.2, 0.76, 0.98);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}
