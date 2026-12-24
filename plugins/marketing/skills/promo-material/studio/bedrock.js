import * as THREE from 'three';
import { image, pixelTexture } from './kit.js';

const RADIANS = Math.PI / 180, UV_INSET = 0.02;
const FACES = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];

const euler = (rotation = [0, 0, 0]) => new THREE.Euler(-rotation[0] * RADIANS, -rotation[1] * RADIANS, rotation[2] * RADIANS, 'ZYX');

const readJson = async url => {
  const response = await fetch(url);
  if (!response.ok) throw Error(`Could not load ${url}`);
  return response.json();
};

function boxUv(cube, mirrorBone) {
  const [w, h, d] = cube.size.map(v => Math.floor(v + 1e-6)), [u, v] = cube.uv;
  const faces = {
    px: [u, v + d, d, h], nx: [u + d + w, v + d, d, h],
    py: [u + d + w, v + d, -w, -d], ny: [u + d + 2 * w, v, -w, d],
    pz: [u + 2 * d + w, v + d, w, h], nz: [u + d, v + d, w, h],
  };
  if (cube.mirror ?? mirrorBone) {
    for (const face of Object.values(faces)) {
      face[0] += face[2];
      face[2] *= -1;
    }
    [faces.px, faces.nx] = [faces.nx, faces.px];
  }
  return faces;
}

function faceUv(cube, mirrorBone) {
  if (Array.isArray(cube.uv)) return boxUv(cube, mirrorBone);
  const names = { px: 'west', nx: 'east', py: 'up', ny: 'down', pz: 'south', nz: 'north' };
  return Object.fromEntries(FACES.map(face => {
    const side = cube.uv[names[face]];
    return [face, side ? [...side.uv, ...side.uv_size] : null];
  }));
}

function cubeGeometry(cube, bone, pivot, textureWidth, textureHeight) {
  const inflate = cube.inflate || 0, [ox, oy, oz] = cube.origin, [w, h, d] = cube.size;
  // A cube shrunk past zero turns inside out and is still drawn by the game, so its size keeps its sign.
  const thickness = size => Math.abs(size + 2 * inflate) < 0.002 ? 0.002 : size + 2 * inflate;
  const geometry = new THREE.BoxGeometry(thickness(w), thickness(h), thickness(d));
  const uv = geometry.attributes.uv, faces = faceUv(cube, bone.mirror), index = [];
  FACES.forEach((name, i) => {
    if (!faces[name]) return;
    index.push(...[0, 2, 1, 2, 3, 1].map(corner => i * 4 + corner));
    const [x, y, faceWidth, faceHeight] = faces[name];
    const insetX = Math.sign(faceWidth) * UV_INSET, insetY = Math.sign(faceHeight) * UV_INSET;
    const x0 = x + insetX, x1 = x + faceWidth - insetX, y0 = y + insetY, y1 = y + faceHeight - insetY;
    [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].forEach(([s, t], corner) => uv.setXY(i * 4 + corner, s / textureWidth, 1 - t / textureHeight));
  });
  geometry.setIndex(index);
  const centre = new THREE.Vector3(-(ox + w / 2), oy + h / 2, oz + d / 2);
  const hinge = cube.pivot ? new THREE.Vector3(-cube.pivot[0], cube.pivot[1], cube.pivot[2]) : centre.clone();
  const toBone = hinge.clone().sub(pivot), toHinge = centre.clone().sub(hinge);
  return geometry.applyMatrix4(new THREE.Matrix4().makeTranslation(toBone)
    .multiply(new THREE.Matrix4().makeRotationFromEuler(euler(cube.rotation)))
    .multiply(new THREE.Matrix4().makeTranslation(toHinge)));
}

function buildBones(geometry, material, hidden) {
  const { texture_width: width, texture_height: height } = geometry.description;
  const root = new THREE.Group(), bones = {};
  for (const bone of geometry.bones) {
    const [x, y, z] = bone.pivot || [0, 0, 0];
    bones[bone.name] = { group: new THREE.Group(), pivot: new THREE.Vector3(-x, y, z), rest: euler(bone.rotation) };
  }
  for (const bone of geometry.bones) {
    const node = bones[bone.name], parent = bones[bone.parent];
    node.position = node.pivot.clone().sub(parent ? parent.pivot : new THREE.Vector3());
    node.group.position.copy(node.position);
    node.group.rotation.copy(node.rest);
    (parent ? parent.group : root).add(node.group);
    if (hidden.includes(bone.name)) continue;
    for (const cube of bone.cubes || []) {
      const mesh = new THREE.Mesh(cubeGeometry(cube, bone, node.pivot, width, height), material);
      mesh.castShadow = mesh.receiveShadow = true;
      node.group.add(mesh);
    }
  }
  return { root, bones };
}

function numbers(value) {
  const list = (Array.isArray(value) ? value : [value, value, value]).map(Number);
  if (list.some(Number.isNaN)) throw Error(`Animation expressions are not supported: ${JSON.stringify(value)}`);
  return list;
}

const keyValue = key => numbers(key.post?.vector ?? key.post ?? key.vector ?? key);

function sample(channel, t) {
  if (typeof channel !== 'object' || Array.isArray(channel)) return numbers(channel);
  if (channel.vector) return numbers(channel.vector);
  const keys = Object.entries(channel).map(([time, key]) => [Number(time), keyValue(key), key.lerp_mode]).sort((a, b) => a[0] - b[0]);
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys.at(-1)[0]) return keys.at(-1)[1];
  const i = keys.findIndex(([time]) => time >= t) - 1;
  const [start, from, modeFrom] = keys[i], [end, to, modeTo] = keys[i + 1], f = (t - start) / (end - start);
  if (modeFrom !== 'catmullrom' && modeTo !== 'catmullrom') return from.map((value, axis) => value + (to[axis] - value) * f);
  const before = keys[Math.max(0, i - 1)][1], after = keys[Math.min(keys.length - 1, i + 2)][1];
  return from.map((a, axis) => {
    const p = before[axis], b = to[axis], n = after[axis];
    return 0.5 * (2 * a + (b - p) * f + (2 * p - 5 * a + 4 * b - n) * f * f + (3 * a - p - 3 * b + n) * f * f * f);
  });
}

function poseBones(bones, animations, layers) {
  for (const [name, node] of Object.entries(bones)) {
    const rotation = [0, 0, 0], position = [0, 0, 0], scale = [1, 1, 1];
    for (const [clip, seconds, weight = 1] of layers) {
      const animation = animations[clip];
      if (!animation) throw Error(`No clip called "${clip}"`);
      const channels = animation.bones?.[name];
      if (!channels || weight <= 0) continue;
      const length = animation.animation_length || 0;
      const t = length && animation.loop === true ? ((seconds % length) + length) % length : Math.min(Math.max(seconds, 0), length);
      if (channels.rotation) sample(channels.rotation, t).forEach((value, axis) => { rotation[axis] += value * weight; });
      if (channels.position) sample(channels.position, t).forEach((value, axis) => { position[axis] += value * weight; });
      if (channels.scale) sample(channels.scale, t).forEach((value, axis) => { scale[axis] *= 1 + (value - 1) * weight; });
    }
    node.group.rotation.set(node.rest.x - rotation[0] * RADIANS, node.rest.y - rotation[1] * RADIANS, node.rest.z + rotation[2] * RADIANS, 'ZYX');
    node.group.position.set(node.position.x - position[0], node.position.y + position[1], node.position.z + position[2]);
    node.group.scale.set(...scale);
  }
}

export async function bedrockModel({ geometry, texture, animations, hidden = [], height = null }) {
  const source = (await readJson(geometry))['minecraft:geometry'][0];
  const clips = animations ? (await readJson(animations)).animations : {};
  const material = new THREE.MeshStandardMaterial({ map: pixelTexture(await image(texture)), roughness: 0.92, alphaTest: 0.5, side: THREE.DoubleSide });
  const { root, bones } = buildBones(source, material, hidden);
  const group = new THREE.Group();
  root.scale.setScalar(1 / 16);
  root.rotation.y = Math.PI;
  if (height) {
    const box = new THREE.Box3().setFromObject(root);
    root.scale.multiplyScalar(height / (box.max.y - box.min.y));
  }
  group.add(root);
  return { group, bones, material, clips: Object.keys(clips), play: (...layers) => poseBones(bones, clips, layers) };
}
