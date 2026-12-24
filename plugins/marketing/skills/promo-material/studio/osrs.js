// Old School RuneScape maps and characters written by osrs-export. One tile is one unit, north is -z.
import * as THREE from 'three';
import { clamp, lerp, random } from './engine.js';

const DEGREES = Math.PI / 180, TICK = 0.02, STRIDE = 28, FLOATS = STRIDE / 4;
const WATER = new Set(['t1', 't24', 't25', 't130', 't131', 't132', 't133']);

export const fog = { color: { value: new THREE.Color('#bcdcf5') }, from: { value: 40 }, to: { value: 170 }, most: { value: 0.85 } };
const shared = { uTime: { value: 0 }, uFog: fog.color, uFogFrom: fog.from, uFogTo: fog.to, uFogMost: fog.most };
const film = { pars: '', finish: '' };

// Adds a film's own effect to every surface and the sky. Call it before loading anything.
// pars declares the uniforms. finish edits gl_FragColor and can read vWorld. SKY is defined in the sky.
export function extend({ uniforms = {}, pars = '', finish = '' }) {
  Object.assign(shared, uniforms);
  Object.assign(film, { pars, finish });
}

// Call once at the start of a film. Large scenes need finer shadows than the studio's default.
export function prepare(stage) {
  const { keyLight, skyLight } = stage.engine;
  for (const [light, size] of [[keyLight, 4096], [skyLight, 2048]]) {
    light.shadow.mapSize.set(size, size);
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 0.03;
  }
}

export const setTime = t => { shared.uTime.value = t; };

export const day = {
  key: 4.6, sky: 2.1, ambient: 1.5, softness: 0.025, keyColor: '#ffe9c4', skyColor: '#cfe4ff', groundColor: '#d6c8a2',
  bloom: 0.25, saturation: 1.16, contrast: 1.03,
};
export const night = {
  key: 3.4, sky: 2.4, ambient: 1.9, softness: 0.04, keyColor: '#ffb49a', skyColor: '#a99bff', groundColor: '#7a2c44',
  bloom: 0.45, saturation: 1.15, contrast: 1.02,
};
export const bloodSky = { top: '#12061f', middle: '#4a1030', low: '#b3243a', cloud: '#7a2038', shade: '#24081c', stars: 0.6 };

// Keeps the sun over the camera's shoulder, so the side of the subject we see is lit.
export function sunBehind(turn, side = 42, height = 0.85) {
  const a = (turn + side) * DEGREES;
  return new THREE.Vector3(Math.sin(a), height, Math.cos(a));
}

const WORLD_POSITION = `
  #ifdef USE_INSTANCING
    vWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.)).xyz;
  #else
    vWorld = (modelMatrix * vec4(transformed, 1.)).xyz;
  #endif`;

const FOG = `
  gl_FragColor.rgb = mix(gl_FragColor.rgb, uFog, smoothstep(uFogFrom, uFogTo, length(vWorld - cameraPosition)) * uFogMost);`;

const RIPPLES = `
  vec2 flow = vWorld.xz * .55; float slow = uTime * .5;
  vec2 bend = vec2(sin(flow.y * 1.7 + slow) + sin(flow.x * .9 - slow * .7), cos(flow.x * 1.5 - slow) + sin(flow.y * 1.1 + slow * .6)) * .55;
  vec2 cell = flow * 1.6 + bend, corner = floor(cell); float first = 9., second = 9.;
  for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) {
    vec2 g = vec2(float(a), float(b));
    vec2 r = fract(sin(vec2(dot(corner + g, vec2(127.1, 311.7)), dot(corner + g, vec2(269.5, 183.3)))) * 43758.5453);
    float d = length(g + .5 + .42 * sin(uTime * .6 + 6.28 * r) - fract(cell));
    if (d < first) { second = first; first = d; } else second = min(second, d);
  }
  float crest = (1. - smoothstep(.02, .10, second - first)) * exp(-length(vWorld - cameraPosition) * .02);
  float edge = pow(1. - clamp(normalize(cameraPosition - vWorld).y, 0., 1.), 3.);
  diffuseColor.rgb = mix(vec3(.015, .17, .33), vec3(.03, .34, .50), smoothstep(.1, .9, first));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.45, .70, .90), edge * .6) + crest * .16;`;

const SWAY = `
  float bend = position.y * position.y * 2.2; vec3 root = instanceMatrix[3].xyz;
  transformed.x += bend * (sin(uTime * 2.1 + root.x * .8 + root.z * .5) * .35 + .2);
  transformed.z += bend * cos(uTime * 1.7 + root.z) * .2;`;

const declare = () => `
uniform float uTime, uFogFrom, uFogTo, uFogMost; uniform vec3 uFog;
varying vec3 vWorld;
${film.pars}`;

// Colours in the files are the game's own screen colours, so they are made linear before lighting.
export function surface(options = {}, { vertex = '', fragment = '', alpha = false } = {}) {
  const material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, vertexColors: true, ...options });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, shared);
    const pars = declare() + (alpha ? '\nvarying float vAlpha;' : '');
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${pars}${alpha ? '\nattribute float alpha;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertex}${alpha ? '\nvAlpha = alpha;' : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${WORLD_POSITION}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${pars}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\ndiffuseColor.rgb = pow(diffuseColor.rgb, vec3(2.2));\n${alpha ? 'diffuseColor.a *= vAlpha;' : ''}${fragment}`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>\nif (!isOrthographic) {${FOG}\n${film.finish}}`);
  };
  material.customProgramCacheKey = () => [vertex, fragment, alpha, film.finish].join('|');
  return material;
}

const missing = file => Error(`Could not load ${file}. Export it with osrs-export first.`);

const loader = new THREE.TextureLoader(), textures = new Map();
function texture(key) {
  if (!textures.has(key)) {
    textures.set(key, loader.loadAsync(`/assets/${key}.png`).then(map => {
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.flipY = false;
      map.anisotropy = 8;
      map.colorSpace = THREE.NoColorSpace;
      return map;
    }, () => { throw missing(`${key}.png`); }));
  }
  return textures.get(key);
}

// Keys come from the exporter: g is ground, c is plain colour, a is see-through, t<id> is a game texture.
async function surfaceFor(key) {
  if (WATER.has(key)) return surface({}, { fragment: RIPPLES });
  if (key[0] === 't') return surface({ map: await texture(key), alphaTest: 0.5 });
  if (key === 'a') return surface({ transparent: true, depthWrite: false }, { alpha: true });
  return surface();
}

async function read(file, kind) {
  const response = await fetch(`/assets/${file}`);
  if (!response.ok) throw missing(file);
  return response[kind]();
}

export class Place {
  // skip(x, y, z) leaves out triangles, for example a roof that hides an interior.
  static async load(name, { skip, chunk = 12 } = {}) {
    const [meta, bytes, heights] = await Promise.all([read(`${name}.json`, 'json'), read(`${name}.bin`, 'arrayBuffer'), read(`${name}.height`, 'arrayBuffer')]);
    const place = Object.assign(new Place(), meta, { group: new THREE.Group(), heights: new Float32Array(heights), bytes });
    const floats = new THREE.InterleavedBuffer(new Float32Array(bytes), FLOATS);
    const signed = new THREE.InterleavedBuffer(new Int8Array(bytes), STRIDE), whole = new THREE.InterleavedBuffer(new Uint8Array(bytes), STRIDE);
    const attributes = {
      position: new THREE.InterleavedBufferAttribute(floats, 3, 0),
      normal: new THREE.InterleavedBufferAttribute(signed, 3, 12, true),
      color: new THREE.InterleavedBufferAttribute(whole, 3, 16, true),
      alpha: new THREE.InterleavedBufferAttribute(whole, 1, 19, true),
      uv: new THREE.InterleavedBufferAttribute(floats, 2, 5),
    };
    for (const group of meta.groups) place.addChunks(group, attributes, floats.array, await surfaceFor(group.key), { skip, chunk });
    return place;
  }

  // Splits a group into square chunks, so parts outside the picture are not drawn.
  addChunks({ key, start, count }, attributes, F, material, { skip, chunk }) {
    const { R } = this, width = Math.ceil(2 * R / chunk) + 2, chunks = width * width, triangles = count / 3;
    const cell = new Uint32Array(triangles), sizes = new Uint32Array(chunks + 1), offsets = new Uint32Array(chunks + 1);
    const column = v => clamp(Math.floor((v + R) / chunk) + 1, 0, width - 1);
    for (let i = 0; i < triangles; i++) {
      const o = (start + i * 3) * FLOATS;
      cell[i] = skip?.(F[o], F[o + 1], F[o + 2]) ? chunks : column(F[o + 2]) * width + column(F[o]);
      sizes[cell[i]]++;
    }
    for (let i = 1; i <= chunks; i++) offsets[i] = offsets[i - 1] + sizes[i - 1];
    const index = new Uint32Array(count), next = offsets.slice();
    for (let i = 0; i < triangles; i++) {
      const at = next[cell[i]]++ * 3;
      for (let k = 0; k < 3; k++) index[at + k] = start + i * 3 + k;
    }
    const shared = new THREE.BufferAttribute(index, 1), point = new THREE.Vector3();
    for (let c = 0; c < chunks; c++) {
      if (!sizes[c]) continue;
      const geometry = new THREE.BufferGeometry(), box = new THREE.Box3(), first = offsets[c] * 3, last = first + sizes[c] * 3;
      for (const name in attributes) geometry.setAttribute(name, attributes[name]);
      geometry.setIndex(shared);
      geometry.setDrawRange(first, last - first);
      for (let i = first; i < last; i++) box.expandByPoint(point.fromArray(F, index[i] * FLOATS));
      geometry.boundingBox = box;
      geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = key !== 'a' && !WATER.has(key);
      mesh.receiveShadow = true;
      if (key === 'a') mesh.renderOrder = 2;
      this.group.add(mesh);
    }
  }

  // The scene position of a tile, using the coordinates the wiki and the game show.
  at(tileX, tileY, lift = 0) {
    const x = tileX - this.cx, z = this.cy - tileY;
    return new THREE.Vector3(x, this.height(x, z) + lift, z);
  }

  height(x, z) {
    const { R, heights } = this, size = 2 * R + 1, gx = clamp(x + R, 0, size - 1.001), gy = clamp(R - z, 0, size - 1.001);
    const i = Math.floor(gx), k = Math.floor(gy), row = k * size + i;
    return lerp(lerp(heights[row], heights[row + 1], gx - i), lerp(heights[row + size], heights[row + size + 1], gx - i), gy - k);
  }

  // turn is where the camera stands around its subject, in degrees: 0 is south, 90 is east. Banks and steps can be
  // higher than the subject, so the camera never goes below the ground it stands on.
  orbit(target, { turn, distance, height, lift = 1.2 }) {
    const a = turn * DEGREES, x = target.x + Math.sin(a) * distance, z = target.z + Math.cos(a) * distance;
    return {
      eye: new THREE.Vector3(x, Math.max(target.y + height, this.height(x, z) + 0.25), z),
      look: new THREE.Vector3(target.x, target.y + lift, target.z),
    };
  }

  // Grass on green ground and pebbles on bare ground, coloured by the ground beneath. Amounts are per tile.
  scatter(centre, radius, { seed = 1, grass = 3, stones = 0.5, tall = 0.62 } = {}) {
    const ground = this.groups.find(g => g.key === 'g');
    if (!ground) return;
    const F = new Float32Array(this.bytes), U = new Uint8Array(this.bytes), next = random(seed), blades = [], pebbles = [];
    const turn = new THREE.Quaternion(), angles = new THREE.Euler(), place = new THREE.Vector3(), size = new THREE.Vector3();
    for (let i = ground.start; i < ground.start + ground.count; i += 3) {
      const o = i * FLOATS, away = Math.hypot(F[o] - centre.x, F[o + 2] - centre.z);
      if (away > radius || Math.abs(F[o + 1] - this.height(F[o], F[o + 2])) > 0.3) continue;
      const [a, b, c] = [0, 1, 2].map(k => new THREE.Vector3().fromArray(F, o + k * FLOATS));
      const area = Math.abs((b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)) / 2;
      const [red, green, blue, kind] = U.subarray(i * STRIDE + 16, i * STRIDE + 20);
      const path = kind === 255, grassy = !path && green > red * 0.95 && green > blue * 1.35;
      const thin = 1 - clamp((away / radius - 0.6) / 0.4) * 0.8, wanted = area * (grassy ? grass : path ? stones : stones * 0.6) * thin;
      for (let n = Math.floor(wanted) + (next() < wanted % 1 ? 1 : 0); n > 0; n--) {
        let s = next(), t = next();
        if (s + t > 1) [s, t] = [1 - s, 1 - t];
        place.copy(a).addScaledVector(b.clone().sub(a), s).addScaledVector(c.clone().sub(a), t);
        const patch = 0.5 + 0.5 * Math.sin(place.x * 0.7 + Math.sin(place.z * 0.5) * 2) * Math.cos(place.z * 0.6);
        if (grassy && patch < 0.25 && next() < 0.7) continue;
        const wide = grassy ? (0.5 + next() * 0.6 + patch * 0.5) * tall : 0.03 + next() * next() * 0.13;
        turn.setFromEuler(angles.set(grassy ? 0 : next() * 3, next() * 2 * Math.PI, grassy ? 0 : next() * 3));
        size.set(wide, wide * (grassy ? 0.8 + next() * 0.5 : 0.7), wide);
        const bright = grassy ? 0.85 + next() * 0.4 : 0.8 + next() * 0.35;
        const color = new THREE.Color(...[red, green, blue].map(v => Math.min(1, v / 255 * bright)));
        (grassy ? blades : pebbles).push([new THREE.Matrix4().compose(place, turn, size), color]);
      }
    }
    this.addCopies(tuft(), surface({}, { vertex: SWAY }), blades);
    this.addCopies(pebble(), surface({ flatShading: true }), pebbles);
  }

  addCopies(geometry, material, copies) {
    if (!copies.length) return;
    const mesh = new THREE.InstancedMesh(geometry, material, copies.length);
    copies.forEach(([matrix, color], i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, color);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }
}

function tuft() {
  const points = [], normals = [], colors = [];
  for (let i = 0; i < 6; i++) {
    const a = i * 1.05 + (i % 2) * 0.4, out = 0.05 + (i % 3) * 0.03, lean = 0.1 + (i % 3) * 0.09, half = 0.035, high = 0.26 + (i % 4) * 0.06;
    const x = Math.cos(a), z = Math.sin(a);
    points.push(x * out - z * half, 0, z * out + x * half, x * out + z * half, 0, z * out - x * half, x * (out + lean), high, z * (out + lean));
    for (const shade of [0.62, 0.62, 1.15]) {
      normals.push(x * 0.3, 1, z * 0.3);
      colors.push(shade, shade, shade * 0.85);
    }
  }
  const geometry = new THREE.BufferGeometry();
  for (const [name, values] of [['position', points], ['normal', normals], ['color', colors]]) geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, 3));
  return geometry;
}

function pebble() {
  const geometry = new THREE.DodecahedronGeometry(1, 0);
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(geometry.attributes.position.count * 3).fill(1), 3));
  return geometry;
}

// A face is [a, b, c, colour, texture, alpha, flat, u, v, u, v, u, v].
export class Actor {
  static async load(name) {
    const [meta, bytes] = await Promise.all([read(`${name}.json`, 'json'), read(`${name}.bin`, 'arrayBuffer')]);
    const actor = Object.assign(new Actor(), meta, { data: new Int16Array(bytes), group: new THREE.Group(), meshes: [] }), buckets = new Map();
    meta.faces.forEach((face, i) => {
      const key = face[4] >= 0 ? `t${face[4]}` : face[5] < 255 ? 'a' : 'c';
      buckets.set(key, [...buckets.get(key) ?? [], i]);
    });
    for (const [key, faces] of buckets) {
      const look = key[0] === 't' ? { map: await texture(key), alphaTest: 0.5 } : key === 'a' ? { transparent: true, opacity: 0.6 } : {};
      const mesh = new THREE.Mesh(faceGeometry(meta.faces, faces), surface(look));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      actor.group.add(mesh);
      actor.meshes.push([mesh, faces]);
    }
    actor.points = new Float32Array(meta.vertices * 3);
    actor.normals = new Float32Array(meta.vertices * 3);
    return actor.pose('rest', 0);
  }

  clip(name) {
    if (!this.clips[name]) throw Error(`${this.name} has no clip called ${name}. It has ${Object.keys(this.clips).join(', ')}`);
    return this.clips[name];
  }

  length(name) {
    return this.clip(name).lengths.reduce((sum, ticks) => sum + ticks, 0) * TICK;
  }

  frames(name, seconds, once) {
    const { start, lengths } = this.clip(name), total = this.length(name);
    let left = once ? clamp(seconds, 0, total - 1e-4) : (seconds % total + total) % total, i = 0;
    while (i < lengths.length - 1 && left >= lengths[i] * TICK) left -= lengths[i++] * TICK;
    const next = i + 1 < lengths.length ? i + 1 : once ? i : 0;
    return [start + i, start + next, clamp(left / (lengths[i] * TICK))];
  }

  // pose('wave', seconds), or blend several: pose([clip, seconds, weight, once], ...).
  pose(...layers) {
    if (typeof layers[0] === 'string') layers = [layers];
    const { points, data } = this, size = points.length, sum = layers.reduce((s, [, , weight = 1]) => s + weight, 0);
    points.fill(0);
    for (const [name, seconds, weight = 1, once] of layers) {
      if (!weight) continue;
      const [from, to, part] = this.frames(name, seconds, once), a = from * size, b = to * size, share = weight / sum / 128;
      for (let i = 0; i < size; i++) points[i] += (data[a + i] * (1 - part) + data[b + i] * part) * share;
    }
    this.shade();
    return this;
  }

  // Rounds the lighting over smooth faces while keeping some of the low-poly edge.
  shade() {
    const { points: P, normals: N, faces } = this, flat = new Float32Array(faces.length * 3);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    N.fill(0);
    faces.forEach((face, i) => {
      a.fromArray(P, face[0] * 3);
      b.fromArray(P, face[1] * 3).sub(a);
      c.fromArray(P, face[2] * 3).sub(a);
      b.cross(c).normalize().toArray(flat, i * 3);
      if (!face[6]) for (const v of face.slice(0, 3)) for (let k = 0; k < 3; k++) N[v * 3 + k] += flat[i * 3 + k];
    });
    for (const [mesh, list] of this.meshes) {
      const { position, normal } = mesh.geometry.attributes;
      list.forEach((i, n) => {
        for (let v = 0; v < 3; v++) {
          const to = (n * 3 + v) * 3, from = faces[i][v] * 3;
          for (let k = 0; k < 3; k++) position.array[to + k] = P[from + k];
          a.fromArray(flat, i * 3);
          if (!faces[i][6]) a.multiplyScalar(0.45).add(b.fromArray(N, from).normalize()).normalize();
          a.toArray(normal.array, to);
        }
      });
      position.needsUpdate = normal.needsUpdate = true;
    }
  }

  // turn is in degrees and matches orbit(): an actor turned 90 faces a camera standing at 90.
  place(position, turn = 0, scale = 1) {
    this.group.position.copy(position);
    this.group.rotation.y = turn * DEGREES;
    this.group.scale.setScalar(scale);
    return this;
  }
}

function faceGeometry(all, list) {
  const corners = list.length * 3, color = new Float32Array(corners * 3), uv = new Float32Array(corners * 2), geometry = new THREE.BufferGeometry();
  list.forEach((i, n) => {
    const face = all[i];
    for (let v = 0; v < 3; v++) {
      color.set([face[3] >> 16, face[3] >> 8 & 255, face[3] & 255].map(c => c / 255), (n * 3 + v) * 3);
      if (face.length > 7) uv.set([face[7 + v * 2], face[8 + v * 2]], (n * 3 + v) * 2);
    }
  });
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(corners * 3), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(corners * 3), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

// Puffy clouds on a deep blue sky. amount is how much cloud, from 0 to 1.
export function sky({ top = '#1d6fd8', middle = '#5fb2f2', low = '#c9e6fa', cloud = '#ffffff', shade = '#a9c3e2', amount = 0.5, stars = 0 } = {}) {
  const uniforms = { ...shared, amount: { value: amount }, stars: { value: stars } };
  for (const [name, value] of Object.entries({ top, middle, low, cloud, shade })) uniforms[name] = { value: new THREE.Color(value) };
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms, defines: { SKY: 1 },
    vertexShader: `${declare()}
      varying vec3 ray;
      void main() { ray = position; vWorld = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `${declare()}
      varying vec3 ray; uniform vec3 top, middle, low, cloud, shade; uniform float amount, stars;
      const float ROUND = 20.;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      // Repeats every wrap cells, so the clouds meet without a seam.
      float noise(vec2 p, float wrap) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        float a = mod(i.x, wrap), b = mod(i.x + 1., wrap);
        return mix(mix(hash(vec2(a, i.y)), hash(vec2(b, i.y)), f.x), mix(hash(vec2(a, i.y + 1.)), hash(vec2(b, i.y + 1.)), f.x), f.y);
      }
      float puffs(vec2 p) {
        float size = .5, sum = 0., wrap = ROUND;
        for (int i = 0; i < 5; i++) { sum += size * noise(p, wrap); p = p * 2. + vec2(0., 13.1); wrap *= 2.; size *= .5; }
        return sum;
      }
      void main() {
        vec3 r = normalize(ray); float y = max(r.y, 0.), angle = atan(r.z, r.x);
        vec3 c = mix(mix(low, middle, smoothstep(0., .22, y)), top, smoothstep(.15, .75, y));
        vec2 p = vec2((angle / 6.2831853 + .5) * ROUND + uTime * .012, y * 7.5);
        float base = puffs(p), above = puffs(p + vec2(.05, .16)), edge = 1. - amount;
        float cover = smoothstep(edge, edge + .07, base) * smoothstep(.015, .08, y) * (1. - smoothstep(.55, .9, y));
        c = mix(c, mix(shade, cloud, smoothstep(-.06, .10, base - above + .03)), cover * .96);
        vec2 grid = floor(vec2(angle, r.y) * 220.);
        c += stars * step(.9965, hash(grid)) * (1. - cover) * hash(grid + 3.);
        gl_FragColor = vec4(c, 1.);
        ${film.finish}
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(600, 48, 32), material);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}
