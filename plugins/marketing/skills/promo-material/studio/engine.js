import * as THREE from 'three';

export const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const progress = (t, from, to) => clamp((t - from) / (to - from));

export const ease = {
  linear: t => t,
  out: t => 1 - Math.pow(1 - t, 3),
  outStrong: t => 1 - Math.pow(1 - t, 5),
  in: t => t * t * t,
  inOut: t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
  expo: t => t >= 1 ? 1 : 1 - Math.pow(2, -10 * t),
  back: t => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
  spring: (seconds, frequency = 3.2, damping = 6) =>
    seconds <= 0 ? 0 : 1 - Math.exp(-damping * seconds) * Math.cos(2 * Math.PI * frequency * seconds),
};

export function track(t, ...keys) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t > keys[i][0]) continue;
    const [start, from] = keys[i - 1], [end, to, curve = ease.inOut] = keys[i];
    return lerp(from, to, curve((t - start) / (end - start)));
  }
  return keys.at(-1)[1];
}

export const random = seed => () => {
  seed = seed + 0x6D2B79F5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};

function halton(index, base) {
  let fraction = 1, result = 0;
  while (index > 0) {
    fraction /= base;
    result += fraction * (index % base);
    index = Math.floor(index / base);
  }
  return result;
}

const FULLSCREEN = 'varying vec2 v; void main() { v = uv; gl_Position = vec4(position.xy, 0., 1.); }';

const BACKGROUND = `
varying vec2 v;
uniform vec3 inner, outer, wipeInner, wipeOuter;
uniform vec2 centre, wipeCentre;
uniform float radius, wipe, aspect;
void main() {
  vec2 scale = vec2(aspect, 1.);
  float d = smoothstep(0., 1., length((v - centre) * scale) / radius);
  vec3 colour = mix(inner, outer, d);
  if (wipe >= 0. && length(floor((v - wipeCentre) * scale * 27.) / 27.) < wipe) colour = mix(wipeInner, wipeOuter, d);
  gl_FragColor = vec4(colour, 1.);
}`;

const ACCUMULATE = `
varying vec2 v;
uniform sampler2D source;
uniform float weight;
void main() { gl_FragColor = texture2D(source, v) * weight; }`;

const FINISH = `
varying vec2 v;
uniform sampler2D source;
uniform sampler2D glow;
uniform float seed, vignette, fade, grain, rolloff, bloom, saturation, contrast, exposure;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec4 s = texture2D(source, v);
  vec3 c = s.rgb / max(s.a, .0001) * exposure + texture2D(glow, v).rgb * bloom;
  c = max(mix(vec3(dot(c, vec3(.2126, .7152, .0722))), c, saturation), 0.);
  if (contrast != 1.) c = pow(c / .18, vec3(contrast)) * .18;
  c = mix(c, .82 + .18 * (1. - exp(-(c - .82) / .18)), step(.82, c) * rolloff);
  c *= 1. - vignette * smoothstep(.25, .95, length((v - .5) * vec2(1.3, 1.)));
  c = mix(12.92 * c, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c));
  c += (hash(gl_FragCoord.xy + seed * 7.13) - .5) / 255. * grain;
  gl_FragColor = vec4(c * fade, s.a);
}`;

const BRIGHT = `
varying vec2 v;
uniform sampler2D source;
uniform float from;
void main() { vec4 s = texture2D(source, v); vec3 c = s.rgb / max(s.a, .0001); float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(min(c, vec3(6.)) * smoothstep(from, from + .5, l), 1.); }`;

const BLUR = `
varying vec2 v;
uniform sampler2D source;
uniform vec2 step;
void main() {
  vec3 c = vec3(0.); float w = 0.;
  for (int i = -12; i <= 12; i++) { float k = exp(-float(i * i) / 50.); c += texture2D(source, v + step * float(i)).rgb * k; w += k; }
  gl_FragColor = vec4(c / w, 1.);
}`;

const DEFAULTS = {
  fov: 30, lens: 0, focusDistance: null, roll: 0, shadow: 6, softness: 0.12,
  key: 2.2, sky: 1.5, ambient: 0.9,
  keyColor: '#fff4e4', skyColor: '#eaf1ff', groundColor: '#cfc6bb',
  vignette: 0.1, fade: 1, rolloff: 1, bloom: 0, bloomFrom: 0.85, saturation: 1, contrast: 1, exposure: 1,
};

export class Engine {
  constructor({ width, height, fps, transparent = false, grain = 2.2 }) {
    this.centre = { x: 0, y: 0 };
    this.width = width;
    this.height = height;
    this.fps = fps;
    this.aspect = width / height;
    this.transparent = transparent;
    this.shutter = 0.55;

    const renderer = this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    renderer.setSize(width, height, false);
    if (renderer.domElement.width !== width || renderer.domElement.height !== height) throw Error(`The GPU cannot draw ${width}x${height}`);
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = false;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    document.body.appendChild(renderer.domElement);

    this.scene = new THREE.Scene();
    this.hud = new THREE.Scene();
    this.hudSize = this.aspect >= 1 ? { w: 1080 * this.aspect, h: 1080 } : { w: 1080, h: 1080 / this.aspect };
    const { w, h } = this.hudSize;
    this.camera = new THREE.PerspectiveCamera(30, this.aspect, 0.05, 900);
    this.hudCamera = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, -500, 500);

    this.keyLight = this.shadowLight(2048);
    this.skyLight = this.shadowLight(1024);
    this.ambientLight = new THREE.HemisphereLight();
    this.scene.add(this.ambientLight);

    this.sampleTarget = this.target(THREE.HalfFloatType, true);
    this.sumTarget = this.target(THREE.FloatType, false);
    this.backgroundPass = this.material(BACKGROUND, {
      inner: new THREE.Color(), outer: new THREE.Color(), centre: new THREE.Vector2(), radius: 1,
      wipeInner: new THREE.Color(), wipeOuter: new THREE.Color(), wipeCentre: new THREE.Vector2(), wipe: -1, aspect: this.aspect,
    });
    this.sumPass = this.material(ACCUMULATE, { source: this.sampleTarget.texture, weight: 1 },
      { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true });
    const small = () => new THREE.WebGLRenderTarget(width >> 2, height >> 2, { type: THREE.HalfFloatType, depthBuffer: false });
    this.glowA = small();
    this.glowB = small();
    this.brightPass = this.material(BRIGHT, { source: this.sumTarget.texture, from: 0.85 });
    this.blurPass = this.material(BLUR, { source: null, step: new THREE.Vector2() });
    this.finishPass = this.material(FINISH, { source: this.sumTarget.texture, glow: this.glowA.texture, seed: 0, vignette: 0, fade: 1, rolloff: 1, bloom: 0, saturation: 1, contrast: 1, exposure: 1, grain });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.backgroundPass);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCamera = new THREE.Camera();

    this.state = {};
    this.reset();
  }

  reset() {
    Object.assign(this.state, DEFAULTS);
    // New vectors, because a film may have put one of its own here.
    this.state.eye = new THREE.Vector3(0, 2, 8);
    this.state.look = new THREE.Vector3(0, 1, 0);
    this.state.focus = new THREE.Vector3(0, 0, 0);
    this.state.sun = new THREE.Vector3(-0.5, 1, 0.6);
    this.background('#ffffff', '#e6e6e6');
  }

  background(inner, outer, { x = 0.5, y = 0.55, radius = 1.15 } = {}) {
    const u = this.backgroundPass.uniforms;
    u.inner.value.set(inner);
    u.outer.value.set(outer);
    u.centre.value.set(x, y);
    u.radius.value = radius;
    u.wipe.value = -1;
  }

  wipe(inner, outer, amount, { x = 0.5, y = 0.5 } = {}) {
    const u = this.backgroundPass.uniforms;
    u.wipeInner.value.set(inner);
    u.wipeOuter.value.set(outer);
    u.wipeCentre.value.set(x, y);
    u.wipe.value = amount <= 0 ? -1 : amount * (0.6 + 0.6 * Math.hypot(this.aspect, 1));
  }

  shadowLight(size) {
    const light = new THREE.DirectionalLight();
    light.castShadow = true;
    light.shadow.mapSize.set(size, size);
    light.shadow.bias = -0.0006;
    light.shadow.normalBias = 0.012;
    this.scene.add(light, light.target);
    return light;
  }

  target(type, depthBuffer) {
    return new THREE.WebGLRenderTarget(this.width, this.height, { type, depthBuffer, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
  }

  material(fragmentShader, values, options = {}) {
    const uniforms = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value }]));
    return new THREE.ShaderMaterial({ vertexShader: FULLSCREEN, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...options });
  }

  draw(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  clear(target) {
    this.renderer.setRenderTarget(target);
    this.renderer.setClearColor(0, 0);
    this.renderer.clear();
  }

  placeCamera([jitterX, jitterY, lensAngle, lensRadius]) {
    const { state, camera, hudCamera, width, height } = this;
    camera.fov = state.fov;
    camera.position.copy(state.eye);
    camera.up.set(Math.sin(state.roll), Math.cos(state.roll), 0);
    camera.lookAt(state.look);
    camera.updateMatrixWorld();
    if (state.lens) {
      const angle = lensAngle * 2 * Math.PI, radius = Math.sqrt(lensRadius) * state.lens;
      const forward = new THREE.Vector3().subVectors(state.look, state.eye).normalize();
      const focal = state.eye.clone().addScaledVector(forward, state.focusDistance ?? state.eye.distanceTo(state.look));
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      camera.position.addScaledVector(right, Math.cos(angle) * radius).addScaledVector(up, Math.sin(angle) * radius);
      camera.lookAt(focal);
    }
    const unit = width / this.hudSize.w, { x, y } = this.centre;
    camera.setViewOffset(width, height, jitterX - 0.5 - x * unit, jitterY - 0.5 + y * unit, width, height);
    hudCamera.setViewOffset(width, height, jitterX - 0.5, jitterY - 0.5, width, height);
    camera.updateProjectionMatrix();
    hudCamera.updateProjectionMatrix();
  }

  placeLights([u1, u2, u3, u4]) {
    const { state, keyLight, skyLight, ambientLight } = this;
    const sun = state.sun.clone().normalize();
    const side = new THREE.Vector3(0, 1, 0).cross(sun).normalize(), over = sun.clone().cross(side);
    const angle = u3 * 2 * Math.PI, radius = Math.sqrt(u1) * state.softness;
    sun.addScaledVector(side, Math.cos(angle) * radius).addScaledVector(over, Math.sin(angle) * radius).normalize();
    const turn = u2 * 2 * Math.PI, z = Math.sqrt(1 - u4 * 0.93), flat = Math.sqrt(1 - z * z);
    const dome = new THREE.Vector3(Math.cos(turn) * flat, z, Math.sin(turn) * flat);
    for (const [light, direction] of [[keyLight, sun], [skyLight, dome]]) {
      light.target.position.copy(state.focus);
      light.target.updateMatrixWorld();
      const view = light.shadow.camera, size = state.shadow, away = Math.max(30, size * 2.5);
      light.position.copy(state.focus).addScaledVector(direction, away);
      if (view.right !== size) {
        Object.assign(view, { left: -size, bottom: -size, right: size, top: size, near: 1, far: away * 2 + 10 });
        view.updateProjectionMatrix();
      }
    }
    keyLight.intensity = state.key;
    skyLight.intensity = state.sky;
    ambientLight.intensity = state.ambient;
    keyLight.color.set(state.keyColor);
    skyLight.color.set(state.skyColor);
    ambientLight.color.set(state.skyColor);
    ambientLight.groundColor.set(state.groundColor);
  }

  sampleTime(t, i, samples) {
    return t + i / samples * this.shutter / this.fps;
  }

  glow(from) {
    const { glowA, glowB, blurPass } = this;
    this.brightPass.uniforms.from.value = from;
    this.draw(this.brightPass, glowA);
    for (const spread of [1, 2.6]) {
      for (const [source, target, x, y] of [[glowA, glowB, spread, 0], [glowB, glowA, 0, spread]]) {
        blurPass.uniforms.source.value = source.texture;
        blurPass.uniforms.step.value.set(x / source.width, y / source.height);
        this.draw(blurPass, target);
      }
    }
  }

  // Each sample moves time, lens, light and pixel offset together, so averaging them gives
  // motion blur, depth of field, soft shadows and anti-aliasing in one pass.
  frame(t, update, samples) {
    const { renderer, sampleTarget, sumTarget, state } = this;
    this.clear(sumTarget);
    this.sumPass.uniforms.weight.value = 1 / samples;
    for (let i = 0; i < samples; i++) {
      update(this.sampleTime(t, i, samples));
      const jitter = [2, 3, 5, 7].map(base => halton(i + 1, base));
      this.placeCamera(jitter);
      this.placeLights(jitter);
      this.clear(sampleTarget);
      if (!this.transparent) this.draw(this.backgroundPass, sampleTarget);
      renderer.setRenderTarget(sampleTarget);
      renderer.render(this.scene, this.camera);
      renderer.clearDepth();
      renderer.render(this.hud, this.hudCamera);
      this.draw(this.sumPass, sumTarget);
    }
    const u = this.finishPass.uniforms;
    u.seed.value = Math.round(t * this.fps) % 977;
    u.vignette.value = this.transparent ? 0 : state.vignette;
    u.fade.value = state.fade;
    u.rolloff.value = state.rolloff;
    for (const name of ['bloom', 'saturation', 'contrast', 'exposure']) u[name].value = state[name];
    if (state.bloom) this.glow(state.bloomFrom);
    this.clear(null);
    this.draw(this.finishPass, null);
  }

  pixels() {
    const gl = this.renderer.getContext(), data = new Uint8Array(this.width * this.height * 4);
    gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return data;
  }
}
