// The whole of Gielinor from above, and clouds to fly through. Needs maps written by the exporter's `aerial` job.
import * as THREE from 'three';
import { clamp, ease, lerp, random } from './engine.js';
import { drawing, image, pictureTexture } from './kit.js';

const STEP = 2;

const puffs = [];
// A flat-bottomed cloud, drawn once for each kind.
function puff(kind) {
  return puffs[kind] ??= pictureTexture(drawing(512, 256, c => {
    const next = random(11 + kind * 7), heaps = Array.from({ length: 4 + kind }, () => [130 + next() * 250, 150 + next() * 30, 38 + next() * 44]);
    const dots = heaps.flatMap(([x, y, size]) => Array.from({ length: 34 }, () => {
      const a = next() * 6.28, r = Math.sqrt(next());
      return [x + Math.cos(a) * r * size * 1.5, y + Math.sin(a) * r * size * 0.75, size * (0.28 + next() * 0.36)];
    }));
    for (const [tone, dx, dy, grow] of [['150,178,214', 0, 9, 1.05], ['214,228,245', 0, 2, 1], ['255,255,255', -5, -9, 0.82]]) {
      for (const [x, y, size] of dots) {
        const r = size * grow, g = c.createRadialGradient(x + dx, y + dy, r * 0.25, x + dx, y + dy, r);
        g.addColorStop(0, `rgba(${tone},.62)`);
        g.addColorStop(0.6, `rgba(${tone},.34)`);
        g.addColorStop(1, `rgba(${tone},0)`);
        c.fillStyle = g;
        c.fillRect(0, 0, 512, 256);
      }
    }
  }, 1));
}

async function strip(name, info, centre, uniforms) {
  const [heights, picture] = await Promise.all([fetch(`/assets/${name}.height`).then(r => r.arrayBuffer()).then(b => new Uint8Array(b)), image(`/assets/${name}.png`)]);
  const across = info.across * 64, down = info.down * 64, w = across / STEP, h = down / STEP, wide = across * 2, tall = down * 2;
  const positions = new Float32Array((w + 1) * (h + 1) * 3), uvs = new Float32Array((w + 1) * (h + 1) * 2), index = new Uint32Array(w * h * 6);
  for (let y = 0, n = 0; y <= h; y++) for (let x = 0; x <= w; x++, n++) {
    const px = Math.min(wide - 1, x * STEP * 2), py = Math.min(tall - 1, y * STEP * 2);
    positions.set([info.x + x * STEP - centre[0], Math.max(-1, heights[py * wide + px] / 4 - 8), centre[1] - info.y - down + y * STEP], n * 3);
    uvs.set([x / w, 1 - y / h], n * 2);
  }
  for (let y = 0, n = 0; y < h; y++) for (let x = 0; x < w; x++, n += 6) {
    const a = y * (w + 1) + x, c = a + w + 1;
    index.set([a, c, a + 1, a + 1, c, c + 1], n);
  }
  const geometry = new THREE.BufferGeometry(), map = pictureTexture(picture);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  map.anisotropy = 16;
  return new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, ...uniforms },
    vertexShader: 'varying vec2 u; varying vec3 w; void main() { u = uv; w = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }',
    fragmentShader: `varying vec2 u; varying vec3 w; uniform sampler2D map; uniform vec3 warm, haze; uniform float time, hazeFrom, hazeTo;
      void main() {
        vec3 c = texture2D(map, u).rgb;
        float sea = smoothstep(.0, .12, (c.b - max(c.r * 1.25, c.g * .82)) / (c.b + .02));
        float wave = sin(w.x * .11 + time * 1.3 + sin(w.z * .07) * 2.) * sin(w.z * .13 - time + sin(w.x * .05) * 2.);
        vec3 deep = mix(vec3(.008, .10, .27), vec3(.02, .34, .52), smoothstep(.05, .22, c.g)) + pow(max(wave, 0.), 5.) * vec3(.05, .10, .13);
        c = mix(c * 1.6, deep + c * .35, sea) * warm;
        c = mix(c, haze, smoothstep(hazeFrom, hazeTo, length(w - cameraPosition)) * .9);
        gl_FragColor = vec4(c, 1.);
      }`,
  }));
}

// names are aerial jobs, side by side. centre is the game tile at the middle of the scene.
// towns is { name: [x, y] } and makeLabel turns a name into a text group from kit.js, one unit tall.
export async function overworld(names, { centre = [2560, 3264], towns = {}, makeLabel = null, clouds = 130 } = {}) {
  const uniforms = { time: { value: 0 }, warm: { value: new THREE.Color('#ffffff') }, haze: { value: new THREE.Color('#a9d4f5') }, hazeFrom: { value: 700 }, hazeTo: { value: 3200 } };
  const group = new THREE.Group(), next = random(77), infos = await Promise.all(names.map(name => fetch(`/assets/${name}.json`).then(r => r.json())));
  group.add(...await Promise.all(names.map((name, i) => strip(name, infos[i], centre, uniforms))));
  const at = ([x, y], height = 0) => new THREE.Vector3(x - centre[0], height, centre[1] - y);
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(30000, 30000).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms, vertexShader: 'varying vec3 w; void main() { w = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }',
    fragmentShader: 'varying vec3 w; uniform vec3 warm, haze; uniform float hazeFrom, hazeTo; void main() { gl_FragColor = vec4(mix(vec3(.02, .13, .31) * warm, haze, smoothstep(hazeFrom, hazeTo, length(w - cameraPosition)) * .9), 1.); }',
  }));
  sea.position.y = -9;
  group.add(sea);
  const wisps = Array.from({ length: clouds }, (_, i) => {
    const size = 60 + next() * 120, place = [(next() - 0.5) * 3400, 75 + next() * 70, (next() - 0.5) * 2000];
    const cloud = new THREE.Mesh(new THREE.PlaneGeometry(size * 2, size), new THREE.MeshBasicMaterial({ map: puff(i % 4), transparent: true, depthWrite: false }));
    const dark = new THREE.Mesh(new THREE.PlaneGeometry(size * 1.7, size * 1.1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: puff(i % 4), color: '#000814', transparent: true, depthWrite: false, depthTest: false }));
    cloud.position.set(...place);
    dark.position.set(place[0] + 55, 5, place[2] + 45);
    dark.renderOrder = 2;
    cloud.renderOrder = 3;
    group.add(dark, cloud);
    return [cloud, dark, place[0], 2 + next() * 3];
  });
  const labels = makeLabel ? Object.entries(towns).map(([name, tile]) => {
    const label = makeLabel(name);
    label.position.copy(at(tile, 26));
    // Only the meshes: a group's own order would lift the whole label above the clouds.
    label.traverse(n => { if (n.isMesh) n.renderOrder = n.renderOrder === 5 ? 2.6 : 2.5; });
    group.add(label);
    return label;
  }) : [];
  // eye and look are scene positions. names is how strongly the town names show.
  const fly = (stage, t, eye, look, { names: strength = 1, size = 0.044, warm = '#ffffff', haze = '#a9d4f5', cloud: thick = 0.95 } = {}) => {
    uniforms.time.value = t;
    uniforms.warm.value.set(warm);
    uniforms.haze.value.set(haze);
    uniforms.hazeFrom.value = Math.max(700, eye.y * 1.35);
    uniforms.hazeTo.value = Math.max(3200, eye.y * 3.6);
    const direction = look.clone().sub(eye).normalize(), facing = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(eye, look, new THREE.Vector3(0, 1, 0)));
    for (const [cloud, dark, x, speed] of wisps) {
      cloud.position.x = x + t * speed;
      dark.position.x = cloud.position.x + 55;
      cloud.quaternion.copy(facing);
      const away = cloud.position.clone().sub(eye).dot(direction);
      cloud.material.opacity = thick * clamp((away - 70) / 260) * lerp(1, 0.5, clamp(eye.y / 1400));
      cloud.visible = cloud.material.opacity > 0.01;
      dark.material.opacity = 0.34 * thick;
    }
    for (const label of labels) {
      const away = Math.max(1, label.position.distanceTo(eye));
      label.quaternion.copy(facing);
      label.scale.setScalar(size * Math.min(away, 1500) ** 0.93);
      label.fade(strength * clamp((away - 60) / 80) * clamp((1700 - away) / 500));
    }
    Object.assign(stage.engine.camera, { near: 1, far: 9000 });
    Object.assign(stage.state, { eye, look, fov: 45, bloom: 0.22, saturation: 1.14, contrast: 1.02, shadow: 1, key: 0, sky: 0 });
  };
  // A flight between two tiles: climb, cross the map, dive. Give the result 0 to 1 for [eye, look].
  const hop = (a, b, peak) => {
    const from = at(a), to = at(b), way = to.clone().sub(from).normalize();
    return k => {
      const high = 55 + peak * Math.sin(Math.PI * clamp(k, 0.0001, 0.9999)) ** 0.8, ground = from.clone().lerp(to, lerp(k, ease.inOut(k), 0.75));
      return [ground.clone().addScaledVector(way, -high * 0.75).setY(high), ground.clone().addScaledVector(way, high * 0.35).setY(0)];
    };
  };
  return { group, at, fly, hop };
}

const BANKS = `
  varying vec2 v; uniform float x, along; uniform vec3 light, shade;
  const float LAYERS = 7.;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y); }
  float puffs(vec2 p) { float sum = 0., size = .5; for (int i = 0; i < 5; i++) { sum += size * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.7; size *= .5; } return sum; }
  void main() {
    vec2 p = (v - .5) * vec2(1.7778, 1.);
    float near = 1. - abs(x), edge = mix(.80, .27, pow(smoothstep(0., 1., near), 1.9)), travel = along * 3.4;
    vec3 colour = vec3(0.); float solid = 0.;
    // Far to near. Each bank grows as it comes closer and thins out just before it passes the lens.
    for (float j = 0.; j < LAYERS; j++) {
      float id = j - floor(travel), f = (j + fract(travel)) / LAYERS, size = 5.2 * pow(.13, f);
      vec2 at = p * size + vec2(hash(vec2(id, 3.)), hash(vec2(id, 8.))) * 60.;
      float d = puffs(at), high = puffs(at + vec2(-.10, .20));
      float a = smoothstep(edge, edge + mix(.10, .30, f), d) * smoothstep(0., .16, f) * (1. - smoothstep(.80, 1., f));
      vec3 lit = mix(shade, light, smoothstep(-.10, .13, d - high)) * mix(.86, 1.04, f);
      colour = mix(colour, lit, a); solid = solid + a * (1. - solid);
    }
    float full = smoothstep(.90, .97, near);
    colour = mix(colour, mix(shade, light, .55 + .45 * puffs(p * 1.3 + along)), full * (1. - solid)); solid = max(solid, full);
    gl_FragColor = vec4(colour / max(solid, .001), solid);
  }`;

const REACH = 0.4;

// Clouds that rush past the lens and hide a cut. cuts is [[time, direction]], where 1 dives and -1 climbs.
// Add it to the overlay of the shots on both sides of the cut, with the same time, and call update(t).
export function cloudDive(cuts, { light = '#ffffff', shade = '#9dbbe0' } = {}) {
  const uniforms = { x: { value: 0 }, along: { value: 0 }, light: { value: new THREE.Color(light) }, shade: { value: new THREE.Color(shade) } };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1920, 1080), new THREE.ShaderMaterial({
    uniforms, transparent: true, depthTest: false, depthWrite: false, fragmentShader: BANKS,
    vertexShader: 'varying vec2 v; void main() { v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  }));
  mesh.renderOrder = 20;
  mesh.update = t => {
    const cut = cuts.find(([at]) => Math.abs(t - at) < REACH);
    mesh.visible = Boolean(cut);
    if (!cut) return;
    uniforms.x.value = (t - cut[0]) / REACH;
    uniforms.along.value = cut[1] * (t - cut[0]) * 2.1 + 40 + cut[0] * 1.7;
  };
  return mesh;
}
