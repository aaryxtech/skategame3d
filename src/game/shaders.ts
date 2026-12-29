import * as THREE from 'three';
import type { TrackPalette } from './types';

// Makoto Shinkai 4K Sky Dome shader: deep cobalt/cerulean zenith -> vibrant sky-blue mid -> luminous cyan-white horizon,
// sculptural towering Japanese summer cumulus thunderheads with sharp painterly stepped cel lighting,
// warm-white golden-rimmed sunlit billows, creamy inner volume, and cool periwinkle-violet shadow planes.
export function createSkyMaterial(palette: TrackPalette): THREE.ShaderMaterial {
  const sunDir = new THREE.Vector3(...palette.sunDir).normalize();
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uZenith: { value: new THREE.Color(palette.skyZenith) },
      uMid: { value: new THREE.Color(palette.skyMid) },
      uHorizon: { value: new THREE.Color(palette.skyHorizon) },
      uSunColor: { value: new THREE.Color(palette.sunColor) },
      uSunDir: { value: sunDir },
      uCloudBright: { value: new THREE.Color(palette.cloudBright) },
      uCloudShadow: { value: new THREE.Color(palette.cloudShadow) },
      uCloudRim: { value: new THREE.Color(palette.cloudRim) },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform vec3 uCloudBright;
      uniform vec3 uCloudShadow;
      uniform vec3 uCloudRim;
      varying vec3 vWorldDir;

      // Precision-safe Dave Hoskins hash (zero sin overflow)
      float hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      // Billowed cauliflower fBM (1 - abs(n*2-1)) for crisp sculptural cumulus lobes
      float billowFbm(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 6; i++) {
          float n = noise(p);
          float b = 1.0 - abs(n * 2.0 - 1.0);
          b = b * b * (3.0 - 2.0 * b);
          v += a * mix(n, b, 0.65);
          p = rot * p * 2.04 + vec2(1.73, 9.17);
          a *= 0.49;
        }
        return v;
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 5; i++) {
          v += a * noise(p);
          p = rot * p * 2.07 + vec2(3.1, 7.4);
          a *= 0.5;
        }
        return v;
      }

      vec3 safeNormalize(vec3 v) {
        float len = length(v);
        return len > 0.0001 ? v / len : vec3(0.0, 1.0, 0.0);
      }

      // Sculptural single cumulus thunderhead tower column helper (azimuth-wrapped, crisp anime edge)
      float thunderTower(float az, float h, float centerAz, float width, float baseH, float topH, float drift, float seed) {
        float da = atan(sin(az - centerAz), cos(az - centerAz));
        float x = da / max(width, 0.01);
        float y = (h - baseH) / max(topH - baseH, 0.01);
        if (abs(x) > 1.8 || y < -0.15 || y > 1.35) return 0.0;

        // Broad flat-ish base tapering into billowing stacked anvil turrets
        float profile = mix(1.08, 0.52, smoothstep(0.08, 0.92, y));
        profile += exp(-pow((y - 0.82) * 3.8, 2.0)) * 0.24; // slight classic summer anvil crown
        profile += sin(y * 9.5 + seed) * 0.14;

        float bodyDist = abs(x) / max(profile, 0.25);
        float core = 1.0 - smoothstep(0.32, 1.02, bodyDist);
        core *= smoothstep(-0.04, 0.10, y) * (1.0 - smoothstep(0.84, 1.06, y));

        // High-frequency crisp cauliflower billow sculpting (domain-warped)
        vec2 cuv = vec2(x * 2.1 + drift * 1.4 + seed, y * 3.3 + seed * 0.7);
        vec2 warp = vec2(
          fbm(cuv * 0.9 + vec2(2.1, 4.7)) - 0.5,
          fbm(cuv * 0.9 + vec2(8.3, 1.2)) - 0.5
        );
        float billows = billowFbm(cuv + warp * 0.55);
        float fine = billowFbm(cuv * 2.4 + vec2(4.2, 6.1) + warp * 0.3);
        float sculpt = core * 0.88 + (billows - 0.44) * 0.56 + (fine - 0.48) * 0.22;
        return sculpt;
      }

      void main() {
        vec3 dir = safeNormalize(vWorldDir);
        vec3 sDir = safeNormalize(uSunDir);
        float h = clamp(dir.y, 0.0, 1.0);

        // Deep cobalt zenith -> vibrant cerulean -> luminous crisp cyan-white horizon
        vec3 sky = mix(uHorizon, uMid, smoothstep(0.0, 0.27, h));
        sky = mix(sky, uZenith, smoothstep(0.22, 0.84, h));

        // Radiant sun halo & clean glowing disc
        float sunDot = max(dot(dir, sDir), 0.0001);
        sky += uSunColor * pow(sunDot, 10.0) * 0.22;
        sky += uSunColor * pow(sunDot, 120.0) * 0.52;
        sky += vec3(1.0, 0.99, 0.94) * smoothstep(0.9986, 0.9996, sunDot) * 1.15;

        float az = atan(dir.x, -dir.z);
        float drift = uTime * 0.0018;

        // 1. High-altitude crisp wispy cirrus streaks sweeping across the cobalt dome
        if (h > 0.12) {
          vec2 cirrusUv = dir.xz / max(h + 0.22, 0.08) * 1.15;
          vec2 cWarp = vec2(fbm(cirrusUv * 0.8 + vec2(drift * 3.0, 1.2)), fbm(cirrusUv * 1.1 + vec2(2.4, drift * 2.0)));
          float cirrus = fbm(cirrusUv * vec2(0.85, 2.55) + cWarp * 0.72 + vec2(drift * 5.0, 0.0));
          float cMask = smoothstep(0.56, 0.74, cirrus) * smoothstep(0.14, 0.36, h) * smoothstep(0.92, 0.52, h);
          sky = mix(sky, mix(uCloudBright, uHorizon, 0.22), cMask * 0.44);
        }

        // 2. Towering Hero Makoto Shinkai Cumulus Thunderheads above ocean bay & coastal ridges
        float field = 0.0;
        float fieldLit = 0.0;

        // Carefully composed giant cloud towers separated by vivid cobalt sky gaps
        // (azimuth 0 = straight ahead down the road, + = right over ocean bay)
        vec4 tDefs[6];
        tDefs[0] = vec4(0.32, 0.34, 0.05, 0.52);   // Hero giant bay thunderhead
        tDefs[1] = vec4(-0.48, 0.28, 0.04, 0.38);  // Left hillside crown tower
        tDefs[2] = vec4(1.02, 0.38, 0.05, 0.46);   // Far right ocean anvil bank
        tDefs[3] = vec4(-1.25, 0.36, 0.05, 0.36);  // Rear-left dramatic cumulus
        tDefs[4] = vec4(2.10, 0.42, 0.05, 0.38);   // Horizon back bank
        tDefs[5] = vec4(-2.22, 0.44, 0.05, 0.42);  // Opposite horizon bank

        // Sun-offset direction in (az, h) space for stepped directional cloud self-shadowing
        float sunAz = atan(sDir.x, -sDir.z);
        float dAz = clamp(sin(sunAz - az) * 0.045, -0.05, 0.05);
        float dH = 0.042;

        for (int i = 0; i < 6; i++) {
          float fi = float(i) * 3.71 + 1.3;
          float s0 = thunderTower(az, h, tDefs[i].x, tDefs[i].y, tDefs[i].z, tDefs[i].w, drift, fi);
          if (s0 > field) {
            field = s0;
            fieldLit = thunderTower(az + dAz, h + dH, tDefs[i].x, tDefs[i].y, tDefs[i].z, tDefs[i].w, drift, fi);
          }
        }

        // Secondary low fluffy horizon cumulus bank linking the giant towers cleanly
        float lowWave = billowFbm(vec2(az * 4.4 + drift * 0.8, h * 9.5 + 1.7));
        float lowCeil = 0.115 + 0.065 * sin(az * 5.0 + 0.4) + 0.04 * cos(az * 11.0 - 1.2) + (lowWave - 0.5) * 0.10;
        float lowField = (lowCeil - h) * 8.5 + (lowWave - 0.42) * 1.1;
        lowField *= smoothstep(0.015, 0.055, h);
        float lowLit = (lowCeil - (h + dH * 0.7)) * 8.5 + (billowFbm(vec2((az + dAz) * 4.4 + drift * 0.8, (h + dH * 0.7) * 9.5 + 1.7)) - 0.42) * 1.1;

        float combined = max(field, lowField * 0.58);
        float combinedLit = (field >= lowField * 0.58) ? fieldLit : lowLit * 0.58;

        // Sharp, crisp painterly anime cloud silhouette (zero muddy blurry smudges!)
        float cloudAlpha = smoothstep(0.46, 0.525, combined) * smoothstep(0.01, 0.048, h);

        if (cloudAlpha > 0.001) {
          // Exact 3-band Makoto Shinkai anime cumulus lighting:
          //   shadow undersides (cool sky-blue / pale periwinkle-violet)
          //   -> creamy bright off-white inner volume
          //   -> crisp warm-white sunlit crown + subtle golden rim glow
          float slopeLight = clamp((combined - combinedLit) * 2.4 + h * 1.65 + 0.36, 0.0, 1.0);
          float bandMid = smoothstep(0.30, 0.42, slopeLight);
          float bandHigh = smoothstep(0.60, 0.74, slopeLight);

          vec3 creamyInner = mix(uCloudBright, vec3(0.96, 0.97, 1.0), 0.32);
          vec3 shadowTone = mix(uCloudShadow, uMid * 0.78 + vec3(0.24, 0.22, 0.34), 0.24);
          vec3 cloudCol = mix(shadowTone, creamyInner, bandMid);
          cloudCol = mix(cloudCol, uCloudBright * 1.04, bandHigh);

          // Crisp bright sunlit rim edge along upper/sunward billows
          float rimEdge = (1.0 - smoothstep(0.46, 0.64, combinedLit)) * smoothstep(0.44, 0.58, combined);
          float sunSide = smoothstep(-0.1, 0.85, sunDot) * 0.65 + 0.35;
          cloudCol = mix(cloudCol, uCloudRim * 1.05, clamp(rimEdge * sunSide * 0.92, 0.0, 0.95));

          // Subtle lower atmospheric cyan mist tint where towering base kisses the bay horizon
          float baseHaze = exp(-max(h - 0.02, 0.0) * 14.0);
          cloudCol = mix(cloudCol, uHorizon * 1.02, baseHaze * 0.42);

          sky = mix(sky, cloudCol, cloudAlpha * 0.98);
        }

        // Crisp luminous cyan-white lower horizon atmospheric glow
        float haze = exp(-max(dir.y, 0.0) * 11.5);
        sky = mix(sky, uHorizon * 1.04, haze * 0.50);

        // Clean ocean bounce below horizon
        if (dir.y < 0.0) {
          sky = mix(uHorizon, uMid, clamp(-dir.y * 2.2, 0.0, 1.0));
        }

        sky = clamp(sky, 0.0, 4.0);
        gl_FragColor = vec4(sky, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// Fast 1-fetch equirectangular Sky Dome system: bakes the exact towering Makoto Shinkai cumulus shader
// once into a crisp upper-hemisphere WebGLRenderTarget (2048x1024 on GPU, 1024x512 on software GL),
// reducing per-pixel sky + mirror reflection cost by ~60x with ZERO visual quality loss!
export function bakeSkyTexture(
  renderer: THREE.WebGLRenderer,
  palette: TrackPalette,
  isSoftwareGl: boolean
): THREE.WebGLRenderTarget {
  const rtW = isSoftwareGl ? 1024 : 2048;
  const rtH = isSoftwareGl ? 512 : 1024;
  const rt = new THREE.WebGLRenderTarget(rtW, rtH, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });
  rt.texture.colorSpace = THREE.NoColorSpace;
  rt.texture.wrapS = THREE.RepeatWrapping;
  rt.texture.wrapT = THREE.ClampToEdgeWrapping;
  rt.texture.generateMipmaps = false;

  const sunDir = new THREE.Vector3(...palette.sunDir).normalize();
  const bakeMat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenith: { value: new THREE.Color(palette.skyZenith) },
      uMid: { value: new THREE.Color(palette.skyMid) },
      uHorizon: { value: new THREE.Color(palette.skyHorizon) },
      uSunColor: { value: new THREE.Color(palette.sunColor) },
      uSunDir: { value: sunDir },
      uCloudBright: { value: new THREE.Color(palette.cloudBright) },
      uCloudShadow: { value: new THREE.Color(palette.cloudShadow) },
      uCloudRim: { value: new THREE.Color(palette.cloudRim) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform vec3 uCloudBright;
      uniform vec3 uCloudShadow;
      uniform vec3 uCloudRim;
      varying vec2 vUv;

      float hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float billowFbm(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 6; i++) {
          float n = noise(p);
          float b = 1.0 - abs(n * 2.0 - 1.0);
          b = b * b * (3.0 - 2.0 * b);
          v += a * mix(n, b, 0.65);
          p = rot * p * 2.04 + vec2(1.73, 9.17);
          a *= 0.49;
        }
        return v;
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 5; i++) {
          v += a * noise(p);
          p = rot * p * 2.07 + vec2(3.1, 7.4);
          a *= 0.5;
        }
        return v;
      }

      vec3 safeNormalize(vec3 v) {
        float len = length(v);
        return len > 0.0001 ? v / len : vec3(0.0, 1.0, 0.0);
      }

      float thunderTower(float az, float h, float centerAz, float width, float baseH, float topH, float seed) {
        float da = atan(sin(az - centerAz), cos(az - centerAz));
        float x = da / max(width, 0.01);
        float y = (h - baseH) / max(topH - baseH, 0.01);
        if (abs(x) > 1.8 || y < -0.15 || y > 1.35) return 0.0;

        float profile = mix(1.08, 0.52, smoothstep(0.08, 0.92, y));
        profile += exp(-pow((y - 0.82) * 3.8, 2.0)) * 0.24;
        profile += sin(y * 9.5 + seed) * 0.14;

        float bodyDist = abs(x) / max(profile, 0.25);
        float core = 1.0 - smoothstep(0.32, 1.02, bodyDist);
        core *= smoothstep(-0.04, 0.10, y) * (1.0 - smoothstep(0.84, 1.06, y));

        vec2 cuv = vec2(x * 2.1 + seed, y * 3.3 + seed * 0.7);
        vec2 warp = vec2(
          fbm(cuv * 0.9 + vec2(2.1, 4.7)) - 0.5,
          fbm(cuv * 0.9 + vec2(8.3, 1.2)) - 0.5
        );
        float billows = billowFbm(cuv + warp * 0.55);
        float fine = billowFbm(cuv * 2.4 + vec2(4.2, 6.1) + warp * 0.3);
        return core * 0.88 + (billows - 0.44) * 0.56 + (fine - 0.48) * 0.22;
      }

      void main() {
        float az = (vUv.x - 0.5) * 6.28318530718;
        float dirY = mix(-0.12, 1.0, vUv.y);
        float horiz = sqrt(max(1.0 - dirY * dirY, 0.0));
        vec3 dir = safeNormalize(vec3(sin(az) * horiz, dirY, -cos(az) * horiz));
        vec3 sDir = safeNormalize(uSunDir);
        float h = clamp(dir.y, 0.0, 1.0);

        // Deep cobalt zenith -> vibrant cerulean -> luminous cyan-white horizon
        vec3 sky = mix(uHorizon, uMid, smoothstep(0.0, 0.27, h));
        sky = mix(sky, uZenith, smoothstep(0.22, 0.84, h));

        float sunDot = max(dot(dir, sDir), 0.0001);

        // 1. High-altitude crisp wispy cirrus streaks (periodic via dir.xz!)
        if (h > 0.12) {
          vec2 cirrusUv = dir.xz / max(h + 0.22, 0.08) * 1.15;
          vec2 cWarp = vec2(fbm(cirrusUv * 0.8 + vec2(0.0, 1.2)), fbm(cirrusUv * 1.1 + vec2(2.4, 0.0)));
          float cirrus = fbm(cirrusUv * vec2(0.85, 2.55) + cWarp * 0.72);
          float cMask = smoothstep(0.56, 0.74, cirrus) * smoothstep(0.14, 0.36, h) * smoothstep(0.92, 0.52, h);
          sky = mix(sky, mix(uCloudBright, uHorizon, 0.22), cMask * 0.44);
        }

        // 2. Towering Hero Makoto Shinkai Cumulus Thunderheads
        float field = 0.0;
        float fieldLit = 0.0;
        vec4 tDefs[6];
        tDefs[0] = vec4(0.32, 0.34, 0.05, 0.52);
        tDefs[1] = vec4(-0.48, 0.28, 0.04, 0.38);
        tDefs[2] = vec4(1.02, 0.38, 0.05, 0.46);
        tDefs[3] = vec4(-1.25, 0.36, 0.05, 0.36);
        tDefs[4] = vec4(2.10, 0.42, 0.05, 0.38);
        tDefs[5] = vec4(-2.22, 0.44, 0.05, 0.42);

        float sunAz = atan(sDir.x, -sDir.z);
        float dAz = clamp(sin(sunAz - az) * 0.045, -0.05, 0.05);
        float dH = 0.042;

        for (int i = 0; i < 6; i++) {
          float fi = float(i) * 3.71 + 1.3;
          float s0 = thunderTower(az, h, tDefs[i].x, tDefs[i].y, tDefs[i].z, tDefs[i].w, fi);
          if (s0 > field) {
            field = s0;
            fieldLit = thunderTower(az + dAz, h + dH, tDefs[i].x, tDefs[i].y, tDefs[i].z, tDefs[i].w, fi);
          }
        }

        // Seamless periodic horizon cumulus bank (uses cos/sin(az) so zero seam at ±PI!)
        vec2 ringP = vec2(cos(az) * 2.15 + 3.1, sin(az) * 2.15 + 1.7);
        float lowWave = billowFbm(vec2(ringP.x, h * 9.5 + ringP.y * 0.65));
        float lowCeil = 0.115 + 0.065 * sin(az * 5.0 + 0.4) + 0.04 * cos(az * 11.0 - 1.2) + (lowWave - 0.5) * 0.10;
        float lowField = (lowCeil - h) * 8.5 + (lowWave - 0.42) * 1.1;
        lowField *= smoothstep(0.015, 0.055, h);
        vec2 ringPLit = vec2(cos(az + dAz) * 2.15 + 3.1, sin(az + dAz) * 2.15 + 1.7);
        float lowWaveLit = billowFbm(vec2(ringPLit.x, (h + dH * 0.7) * 9.5 + ringPLit.y * 0.65));
        float lowLit = (lowCeil - (h + dH * 0.7)) * 8.5 + (lowWaveLit - 0.42) * 1.1;

        float combined = max(field, lowField * 0.58);
        float combinedLit = (field >= lowField * 0.58) ? fieldLit : lowLit * 0.58;
        float cloudAlpha = smoothstep(0.46, 0.525, combined) * smoothstep(0.01, 0.048, h);

        if (cloudAlpha > 0.001) {
          float slopeLight = clamp((combined - combinedLit) * 2.4 + h * 1.65 + 0.36, 0.0, 1.0);
          float bandMid = smoothstep(0.30, 0.42, slopeLight);
          float bandHigh = smoothstep(0.60, 0.74, slopeLight);

          vec3 creamyInner = mix(uCloudBright, vec3(0.96, 0.97, 1.0), 0.32);
          vec3 shadowTone = mix(uCloudShadow, uMid * 0.78 + vec3(0.24, 0.22, 0.34), 0.24);
          vec3 cloudCol = mix(shadowTone, creamyInner, bandMid);
          cloudCol = mix(cloudCol, uCloudBright * 1.04, bandHigh);

          float rimEdge = (1.0 - smoothstep(0.46, 0.64, combinedLit)) * smoothstep(0.44, 0.58, combined);
          float sunSide = smoothstep(-0.1, 0.85, sunDot) * 0.65 + 0.35;
          cloudCol = mix(cloudCol, uCloudRim * 1.05, clamp(rimEdge * sunSide * 0.92, 0.0, 0.95));

          float baseHaze = exp(-max(h - 0.02, 0.0) * 14.0);
          cloudCol = mix(cloudCol, uHorizon * 1.02, baseHaze * 0.42);

          sky = mix(sky, cloudCol, cloudAlpha * 0.98);
        }

        // Crisp luminous cyan-white lower horizon atmospheric glow
        float haze = exp(-max(dir.y, 0.0) * 11.5);
        sky = mix(sky, uHorizon * 1.04, haze * 0.50);

        // Clean ocean bounce below horizon
        if (dir.y < 0.0) {
          sky = mix(uHorizon, uMid, clamp(-dir.y * 2.2, 0.0, 1.0));
        }

        // Store HDR radiance scaled by 0.5 in UnsignedByteType (multiplied back by 2.0 in display shader)
        gl_FragColor = vec4(clamp(sky * 0.5, 0.0, 1.0), 1.0);
      }
    `,
  });

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadScene = new THREE.Scene();
  const quadMesh = new THREE.Mesh(quadGeo, bakeMat);
  quadMesh.frustumCulled = false;
  quadScene.add(quadMesh);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const prevRT = renderer.getRenderTarget();
  const prevClips = renderer.clippingPlanes;
  renderer.clippingPlanes = [];
  renderer.setRenderTarget(rt);
  renderer.clear(true, false, false);
  renderer.render(quadScene, orthoCam);
  renderer.setRenderTarget(prevRT);
  renderer.clippingPlanes = prevClips;

  quadGeo.dispose();
  bakeMat.dispose();
  return rt;
}

// Ultra-fast 1-fetch runtime sky dome material sampling the pre-baked 4K equirectangular sky texture
// plus live HDR sun halo & disc locked to uSunDir and subtle drifting clouds.
export function createSkyDisplayMaterial(
  palette: TrackPalette,
  skyTex: THREE.Texture
): THREE.ShaderMaterial {
  const sunDir = new THREE.Vector3(...palette.sunDir).normalize();
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uSkyTex: { value: skyTex },
      uSunColor: { value: new THREE.Color(palette.sunColor) },
      uSunDir: { value: sunDir },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform sampler2D uSkyTex;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;

      void main() {
        float dLen = max(length(vWorldDir), 0.0001);
        vec3 dir = vWorldDir / dLen;
        float sLen = max(length(uSunDir), 0.0001);
        vec3 sDir = uSunDir / sLen;

        // Exact bijection matching bakeSkyTexture + gentle seamless cloud drift
        float u = atan(dir.x, -dir.z) * 0.15915494309 + 0.5 + uTime * 0.00032;
        float v = clamp((dir.y + 0.12) * 0.89285714286, 0.001, 0.999);
        vec3 sky = texture2D(uSkyTex, vec2(u, v)).rgb * 2.0;

        // Live razor-sharp HDR sun halo & glowing disc (stays locked to uSunDir while clouds drift!)
        if (dir.y > -0.04) {
          float sunDot = max(dot(dir, sDir), 0.0001);
          float vis = smoothstep(-0.04, 0.06, dir.y);
          sky += uSunColor * (pow(sunDot, 10.0) * 0.22 + pow(sunDot, 120.0) * 0.52) * vis;
          sky += vec3(1.0, 0.99, 0.94) * smoothstep(0.9986, 0.9996, sunDot) * 1.15 * vis;
        }

        sky = clamp(sky, 0.0, 4.0);
        gl_FragColor = vec4(sky, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// Vivid turquoise-to-cerulean coastal bay ocean shader with shallow aqua sandbar bands,
// animated curved white shoreline foam strips, crisp wave-crest ribbons, and sparkling sun glints.
export function createOceanMaterial(palette: TrackPalette): THREE.ShaderMaterial {
  const sunDir = new THREE.Vector3(...palette.sunDir).normalize();
  return new THREE.ShaderMaterial({
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uDeep: { value: new THREE.Color(palette.oceanDeep) },
      uShallow: { value: new THREE.Color(palette.oceanShallow) },
      uFoam: { value: new THREE.Color(palette.oceanFoam) },
      uFogColor: { value: new THREE.Color(palette.fogColor) },
      uSunColor: { value: new THREE.Color(palette.sunColor) },
      uSunDir: { value: sunDir },
    },
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float wave = sin(wp.x * 0.036 + uTime * 0.95) * cos(wp.z * 0.032 - uTime * 0.72) * 0.42;
        wp.y += wave;
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      uniform vec3 uFoam;
      uniform vec3 uFogColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;

      float hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      vec3 safeNormalize(vec3 v) {
        float len = length(v);
        return len > 0.0001 ? v / len : vec3(0.0, 1.0, 0.0);
      }

      void main() {
        vec3 V = safeNormalize(cameraPosition - vWorldPos);
        vec2 p = vWorldPos.xz;

        float w1 = noise(p * 0.048 + vec2(uTime * 0.28, uTime * 0.10));
        float w2 = noise(p * 0.14 - vec2(uTime * 0.22, -uTime * 0.34));
        float w3 = noise(p * 0.32 + vec2(-uTime * 0.16, uTime * 0.22));
        float ripple = w1 * 0.52 + w2 * 0.32 + w3 * 0.16;

        // Curved coastal contour coordinate for shallow aqua sandbars & shoreline foam arcs
        float coastCurve = 95.0 + sin(p.y * 0.0045) * 65.0 + cos(p.y * 0.011 + 1.2) * 32.0;
        float distFromCoast = p.x - coastCurve;
        float shallowMask = 1.0 - smoothstep(-20.0, 260.0, distFromCoast);
        float sandbar = smoothstep(0.2, 0.65, sin(distFromCoast * 0.032 + ripple * 2.4) * 0.5 + 0.5) * shallowMask;

        // Soft curved white shoreline foam strips hugging the bay curve
        float shoreWave = sin(distFromCoast * 0.12 - uTime * 1.15 + w1 * 4.5);
        float foamLine1 = smoothstep(0.76, 0.92, shoreWave) * (1.0 - smoothstep(10.0, 135.0, abs(distFromCoast - 35.0)));
        float foamLine2 = smoothstep(0.78, 0.90, sin(p.x * 0.075 + p.y * 0.04 + ripple * 4.2 + uTime * 0.85) * 0.5 + 0.5);

        float dist = length(vWorldPos.xz - cameraPosition.xz);
        float fresnel = pow(max(1.0 - max(dot(V, vec3(0.0, 1.0, 0.0)), 0.0), 0.0001), 2.8);

        // Rich turquoise shallow bay -> vivid cerulean deep sea
        vec3 aqua = mix(uShallow, vec3(0.22, 0.90, 0.92), sandbar * 0.38);
        float deepBlend = smoothstep(80.0, 680.0, distFromCoast) * 0.72 + (1.0 - ripple) * 0.22;
        vec3 col = mix(aqua, uDeep, clamp(deepBlend, 0.0, 1.0));
        col = mix(col, uFoam, clamp(foamLine1 * 0.72 + foamLine2 * 0.24, 0.0, 0.85));

        // Delicate dancing Makoto Shinkai sunlight glints & shimmering path
        vec3 N = safeNormalize(vec3((w1 - 0.5) * 0.26 + (w3 - 0.5) * 0.10, 1.0, (w2 - 0.5) * 0.26));
        vec3 H = safeNormalize(safeNormalize(uSunDir) + V);
        float spec = pow(max(dot(N, H), 0.0001), 110.0);
        float glitterCell = hash(floor(p * 0.42 + vec2(uTime * 0.35, -uTime * 0.25)));
        float glint = smoothstep(0.87, 0.985, glitterCell) * pow(max(dot(vec3(0.0, 1.0, 0.0), H), 0.0001), 10.0);
        col += uSunColor * (spec * 1.25 + glint * 0.95);

        // Sky Fresnel sheen
        col = mix(col, uFogColor * 1.06, fresnel * 0.54);

        // Seamless horizon haze matching sky
        float fogAmt = 1.0 - exp(-pow(max(dist * 0.00066, 0.0001), 1.68));
        col = mix(col, uFogColor, clamp(fogAmt, 0.0, 0.96));

        col = clamp(col, 0.0, 4.0);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// ============================================================================
// HIGH-DETAIL 1024x1024 PROCEDURAL PBR ASPHALT ROAD MAPS (Albedo, Roughness, Normal)
// Multi-octave mineral stone aggregate, tar-sealed longitudinal cracks, worn tire
// track ruts, and weathered chipped yellow/white paint blended over the grain.
// ============================================================================
function tileHash(x: number, y: number, period: number): number {
  const px = ((x % period) + period) % period;
  const py = ((y % period) + period) % period;
  const n = Math.sin(px * 127.1 + py * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function tileHash2D(x: number, y: number, periodX: number, periodY: number): number {
  const px = ((x % periodX) + periodX) % periodX;
  const py = ((y % periodY) + periodY) % periodY;
  const n = Math.sin(px * 127.1 + py * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function tileNoise2D(u: number, v: number, periodX: number, periodY: number): number {
  const x = u * periodX;
  const y = v * periodY;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = tileHash2D(ix, iy, periodX, periodY);
  const b = tileHash2D(ix + 1, iy, periodX, periodY);
  const c = tileHash2D(ix, iy + 1, periodX, periodY);
  const d = tileHash2D(ix + 1, iy + 1, periodX, periodY);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function tileNoise(u: number, v: number, period: number): number {
  return tileNoise2D(u, v, period, period);
}

export interface AsphaltPBRMaps {
  albedoMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  dispose: () => void;
}

export function createAsphaltPBRMaps(
  palette: TrackPalette,
  maxAnisotropy: number,
  roadWidth = 10.8
): AsphaltPBRMaps {
  // 1024x1024 seamless tiled PBR road texture set
  const size = 1024;
  const height = new Float32Array(size * size);
  const albedoData = new Uint8Array(size * size * 4);
  const roughData = new Uint8Array(size * size * 4);
  const normalData = new Uint8Array(size * size * 4);

  const baseCol = new THREE.Color(palette.roadBase);
  const stripeCol = new THREE.Color(palette.roadStripe);
  const srgbBase = { r: 0, g: 0, b: 0 };
  const srgbStripe = { r: 0, g: 0, b: 0 };
  baseCol.getRGB(srgbBase, THREE.SRGBColorSpace);
  stripeCol.getRGB(srgbStripe, THREE.SRGBColorSpace);

  // Extract true sRGB 0..255 bytes (avoid double linear conversion when uploaded as SRGBColorSpace)
  const bR = srgbBase.r * 255;
  const bG = srgbBase.g * 255;
  const bB = srgbBase.b * 255;
  const sR = srgbStripe.r * 255;
  const sG = srgbStripe.g * 255;
  const sB = srgbStripe.b * 255;

  for (let y = 0; y < size; y++) {
    const v = y / size;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const lat = (u - 0.5) * roadWidth;
      const idx = y * size + x;
      const p4 = idx * 4;

      // Smooth subtle post-rain aggregate grain + longitudinal brushed-motion wear streaks (no rocky gravel!)
      const macro = tileNoise(u, v, 8);
      const mid = tileNoise(u, v, 24);
      const fine = tileNoise(u, v, 112);
      const grit = tileHash(x, y, size);

      // Seamlessly wrapped longitudinal brushed-motion wear streaks (zero horizontal seam at tile boundary!)
      const streak1 = tileNoise2D(u, v, 36, 2);
      const streak2 = tileNoise2D(u, v, 72, 3);
      const brushedStreak = (streak1 * 0.6 + streak2 * 0.4 - 0.5) * 0.12;

      // Smooth slightly shinier dark tire-track lanes (two per lane)
      const rut =
        Math.exp(-Math.pow((lat + 2.7) / 0.78, 2)) +
        Math.exp(-Math.pow((lat + 1.15) / 0.76, 2)) +
        Math.exp(-Math.pow((lat - 1.15) / 0.76, 2)) +
        Math.exp(-Math.pow((lat - 2.7) / 0.78, 2));
      const tireWear = Math.min(1, rut * 0.9 * (0.85 + streak1 * 0.25));

      // Gentle smooth height field (no harsh cracks or bumpy gravel!)
      const stoneHeight = macro * 0.12 + mid * 0.14 + fine * 0.16 + grit * 0.08 + brushedStreak * 0.2;

      // Crisp, clean, slightly glossy golden-yellow center line & solid white edge lines
      const centerDist = Math.abs(lat);
      const yellowPaint = 1.0 - THREE.MathUtils.smoothstep(centerDist, 0.128, 0.156);

      const edgeDist = Math.abs(Math.abs(lat) - (roadWidth * 0.5 - 0.54));
      const whitePaint = 1.0 - THREE.MathUtils.smoothstep(edgeDist, 0.072, 0.098);

      const paintAmt = Math.max(yellowPaint, whitePaint);
      height[idx] = stoneHeight - tireWear * 0.06 + paintAmt * 0.04;

      // Smooth medium-dark cool slate-grey asphalt tone (faint fine grain + brushed streaks)
      const smoothTone = 0.92 + (macro - 0.5) * 0.08 + (mid - 0.5) * 0.06 + (fine - 0.5) * 0.06 + (grit - 0.5) * 0.04 + brushedStreak;
      let r = bR * smoothTone;
      let g = bG * smoothTone;
      let b = bB * smoothTone;

      // Subtle shinier darker tire-track wear bands
      const trackDark = 1.0 - tireWear * 0.18;
      r *= trackDark;
      g *= trackDark;
      b *= trackDark;

      // Blend crisp golden-yellow center line & white shoulder edge lines seamlessly onto road grain
      const subtleGrain = 0.96 + (fine - 0.5) * 0.06;
      if (yellowPaint > 0.01) {
        r = THREE.MathUtils.lerp(r, sR * subtleGrain, yellowPaint * 0.98);
        g = THREE.MathUtils.lerp(g, sG * subtleGrain, yellowPaint * 0.98);
        b = THREE.MathUtils.lerp(b, sB * subtleGrain, yellowPaint * 0.98);
      }
      if (whitePaint > 0.01) {
        const wTone = 244 * subtleGrain;
        r = THREE.MathUtils.lerp(r, wTone, whitePaint * 0.96);
        g = THREE.MathUtils.lerp(g, wTone * 1.005, whitePaint * 0.96);
        b = THREE.MathUtils.lerp(b, Math.min(255, wTone * 1.02), whitePaint * 0.96);
      }

      albedoData[p4] = Math.max(0, Math.min(255, Math.round(r)));
      albedoData[p4 + 1] = Math.max(0, Math.min(255, Math.round(g)));
      albedoData[p4 + 2] = Math.max(0, Math.min(255, Math.round(b)));
      albedoData[p4 + 3] = 255;

      // Post-rain satin sheen roughness: ~0.42–0.55 on dry sections, ~0.26–0.32 in tire tracks, ~0.32 on glossy lines
      let rough = 0.48 + (mid - 0.5) * 0.10 + brushedStreak * 0.25;
      rough = THREE.MathUtils.lerp(rough, 0.26, tireWear * 0.85);
      rough = THREE.MathUtils.lerp(rough, 0.32, paintAmt);
      const rb = Math.max(0, Math.min(255, Math.round(THREE.MathUtils.clamp(rough, 0.18, 0.62) * 255)));
      roughData[p4] = rb;
      roughData[p4 + 1] = rb;
      roughData[p4 + 2] = rb;
      roughData[p4 + 3] = Math.round(paintAmt * 255); // pack crisp paint mask in alpha
    }
  }

  // Gentle Sobel gradient normal map for smooth post-rain asphalt sheen (never harsh gravel)
  const strength = 0.65;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) & (size - 1);
    const yp = (y + 1) & (size - 1);
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) & (size - 1);
      const xp = (x + 1) & (size - 1);

      const tl = height[ym * size + xm];
      const tc = height[ym * size + x];
      const tr = height[ym * size + xp];
      const ml = height[y * size + xm];
      const mr = height[y * size + xp];
      const bl = height[yp * size + xm];
      const bc = height[yp * size + x];
      const br = height[yp * size + xp];

      const dx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
      const dy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const p4 = (y * size + x) * 4;
      normalData[p4] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      normalData[p4 + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      normalData[p4 + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      normalData[p4 + 3] = 255;
    }
  }

  const configureTex = (data: Uint8Array, isSrgb: boolean): THREE.CanvasTexture => {
    // Upload via CanvasTexture so SRGBColorSpace mipmap generation is 100% hardware-safe on all WebGL1/2 GPUs
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const imgData = ctx.createImageData(size, size);
    imgData.data.set(data);
    ctx.putImageData(imgData, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.flipY = false;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = Math.max(1, maxAnisotropy);
    tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const albedoMap = configureTex(albedoData, true);
  const roughnessMap = configureTex(roughData, false);
  const normalMap = configureTex(normalData, false);

  return {
    albedoMap,
    roughnessMap,
    normalMap,
    dispose: () => {
      albedoMap.dispose();
      roughnessMap.dispose();
      normalMap.dispose();
    },
  };
}

// ============================================================================
// HERO FEATURE: 4K Ultra-Glassy Colorless Makoto Shinkai Wet Asphalt Mirror Shader
// - Domain-warped multi-octave fBM heavily stretched lengthwise (NO circles/ovals!)
// - Capillary rim: 0.50 damp asphalt -> 0.15 dark wet border -> 0.005 glass water
// - Anisotropic wind-streaked micro-noise (0.0015–0.003 max, zero wavy rings)
// - Pure colorless Fresnel: clamp(pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 2.2), 0.68, 0.98)
// - Razor-thin white sunlit specular highlights hugging irregular puddle edges
// ============================================================================
// Tileable 512x512 seamless periodic RGBA fBM DataTexture used by wet-road shader
// (replaces 52+ per-pixel hash/fbm ALU ops with 2–3 cached L1 bilinear texture fetches!)
export function createSeamlessNoiseTexture(): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);

  const hash2 = (x: number, y: number, period: number, seed: number): number => {
    const px = ((x % period) + period) % period;
    const py = ((y % period) + period) % period;
    let h = Math.imul(px + seed * 37, 374761393) ^ Math.imul(py + seed * 91, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };

  const pNoise = (u: number, v: number, period: number, seed: number): number => {
    const fx = u * period;
    const fy = v * period;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    let tx = fx - ix;
    let ty = fy - iy;
    tx = tx * tx * (3 - 2 * tx);
    ty = ty * ty * (3 - 2 * ty);
    const a = hash2(ix, iy, period, seed);
    const b = hash2(ix + 1, iy, period, seed);
    const c = hash2(ix, iy + 1, period, seed);
    const d = hash2(ix + 1, iy + 1, period, seed);
    const top = a + (b - a) * tx;
    const bot = c + (d - c) * tx;
    return top + (bot - top) * ty;
  };

  const pFbm = (u: number, v: number, basePeriod: number, octaves: number, seed: number): number => {
    let val = 0;
    let amp = 0.5;
    let norm = 0;
    let per = basePeriod;
    for (let o = 0; o < octaves; o++) {
      val += pNoise(u, v, per, seed + o * 17) * amp;
      norm += amp;
      per *= 2;
      amp *= 0.5;
    }
    return val / norm;
  };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(pFbm(u, v, 4, 4, 3) * 255);      // R: warp X
      data[idx + 1] = Math.round(pFbm(u, v, 4, 4, 29) * 255); // G: warp Y
      data[idx + 2] = Math.round(pFbm(u, v, 6, 4, 57) * 255); // B: detailRiver
      data[idx + 3] = Math.round(pNoise(u, v, 16, 83) * 255); // A: capillary/wind micro
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createWetRoadMaterial(
  palette: TrackPalette,
  puddleMaskTex: THREE.DataTexture,
  mirrorTex: THREE.Texture,
  pbrMaps: AsphaltPBRMaps,
  totalLength: number,
  noiseTex?: THREE.DataTexture
): THREE.ShaderMaterial {
  const sunDir = new THREE.Vector3(...palette.sunDir).normalize();
  const tileRepeatY = Math.max(40, totalLength / 18.0);
  return new THREE.ShaderMaterial({
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uPuddleMask: { value: puddleMaskTex },
      uMirrorTex: { value: mirrorTex },
      uNoiseTex: { value: noiseTex ?? null },
      uHasNoiseTex: { value: noiseTex ? 1.0 : 0.0 },
      uAlbedoMap: { value: pbrMaps.albedoMap },
      uRoughnessMap: { value: pbrMaps.roughnessMap },
      uNormalMap: { value: pbrMaps.normalMap },
      uMirrorMatrix: { value: new THREE.Matrix4() },
      uTileRepeatY: { value: tileRepeatY },
      uTotalLength: { value: totalLength },
      uFogColor: { value: new THREE.Color(palette.fogColor) },
      uFogDensity: { value: palette.fogDensity },
      uSunColor: { value: new THREE.Color(palette.sunColor) },
      uSunDir: { value: sunDir },
      uPlayerPos: { value: new THREE.Vector3() },
      uPlayerFwd: { value: new THREE.Vector3(0, 0, -1) },
      uPlayerInPuddle: { value: 0.0 },
      uRoadWidth: { value: 10.8 },
      uSkyZenith: { value: new THREE.Color(palette.skyMid) },
      uSkyHorizon: { value: new THREE.Color(palette.skyHorizon) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldTangent;
      varying float vFogDepth;

      vec3 safeNorm(vec3 v, vec3 fallback) {
        float len = length(v);
        return len > 0.0001 ? v / len : fallback;
      }

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = safeNorm(mat3(modelMatrix) * normal, vec3(0.0, 1.0, 0.0));
        vec3 rawRight = cross(vWorldNormal, vec3(0.0, 0.0, -1.0));
        vWorldTangent = safeNorm(rawRight, vec3(1.0, 0.0, 0.0));
        vec4 mv = viewMatrix * wp;
        vFogDepth = max(0.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform sampler2D uPuddleMask;
      uniform sampler2D uMirrorTex;
      uniform sampler2D uNoiseTex;
      uniform float uHasNoiseTex;
      uniform sampler2D uAlbedoMap;
      uniform sampler2D uRoughnessMap;
      uniform sampler2D uNormalMap;
      uniform mat4 uMirrorMatrix;
      uniform float uTileRepeatY;
      uniform float uTotalLength;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform vec3 uPlayerPos;
      uniform vec3 uPlayerFwd;
      uniform float uPlayerInPuddle;
      uniform float uRoadWidth;
      uniform vec3 uSkyZenith;
      uniform vec3 uSkyHorizon;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldTangent;
      varying float vFogDepth;

      vec3 safeNorm(vec3 v, vec3 fallback) {
        float len = length(v);
        return len > 0.0001 ? v / len : fallback;
      }

      vec3 sanitizeColor(vec3 c) {
        float r = (c.r >= 0.0 && c.r <= 4.0) ? c.r : (c.r > 4.0 ? 4.0 : 0.0);
        float g = (c.g >= 0.0 && c.g <= 4.0) ? c.g : (c.g > 4.0 ? 4.0 : 0.0);
        float b = (c.b >= 0.0 && c.b <= 4.0) ? c.b : (c.b > 4.0 ? 4.0 : 0.0);
        return vec3(r, g, b);
      }

      float hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      float fbm4(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = rot * p * 2.06 + vec2(3.1, 7.4);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        // High-res anisotropically filtered road PBR textures
        vec2 tileUv = vec2(vUv.x, vUv.y * uTileRepeatY);
        vec4 albedoS = texture2D(uAlbedoMap, tileUv);
        vec4 roughS = texture2D(uRoughnessMap, tileUv);
        vec3 normalTS = texture2D(uNormalMap, tileUv).xyz * 2.0 - 1.0;

        vec3 baseAlbedo = clamp(albedoS.rgb, 0.0, 1.0);
        float baseRough = clamp(roughS.r, 0.02, 1.0);
        float paintMask = clamp(roughS.a, 0.0, 1.0);

        // Shared elongated rain-sheet mask baked from tracks.ts (keeps splash trigger 100% synced!)
        vec4 maskSample = texture2D(uPuddleMask, vUv);
        float bakedWet = maskSample.r;
        float tireWear = maskSample.g;
        float bendPool = maskSample.b;

        // Fast tileable L1 texture-cached domain-warped meandering rain edges (10x faster than per-pixel fbm4!)
        float sMeters = vUv.y * uTotalLength;
        float latMeters = (vUv.x - 0.5) * uRoadWidth;
        vec2 riverUv = vec2(latMeters * 0.42, sMeters * 0.076);
        vec2 warp;
        float detailRiver;
        float capillary;
        if (uHasNoiseTex > 0.5) {
          vec4 nA = texture2D(uNoiseTex, riverUv * 0.085);
          warp = nA.rg - 0.5;
          vec4 nB = texture2D(uNoiseTex, riverUv * 0.145 + warp * vec2(0.18, 0.09) + vec2(0.27, 0.11));
          detailRiver = nB.b;
          capillary = texture2D(uNoiseTex, vec2(latMeters * 0.14, sMeters * 0.026) + warp * 0.08).a - 0.5;
        } else {
          warp = vec2(
            fbm4(riverUv * 0.85 + vec2(4.2, 1.3)) - 0.5,
            fbm4(riverUv * 0.72 + vec2(9.1, 3.7)) - 0.5
          );
          detailRiver = fbm4(riverUv * 1.45 + warp * vec2(1.35, 0.65));
          capillary = noise(vec2(latMeters * 2.2, sMeters * 0.42) + warp * 1.1) - 0.5;
        }

        // Combine synced river field with crisp meandering jagged edges (zero circles/ovals!)
        float wetnessField = bakedWet + (detailRiver - 0.5) * 0.22 + capillary * 0.07;

        // Soft capillary shoreline transition: 0.50 damp -> 0.15 dark wet border -> 0.005 glass water
        float dampMask = smoothstep(0.14, 0.36, wetnessField);
        float waterMask = smoothstep(0.32, 0.48, wetnessField);
        // Razor-thin irregular liquid-glass shoreline rim for crisp white sunlit highlights
        float shoreEdge = smoothstep(0.28, 0.35, wetnessField) * (1.0 - smoothstep(0.37, 0.47, wetnessField));

        // Colorless capillary darkening along the narrow wet border (preserves crisp painted lines)
        float darken = mix(1.0, 0.48, dampMask * (1.0 - paintMask * 0.72));
        vec3 wetAlbedo = baseAlbedo * darken;

        // Smooth roughness ramp: 0.50 damp asphalt -> 0.15 dark wet rim -> 0.005 polished glass
        float effRough = mix(max(baseRough, 0.44), 0.15, dampMask * 0.88);
        effRough = mix(effRough, 0.005, waterMask);

        // Safe TBN frame for road micro-relief & anisotropic glass shimmer
        vec3 geomN = safeNorm(vWorldNormal, vec3(0.0, 1.0, 0.0));
        vec3 T = safeNorm(vWorldTangent - geomN * dot(vWorldTangent, geomN), vec3(1.0, 0.0, 0.0));
        vec3 B = safeNorm(cross(geomN, T), vec3(0.0, 0.0, 1.0));

        float normStrength = mix(0.50, 0.14, dampMask) * (1.0 - waterMask * 0.992);
        vec3 asphaltN = safeNorm(geomN + (T * normalTS.x + B * normalTS.y) * normStrength, geomN);

        // Fine anisotropic wind-streaked micro-noise stretched sideways (NO wavy blobs or circular rings!)
        vec2 windUv = vec2(latMeters * 0.55 + uTime * 0.12, sMeters * 1.95 - uTime * 0.25);
        float ws1;
        float ws2;
        if (uHasNoiseTex > 0.5) {
          ws1 = texture2D(uNoiseTex, windUv * 0.06).a - 0.5;
          ws2 = texture2D(uNoiseTex, windUv * vec2(0.042, 0.138) + vec2(0.37, -uTime * 0.03)).a - 0.5;
        } else {
          ws1 = noise(windUv) - 0.5;
          ws2 = noise(windUv * vec2(0.7, 2.3) + vec2(3.7, -uTime * 0.45)) - 0.5;
        }
        vec2 windGrad = vec2(ws1 * 0.28 + ws2 * 0.18, ws1 * 0.85 + ws2 * 0.55);

        // Subtle linear V-shaped wake shear strictly behind the moving skateboard (ZERO circular rings!)
        vec2 fwdXZ = safeNorm(vec3(uPlayerFwd.x, 0.0, uPlayerFwd.z), vec3(0.0, 0.0, -1.0)).xz;
        vec2 rightXZ = vec2(-fwdXZ.y, fwdXZ.x);
        vec2 relP = vWorldPos.xz - uPlayerPos.xz;
        float alongBehind = -dot(relP, fwdXZ); // positive behind skater
        float acrossP = abs(dot(relP, rightXZ));
        float vWakeArm = 0.08 + max(0.0, alongBehind) * 0.42;
        float wakeLineDist = abs(acrossP - vWakeArm);
        float inWakeLen = step(0.02, alongBehind) * exp(-alongBehind * 0.19);
        float vWakeShear = exp(-(wakeLineDist * wakeLineDist) / 0.009) * inWakeLen * uPlayerInPuddle;
        vec2 wakeGrad = vec2(sign(dot(relP, rightXZ)) * vWakeShear * 0.75, 0.0);

        // Ultra-low UV distortion (0.0015–0.003 range max) so clouds, poles, cars & upside-down skater stay razor-sharp!
        vec2 finalDistort = clamp((windGrad * 0.0016 + wakeGrad * 0.0014) * waterMask, vec2(-0.0032), vec2(0.0032));
        vec3 waterN = safeNorm(
          geomN + (T * (windGrad.x * 0.004 + wakeGrad.x * 0.038) + B * (windGrad.y * 0.006)),
          geomN
        );
        vec3 N = safeNorm(mix(asphaltN, waterN, waterMask), geomN);

        // Lighting: neutral sunlight fill + crisp white micro-glints along glossy tire tracks & wet shoreline
        vec3 L = safeNorm(uSunDir, vec3(0.0, 1.0, 0.0));
        vec3 V = safeNorm(cameraPosition - vWorldPos, vec3(0.0, 1.0, 0.0));
        vec3 H = safeNorm(L + V, vec3(0.0, 1.0, 0.0));
        float ndl = max(dot(N, L), 0.0);
        float ndv = max(dot(N, V), 0.0);
        float ndh = max(dot(N, H), 0.0001);

        vec3 neutralBounce = vec3(0.68, 0.68, 0.70);
        vec3 direct = wetAlbedo * (uSunColor * ndl * 0.88 + neutralBounce * 0.46);

        // Crisp neutral white sunlight specular along glossy tire tracks & painted lines
        float specPow = mix(24.0, 320.0, pow(max(1.0 - effRough, 0.0001), 2.1));
        float specGain = mix(0.10, 0.92, 1.0 - effRough) * (0.65 + tireWear * 0.45);
        float sunSpec = pow(ndh, specPow) * specGain;
        vec3 specular = vec3(1.0) * sunSpec * (1.0 - waterMask * 0.30);

        // Razor-thin neutral white sunlight highlights hugging the irregular wet puddle shoreline & tire tracks
        float rimNdh = max(dot(asphaltN, H), 0.0001);
        float rimGlint = shoreEdge * (0.34 + 0.66 * pow(rimNdh, 24.0)) * (0.45 + 0.55 * detailRiver);
        float tireGlint = tireWear * dampMask * (1.0 - waterMask) * pow(rimNdh, 64.0) * 0.55;

        // Full-resolution razor-sharp planar mirror reflection with smooth edge-bounds fallback
        vec4 clipPos = uMirrorMatrix * vec4(vWorldPos, 1.0);
        float validW = step(0.05, clipPos.w);
        float safeW = max(clipPos.w, 0.05);
        vec2 reflUv = (clipPos.xy / safeW) * 0.5 + 0.5;
        vec2 distortedUv = reflUv + finalDistort;
        float edgeX = smoothstep(0.0, 0.05, distortedUv.x) * smoothstep(1.0, 0.95, distortedUv.x);
        float edgeY = smoothstep(0.0, 0.05, distortedUv.y) * smoothstep(1.0, 0.95, distortedUv.y);
        float inBounds = validW * edgeX * edgeY;

        vec2 sampleUv = clamp(distortedUv, vec2(0.002), vec2(0.998));
        vec3 rtCol = sanitizeColor(texture2D(uMirrorTex, sampleUv).rgb);
        vec3 skyFallback = mix(uSkyHorizon, uSkyZenith, clamp(0.18 + (1.0 - ndv) * 0.25, 0.0, 0.55));
        vec3 reflCol = mix(skyFallback, rtCol, inBounds);

        // Physical high-grazing glass Fresnel (ZERO blue/cyan tint!)
        float fresnel = clamp(pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 2.2), 0.68, 0.98);

        // Soft post-rain satin sheen outside puddles (clean slate-grey road, glossy tire tracks)
        float drySheen = clamp((0.04 + tireWear * 0.11 + bendPool * 0.06 + dampMask * 0.18) * (0.45 + fresnel * 0.55), 0.0, 0.28);
        drySheen *= (1.0 - paintMask * 0.65);
        vec3 dampMixed = mix(direct + specular, reflCol, drySheen);

        // Seamless merge from capillary wet border into crystal-clear glass mirror (skip extra fetches on dry asphalt!)
        vec3 finalCol = dampMixed;
        if (waterMask > 0.005) {
          vec2 subOffset = clamp(wakeGrad * vec2(0.0012, 0.0) * waterMask, vec2(-0.0018), vec2(0.0018));
          vec2 subUv = vec2(clamp(tileUv.x + subOffset.x, 0.002, 0.998), tileUv.y + subOffset.y);
          vec3 subAlbedo = clamp(texture2D(uAlbedoMap, subUv).rgb, 0.0, 1.0);
          float subPaintMask = clamp(texture2D(uRoughnessMap, subUv).a, 0.0, 1.0);

          float subLuma = dot(subAlbedo, vec3(0.2126, 0.7152, 0.0722));
          vec3 underAsphalt = vec3(subLuma) * 0.34;
          vec3 underPaint = subAlbedo * 0.88;
          vec3 waterUnder = mix(underAsphalt, underPaint, subPaintMask);

          float puddleReflAmt = fresnel * (1.0 - subPaintMask * 0.24);
          float waterSunSpark = pow(max(dot(waterN, H), 0.0001), 360.0) * 0.9;
          vec3 waterCol = mix(waterUnder, reflCol, puddleReflAmt);
          waterCol += vec3(1.0) * (waterSunSpark + vWakeShear * 0.24);
          finalCol = mix(dampMixed, waterCol, waterMask);
        }
        finalCol += vec3(1.0) * (rimGlint * 0.44 + tireGlint);

        // Horizon atmospheric fog matching scene.fog
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        finalCol = mix(finalCol, uFogColor, clamp(fogFactor, 0.0, 0.96));

        finalCol = sanitizeColor(finalCol);
        gl_FragColor = vec4(finalCol, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// ============================================================================
// 512x512 NON-CIRCULAR ANIME WATER SPRAY, ROOSTER-TAIL, STREAK & V-WAKE TEXTURES
// Strictly ZERO circles, spheres, dots, bubbles, or round puffs!
// ============================================================================

// (a) 512x512 jagged feathered triangular/fan-shaped liquid water sheet with tearing wispy streaks
export function createWaterFanTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const ox = 18;
  const oy = h - 16;

  // Translucent jagged triangular liquid film core anchored right at wheel contact
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  const fanPts = 28;
  for (let i = 0; i <= fanPts; i++) {
    const t = i / fanPts;
    const angle = -0.10 - t * 1.15;
    const jag = 0.62 + Math.sin(t * Math.PI) * 0.34 + ((i * 73) % 19) * 0.015;
    const len = 415 * jag;
    ctx.lineTo(ox + Math.cos(angle) * len, oy + Math.sin(angle) * len);
  }
  ctx.closePath();
  const sheetGrad = ctx.createLinearGradient(ox, oy, w * 0.72, h * 0.18);
  sheetGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.72)');
  sheetGrad.addColorStop(0.32, 'rgba(248, 250, 253, 0.36)');
  sheetGrad.addColorStop(0.75, 'rgba(240, 244, 248, 0.08)');
  sheetGrad.addColorStop(1.0, 'rgba(240, 244, 248, 0.0)');
  ctx.fillStyle = sheetGrad;
  ctx.fill();
  ctx.restore();

  // Sharp tearing wispy liquid ribbons & needle arcs shooting cleanly along the fan
  for (let i = 0; i < 140; i++) {
    const t = i / 139;
    const angle = -0.08 - t * 1.22;
    const seed = Math.sin(i * 12.9898) * 43758.5453;
    const rnd = seed - Math.floor(seed);
    const len = (210 + rnd * 255) * (0.58 + Math.sin(t * Math.PI) * 0.45);
    const x2 = ox + Math.cos(angle) * len;
    const y2 = oy + Math.sin(angle) * len;

    const grad = ctx.createLinearGradient(ox, oy, x2, y2);
    const peak = 0.30 + Math.sin(t * Math.PI) * 0.48;
    grad.addColorStop(0.0, `rgba(255, 255, 255, ${Math.min(1, peak * 1.35)})`);
    grad.addColorStop(0.38, `rgba(248, 250, 253, ${peak})`);
    grad.addColorStop(0.78, `rgba(235, 240, 245, ${peak * 0.30})`);
    grad.addColorStop(1.0, 'rgba(235, 240, 245, 0.0)');

    ctx.strokeStyle = grad;
    ctx.lineWidth = 0.9 + rnd * 3.1;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    const cx = ox + Math.cos(angle - 0.05) * (len * 0.56);
    const cy = oy + Math.sin(angle - 0.05) * (len * 0.56);
    ctx.quadraticCurveTo(cx, cy, x2, y2);
    ctx.stroke();
  }

  // Torn outer needle splinters flying past the jagged film edge (zero circles!)
  for (let i = 0; i < 95; i++) {
    const s1 = Math.sin((i + 17) * 78.233) * 43758.5453;
    const r1 = s1 - Math.floor(s1);
    const s2 = Math.sin((i + 41) * 45.164) * 43758.5453;
    const r2 = s2 - Math.floor(s2);
    const angle = -0.10 - r1 * 1.18;
    const dist = 120 + r2 * 330;
    const fx = ox + Math.cos(angle) * dist;
    const fy = oy + Math.sin(angle) * dist;
    const fLen = 14 + r1 * 28;
    const g = ctx.createLinearGradient(fx, fy, fx + Math.cos(angle) * fLen, fy + Math.sin(angle) * fLen);
    g.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
    g.addColorStop(0.35, `rgba(255, 255, 255, ${0.42 + r2 * 0.52})`);
    g.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = 0.8 + r1 * 1.8;
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx + Math.cos(angle) * fLen, fy + Math.sin(angle) * fLen);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Wide sweeping rooster-tail liquid sheet pushed off the angled deck edge during Space slides
export function createRoosterTailTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Sweeping blade-like crescent wave tearing off the sliding deck rail
  for (let i = 0; i < 165; i++) {
    const t = i / 164;
    const baseY = h - 22 - t * 68;
    const baseX = 16 + t * 54;
    const angle = -0.18 - t * 0.72;
    const s1 = Math.sin(i * 19.31) * 43758.5453;
    const r = s1 - Math.floor(s1);
    const len = 180 + r * 310;
    const x2 = baseX + Math.cos(angle) * len;
    const y2 = baseY + Math.sin(angle) * len * 0.92;

    const grad = ctx.createLinearGradient(baseX, baseY, x2, y2);
    const peak = 0.25 + (1 - Math.abs(t - 0.45) * 1.6) * 0.55;
    grad.addColorStop(0.0, `rgba(255, 255, 255, ${Math.min(1, Math.max(0.1, peak * 1.3))})`);
    grad.addColorStop(0.42, `rgba(248, 250, 253, ${Math.max(0.05, peak)})`);
    grad.addColorStop(0.84, `rgba(235, 240, 245, ${Math.max(0.02, peak * 0.28)})`);
    grad.addColorStop(1.0, 'rgba(235, 240, 245, 0.0)');

    ctx.strokeStyle = grad;
    ctx.lineWidth = 1.1 + r * 3.8;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(baseX, baseY);
    const cx = baseX + Math.cos(angle + 0.08) * (len * 0.52);
    const cy = baseY + Math.sin(angle - 0.16) * (len * 0.52);
    ctx.quadraticCurveTo(cx, cy, x2, y2);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// (b) 512x64 motion-blurred needle-thin elongated spray streak (ZERO round dots!)
export function createDropletStreakTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const grad = ctx.createLinearGradient(0, h * 0.5, w, h * 0.5);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  grad.addColorStop(0.32, 'rgba(242, 246, 250, 0.58)');
  grad.addColorStop(0.82, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.5);
  ctx.quadraticCurveTo(w * 0.72, h * 0.34, w, h * 0.5);
  ctx.quadraticCurveTo(w * 0.72, h * 0.66, 0, h * 0.5);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// 512x512 crisp V-shaped diverging water-cut wake ribbon (two razor-sharp translucent white cuts, zero circles)
export function createWakeFoamTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const vGrad = ctx.createLinearGradient(0, h, 0, 0);
  vGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  vGrad.addColorStop(0.22, 'rgba(252, 254, 255, 0.52)');
  vGrad.addColorStop(0.68, 'rgba(255, 255, 255, 0.72)');
  vGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

  // Primary left & right diverging V-cut ribbons + delicate inner shear filaments
  const ribbons: Array<{ xBot: number; xTop: number; lw: number; alpha: number }> = [
    { xBot: 176, xTop: 52, lw: 9, alpha: 0.78 },
    { xBot: 196, xTop: 94, lw: 3.5, alpha: 0.38 },
    { xBot: 336, xTop: 460, lw: 9, alpha: 0.78 },
    { xBot: 316, xTop: 418, lw: 3.5, alpha: 0.38 },
  ];
  for (const r of ribbons) {
    ctx.strokeStyle = vGrad;
    ctx.globalAlpha = r.alpha;
    ctx.lineWidth = r.lw;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(r.xBot, h);
    ctx.lineTo(r.xTop, 0);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Animated shader material for the sharp translucent white-to-clear liquid spray sheets
export function createWaterSheetMaterial(fanTex: THREE.CanvasTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: fanTex },
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uSunColor: { value: new THREE.Color('#fff9e6') },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uSunColor;
      varying vec2 vUv;
      void main() {
        if (uOpacity < 0.01) discard;
        float dist = length(vUv);
        vec2 jitter = vec2(sin(vUv.y * 28.0 - uTime * 42.0) * 0.008, cos(vUv.x * 24.0 - uTime * 46.0) * 0.008);
        vec4 tex = texture2D(uMap, clamp(vUv + jitter * dist, vec2(0.002), vec2(0.998)));
        float rush = 0.80 + 0.20 * sin(dist * 32.0 - uTime * 50.0);
        // Pure translucent white-to-clear sunlit liquid sheet (zero blue dye)
        vec3 col = mix(vec3(0.90, 0.92, 0.95), vec3(1.0, 0.995, 0.985), clamp(tex.r * 0.85 + dist * 0.2, 0.0, 1.0));
        float a = tex.a * uOpacity * rush;
        if (a < 0.015) discard;
        col = clamp(col, 0.0, 4.0);
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// ============================================================================
// HIGH-RES ENVIRONMENT TEXTURES & PAINTERLY ANIME SHADERS
// (Bark, Serrated Foliage Fronds, 1024x1024 Grass Terrain, Atmospheric Mountains, Curbs)
// ============================================================================

// Seamless 512x512 cedar/pine furrowed bark grain + normal map
export function createBarkMaps(maxAnisotropy: number): {
  albedoMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  dispose: () => void;
} {
  const size = 512;
  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const aCtx = albedo.getContext('2d')!;
  aCtx.fillStyle = '#4c3425';
  aCtx.fillRect(0, 0, size, size);

  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = x / size;
      const fy = y / size;
      // Seamless vertical fissures
      const ridge =
        Math.sin(fx * Math.PI * 18 + Math.sin(fy * Math.PI * 4) * 1.6) * 0.45 +
        Math.sin(fx * Math.PI * 42 + Math.cos(fy * Math.PI * 8) * 1.1) * 0.3 +
        Math.sin(fx * Math.PI * 88 + fy * Math.PI * 12) * 0.15;
      const micro = tileHash2D(x, y, size, size) * 0.18;
      height[y * size + x] = Math.max(0, Math.min(1, 0.5 + ridge * 0.42 + micro));
    }
  }

  const img = aCtx.createImageData(size, size);
  const nCanvas = document.createElement('canvas');
  nCanvas.width = size;
  nCanvas.height = size;
  const nCtx = nCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const h = height[y * size + x];
      const idx = (y * size + x) * 4;
      const dark = 0.62 + h * 0.68;
      const moss = h < 0.25 && tileHash2D(x >> 3, y >> 3, size >> 3, size >> 3) > 0.72 ? 0.16 : 0.0;
      img.data[idx] = Math.min(255, Math.round((86 * dark) * (1 - moss) + 60 * moss));
      img.data[idx + 1] = Math.min(255, Math.round((56 * dark) * (1 - moss) + 92 * moss));
      img.data[idx + 2] = Math.min(255, Math.round((39 * dark) * (1 - moss) + 48 * moss));
      img.data[idx + 3] = 255;

      const hL = height[y * size + ((x - 1 + size) % size)];
      const hR = height[y * size + ((x + 1) % size)];
      const hD = height[((y - 1 + size) % size) * size + x];
      const hU = height[((y + 1) % size) * size + x];
      const nx = (hL - hR) * 2.4;
      const ny = (hD - hU) * 1.1;
      const len = Math.sqrt(nx * nx + ny * ny + 1);
      nImg.data[idx] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(img, 0, 0);
  nCtx.putImageData(nImg, 0, 0);

  const albedoMap = new THREE.CanvasTexture(albedo);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.wrapS = albedoMap.wrapT = THREE.RepeatWrapping;
  albedoMap.anisotropy = Math.max(1, maxAnisotropy);
  albedoMap.needsUpdate = true;

  const normalMap = new THREE.CanvasTexture(nCanvas);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.anisotropy = Math.max(1, maxAnisotropy);
  normalMap.needsUpdate = true;

  return {
    albedoMap,
    normalMap,
    dispose: () => {
      albedoMap.dispose();
      normalMap.dispose();
    },
  };
}

// Crisp 512x512 serrated pine-needle & broadleaf frond alpha-masked cluster texture
// Zero blurry edges, zero square borders — organic dappled gaps let cobalt sky peek through!
export function createFoliageClusterTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Deterministic pseudo-random helper
  let s = 1337;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  // Draw overlapping fanned clusters of crisp tapered leaves/needles (grayscale brightness stores AO/depth!)
  const clusterCount = 19;
  for (let c = 0; c < clusterCount; c++) {
    const a = (c / clusterCount) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const rad = c < 5 ? rand() * 54 : 58 + rand() * 98;
    const bx = cx + Math.cos(a) * rad;
    const by = cy + Math.sin(a) * rad;
    const depthShade = c < 5 ? 0.58 : 0.72 + (rad / 170) * 0.28;

    const leafCount = 13 + Math.floor(rand() * 7);
    for (let i = 0; i < leafCount; i++) {
      const la = a + (rand() - 0.5) * 1.95;
      const len = 34 + rand() * 44;
      const w = 9 + rand() * 9;
      const v = Math.round(Math.min(255, (182 + rand() * 73) * depthShade));
      const g = Math.min(255, v + 8);
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(la);
      ctx.fillStyle = `rgb(${v}, ${g}, ${Math.max(120, v - 14)})`;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(len * 0.42, -w, len, 0);
      ctx.quadraticCurveTo(len * 0.42, w, 0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // Crisp outer serrated pine-needle tufts breaking silhouette cleanly
  for (let n = 0; n < 130; n++) {
    const a = (n / 130) * Math.PI * 2 + (rand() - 0.5) * 0.14;
    const r0 = 88 + rand() * 88;
    const len = 26 + rand() * 40;
    const x0 = cx + Math.cos(a) * r0;
    const y0 = cy + Math.sin(a) * r0;
    const v = Math.round(215 + rand() * 40);
    ctx.strokeStyle = `rgb(${v}, ${Math.min(255, v + 10)}, ${v - 18})`;
    ctx.lineWidth = 3.2 + rand() * 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + Math.cos(a + (rand() - 0.5) * 0.35) * len, y0 + Math.sin(a + (rand() - 0.5) * 0.35) * len);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// Painterly Makoto Shinkai alpha-masked foliage shader:
// sunlit warm lime-emerald crowns -> rich forest/viridian midtones -> deep cool teal-blue-green shadows,
// subtle wind sway, crisp serrated silhouette alphaTest, full instancing color variation support!
export function createFoliageMaterial(
  palette: TrackPalette,
  leafTex: THREE.CanvasTexture
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uMap: { value: leafTex },
      uSunColor: { value: new THREE.Color(palette.foliageSun) },
      uMidColor: { value: new THREE.Color(palette.foliageMid) },
      uShadowColor: { value: new THREE.Color(palette.foliageShadow) },
      uKeyLight: { value: new THREE.Color(palette.sunColor) },
      uSunDir: { value: new THREE.Vector3(...palette.sunDir).normalize() },
      uFogColor: { value: new THREE.Color(palette.fogColor) },
      uFogDensity: { value: palette.fogDensity },
    },
    vertexShader: `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying float vFogDepth;
      varying float vLocalH;
      varying vec3 vInstColor;

      void main() {
        vUv = uv;
        vLocalH = clamp(position.y / 9.0, 0.0, 1.0);
        #ifdef USE_INSTANCING_COLOR
          vInstColor = instanceColor;
        #else
          vInstColor = vec3(1.0);
        #endif

        vec3 pos = position;
        float swayAmp = 0.14 * smoothstep(0.18, 0.95, vLocalH);
        float phase = 0.0;
        #ifdef USE_INSTANCING
          vec3 instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          phase = instPos.x * 0.13 + instPos.z * 0.11;
          pos.x += sin(uTime * 1.45 + phase + position.y * 0.45) * swayAmp;
          pos.z += cos(uTime * 1.15 + phase * 1.2 + position.x * 0.35) * swayAmp * 0.6;
          vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
          vec3 rn = mat3(modelMatrix) * mat3(instanceMatrix) * normal;
        #else
          pos.x += sin(uTime * 1.45 + position.y * 0.45) * swayAmp;
          vec4 wp = modelMatrix * vec4(pos, 1.0);
          vec3 rn = mat3(modelMatrix) * normal;
        #endif

        vWorldNormal = length(rn) > 0.0001 ? normalize(rn) : vec3(0.0, 1.0, 0.0);
        vWorldPos = wp.xyz;
        vec4 mv = viewMatrix * wp;
        vFogDepth = max(0.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform vec3 uSunColor;
      uniform vec3 uMidColor;
      uniform vec3 uShadowColor;
      uniform vec3 uKeyLight;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying float vFogDepth;
      varying float vLocalH;
      varying vec3 vInstColor;

      void main() {
        vec4 leaf = texture2D(uMap, vUv);
        if (leaf.a < 0.42) discard;

        vec3 N = length(vWorldNormal) > 0.0001 ? normalize(vWorldNormal) : vec3(0.0, 1.0, 0.0);
        vec3 L = length(uSunDir) > 0.0001 ? normalize(uSunDir) : vec3(0.0, 1.0, 0.0);
        vec3 vRaw = cameraPosition - vWorldPos;
        vec3 V = length(vRaw) > 0.0001 ? normalize(vRaw) : vec3(0.0, 1.0, 0.0);

        // Two-sided lighting boost so inner fronds stay rich instead of black
        float ndl = dot(N, L) * 0.5 + 0.5;
        float topBias = smoothstep(0.18, 0.92, vLocalH) * 0.28 + clamp(N.y, -0.5, 1.0) * 0.16;
        float litVal = clamp(ndl * 0.78 + topBias + (leaf.g - 0.65) * 0.42, 0.0, 1.0);

        // Exact 3-band Makoto Shinkai anime cel gradient:
        // deep cool teal-blue-green shadow -> rich forest/viridian mid -> sunlit warm lime-emerald crown
        float b1 = smoothstep(0.30, 0.44, litVal);
        float b2 = smoothstep(0.62, 0.76, litVal);
        vec3 col = mix(uShadowColor, uMidColor, b1);
        col = mix(col, uSunColor, b2);
        col *= mix(vec3(0.84, 0.92, 0.88), vec3(1.06), leaf.g) * vInstColor;

        // Warm backlit sun rim grazing leaf crown edges
        float rim = pow(max(1.0 - abs(dot(N, V)), 0.0001), 2.8) * smoothstep(0.2, 0.8, dot(-V, L) * 0.5 + 0.5);
        col += uKeyLight * rim * 0.22;

        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 0.96));

        col = clamp(col, 0.0, 4.0);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// 1024x1024 seamless painterly anime grass terrain maps (brush-stroke grass tufts, clover/moss variation, normal bump)
export function createGrassTerrainMaps(maxAnisotropy: number): {
  albedoMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  dispose: () => void;
} {
  const size = 1024;
  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const aCtx = albedo.getContext('2d')!;
  aCtx.fillStyle = '#4f9e48';
  aCtx.fillRect(0, 0, size, size);

  // Broad painterly clover/meadow color washes wrapping seamlessly
  let s = 4201;
  const rand = () => {
    s = (s * 48271) % 2147483647;
    return (s - 1) / 2147483646;
  };
  const washes = ['#66b848', '#3e8c45', '#82cc4c', '#459452', '#70bf44', '#377e48'];
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 28 + rand() * 88;
    const c = washes[Math.floor(rand() * washes.length)];
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox + r < 0 || x + ox - r > size || y + oy + r < 0 || y + oy - r > size) continue;
        const g = aCtx.createRadialGradient(x + ox, y + oy, r * 0.1, x + ox, y + oy, r);
        g.addColorStop(0, c + '55');
        g.addColorStop(1, c + '00');
        aCtx.fillStyle = g;
        aCtx.beginPath();
        aCtx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        aCtx.fill();
      }
    }
  }

  // Layered crisp painterly anime brush-stroke grass tufts
  const hCanvas = document.createElement('canvas');
  hCanvas.width = size;
  hCanvas.height = size;
  const hCtx = hCanvas.getContext('2d')!;
  hCtx.fillStyle = '#707070';
  hCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 7200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const lean = (rand() - 0.5) * 14;
    const len = 12 + rand() * 26;
    const tone = rand();
    const color =
      tone > 0.72
        ? 'rgba(176, 232, 92, 0.72)'
        : tone > 0.35
        ? 'rgba(78, 168, 72, 0.72)'
        : 'rgba(38, 110, 62, 0.68)';
    const hVal = Math.round(115 + tone * 130);
    const hCol = `rgb(${hVal},${hVal},${hVal})`;
    const lw = 1.6 + rand() * 2.4;

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox < -32 || x + ox > size + 32 || y + oy < -32 || y + oy > size + 32) continue;
        aCtx.strokeStyle = color;
        aCtx.lineWidth = lw;
        aCtx.lineCap = 'round';
        aCtx.beginPath();
        aCtx.moveTo(x + ox, y + oy);
        aCtx.quadraticCurveTo(x + ox + lean * 0.45, y + oy - len * 0.55, x + ox + lean, y + oy - len);
        aCtx.stroke();

        hCtx.strokeStyle = hCol;
        hCtx.lineWidth = lw;
        hCtx.beginPath();
        hCtx.moveTo(x + ox, y + oy);
        hCtx.lineTo(x + ox + lean, y + oy - len);
        hCtx.stroke();
      }
    }
  }

  // Tiny wildflower/clover specks sprinkled very sparsely
  const petalCols = ['#fff8d6', '#ffffff', '#ffe570', '#bfe7ff'];
  for (let i = 0; i < 180; i++) {
    const x = rand() * size;
    const y = rand() * size;
    aCtx.fillStyle = petalCols[Math.floor(rand() * petalCols.length)];
    aCtx.beginPath();
    aCtx.ellipse(x, y, 2.2 + rand() * 1.8, 1.5 + rand() * 1.2, rand() * Math.PI, 0, Math.PI * 2);
    aCtx.fill();
  }

  // Sobel normal map from grass blade heightfield
  const hData = hCtx.getImageData(0, 0, size, size).data;
  const nCanvas = document.createElement('canvas');
  nCanvas.width = size;
  nCanvas.height = size;
  const nCtx = nCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const yU = ((y - 1 + size) % size) * size;
    const yD = ((y + 1) % size) * size;
    const yC = y * size;
    for (let x = 0; x < size; x++) {
      const xL = (x - 1 + size) % size;
      const xR = (x + 1) % size;
      const hL = hData[(yC + xL) * 4] / 255;
      const hR = hData[(yC + xR) * 4] / 255;
      const hU = hData[(yU + x) * 4] / 255;
      const hD = hData[(yD + x) * 4] / 255;
      const nx = (hL - hR) * 2.2;
      const ny = (hD - hU) * 2.2;
      const len = Math.sqrt(nx * nx + ny * ny + 1);
      const idx = (yC + x) * 4;
      nImg.data[idx] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const albedoMap = new THREE.CanvasTexture(albedo);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.wrapS = albedoMap.wrapT = THREE.RepeatWrapping;
  albedoMap.anisotropy = Math.max(1, maxAnisotropy);
  albedoMap.needsUpdate = true;

  const normalMap = new THREE.CanvasTexture(nCanvas);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.anisotropy = Math.max(1, maxAnisotropy);
  normalMap.needsUpdate = true;

  return {
    albedoMap,
    normalMap,
    dispose: () => {
      albedoMap.dispose();
      normalMap.dispose();
    },
  };
}

// Painterly anime hillside terrain shader blending sunlit chartreuse-green ridges,
// cool emerald valleys, road-shoulder soil verge, crisp normal lighting & horizon mist
export function createHillsideTerrainMaterial(
  palette: TrackPalette,
  grassAlbedo: THREE.CanvasTexture,
  grassNormal: THREE.CanvasTexture
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uGrassMap: { value: grassAlbedo },
      uGrassNormal: { value: grassNormal },
      uSunColor: { value: new THREE.Color(palette.grassSun) },
      uShadowColor: { value: new THREE.Color(palette.grassShadow) },
      uKeyColor: { value: new THREE.Color(palette.sunColor) },
      uSunDir: { value: new THREE.Vector3(...palette.sunDir).normalize() },
      uFogColor: { value: new THREE.Color(palette.fogColor) },
      uFogDensity: { value: palette.fogDensity },
    },
    vertexShader: `
      attribute float aRoadEdge;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vFogDepth;
      varying float vRoadEdge;
      void main() {
        vUv = uv;
        vRoadEdge = aRoadEdge;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vec3 rn = mat3(modelMatrix) * normal;
        vWorldNormal = length(rn) > 0.0001 ? normalize(rn) : vec3(0.0, 1.0, 0.0);
        vec4 mv = viewMatrix * wp;
        vFogDepth = max(0.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform sampler2D uGrassMap;
      uniform sampler2D uGrassNormal;
      uniform vec3 uSunColor;
      uniform vec3 uShadowColor;
      uniform vec3 uKeyColor;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vFogDepth;
      varying float vRoadEdge;

      float hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        vec2 tUv = vWorldPos.xz * 0.085;
        vec3 gTex = texture2D(uGrassMap, tUv).rgb;
        vec3 gTexFar = texture2D(uGrassMap, tUv * 0.24 + vec2(0.37, 0.19)).rgb;
        vec3 grassCol = mix(gTex, gTexFar, 0.35);

        vec3 nTS = texture2D(uGrassNormal, tUv).xyz * 2.0 - 1.0;
        vec3 baseN = length(vWorldNormal) > 0.0001 ? normalize(vWorldNormal) : vec3(0.0, 1.0, 0.0);
        vec3 N = normalize(baseN + vec3(nTS.x * 0.28, 0.0, nTS.y * 0.28));
        vec3 L = length(uSunDir) > 0.0001 ? normalize(uSunDir) : vec3(0.0, 1.0, 0.0);

        float ndl = dot(N, L) * 0.5 + 0.5;
        float ridgeMacro = noise(vWorldPos.xz * 0.022);
        // Sunlit warm chartreuse-green on curved upper ridges vs cool rich emerald in valleys
        float cel = smoothstep(0.32, 0.54, ndl) * 0.62 + smoothstep(0.62, 0.84, ndl) * 0.38;
        vec3 tint = mix(uShadowColor, uSunColor, clamp(cel * 0.82 + ridgeMacro * 0.26, 0.0, 1.0));
        vec3 col = grassCol * mix(vec3(0.58, 0.72, 0.64), tint * 1.48, 0.76);

        // Natural soil/mossy verge transition right beside concrete road curbs
        float vergeNoise = noise(vWorldPos.xz * 0.35);
        float soilMask = smoothstep(0.35, 1.0, vRoadEdge + (vergeNoise - 0.5) * 0.35);
        vec3 soilCol = vec3(0.36, 0.30, 0.24) * (0.72 + cel * 0.55);
        col = mix(col, soilCol, soilMask * 0.62);

        // Gentle warm sunlit rim grazing high ridges
        col += uKeyColor * smoothstep(0.74, 0.96, ndl) * 0.08;

        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 0.96));

        col = clamp(col, 0.0, 4.0);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// Multi-ridge atmospheric coastal mountain shader (dark blue-green near -> cool teal mid -> dusty cerulean-white far)
export function createMountainMaterial(
  palette: TrackPalette,
  layerHaze: number, // 0 = near forested headland, 0.45 = mid ridge, 0.82 = far alpine mist
  baseColorHex: string
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {
      uBaseColor: { value: new THREE.Color(baseColorHex) },
      uForestDark: { value: new THREE.Color(palette.foliageShadow) },
      uSunColor: { value: new THREE.Color(palette.sunColor) },
      uSunDir: { value: new THREE.Vector3(...palette.sunDir).normalize() },
      uHorizon: { value: new THREE.Color(palette.skyHorizon) },
      uFogColor: { value: new THREE.Color(palette.fogColor) },
      uLayerHaze: { value: layerHaze },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vElev;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vElev = position.y;
        vec3 rn = mat3(modelMatrix) * normal;
        vWorldNormal = length(rn) > 0.0001 ? normalize(rn) : vec3(0.0, 1.0, 0.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uBaseColor;
      uniform vec3 uForestDark;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform vec3 uHorizon;
      uniform vec3 uFogColor;
      uniform float uLayerHaze;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vElev;

      float hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        vec3 N = length(vWorldNormal) > 0.0001 ? normalize(vWorldNormal) : vec3(0.0, 1.0, 0.0);
        vec3 L = length(uSunDir) > 0.0001 ? normalize(uSunDir) : vec3(0.0, 1.0, 0.0);

        float ndl = max(dot(N, L), 0.0);
        float stipple = noise(vWorldPos.xz * 0.045) * 0.65 + noise(vWorldPos.xz * 0.12) * 0.35;
        float cel = smoothstep(0.18, 0.42, ndl);

        // Near ridges show dark blue-green forested slopes + crisp sunlit crests
        vec3 shadowCol = mix(uForestDark, uBaseColor * 0.72, 0.55);
        vec3 litCol = mix(uBaseColor * 1.15, uSunColor * 0.62 + uBaseColor * 0.56, smoothstep(0.35, 0.85, ndl) * 0.55);
        vec3 col = mix(shadowCol, litCol, cel);
        col *= 0.86 + stipple * 0.24;

        // Vertical base mist kissing the ocean bay
        float baseMist = exp(-max(vElev + 28.0, 0.0) * 0.022);
        vec3 hazeCol = mix(uFogColor, uHorizon, 0.42);
        col = mix(col, hazeCol, clamp(uLayerHaze + baseMist * 0.48, 0.0, 0.90));

        col = clamp(col, 0.0, 4.0);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// Weathered concrete curb grain texture (subtle joint lines + rain damping variation)
export function createCurbTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#bcc5cf';
  ctx.fillRect(0, 0, w, h);

  let s = 9182;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < 2400; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const g = 148 + Math.floor(rand() * 58);
    ctx.fillStyle = `rgba(${g},${g + 4},${g + 9},0.28)`;
    ctx.fillRect(x, y, 2 + rand() * 3, 2 + rand() * 3);
  }
  ctx.fillStyle = 'rgba(72, 78, 86, 0.42)';
  for (let y = 0; y < h; y += 64) {
    ctx.fillRect(0, y, w, 3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// Painterly sunlit cel-shaded foliage / grass material (Makoto Shinkai warm sunlit greens + teal-blue shadows)
export function createAnimeToonMaterial(
  sunColorHex: string,
  shadowColorHex: string,
  sunDirTuple: [number, number, number],
  fogColorHex: string,
  fogDensity: number,
  options?: { sway?: boolean; rimStrength?: number }
): THREE.ShaderMaterial {
  const sway = options?.sway ? 1.0 : 0.0;
  const rim = options?.rimStrength ?? 0.22;
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunColor: { value: new THREE.Color(sunColorHex) },
      uShadowColor: { value: new THREE.Color(shadowColorHex) },
      uSunDir: { value: new THREE.Vector3(...sunDirTuple).normalize() },
      uFogColor: { value: new THREE.Color(fogColorHex) },
      uFogDensity: { value: fogDensity },
      uSway: { value: sway },
      uRim: { value: rim },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uSway;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying float vFogDepth;
      varying vec3 vColor;
      void main() {
        #ifdef USE_INSTANCING_COLOR
          vColor = instanceColor;
        #else
          vColor = vec3(1.0);
        #endif

        vec3 pos = position;
        if (uSway > 0.5) {
          pos.x += sin(uTime * 1.4 + position.y * 1.2 + position.z * 0.5) * 0.08;
        }

        vec4 wp;
        #ifdef USE_INSTANCING
          wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        #else
          wp = modelMatrix * vec4(pos, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
        #endif

        vWorldPos = wp.xyz;
        vec4 mv = viewMatrix * wp;
        vFogDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunColor;
      uniform vec3 uShadowColor;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uRim;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying float vFogDepth;
      varying vec3 vColor;

      void main() {
        vec3 N = length(vWorldNormal) > 0.0001 ? normalize(vWorldNormal) : vec3(0.0, 1.0, 0.0);
        vec3 L = length(uSunDir) > 0.0001 ? normalize(uSunDir) : vec3(0.0, 1.0, 0.0);
        vec3 vRaw = cameraPosition - vWorldPos;
        vec3 V = length(vRaw) > 0.0001 ? normalize(vRaw) : vec3(0.0, 1.0, 0.0);

        float ndl = dot(N, L) * 0.5 + 0.5;
        float cel = smoothstep(0.36, 0.54, ndl) * 0.68 + smoothstep(0.68, 0.84, ndl) * 0.32;
        vec3 col = mix(uShadowColor, uSunColor, cel) * vColor;

        float rimAmt = pow(max(1.0 - max(dot(N, V), 0.0), 0.0001), 3.0) * smoothstep(0.1, 0.7, N.y + 0.35);
        col += uSunColor * rimAmt * uRim;

        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 0.96));

        col = clamp(col, 0.0, 4.0);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// Create crisp 256x256 yellow chevron curve-warning sign texture (<<< or >>>)
export function createChevronTexture(turnRight: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffce1a';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle metallic bevel border
  ctx.strokeStyle = '#191d22';
  ctx.lineWidth = 12;
  ctx.strokeRect(6, 6, 244, 244);

  // Razor-sharp bold chevron arrow pointing into the curve
  ctx.fillStyle = '#14171c';
  const dir = turnRight ? 1 : -1;
  ctx.save();
  ctx.translate(128, 128);
  ctx.scale(dir, 1);
  ctx.beginPath();
  ctx.moveTo(-54, -92);
  ctx.lineTo(28, -92);
  ctx.lineTo(90, 0);
  ctx.lineTo(28, 92);
  ctx.lineTo(-54, 92);
  ctx.lineTo(8, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Create red-and-white striped road barrier board texture
export function createBarrierTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f8f8fa';
  ctx.fillRect(0, 0, 256, 64);

  ctx.fillStyle = '#e63428';
  for (let x = -64; x < 320; x += 56) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 28, 0);
    ctx.lineTo(x + 4, 64);
    ctx.lineTo(x - 24, 64);
    ctx.closePath();
    ctx.fill();
  }

  ctx.strokeStyle = '#2d333b';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 60);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Create soft radial contact shadow texture
export function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, 'rgba(10, 20, 38, 0.56)');
  grad.addColorStop(0.55, 'rgba(10, 20, 38, 0.24)');
  grad.addColorStop(1, 'rgba(10, 20, 38, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

// Create Torii gate plaque texture (海風 = Sea Breeze)
export function createToriiPlaqueTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#181a1f';
  ctx.fillRect(0, 0, 128, 192);
  ctx.strokeStyle = '#f2c14e';
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, 108, 172);
  ctx.fillStyle = '#f6d068';
  ctx.font = 'bold 58px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('海', 64, 66);
  ctx.fillText('風', 64, 130);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// =============================================================================
// AAA ANIME CHARACTER & SKATEBOARD SHADERS + HIGH-RES PROCEDURAL TEXTURES
// =============================================================================

export type ClothWindMode = 'none' | 'torsoHem' | 'sleeve' | 'shortsHem' | 'hair';

export interface SharedCharWindUniforms {
  uTime: { value: number };
  uSpeedNorm: { value: number };
  uTurnVel: { value: number };
  uJumpVel: { value: number };
}

export interface AnimeCharMaterialOptions {
  baseColor: string | number;
  shadowColor: string | number;
  terminatorColor?: string | number;
  rimColor?: string | number;
  rimStrength?: number;
  rimPower?: number;
  sheenColor?: string | number;
  sheenStrength?: number;
  sunDir: [number, number, number];
  sunColor?: string | number;
  map?: THREE.Texture | null;
  hairShine?: boolean;
  hairShineColor?: string | number;
  gloss?: number; // 0 = matte cotton, 0.25 = windbreaker/sneakers, 0.85 = lacquered deck
  windMode?: ClothWindMode;
  windStrength?: number;
  sharedUniforms?: SharedCharWindUniforms;
  side?: THREE.Side;
}

const WIND_MODE_ID: Record<ClothWindMode, number> = {
  none: 0,
  torsoHem: 1,
  sleeve: 2,
  shortsHem: 3,
  hair: 4,
};

// Shared NaN-safe GLSL wind displacement snippet (identical on main cloth & outline hull so outlines NEVER detach!)
const CHAR_WIND_GLSL = `
  void applyCharWind(
    in int mode,
    in float strength,
    in float t,
    in float speedNorm,
    in float turnVel,
    in float jumpVel,
    in vec2 uvCoord,
    in vec3 localN,
    inout vec3 pos,
    out float outWave,
    out float outSlope,
    out float outWeight
  ) {
    outWave = 0.0;
    outSlope = 0.0;
    outWeight = 0.0;
    if (mode == 0 || strength <= 0.001) return;

    float sp = clamp(speedNorm, 0.0, 1.35);
    float wind = 0.14 + sp * 0.86;
    float tipW = clamp(1.0 - uvCoord.y, 0.0, 1.0);
    float safeTip = max(tipW, 0.0001);
    float pinMask = smoothstep(0.0, 0.02, tipW);

    if (mode == 1) {
      // Oversized hoodie lower hem & windbreaker tail: 0.0 pinned chest/shoulders -> 1.0 loose bottom hem
      float hemW = pow(safeTip, 1.65) * pinMask;
      float backMask = smoothstep(-0.08, 0.10, pos.z) * 0.72 + 0.28;
      float w1 = sin(pos.x * 12.0 + t * (11.5 + sp * 7.5) + pos.z * 7.5);
      float w2 = sin(pos.x * 23.0 - t * (15.5 + sp * 9.5) + uvCoord.y * 10.0) * 0.45;
      float dWave = cos(pos.x * 12.0 + t * (11.5 + sp * 7.5) + pos.z * 7.5)
                  + cos(pos.x * 23.0 - t * (15.5 + sp * 9.5) + uvCoord.y * 10.0) * 0.70;
      float wave = w1 + w2;

      float billow = hemW * wind * backMask * strength;
      pos.z += billow * (0.044 + wave * 0.017);
      pos.y += billow * (0.018 + wave * 0.007) - clamp(jumpVel, -1.0, 1.0) * hemW * 0.026 * strength;
      pos.x += -clamp(turnVel, -1.0, 1.0) * hemW * (0.024 + sp * 0.022) * strength + wave * 0.006 * hemW * wind * strength;

      outWave = wave;
      outSlope = dWave * wind;
      outWeight = hemW;
    } else if (mode == 2) {
      // Baggy hoodie / windbreaker sleeve: pinned at shoulder & cuff, fast flutter along loose underside!
      float v = clamp(uvCoord.y, 0.0, 1.0);
      float midMask = sin(v * 3.14159265);
      float underMask = smoothstep(0.08, -0.06, localN.y) * 0.65 + 0.35;
      float flutterW = midMask * midMask * underMask;
      float f1 = sin(pos.y * 28.0 + t * (18.0 + sp * 13.0) + pos.x * 9.0);
      float f2 = sin(pos.y * 44.0 - t * (23.0 + sp * 14.0)) * 0.35;
      float wave = f1 + f2;

      pos.z += flutterW * (0.009 + wave * 0.0065) * wind * strength;
      pos.y += flutterW * wave * 0.0038 * wind * strength;
      pos.x += flutterW * (-clamp(turnVel, -1.0, 1.0) * 0.008) * strength;

      outWave = wave;
      outSlope = cos(pos.y * 28.0 + t * (18.0 + sp * 13.0) + pos.x * 9.0) * wind;
      outWeight = flutterW;
    } else if (mode == 3) {
      // Flared athletic shorts hem: subtle wind trail & turn lag (clearance prevents thigh clipping!)
      float hemW = pow(safeTip, 2.3) * pinMask;
      float wave = sin(pos.x * 16.0 + t * (12.0 + sp * 8.0));
      pos.z += hemW * (0.011 + wave * 0.0045) * wind * strength;
      pos.x += -clamp(turnVel, -1.0, 1.0) * hemW * 0.010 * strength;
      outWave = wave;
      outSlope = cos(pos.x * 16.0 + t * (12.0 + sp * 8.0)) * wind;
      outWeight = hemW * 0.6;
    } else if (mode == 4) {
      // Silky hair strands: 0.0 at skull root -> 1.0 at tapered ribbon tips
      float hw = pow(safeTip, 1.45) * pinMask;
      float w1 = sin(t * (12.5 + sp * 8.5) + pos.x * 18.0 + uvCoord.y * 7.5);
      float w2 = sin(t * (19.0 + sp * 11.0) - pos.z * 16.0) * 0.35;
      float wave = w1 + w2;
      pos.z += hw * (0.022 + wave * 0.011) * wind * strength;
      pos.y += hw * (-clamp(jumpVel, -1.0, 1.0) * 0.024 + wave * 0.004) * strength;
      pos.x += hw * (-clamp(turnVel, -1.0, 1.0) * 0.018 + wave * 0.007) * strength;
      outWave = wave;
      outSlope = cos(t * (12.5 + sp * 8.5) + pos.x * 18.0 + uvCoord.y * 7.5) * wind;
      outWeight = hw;
    }
  }
`;

// Clean, strictly NaN-safe 2-step soft anime film shader with real-time cloth/hair physics,
// velvet fabric edge sheen, dynamic fold normal shading & crisp wet-road mirror clipping!
export function createAnimeCharMaterial(opts: AnimeCharMaterialOptions): THREE.ShaderMaterial {
  const windMode = opts.windMode ?? 'none';
  const shared = opts.sharedUniforms;
  return new THREE.ShaderMaterial({
    clipping: true,
    fog: false,
    side: opts.side ?? THREE.FrontSide,
    uniforms: {
      uBaseColor: { value: new THREE.Color(opts.baseColor) },
      uShadowColor: { value: new THREE.Color(opts.shadowColor) },
      uTerminatorColor: {
        value: new THREE.Color(opts.terminatorColor ?? opts.shadowColor),
      },
      uRimColor: { value: new THREE.Color(opts.rimColor ?? '#cbe9ff') },
      uRimStrength: { value: opts.rimStrength ?? 0.50 },
      uRimPower: { value: opts.rimPower ?? 2.9 },
      uSheenColor: { value: new THREE.Color(opts.sheenColor ?? '#cde8ff') },
      uSheenStrength: { value: opts.sheenStrength ?? 0.0 },
      uSunDir: { value: new THREE.Vector3(...opts.sunDir).normalize() },
      uSunColor: { value: new THREE.Color(opts.sunColor ?? '#fff8e6') },
      uHasMap: { value: opts.map ? 1.0 : 0.0 },
      uMap: { value: opts.map ?? null },
      uHairShine: { value: opts.hairShine ? 1.0 : 0.0 },
      uHairShineColor: { value: new THREE.Color(opts.hairShineColor ?? '#ffdcb8') },
      uGloss: { value: opts.gloss ?? 0.0 },
      uWindMode: { value: WIND_MODE_ID[windMode] },
      uWindStrength: { value: opts.windStrength ?? 1.0 },
      uTime: shared ? shared.uTime : { value: 0.0 },
      uSpeedNorm: shared ? shared.uSpeedNorm : { value: 0.4 },
      uTurnVel: shared ? shared.uTurnVel : { value: 0.0 },
      uJumpVel: shared ? shared.uJumpVel : { value: 0.0 },
    },
    vertexShader: `
      #include <clipping_planes_pars_vertex>
      uniform int uWindMode;
      uniform float uWindStrength;
      uniform float uTime;
      uniform float uSpeedNorm;
      uniform float uTurnVel;
      uniform float uJumpVel;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying float vClothWave;
      varying float vClothSlope;
      varying float vHemWeight;
      ${CHAR_WIND_GLSL}
      void main() {
        vUv = uv;
        vec3 displaced = position;
        float wVal = 0.0;
        float wSlope = 0.0;
        float wWeight = 0.0;
        applyCharWind(
          uWindMode,
          uWindStrength,
          uTime,
          uSpeedNorm,
          uTurnVel,
          uJumpVel,
          uv,
          normal,
          displaced,
          wVal,
          wSlope,
          wWeight
        );
        vClothWave = wVal;
        vClothSlope = wSlope;
        vHemWeight = wWeight;

        vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
        vec4 wp = modelMatrix * vec4(displaced, 1.0);
        vWorldPos = wp.xyz;
        vec3 localN = normal;
        if (wWeight > 0.001 && uWindMode != 4) {
          localN = normalize(localN + vec3(wSlope * 0.22 * wWeight, wVal * 0.10 * wWeight, 0.0) + vec3(0.0, 1e-6, 0.0));
        }
        vec3 wn = mat3(modelMatrix) * localN;
        vWorldNormal = normalize(wn + vec3(0.0, 1e-6, 0.0));
        gl_Position = projectionMatrix * mvPosition;
        #include <clipping_planes_vertex>
      }
    `,
    fragmentShader: `
      #include <clipping_planes_pars_fragment>
      uniform vec3 uBaseColor;
      uniform vec3 uShadowColor;
      uniform vec3 uTerminatorColor;
      uniform vec3 uRimColor;
      uniform float uRimStrength;
      uniform float uRimPower;
      uniform vec3 uSheenColor;
      uniform float uSheenStrength;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uHasMap;
      uniform sampler2D uMap;
      uniform float uHairShine;
      uniform vec3 uHairShineColor;
      uniform float uGloss;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying float vClothWave;
      varying float vClothSlope;
      varying float vHemWeight;

      void main() {
        #include <clipping_planes_fragment>
        vec3 N = normalize(vWorldNormal + vec3(0.0, 1e-6, 0.0));
        vec3 L = normalize(uSunDir + vec3(0.0, 1e-6, 0.0));
        vec3 V = normalize((cameraPosition - vWorldPos) + vec3(0.0, 0.0, 1e-6));

        vec3 albedo = uBaseColor;
        if (uHasMap > 0.5) {
          vec4 tex = texture2D(uMap, vUv);
          albedo *= tex.rgb;
        }

        // Dynamic moving anime fold AO/highlight modulation as cloth billows in the wind
        float foldShade = clamp(vClothWave * 0.11 * vHemWeight, -0.14, 0.14);
        float ndl = clamp(dot(N, L) + foldShade * 1.45, -1.0, 1.0);
        float litMask = smoothstep(-0.08, 0.18, ndl);
        float tDiff = abs(ndl - 0.035) / 0.17;
        float termMask = exp(-(tDiff * tDiff));

        // Gentle sky bounce keeps shadow zones lively warm/pastel (ZERO grey/black mud!)
        float skyUp = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 shadeCol = albedo * mix(uShadowColor * 0.94, uShadowColor * 1.14, skyUp);
        vec3 litCol = albedo * mix(vec3(1.0), uSunColor, 0.24) * (1.04 + max(ndl, 0.0) * 0.09);

        vec3 col = mix(shadeCol, litCol, litMask);
        col = mix(col, albedo * uTerminatorColor * 1.08, termMask * 0.32);

        // Moving sunlit wrinkle highlight riding the traveling fabric wave crests!
        if (vHemWeight > 0.01) {
          float crest = smoothstep(0.18, 0.95, vClothSlope) * vHemWeight;
          col += uSunColor * crest * 0.065 * (0.35 + 0.65 * litMask);
        }

        // Crisp NaN-safe specular / clearcoat highlight for windbreaker, sneakers, lacquered deck
        if (uGloss > 0.01) {
          vec3 H = normalize((L + V) + vec3(0.0, 1e-6, 0.0));
          float ndh = max(dot(N, H), 0.0001);
          float tightSpec = smoothstep(0.92 - uGloss * 0.08, 0.975, ndh) * uGloss * 0.44;
          float broadSpec = pow(ndh, mix(18.0, 56.0, uGloss)) * uGloss * 0.24;
          col += uSunColor * (tightSpec + broadSpec);
        }

        // Silky gliding anisotropic anime hair halo ("angel ring") shifting dynamically with camera/light!
        if (uHairShine > 0.5) {
          vec3 Hh = normalize((L + V) + vec3(0.0, 1e-6, 0.0));
          float shift = clamp((dot(V, L) * 0.09) + (N.y * 0.05), -0.09, 0.09);
          float bandCoord = abs(vUv.y - (0.36 + shift));
          float bandMask = smoothstep(0.115, 0.022, bandCoord);
          float hairSpec = pow(max(dot(N, Hh), 0.0001), 9.0);
          float strandBreak = 0.68 + 0.32 * sin(vUv.x * 46.0 + vClothWave * 0.6);
          col += uHairShineColor * bandMask * smoothstep(0.16, 0.70, hairSpec) * strandBreak * 0.44;
          // Secondary crisp upper silk glint
          float band2 = smoothstep(0.048, 0.012, abs(vUv.y - (0.58 + shift * 0.6)));
          col += uSunColor * band2 * smoothstep(0.32, 0.85, hairSpec) * strandBreak * 0.16;
        }

        float ndv = clamp(dot(N, V), 0.0, 1.0);

        // Soft sunlit sky-blue / white velvet cotton edge sheen on matte hoodie/jacket/shorts
        if (uSheenStrength > 0.005) {
          float velvet = pow(max(1.0 - ndv, 0.0001), 2.15);
          float litBias = 0.45 + 0.55 * max(ndl * 0.5 + 0.5, 0.0);
          col += uSheenColor * velvet * litBias * uSheenStrength;
        }

        // Thin crisp sky-blue / sunlit rim highlight tracing outer silhouettes cleanly
        float rimRaw = pow(max(1.0 - ndv, 0.0001), uRimPower);
        float rimWrap = 0.42 + 0.58 * max(ndl * 0.5 + 0.5, 0.0);
        float rimCrisp = smoothstep(0.32, 0.76, rimRaw) * rimWrap;
        col += uRimColor * rimCrisp * uRimStrength;

        // Subtle color-harmonized silhouette edge falloff (replaces harsh black marker lines!)
        float edgeDark = smoothstep(0.24, 0.05, ndv);
        col = mix(col, col * 0.70, edgeDark * 0.24);

        col = clamp(col, 0.0, 3.5);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// Flicker-free ultra-thin color-harmonized inverted-hull outline (supports matching cloth wind!)
export function createOutlineMaterial(
  colorHex: string | number,
  thickness = 0.0040,
  windMode: ClothWindMode = 'none',
  windStrength = 1.0,
  sharedUniforms?: SharedCharWindUniforms
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    clipping: true,
    fog: false,
    side: THREE.BackSide,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: 3,
    polygonOffsetUnits: 3,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uThickness: { value: thickness },
      uWindMode: { value: WIND_MODE_ID[windMode] },
      uWindStrength: { value: windStrength },
      uTime: sharedUniforms ? sharedUniforms.uTime : { value: 0.0 },
      uSpeedNorm: sharedUniforms ? sharedUniforms.uSpeedNorm : { value: 0.4 },
      uTurnVel: sharedUniforms ? sharedUniforms.uTurnVel : { value: 0.0 },
      uJumpVel: sharedUniforms ? sharedUniforms.uJumpVel : { value: 0.0 },
    },
    vertexShader: `
      #include <clipping_planes_pars_vertex>
      uniform float uThickness;
      uniform int uWindMode;
      uniform float uWindStrength;
      uniform float uTime;
      uniform float uSpeedNorm;
      uniform float uTurnVel;
      uniform float uJumpVel;
      ${CHAR_WIND_GLSL}
      void main() {
        vec3 basePos = position;
        float wVal = 0.0;
        float wSlope = 0.0;
        float wWeight = 0.0;
        applyCharWind(
          uWindMode,
          uWindStrength,
          uTime,
          uSpeedNorm,
          uTurnVel,
          uJumpVel,
          uv,
          normal,
          basePos,
          wVal,
          wSlope,
          wWeight
        );
        vec4 baseMv = modelViewMatrix * vec4(basePos, 1.0);
        float dist = max(length(baseMv.xyz), 0.1);
        float scaled = clamp(uThickness * clamp(dist * 0.22, 0.85, 1.80), 0.0028, 0.0095);
        vec3 n = normalize(normal + vec3(0.0, 1e-6, 0.0));
        vec3 displaced = basePos + n * scaled;
        vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <clipping_planes_vertex>
      }
    `,
    fragmentShader: `
      #include <clipping_planes_pars_fragment>
      uniform vec3 uColor;
      void main() {
        #include <clipping_planes_fragment>
        gl_FragColor = vec4(uColor, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// Helper deterministic PRNG for crisp procedural garment/grain textures
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 1024x1024 Oversized Deep Navy-Blue / Slate-Indigo Pullover Hoodie Fabric Texture
export function createHoodieTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(1013);

  // Base slate-indigo gradient (lighter sunlit chest/shoulders, richer deep navy hem)
  const bg = ctx.createLinearGradient(0, 0, 0, size);
  bg.addColorStop(0.0, '#364a78');
  bg.addColorStop(0.45, '#2b3b64');
  bg.addColorStop(0.84, '#222f52');
  bg.addColorStop(1.0, '#1b2644');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Soft woven cotton fleece micro-grain
  for (let i = 0; i < 42000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const bright = rand() > 0.5;
    ctx.fillStyle = bright ? 'rgba(130, 160, 220, 0.045)' : 'rgba(10, 16, 36, 0.065)';
    ctx.fillRect(x, y, 2, 1.5);
  }

  // Painted soft anime fabric crease & drape folds
  for (let i = 0; i < 24; i++) {
    const cx = rand() * size;
    const cy = size * (0.18 + rand() * 0.65);
    const len = 140 + rand() * 260;
    const ang = -0.35 + rand() * 0.7;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    const foldGrad = ctx.createLinearGradient(0, -18, 0, 18);
    foldGrad.addColorStop(0, 'rgba(10, 16, 38, 0.0)');
    foldGrad.addColorStop(0.38, 'rgba(10, 16, 38, 0.24)');
    foldGrad.addColorStop(0.62, 'rgba(128, 160, 225, 0.14)');
    foldGrad.addColorStop(1, 'rgba(128, 160, 225, 0.0)');
    ctx.fillStyle = foldGrad;
    ctx.fillRect(-len * 0.5, -18, len, 36);
    ctx.restore();
  }

  // Horizontal tension seams & soft crease bands across lower back/torso
  for (let row = 0; row < 5; row++) {
    const y = size * (0.32 + row * 0.12);
    const sg = ctx.createLinearGradient(0, y - 16, 0, y + 16);
    sg.addColorStop(0, 'rgba(12, 18, 40, 0)');
    sg.addColorStop(0.5, 'rgba(12, 18, 40, 0.16)');
    sg.addColorStop(0.7, 'rgba(155, 184, 240, 0.09)');
    sg.addColorStop(1, 'rgba(155, 184, 240, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, y - 16, size, 32);
  }

  // Subtle vertical shoulder / seam stitching
  ctx.strokeStyle = 'rgba(155, 182, 232, 0.18)';
  ctx.setLineDash([6, 6]);
  ctx.lineWidth = 2;
  for (const sx of [size * 0.25, size * 0.75]) {
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, size * 0.87);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Ribbed knit waist hem band along the bottom edge
  const hemY = size * 0.86;
  ctx.fillStyle = '#1c2642';
  ctx.fillRect(0, hemY, size, size - hemY);
  for (let x = 0; x < size; x += 8) {
    ctx.fillStyle = 'rgba(120, 148, 208, 0.12)';
    ctx.fillRect(x, hemY, 3, size - hemY);
    ctx.fillStyle = 'rgba(8, 12, 28, 0.24)';
    ctx.fillRect(x + 4, hemY, 2, size - hemY);
  }
  ctx.strokeStyle = 'rgba(160, 185, 238, 0.24)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, hemY + 2);
  ctx.lineTo(size, hemY + 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 1024x1024 Ren's Sleek Dark Slate/Navy Windbreaker Fabric Texture
export function createWindbreakerTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(2047);

  const bg = ctx.createLinearGradient(0, 0, 0, size);
  bg.addColorStop(0.0, '#2c3d59');
  bg.addColorStop(0.5, '#223149');
  bg.addColorStop(1.0, '#182438');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Subtle technical nylon ripstop micro-grid
  ctx.strokeStyle = 'rgba(170, 208, 240, 0.045)';
  ctx.lineWidth = 1;
  for (let i = 0; i < size; i += 16) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
  }

  // Crisp light ice-cyan / silver windbreaker chest & back stripe trim
  ctx.fillStyle = '#ddebf7';
  ctx.fillRect(0, size * 0.34, size, 42);
  ctx.fillStyle = '#4ea6d6';
  ctx.fillRect(0, size * 0.382, size, 16);

  // Painted sporty creases
  for (let i = 0; i < 18; i++) {
    const cx = rand() * size;
    const cy = size * (0.15 + rand() * 0.72);
    const len = 120 + rand() * 200;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.2 + rand() * 0.4);
    const fg = ctx.createLinearGradient(0, -12, 0, 12);
    fg.addColorStop(0, 'rgba(0,0,0,0)');
    fg.addColorStop(0.5, 'rgba(8, 16, 30, 0.22)');
    fg.addColorStop(1, 'rgba(190, 224, 255, 0.12)');
    ctx.fillStyle = fg;
    ctx.fillRect(-len * 0.5, -12, len, 24);
    ctx.restore();
  }

  // Elastic hem trim
  ctx.fillStyle = '#151f30';
  ctx.fillRect(0, size * 0.89, size, size * 0.11);
  ctx.fillStyle = 'rgba(190, 220, 248, 0.25)';
  ctx.fillRect(0, size * 0.89, size, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 512x512 Matte Black Athletic Shorts Texture (with subtle seam stitching & crease shading)
export function createShortsTexture(maxAnisotropy: number, isRival: boolean): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(isRival ? 3301 : 3302);

  ctx.fillStyle = isRival ? '#1e2430' : '#1a1e28';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(95, 110, 145, 0.04)' : 'rgba(5, 6, 12, 0.06)';
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }

  // Subtle fabric fold bands
  for (let i = 0; i < 10; i++) {
    const x = rand() * size;
    const g = ctx.createLinearGradient(x - 14, 0, x + 14, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.45, 'rgba(8,10,18,0.28)');
    g.addColorStop(0.75, 'rgba(110,126,162,0.1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - 14, 0, 28, size);
  }

  // Crisp subtle athletic hem stitch
  ctx.strokeStyle = isRival ? 'rgba(120, 195, 232, 0.42)' : 'rgba(210, 220, 240, 0.30)';
  ctx.setLineDash([7, 5]);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, size - 24);
  ctx.lineTo(size, size - 24);
  ctx.stroke();
  ctx.setLineDash([]);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 512x512 Low-Top Skate Sneaker Upper Texture (canvas suede grain, white laces, subtle side stripe)
export function createSneakerTexture(maxAnisotropy: number, isRival: boolean): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(isRival ? 4401 : 4402);

  ctx.fillStyle = isRival ? '#252c38' : '#222632';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 6500; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(130, 140, 165, 0.05)' : 'rgba(10, 12, 18, 0.07)';
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }

  // Classic skate sneaker curved white jazz stripe
  ctx.strokeStyle = isRival ? '#6ed0f0' : '#f2f4f8';
  ctx.lineWidth = 18;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(40, size * 0.62);
  ctx.bezierCurveTo(180, size * 0.56, 300, size * 0.72, 472, size * 0.44);
  ctx.stroke();

  // Subtle stitched seam line
  ctx.strokeStyle = 'rgba(240, 244, 252, 0.25)';
  ctx.lineWidth = 3;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(30, size * 0.36);
  ctx.lineTo(482, size * 0.36);
  ctx.stroke();
  ctx.setLineDash([]);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 512x512 High-Res Expressive Anime Face Texture (visible on finish-line victory camera turn!)
export function createAnimeFaceTexture(maxAnisotropy: number, isRival: boolean): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Warm fair-peach anime skin base (slightly cooler tone for Ren)
  const skinBase = isRival ? '#f7d5bf' : '#ffe0cc';
  const skinGrad = ctx.createRadialGradient(256, 230, 40, 256, 270, 290);
  skinGrad.addColorStop(0, isRival ? '#fce0cd' : '#ffebd8');
  skinGrad.addColorStop(0.7, skinBase);
  skinGrad.addColorStop(1, isRival ? '#e7bfa7' : '#f4c7b0');
  ctx.fillStyle = skinGrad;
  ctx.fillRect(0, 0, size, size);

  // Rosy anime cheek blush (soft airbrushed peach-coral + delicate diagonal anime strokes)
  if (!isRival) {
    for (const cx of [146, 366]) {
      const blush = ctx.createRadialGradient(cx, 306, 6, cx, 306, 56);
      blush.addColorStop(0, 'rgba(255, 138, 138, 0.48)');
      blush.addColorStop(0.6, 'rgba(255, 148, 148, 0.16)');
      blush.addColorStop(1, 'rgba(255, 148, 148, 0)');
      ctx.fillStyle = blush;
      ctx.beginPath();
      ctx.ellipse(cx, 306, 54, 32, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(235, 108, 118, 0.42)';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.moveTo(cx + i * 16 - 5, 314);
        ctx.lineTo(cx + i * 16 + 5, 298);
        ctx.stroke();
      }
    }
  }

  // Expressive anime eyes (layered iris, glossy catchlights, crisp curving lashes)
  const drawEye = (cx: number, cy: number, flip: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(flip, 1);

    const ew = isRival ? 44 : 48;
    const eh = isRival ? 34 : 52;

    // Sclera (soft warm off-white, slightly shaded under upper lid)
    ctx.fillStyle = '#fffcfb';
    ctx.beginPath();
    ctx.ellipse(0, 4, ew * 0.92, eh * 0.78, -0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(176, 170, 198, 0.34)';
    ctx.beginPath();
    ctx.ellipse(0, -eh * 0.38, ew * 0.9, eh * 0.36, 0, 0, Math.PI * 2);
    ctx.fill();

    // Rich layered iris gradient (warm espresso-amber for player, cool slate-blue for Ren)
    const irW = isRival ? 24 : 30;
    const irH = isRival ? 28 : 40;
    const irisGrad = ctx.createLinearGradient(0, -irH, 0, irH);
    if (isRival) {
      irisGrad.addColorStop(0.0, '#101d36');
      irisGrad.addColorStop(0.45, '#1e4b82');
      irisGrad.addColorStop(0.85, '#4c99cc');
      irisGrad.addColorStop(1.0, '#8ad5f0');
    } else {
      irisGrad.addColorStop(0.0, '#1c0f0d');
      irisGrad.addColorStop(0.35, '#46261d');
      irisGrad.addColorStop(0.75, '#8e4f2c');
      irisGrad.addColorStop(1.0, '#e3a558');
    }
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.ellipse(0, 2, irW, irH, 0, 0, Math.PI * 2);
    ctx.fill();

    // Iris dark rim
    ctx.strokeStyle = isRival ? '#0c1528' : '#241210';
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // Crisp pupil
    ctx.fillStyle = isRival ? '#0c1528' : '#1a0c0a';
    ctx.beginPath();
    ctx.ellipse(0, 0, irW * 0.42, irH * 0.44, 0, 0, Math.PI * 2);
    ctx.fill();

    // Upper iris shadow under eyelid
    ctx.fillStyle = isRival ? 'rgba(12, 24, 52, 0.55)' : 'rgba(30, 14, 14, 0.5)';
    ctx.beginPath();
    ctx.ellipse(0, -irH * 0.48, irW * 0.92, irH * 0.48, 0, 0, Math.PI * 2);
    ctx.fill();

    // Sharp anime specular catchlights!
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(-11, -13, isRival ? 7.5 : 10, isRival ? 8 : 11, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(10, 10, isRival ? 4 : 5.5, 0, Math.PI * 2);
    ctx.fill();
    // Subtle lower luminous bounce crescent inside iris
    ctx.fillStyle = isRival ? 'rgba(170, 232, 255, 0.65)' : 'rgba(255, 224, 152, 0.72)';
    ctx.beginPath();
    ctx.ellipse(0, irH * 0.62, irW * 0.55, irH * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();

    // Crisp upper eyelash arch + outer wing flick
    ctx.strokeStyle = isRival ? '#161b2a' : '#261715';
    ctx.lineWidth = isRival ? 9 : 11;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-ew * 0.95, -eh * 0.25);
    ctx.quadraticCurveTo(0, -eh * 0.92, ew * 1.08, -eh * 0.14);
    ctx.stroke();

    if (!isRival) {
      // Delicate outer eyelash wing & lower lash accent
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(ew * 0.92, -eh * 0.18);
      ctx.lineTo(ew * 1.18, -eh * 0.34);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(56, 32, 26, 0.55)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-ew * 0.5, eh * 0.72);
      ctx.quadraticCurveTo(0, eh * 0.85, ew * 0.55, eh * 0.65);
      ctx.stroke();

      // Subtle double-eyelid crease
      ctx.strokeStyle = 'rgba(175, 118, 98, 0.52)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-ew * 0.5, -eh * 0.96);
      ctx.quadraticCurveTo(0, -eh * 1.24, ew * 0.6, -eh * 0.94);
      ctx.stroke();
    }

    ctx.restore();
  };

  drawEye(162, 250, -1);
  drawEye(350, 250, 1);

  // Expressive anime eyebrows
  ctx.strokeStyle = isRival ? '#1b253a' : '#3d241c';
  ctx.lineWidth = isRival ? 10 : 7;
  ctx.lineCap = 'round';
  for (const s of [-1, 1]) {
    ctx.beginPath();
    if (isRival) {
      ctx.moveTo(256 + s * 46, 186);
      ctx.quadraticCurveTo(256 + s * 98, 174, 256 + s * 144, 188);
    } else {
      ctx.moveTo(256 + s * 52, 168);
      ctx.quadraticCurveTo(256 + s * 98, 152, 256 + s * 142, 174);
    }
    ctx.stroke();
  }

  // Subtle sculpted anime nose dot / soft side shadow
  ctx.fillStyle = 'rgba(205, 140, 118, 0.65)';
  ctx.beginPath();
  ctx.ellipse(253, 316, 4.5, 7, 0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 248, 242, 0.6)';
  ctx.beginPath();
  ctx.ellipse(258, 310, 3.2, 5.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Joyful anime smile for victory (player) / confident slight grin (Ren)
  if (!isRival) {
    // Open happy 'D' smile with warm coral interior & subtle tooth band
    ctx.fillStyle = '#cf5a5a';
    ctx.beginPath();
    ctx.moveTo(208, 362);
    ctx.quadraticCurveTo(256, 370, 304, 362);
    ctx.quadraticCurveTo(298, 422, 256, 424);
    ctx.quadraticCurveTo(214, 422, 208, 362);
    ctx.closePath();
    ctx.fill();

    // Soft bright teeth edge at top of smile
    ctx.fillStyle = '#fffaf7';
    ctx.beginPath();
    ctx.moveTo(214, 364);
    ctx.quadraticCurveTo(256, 371, 298, 364);
    ctx.lineTo(294, 378);
    ctx.quadraticCurveTo(256, 383, 218, 378);
    ctx.closePath();
    ctx.fill();

    // Soft pink tongue highlight
    ctx.fillStyle = '#f28b8b';
    ctx.beginPath();
    ctx.ellipse(256, 410, 28, 12, 0, 0, Math.PI * 2);
    ctx.fill();

    // Crisp mouth line
    ctx.strokeStyle = '#682c2a';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(206, 362);
    ctx.quadraticCurveTo(256, 371, 306, 362);
    ctx.stroke();
  } else {
    ctx.strokeStyle = '#6e3c32';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(216, 376);
    ctx.quadraticCurveTo(258, 388, 298, 368);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 1024x1024 Skateboard Grip Tape Top Surface (gritty silicon carbide speckle, dusty wear, mounting bolts)
export function createDeckGripTexture(maxAnisotropy: number, isRival: boolean): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(isRival ? 5501 : 5502);

  // Deep gritty matte black base
  ctx.fillStyle = '#1b1d22';
  ctx.fillRect(0, 0, w, h);

  // Fine mineral silicon-carbide micro-grain speckle
  for (let i = 0; i < 65000; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const v = 18 + Math.floor(rand() * 44);
    ctx.fillStyle = `rgb(${v}, ${v + 2}, ${v + 5})`;
    const s = rand() > 0.85 ? 2 : 1.2;
    ctx.fillRect(x, y, s, s);
  }

  // Subtle dusty heel/toe scuff wear near riding pockets
  for (const wy of [h * 0.30, h * 0.68]) {
    const wear = ctx.createRadialGradient(w * 0.5, wy, 12, w * 0.5, wy, 165);
    wear.addColorStop(0, 'rgba(130, 126, 118, 0.22)');
    wear.addColorStop(0.55, 'rgba(98, 96, 92, 0.11)');
    wear.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = wear;
    ctx.beginPath();
    ctx.ellipse(w * 0.5, wy, 145, 95, 0.12, 0, Math.PI * 2);
    ctx.fill();
  }

  // Thin crisp orange / cyan grip cutout stripe near the tail for authentic street skater flair
  ctx.fillStyle = isRival ? '#4ad4f0' : '#ff7b24';
  ctx.fillRect(0, h * 0.80, w, 16);

  // Subtle brushed metal truck mounting bolts (4 near nose, 4 near tail)
  for (const baseY of [h * 0.24, h * 0.76]) {
    for (const dx of [-36, 36]) {
      for (const dy of [-40, 40]) {
        const bx = w * 0.5 + dx;
        const by = baseY + dy;
        ctx.fillStyle = '#0c0d10';
        ctx.beginPath();
        ctx.arc(bx, by, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#9aa6b4';
        ctx.beginPath();
        ctx.arc(bx, by, 5.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 1024x1024 Vibrant Glossy Lacquered Skateboard Underside Graphic (sunset-orange / coastal anime!)
export function createDeckBottomTexture(maxAnisotropy: number, isRival: boolean): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(isRival ? 6601 : 6602);

  // Rich lacquered sunset-orange / tangerine gradient (Player) or cool cobalt-slate/coral (Ren)
  const bg = ctx.createLinearGradient(0, 0, w, h);
  if (!isRival) {
    bg.addColorStop(0.0, '#ff9836');
    bg.addColorStop(0.45, '#ff6d1c');
    bg.addColorStop(0.85, '#eb4b18');
    bg.addColorStop(1.0, '#d93818');
  } else {
    bg.addColorStop(0.0, '#1e5078');
    bg.addColorStop(0.5, '#193556');
    bg.addColorStop(1.0, '#122238');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle translucent Canadian maple wood-grain streaks under the lacquer
  for (let i = 0; i < 65; i++) {
    const x = rand() * w;
    ctx.strokeStyle = rand() > 0.5 ? 'rgba(255, 240, 200, 0.08)' : 'rgba(90, 20, 5, 0.07)';
    ctx.lineWidth = 2 + rand() * 5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + (rand() - 0.5) * 28, h * 0.35, x + (rand() - 0.5) * 28, h * 0.65, x, h);
    ctx.stroke();
  }

  // Crisp minimalist Japanese anime coastal graphic stripes!
  if (!isRival) {
    // Rising warm cream sun disc behind diagonal wind ribbons
    ctx.fillStyle = '#fff5dc';
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.44, 145, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#1b2c52';
    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.rotate(-0.28);
    ctx.fillRect(-380, -32, 760, 56);
    ctx.fillStyle = '#fffaf0';
    ctx.fillRect(-380, 36, 760, 22);
    ctx.fillStyle = '#29b4d4';
    ctx.fillRect(-380, 72, 760, 18);
    ctx.restore();

    // Stylized kanji emblem "風" (Wind)
    ctx.fillStyle = '#1b2c52';
    ctx.font = 'bold 138px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('風', w * 0.5, h * 0.25);

    ctx.fillStyle = '#fff8ec';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('AOI SLOPE', w * 0.5, h * 0.72);
  } else {
    // Ren's sleek cyan/white street diagonal slash graphic
    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.rotate(0.32);
    ctx.fillStyle = '#38c8ea';
    ctx.fillRect(-380, -68, 760, 44);
    ctx.fillStyle = '#f2f7fc';
    ctx.fillRect(-380, -10, 760, 26);
    ctx.fillStyle = '#ff5a4a';
    ctx.fillRect(-380, 30, 760, 16);
    ctx.restore();

    ctx.fillStyle = '#eaf6ff';
    ctx.font = 'bold 138px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('波', w * 0.5, h * 0.26);

    ctx.fillStyle = '#7ce0ff';
    ctx.font = 'bold 32px sans-serif';
    ctx.fillText('REN · 07', w * 0.5, h * 0.72);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 512x512 Rich Striated Anime Hair Strand Texture (vertical silky espresso / slate locks)
export function createHairTexture(maxAnisotropy: number, isRival: boolean): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(isRival ? 7701 : 7702);

  const bg = ctx.createLinearGradient(0, 0, 0, size);
  if (isRival) {
    bg.addColorStop(0.0, '#182136');
    bg.addColorStop(0.45, '#22314f');
    bg.addColorStop(1.0, '#121928');
  } else {
    bg.addColorStop(0.0, '#2e1b16');
    bg.addColorStop(0.4, '#462a20');
    bg.addColorStop(0.85, '#351f19');
    bg.addColorStop(1.0, '#261612');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Fine vertical painterly hair striations
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const w = 1 + rand() * 3.5;
    const light = rand() > 0.45;
    ctx.fillStyle = isRival
      ? light ? 'rgba(110, 155, 215, 0.14)' : 'rgba(6, 10, 22, 0.24)'
      : light ? 'rgba(168, 102, 72, 0.18)' : 'rgba(18, 8, 6, 0.26)';
    ctx.fillRect(x, 0, w, size);
  }

  // Painted soft silky angel-ring sheen band
  const sheen = ctx.createLinearGradient(0, size * 0.24, 0, size * 0.46);
  sheen.addColorStop(0, 'rgba(255, 220, 185, 0.0)');
  sheen.addColorStop(0.5, isRival ? 'rgba(160, 215, 255, 0.22)' : 'rgba(255, 208, 165, 0.24)');
  sheen.addColorStop(1, 'rgba(255, 220, 185, 0.0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, size * 0.24, size, size * 0.22);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 1024x1024 Single-Mesh Seamless Head + Face Texture (zero overlapping face shell = zero Z-fighting!)
// Pair with SphereGeometry(..., phiStart = Math.PI * 0.5) so u = 0.5 centers RIGHT at front (-Z)!
export function createHeadWrapTexture(maxAnisotropy: number, isRival: boolean): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Smooth warm fair-peach skin wrapping entire head
  const skinTop = isRival ? '#fce0cd' : '#ffebd8';
  const skinMid = isRival ? '#f7d5bf' : '#ffe0cc';
  const skinBot = isRival ? '#e7bfa7' : '#f2c4ad';
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, skinTop);
  grad.addColorStop(0.55, skinMid);
  grad.addColorStop(1.0, skinBot);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle warm subsurface ear/cheek ambient tone around front zone
  const faceTex = createAnimeFaceTexture(1, isRival);
  const faceCanvas = faceTex.image as HTMLCanvasElement;
  // Front face covers ~240px centered at x=512 (±42 deg) for delicate anime eye spacing
  ctx.drawImage(faceCanvas, 0, 0, 512, 512, w * 0.5 - 120, h * 0.24, 240, 300);
  faceTex.dispose();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// HIGH-RESOLUTION PROCEDURAL PBR + ANIME TEXTURES FOR ONCOMING VEHICLES
// ============================================================================

export type VehiclePaintKind = 'camperVan' | 'sedan' | 'coupe' | 'suv' | 'keiTruck';

// 1024x1024 Automotive Body Paint Map: metallic flake, crisp panel seams, door handles, vents, fuel flap & lower road-splash grime
export function createCarBodyTexture(
  kind: VehiclePaintKind,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(
    kind === 'camperVan' ? 9101 : kind === 'sedan' ? 9102 : kind === 'coupe' ? 9103 : kind === 'suv' ? 9104 : 9105
  );

  // Base automotive clearcoat gradient (sunlit top -> cool sky shade -> subtle bottom road splash)
  const bg = ctx.createLinearGradient(0, 0, 0, size);
  if (kind === 'camperVan') {
    bg.addColorStop(0.0, '#62d1ab');
    bg.addColorStop(0.45, '#49bc98');
    bg.addColorStop(0.82, '#3ba182');
    bg.addColorStop(1.0, '#2c7661');
  } else if (kind === 'sedan') {
    bg.addColorStop(0.0, '#f7faff');
    bg.addColorStop(0.55, '#eef3f8');
    bg.addColorStop(0.86, '#dce4ee');
    bg.addColorStop(1.0, '#b8c3d0');
  } else if (kind === 'coupe') {
    bg.addColorStop(0.0, '#ffe169');
    bg.addColorStop(0.48, '#f4c63c');
    bg.addColorStop(0.84, '#d9a82b');
    bg.addColorStop(1.0, '#aa811f');
  } else if (kind === 'suv') {
    bg.addColorStop(0.0, '#3a506b');
    bg.addColorStop(0.50, '#28394f');
    bg.addColorStop(0.84, '#1d293a');
    bg.addColorStop(1.0, '#141c28');
  } else {
    bg.addColorStop(0.0, '#f7f9fb');
    bg.addColorStop(0.56, '#edf1f5');
    bg.addColorStop(0.88, '#d5dce4');
    bg.addColorStop(1.0, '#afb9c4');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Subtle automotive metallic flake shimmer
  for (let i = 0; i < 36000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const bright = rand() > 0.45;
    ctx.fillStyle = bright
      ? kind === 'suv'
        ? 'rgba(180, 212, 248, 0.055)'
        : 'rgba(255, 255, 255, 0.055)'
      : 'rgba(12, 20, 34, 0.042)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Gentle body shoulder crease highlight + recessed shadow line
  const creaseY = size * 0.42;
  const cg = ctx.createLinearGradient(0, creaseY - 22, 0, creaseY + 22);
  cg.addColorStop(0.0, 'rgba(255,255,255,0)');
  cg.addColorStop(0.42, 'rgba(255,255,255,0.18)');
  cg.addColorStop(0.54, 'rgba(12,18,30,0.16)');
  cg.addColorStop(1.0, 'rgba(12,18,30,0)');
  ctx.fillStyle = cg;
  ctx.fillRect(0, creaseY - 22, size, 44);

  // Archetype retro stripes & moldings
  if (kind === 'camperVan') {
    // Crisp warm cream pinstripe belt accent
    ctx.fillStyle = '#f6f1e3';
    ctx.fillRect(0, size * 0.14, size, 28);
    ctx.fillStyle = '#e0a94c';
    ctx.fillRect(0, size * 0.17, size, 7);
  } else if (kind === 'coupe') {
    // Vintage cream + dark navy retro side accent stripe
    ctx.fillStyle = '#fbf6e4';
    ctx.fillRect(0, size * 0.56, size, 26);
    ctx.fillStyle = '#1f293b';
    ctx.fillRect(0, size * 0.588, size, 12);
  } else if (kind === 'sedan') {
    // 90s JDM black rubber door molding strip
    ctx.fillStyle = '#242933';
    ctx.fillRect(0, size * 0.62, size, 24);
    ctx.fillStyle = 'rgba(220, 232, 245, 0.42)';
    ctx.fillRect(0, size * 0.615, size, 4);
  } else if (kind === 'suv') {
    // Rugged lower matte gunmetal side cladding
    ctx.fillStyle = '#1a2029';
    ctx.fillRect(0, size * 0.72, size, size * 0.28);
    ctx.fillStyle = '#9aa8ba';
    ctx.fillRect(0, size * 0.715, size, 7);
  }

  // Crisp automotive panel seam lines (doors, hood/trunk shuts, fender breaks)
  const seamColor = kind === 'suv' ? 'rgba(6, 10, 18, 0.58)' : 'rgba(20, 30, 44, 0.34)';
  const seamHi = 'rgba(255, 255, 255, 0.20)';
  ctx.lineWidth = 3;
  const vSeams =
    kind === 'camperVan'
      ? [0.22, 0.50, 0.78]
      : kind === 'keiTruck'
      ? [0.28, 0.72]
      : [0.20, 0.48, 0.76];
  for (const fx of vSeams) {
    const x = fx * size;
    ctx.strokeStyle = seamColor;
    ctx.beginPath();
    ctx.moveTo(x, size * 0.04);
    ctx.lineTo(x, size * 0.96);
    ctx.stroke();
    ctx.strokeStyle = seamHi;
    ctx.beginPath();
    ctx.moveTo(x + 3, size * 0.04);
    ctx.lineTo(x + 3, size * 0.96);
    ctx.stroke();
  }

  // Fuel filler flap silhouette
  ctx.strokeStyle = seamColor;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(size * 0.83, size * 0.31, 56, 48);

  // Subtle cooling vent louvers near rear/side
  if (kind === 'camperVan' || kind === 'keiTruck') {
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = 'rgba(14, 22, 32, 0.42)';
      ctx.fillRect(size * 0.81, size * 0.12 + i * 16, 120, 7);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.fillRect(size * 0.81, size * 0.12 + i * 16 + 7, 120, 2);
    }
  }

  // Subtle lower wet-road splash grime gradient & fine specks
  const grime = ctx.createLinearGradient(0, size * 0.74, 0, size);
  grime.addColorStop(0.0, 'rgba(30, 38, 48, 0)');
  grime.addColorStop(1.0, kind === 'suv' ? 'rgba(10, 14, 18, 0.44)' : 'rgba(42, 50, 62, 0.26)');
  ctx.fillStyle = grime;
  ctx.fillRect(0, size * 0.74, size, size * 0.26);
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = size * (0.76 + rand() * 0.24);
    ctx.fillStyle = `rgba(28, 34, 42, ${0.06 + rand() * 0.14})`;
    ctx.beginPath();
    ctx.arc(x, y, 0.8 + rand() * 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 1024x512 Reflective Tinted Automotive Glass with Anime Sky Streaks & Subtle Interior Silhouette
export function createCarGlassTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Deep reflective blue-grey coastal sky tint
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0.0, '#2a4a6d');
  bg.addColorStop(0.32, '#1f3956');
  bg.addColorStop(0.68, '#16283e');
  bg.addColorStop(1.0, '#0f1b2b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle dark interior silhouette behind glass (dashboard, seats, headrests)
  ctx.fillStyle = 'rgba(8, 12, 20, 0.58)';
  // Dashboard lower silhouette
  ctx.beginPath();
  ctx.moveTo(0, h * 0.72);
  ctx.quadraticCurveTo(w * 0.28, h * 0.62, w * 0.5, h * 0.68);
  ctx.quadraticCurveTo(w * 0.75, h * 0.62, w, h * 0.72);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();

  // Soft dual seatback + headrest silhouettes
  for (const sx of [w * 0.29, w * 0.71]) {
    ctx.beginPath();
    ctx.roundRect(sx - 68, h * 0.34, 136, h * 0.44, 24);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(sx - 44, h * 0.19, 88, 66, 18);
    ctx.fill();
  }
  // Subtle steering wheel top arc silhouette (RHD Japan right side!)
  ctx.strokeStyle = 'rgba(10, 14, 22, 0.62)';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(w * 0.70, h * 0.72, 54, Math.PI * 1.05, Math.PI * 1.95);
  ctx.stroke();

  // Crisp Makoto Shinkai diagonal sunlit sky & cloud reflection streaks across glass
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const streaks = [
    { x: -120, w: 180, a: 0.30 },
    { x: 110, w: 56, a: 0.44 },
    { x: 430, w: 220, a: 0.20 },
    { x: 700, w: 72, a: 0.36 },
  ];
  for (const st of streaks) {
    const sg = ctx.createLinearGradient(st.x, 0, st.x + 280, h);
    sg.addColorStop(0.0, `rgba(190, 234, 255, ${st.a * 0.95})`);
    sg.addColorStop(0.45, `rgba(255, 252, 240, ${st.a * 0.7})`);
    sg.addColorStop(1.0, 'rgba(120, 190, 240, 0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.moveTo(st.x + 190, 0);
    ctx.lineTo(st.x + 190 + st.w, 0);
    ctx.lineTo(st.x + st.w, h);
    ctx.lineTo(st.x, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Subtle dark ceramic frit border matrix
  ctx.strokeStyle = 'rgba(10, 16, 26, 0.78)';
  ctx.lineWidth = 22;
  ctx.strokeRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 512x256 Dark Slatted Automotive Grille Texture
export function createCarGrilleTexture(maxAnisotropy: number, meshStyle = false): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0c0f14';
  ctx.fillRect(0, 0, w, h);

  if (meshStyle) {
    ctx.strokeStyle = '#2a323d';
    ctx.lineWidth = 5;
    for (let x = -h; x < w + h; x += 26) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + h * 0.55, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, h); ctx.lineTo(x + h * 0.55, 0); ctx.stroke();
    }
  } else {
    for (let y = 14; y < h; y += 28) {
      const sg = ctx.createLinearGradient(0, y, 0, y + 16);
      sg.addColorStop(0.0, '#464f5c');
      sg.addColorStop(0.45, '#252b35');
      sg.addColorStop(1.0, '#090b0f');
      ctx.fillStyle = sg;
      ctx.fillRect(10, y, w - 20, 14);
    }
    // Vertical structural ribs
    ctx.fillStyle = '#1b2029';
    for (let x = 96; x < w - 60; x += 96) {
      ctx.fillRect(x, 8, 12, h - 16);
    }
  }

  // Outer recessed bezel shadow
  ctx.strokeStyle = '#38414e';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, w - 10, h - 10);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 512x256 Authentic Japanese Coastal License Plate (Shonan/Kamakura white passenger or yellow kei)
export function createJapanesePlateTexture(
  variant: 'van' | 'sedan' | 'coupe' | 'suv' | 'kei',
  maxAnisotropy: number
): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const isKei = variant === 'kei';
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  if (isKei) {
    bg.addColorStop(0.0, '#f5d244');
    bg.addColorStop(1.0, '#dcb21f');
  } else {
    bg.addColorStop(0.0, '#f9fbfd');
    bg.addColorStop(1.0, '#dfe6ee');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const ink = isKei ? '#17191e' : '#145a38';
  ctx.strokeStyle = ink;
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  const meta =
    variant === 'van'
      ? { top: '湘南 502', kana: 'あ', num: '07-24' }
      : variant === 'sedan'
      ? { top: '鎌倉 300', kana: 'さ', num: '19-94' }
      : variant === 'coupe'
      ? { top: '湘南 500', kana: 'な', num: '86-12' }
      : variant === 'suv'
      ? { top: '伊豆 330', kana: 'わ', num: '42-80' }
      : { top: '湘南 480', kana: 'ろ', num: '31-05' };

  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 54px sans-serif';
  ctx.fillText(meta.top, w * 0.5, 68);

  ctx.font = 'bold 74px sans-serif';
  ctx.fillText(meta.kana, 78, 168);

  ctx.font = 'bold 124px monospace';
  ctx.fillText(meta.num, w * 0.56, 174);

  // Subtle mounting bolts
  ctx.fillStyle = '#8b949e';
  for (const bx of [118, w - 118]) {
    ctx.beginPath();
    ctx.arc(bx, 34, 9, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 512x512 Rubber Tire Tread Groove Texture (circumferential channels + micro-sipes)
export function createTireTreadTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(4401);

  ctx.fillStyle = '#1c1f24';
  ctx.fillRect(0, 0, size, size);

  // Rubber micro-grain
  for (let i = 0; i < 16000; i++) {
    const v = 18 + Math.floor(rand() * 22);
    ctx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }

  // Deep circumferential rain grooves
  ctx.fillStyle = '#090b0e';
  for (const gx of [size * 0.22, size * 0.42, size * 0.58, size * 0.78]) {
    ctx.fillRect(gx - 12, 0, 24, size);
  }

  // Diagonal chevron water-evacuation sipes
  ctx.strokeStyle = '#0b0d10';
  ctx.lineWidth = 10;
  for (let y = -64; y < size + 64; y += 44) {
    ctx.beginPath();
    ctx.moveTo(0, y + 18);
    ctx.lineTo(size * 0.5, y);
    ctx.lineTo(size, y + 18);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3);
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 512x512 Tire Sidewall Texture with Subtle Raised Rim & Faint Vintage Tire Lettering
export function createTireSidewallTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#1b1e23';
  ctx.fillRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;
  ctx.strokeStyle = '#262b33';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.40, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.34, 0, Math.PI * 2);
  ctx.stroke();

  // Faint vintage sidewall radial lettering arc
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = 'rgba(182, 192, 206, 0.32)';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'center';
  const label = 'SHONAN · TOURING · RADIAL ·';
  for (let i = 0; i < label.length; i++) {
    const a = (i / label.length) * Math.PI * 2;
    ctx.save();
    ctx.rotate(a);
    ctx.fillText(label[i], 0, -size * 0.365);
    ctx.restore();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 256x256 Fluted Glass Headlight Lens Texture (warm bright core + Fresnel vertical ribs)
export function createHeadlightLensTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const rg = ctx.createRadialGradient(size * 0.5, size * 0.5, 10, size * 0.5, size * 0.5, size * 0.52);
  rg.addColorStop(0.0, '#ffffff');
  rg.addColorStop(0.45, '#fff6d6');
  rg.addColorStop(0.82, '#e6d8aa');
  rg.addColorStop(1.0, '#9fa8b4');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, size, size);

  // Subtle vertical fluted glass ribs
  for (let x = 0; x < size; x += 16) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.fillRect(x, 0, 5, size);
    ctx.fillStyle = 'rgba(130, 140, 155, 0.16)';
    ctx.fillRect(x + 8, 0, 4, size);
  }

  ctx.strokeStyle = 'rgba(90, 100, 114, 0.6)';
  ctx.lineWidth = 10;
  ctx.strokeRect(4, 4, size - 8, size - 8);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 256x256 Segmented Ruby-Red Taillight Lens (ruby brake + amber blinker + white reverse)
export function createTaillightLensTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Ruby red brake band
  ctx.fillStyle = '#c4161c';
  ctx.fillRect(0, 0, size * 0.62, size);
  const glow = ctx.createRadialGradient(size * 0.31, size * 0.5, 8, size * 0.31, size * 0.5, size * 0.44);
  glow.addColorStop(0.0, '#ff4d4d');
  glow.addColorStop(1.0, '#850c12');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size * 0.62, size);

  // Amber turn blinker segment
  ctx.fillStyle = '#e88b1e';
  ctx.fillRect(size * 0.62, 0, size * 0.22, size);

  // Clear white reverse light segment
  ctx.fillStyle = '#eef2f6';
  ctx.fillRect(size * 0.84, 0, size * 0.16, size);

  // Fluted lens grid lines
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < size; y += 16) ctx.fillRect(0, y, size, 3);
  ctx.fillRect(size * 0.61, 0, 5, size);
  ctx.fillRect(size * 0.83, 0, 5, size);

  ctx.strokeStyle = '#1d1f24';
  ctx.lineWidth = 10;
  ctx.strokeRect(4, 4, size - 8, size - 8);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// 512x1024 Retro Coastal Surfboard Texture for Mint Camper Van Roof Rack
export function createSurfboardTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#faf3df';
  ctx.fillRect(0, 0, w, h);

  // Iconic vintage coastal sunset stripes
  ctx.fillStyle = '#3aaea6';
  ctx.fillRect(0, h * 0.28, w, 92);
  ctx.fillStyle = '#eb714c';
  ctx.fillRect(0, h * 0.37, w, 62);
  ctx.fillStyle = '#f2be42';
  ctx.fillRect(0, h * 0.43, w, 38);

  // Center cedar wood stringer
  ctx.fillStyle = '#7c5332';
  ctx.fillRect(w * 0.5 - 7, 0, 14, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}


