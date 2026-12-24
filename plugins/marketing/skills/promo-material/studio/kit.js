import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clamp, ease, progress, random } from './engine.js';

const GLYPH_SIZE = 240, GLYPH_MARGIN = 40;
const glyphs = new Map();
const measure = document.createElement('canvas').getContext('2d');
let family = 'sans-serif';
export const setFont = name => { family = name; };

let frameStart = 0;
export const setFrameStart = t => { frameStart = t; };

function canvas(width, height) {
  const element = document.createElement('canvas');
  element.width = Math.ceil(width);
  element.height = Math.ceil(height);
  return [element, element.getContext('2d')];
}

export const image = url => new Promise((resolve, reject) => {
  const element = new Image();
  element.onload = () => resolve(element);
  element.onerror = () => reject(Error(`Could not load ${url}`));
  element.src = url;
});

export function pictureTexture(source) {
  const texture = new THREE.CanvasTexture(source);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function pixelTexture(source) {
  const texture = pictureTexture(source);
  texture.magFilter = texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  return texture;
}

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const isEmoji = character => /\p{Emoji_Presentation}|\uFE0F/u.test(character);

const flat = options => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, ...options });

function glyph(character, weight, stroke = 0) {
  const key = `${family}/${character}${weight}/${stroke}`;
  if (glyphs.has(key)) return glyphs.get(key);
  const font = `${weight} ${GLYPH_SIZE}px "${family}"`;
  measure.font = font;
  const [element, context] = canvas(measure.measureText(character).width + GLYPH_MARGIN * 2, GLYPH_SIZE * 1.5);
  context.font = font;
  context.fillStyle = '#fff';
  context.fillText(character, GLYPH_MARGIN, GLYPH_SIZE * 1.1);
  if (stroke) {
    Object.assign(context, { strokeStyle: '#fff', lineWidth: stroke * 2 * GLYPH_SIZE, lineJoin: 'round' });
    context.strokeText(character, GLYPH_MARGIN, GLYPH_SIZE * 1.1);
  }
  const texture = pictureTexture(element);
  const result = { texture, width: element.width, height: element.height };
  glyphs.set(key, result);
  return result;
}

function glyphMaterial(texture, color, depthTest, ownColors = false) {
  const material = flat({ color, depthTest });
  material.onBeforeCompile = shader => {
    shader.uniforms.glyph = { value: texture };
    shader.uniforms.ownColors = { value: Number(ownColors) };
    shader.vertexShader = shader.vertexShader.replace('void main() {', 'varying vec2 vGlyph; void main() { vGlyph = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'varying vec2 vGlyph; uniform sampler2D glyph; uniform float ownColors; void main() {')
      .replace('#include <map_fragment>', 'vec4 ink = texture2D(glyph, vGlyph); diffuseColor = vec4(mix(diffuseColor.rgb, ink.rgb, ownColors), diffuseColor.a * ink.a);');
  };
  return material;
}

const MAX_OUTLINE = GLYPH_MARGIN / GLYPH_SIZE;

// outline: { color, width }, with width as a share of the text size.
export function text(string, { size = 1, weight = 600, color = '#1b1916', tracking = -0.035, align = 'center', depth = false, outline = null, bleed = false } = {}) {
  if (outline?.width > MAX_OUTLINE) throw Error(`An outline can be at most ${MAX_OUTLINE.toFixed(2)} of the text size`);
  const group = new THREE.Group(), scale = size / GLYPH_SIZE;
  measure.font = `${weight} ${GLYPH_SIZE}px "${family}"`;
  const letters = [...GRAPHEMES.segment(string)];
  const offset = count => measure.measureText(string.slice(0, letters[count]?.index)).width + count * tracking * GLYPH_SIZE;
  const total = offset(letters.length) - tracking * GLYPH_SIZE;
  const shift = { left: 0, center: total / 2, right: total }[align];
  const characters = [];
  letters.forEach(({ segment: letter }, i) => {
    if (letter === ' ') return;
    const emoji = isEmoji(letter), { texture, width, height } = glyph(letter, weight);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width * scale, height * scale), glyphMaterial(texture, color, depth, emoji));
    mesh.userData.x = (offset(i) - GLYPH_MARGIN + width / 2 - shift) * scale;
    mesh.userData.y = (GLYPH_SIZE * (1.1 - 0.355) - height / 2) * scale;
    mesh.position.set(mesh.userData.x, mesh.userData.y, 0);
    mesh.renderOrder = 5;
    mesh.frustumCulled = false;
    if (outline && !emoji) {
      const under = new THREE.Mesh(mesh.geometry, glyphMaterial(glyph(letter, weight, outline.width).texture, outline.color, depth));
      under.renderOrder = 4;
      under.frustumCulled = false;
      mesh.add(under);
    }
    group.add(mesh);
    characters.push(mesh);
  });
  const setOpacity = (mesh, opacity) => {
    mesh.material.opacity = opacity;
    mesh.children.forEach(under => { under.material.opacity = opacity; });
  };
  Object.assign(group, { characters, string, bleed, width: total * scale });
  group.bounds = { left: -shift * scale, right: (total - shift) * scale, top: size * 0.36, bottom: -size * 0.36 };
  group.fit = maximum => { group.scale.setScalar(Math.min(1, maximum / group.width)); return group; };
  group.recolor = value => { characters.forEach(mesh => mesh.material.color.set(value)); return group; };
  group.fade = alpha => { characters.forEach(mesh => setOpacity(mesh, alpha)); group.visible = alpha > 0.002; return group; };
  group.reveal = (t, start, { stagger = 0.018, duration = 0.42, rise = 0.55, out = Infinity, outDuration = 0.16 } = {}) => {
    group.visible = t >= start && t < out + outDuration;
    characters.forEach((mesh, i) => {
      const shown = ease.expo(clamp((t - start - i * stagger) / duration)), gone = clamp((t - out) / outDuration) ** 2;
      mesh.position.y = mesh.userData.y - size * rise * (1 - shown) + size * 0.35 * gone;
      setOpacity(mesh, clamp(shown * 1.6) * (1 - gone));
    });
    return group;
  };
  return group;
}

const POP_PEAK = 1.03;

// Word by word captions for a spoken line. Word times are shared out by length across the line.
export function captions({ text: string, at, end, next = Infinity }, { size = 96, width = 800, weight = 800, words = 4, color = '#ffffff', highlight = '#ffd23f', outline = { color: '#111111', width: 0.09 }, hold = 0.3 } = {}) {
  const group = new THREE.Group(), all = string.split(/\s+/).filter(Boolean), letters = all.reduce((sum, word) => sum + word.length, 0);
  const pages = [], room = width / POP_PEAK;
  let spoken = 0, page = null;
  for (const word of all) {
    if (!page) pages.push(page = { words: [], group: new THREE.Group() });
    const label = text(word, { size, weight, color, outline });
    page.words.push({ label, from: at + (end - at) * spoken / letters });
    spoken += word.length;
    if (page.words.length === words || /[.!?,:]$/.test(word)) page = null;
  }
  for (const { words: entries, group: sheet } of pages) {
    const rows = [], gap = size * 0.24;
    for (const { label } of entries) {
      let row = rows.at(-1);
      if (!row || row.width + gap + label.width > room) rows.push(row = { labels: [], width: -gap });
      row.labels.push(label);
      row.width += gap + label.width;
    }
    rows.forEach((row, i) => {
      let x = -row.width / 2;
      for (const label of row.labels) {
        label.position.set(x + label.width / 2, ((rows.length - 1) / 2 - i) * size * 1.12, 0);
        x += label.width + gap;
        sheet.add(label);
      }
    });
    sheet.fitted = Math.min(1, room / Math.max(...rows.map(row => row.width)));
    group.add(sheet);
  }
  group.at = t => pages.forEach(({ words: entries, group: sheet }, i) => {
    const from = entries[0].from, to = pages[i + 1]?.words[0].from ?? Math.min(next, end + hold);
    // Words swap between frames, never inside one, or motion blur would show both at once.
    sheet.visible = frameStart >= from && frameStart < to;
    sheet.scale.setScalar(sheet.fitted * (0.8 + 0.2 * ease.back(progress(t, from, from + 0.12))));
    entries.forEach(({ label, from: start }, j) => label.recolor(frameStart >= start && frameStart < (entries[j + 1]?.from ?? to) ? highlight : color));
  });
  return group;
}

const loading = new Set();
export const footageReady = () => Promise.all(loading);

const FRAMES_KEPT = 40;

// Plays a clip named in promo.json's "footage". Call at(seconds) with a time in the clip, not in the film.
export async function footage(name) {
  const folder = `/.work/footage/${name}`, response = await fetch(`${folder}/info.json`);
  if (!response.ok) throw Error(`promo.json has no footage called "${name}"`);
  const { fps, count, width, height } = await response.json(), frames = new Map();
  const load = index => {
    const frame = { texture: null };
    frames.set(index, frame);
    const work = image(`${folder}/${String(index + 1).padStart(6, '0')}.jpg`).then(picture => {
      frame.texture = pictureTexture(picture);
      loading.delete(work);
    });
    loading.add(work);
    for (const [old, { texture }] of frames) {
      if (frames.size <= FRAMES_KEPT) break;
      if (texture) { texture.dispose(); frames.delete(old); }
    }
    return frame;
  };
  const material = new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false });
  const materials = [material];
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  const view = { x: 0.5, y: 0.5, zoom: 1 };
  const crop = () => {
    if (!material.map) return;
    const shape = mesh.scale.x / mesh.scale.y / (width / height);
    const across = Math.min(1, shape) / view.zoom, down = Math.min(1, 1 / shape) / view.zoom;
    material.map.repeat.set(across, down);
    material.map.offset.set(clamp(view.x - across / 2, 0, 1 - across), clamp(1 - view.y - down / 2, 0, 1 - down));
  };
  return Object.assign(mesh, {
    seconds: count / fps, pixels: { width, height },
    show(target) { materials.push(target); },
    fill(w, h) { mesh.scale.set(w, h, 1); return mesh; },
    // x and y are the centre of the crop, from 0 at the top left to 1 at the bottom right.
    look(x, y, zoom = 1) { Object.assign(view, { x, y, zoom }); crop(); return mesh; },
    at(seconds) {
      if (seconds < -1e-6 || seconds > count / fps + 1e-6) throw Error(`Footage "${name}" has no ${seconds.toFixed(2)} s: it lasts ${(count / fps).toFixed(2)} s`);
      const index = Math.min(count - 1, Math.floor(seconds * fps + 1e-4)), frame = frames.get(index) ?? load(index);
      if (frame.texture) {
        for (const target of materials) {
          if (!target.map) target.needsUpdate = true;
          target.map = frame.texture;
        }
        crop();
      }
      return mesh;
    },
  });
}

export function drawing(width, height, paint, resolution = 3) {
  const [element, context] = canvas(width * resolution, height * resolution);
  context.scale(resolution, resolution);
  paint(context, width, height, family);
  return element;
}

// source is a picture, a drawing or a footage clip.
export function card(source, { width = 4, radius = 0.16, shadow = 0.35 } = {}) {
  const size = source.pixels ?? source, height = width * size.height / size.width, group = new THREE.Group();
  const shape = new THREE.Shape(), x = width / 2, y = height / 2, r = Math.min(radius, x, y);
  shape.moveTo(-x + r, -y);
  shape.lineTo(x - r, -y);
  shape.absarc(x - r, -y + r, r, -Math.PI / 2, 0);
  shape.lineTo(x, y - r);
  shape.absarc(x - r, y - r, r, 0, Math.PI / 2);
  shape.lineTo(-x + r, y);
  shape.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI);
  shape.lineTo(-x, -y + r);
  shape.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5);
  const geometry = new THREE.ShapeGeometry(shape, 16), uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / width + 0.5, uv.getY(i) / height + 0.5);
  const face = new THREE.Mesh(geometry, flat({ map: source.pixels ? null : pictureTexture(source), depthWrite: true }));
  if (source.pixels) source.fill(width, height).show(face.material);
  const glow = drawing(256, 256, context => {
    context.filter = 'blur(16px)';
    context.fillStyle = '#000';
    context.fillRect(48, 48, 160, 160);
  }, 1);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(width * 1.6, height * 1.6), flat({ map: pictureTexture(glow), opacity: shadow }));
  back.position.set(0, -height * 0.05, -0.04);
  group.add(back, face);
  group.width = width;
  group.height = height;
  group.fade = alpha => { face.material.opacity = alpha; back.material.opacity = alpha * shadow; group.visible = alpha > 0.002; return group; };
  return group;
}

export function cursor(size = 0.4) {
  const picture = drawing(25.6, 25.6, context => {
    context.beginPath();
    [[4, 2], [4, 19], [8.3, 15.2], [11, 21.5], [13.8, 20.3], [11.1, 14.2], [17, 14.2]].forEach(point => context.lineTo(...point));
    context.closePath();
    Object.assign(context, { fillStyle: '#111', strokeStyle: '#fff', lineWidth: 1.8, lineJoin: 'round' });
    context.stroke();
    context.fill();
  }, 10);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), flat({ map: pictureTexture(picture), depthTest: false }));
  mesh.geometry.translate(size * 0.34, -size * 0.42, 0);
  mesh.renderOrder = 9;
  return mesh;
}

export function floor(opacity = 0.38, color = '#3a2c22') {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity, color }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  mesh.renderOrder = -1;
  return mesh;
}

export function block(width, height, depth, { color = '#ffffff', radius = 0.12, roughness = 0.55 } = {}) {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(width, height, depth, 6, radius), new THREE.MeshStandardMaterial({ color, roughness, shadowSide: THREE.FrontSide }));
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

export function voxels(cells, size = 1, { roughness = 0.95, shadow = true } = {}) {
  const next = random(7);
  const noise = drawing(16, 16, context => {
    for (let i = 0; i < 256; i++) {
      const shade = 215 + Math.floor(next() * 5) * 10;
      context.fillStyle = `rgb(${shade},${shade},${shade})`;
      context.fillRect(i % 16, Math.floor(i / 16), 1, 1);
    }
  }, 1);
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshStandardMaterial({ map: pixelTexture(noise), roughness }), cells.length);
  const matrix = new THREE.Matrix4(), tint = new THREE.Color();
  cells.forEach(([x, y, z, color, scaleX = 1, scaleY = 1, scaleZ = 1], i) => {
    mesh.setMatrixAt(i, matrix.makeScale(scaleX, scaleY, scaleZ).setPosition(x * size, y * size, z * size));
    mesh.setColorAt(i, tint.set(color));
  });
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

export class Rope {
  constructor(color, segments = 48) {
    this.segments = segments;
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color, roughness: 0.7 }));
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
  }

  set(pointAt, radius = 0.022) {
    const points = Array.from({ length: this.segments + 1 }, (_, i) => pointAt(i / this.segments));
    this.mesh.geometry.dispose();
    this.mesh.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), this.segments, radius, 6, false);
  }
}

export class Burst {
  constructor(count, size, colors, seed = 1) {
    const next = random(seed), tint = new THREE.Color();
    this.pieces = Array.from({ length: count }, () => ({
      velocity: [(next() - 0.5) * 2, next() * 1.3 - 0.2, (next() - 0.5) * 2],
      scale: 0.4 + next(), angle: next() * 6, spin: (next() - 0.5) * 14,
    }));
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshStandardMaterial({ roughness: 0.8 }), count);
    this.pieces.forEach((_, i) => this.mesh.setColorAt(i, tint.set(colors[i % colors.length])));
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.placer = new THREE.Object3D();
  }

  at(age, origin, { speed = 4, gravity = 6, life = 1, ground = 0.03 } = {}) {
    this.mesh.visible = age > 0 && age < life;
    if (!this.mesh.visible) return;
    const travel = (1 - Math.exp(-2.2 * age)) / 2.2 * speed;
    this.pieces.forEach(({ velocity: [x, y, z], scale, angle, spin }, i) => {
      this.placer.position.set(origin.x + x * travel, Math.max(ground, origin.y + y * travel - gravity * age * age / 2), origin.z + z * travel);
      this.placer.rotation.set(angle + spin * age, angle * 2 + spin * age, 0);
      this.placer.scale.setScalar(scale * (1 - Math.pow(age / life, 3)));
      this.placer.updateMatrix();
      this.mesh.setMatrixAt(i, this.placer.matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export async function gltfModel(url) {
  const { scene, animations } = await new GLTFLoader().loadAsync(url);
  scene.traverse(node => { if (node.isMesh) node.castShadow = node.receiveShadow = true; });
  const mixer = new THREE.AnimationMixer(scene);
  const actions = Object.fromEntries(animations.map(clip => [clip.name, mixer.clipAction(clip)]));
  return {
    group: scene,
    clips: Object.keys(actions),
    play(name, seconds) {
      if (!actions[name]) throw Error(`No clip called "${name}"`);
      mixer.stopAllAction();
      actions[name].play();
      mixer.setTime(seconds);
    },
  };
}
