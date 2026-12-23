import * as THREE from 'three';
import { Engine } from './engine.js';
import { fingerprint } from './fingerprint.js';
import { footageReady, setFont, setFrameStart } from './kit.js';

const readJson = async url => {
  const response = await fetch(url);
  return response.ok ? response.json() : null;
};

async function loadFont({ family, file }) {
  const face = new FontFace(family, `url(${file})`, { weight: '100 900' });
  document.fonts.add(await face.load());
  setFont(family);
}

const LETTERS_PER_SECOND = 15;

async function loadLines(folder, script) {
  const spoken = await readJson(`${folder}/cues.json`) || {};
  return Object.fromEntries((script.lines || []).map(({ name, text, at }, i, all) => {
    const next = all[i + 1]?.at ?? script.duration;
    return [name, { text, at, end: Math.min(next, at + text.length / LETTERS_PER_SECOND), next, ...spoken[name] }];
  }));
}

const visible = node => !node || (node.visible && visible(node.parent));

function textOutside(overlay, safe) {
  const found = [], corner = new THREE.Vector3();
  overlay.traverse(node => {
    if (!node.bounds || node.bleed || !visible(node) || !node.characters.length || node.characters.some(mesh => mesh.material.opacity < 0.95)) return;
    node.updateWorldMatrix(true, false);
    const { left, right, top, bottom } = node.bounds;
    const a = corner.set(left, bottom, 0).applyMatrix4(node.matrixWorld).clone(), b = corner.set(right, top, 0).applyMatrix4(node.matrixWorld);
    if (a.x < safe.left - 1 || b.x > safe.right + 1 || a.y < safe.bottom - 1 || b.y > safe.top + 1) found.push(node.string);
  });
  return found;
}

export async function start() {
  const query = new URLSearchParams(location.search);
  const number = name => Number(query.get(name));
  const folder = `/films/${query.get('film')}`;
  const [promo, script] = await Promise.all([readJson('/promo.json'), readJson(`${folder}/script.json`)]);
  if (!script) throw Error(`${folder}/script.json is missing`);
  await loadFont(promo.font);
  const engine = new Engine({ width: number('width'), height: number('height'), fps: number('fps'), grain: number('grain'), transparent: query.get('transparent') === 'true' });
  const lines = await loadLines(folder, script), { duration } = script, { w, h } = engine.hudSize;
  const [top, right, bottom, left] = query.get('margins').split(',').map(Number);
  const safe = { left: left - w / 2, right: w / 2 - right, top: h / 2 - top, bottom: bottom - h / 2 };
  // state.look lands in the middle of the safe area, so phone framing clears the app's buttons.
  Object.assign(safe, { w: safe.right - safe.left, h: safe.top - safe.bottom, x: (safe.left + safe.right) / 2, y: (safe.top + safe.bottom) / 2 });
  engine.centre = safe;
  const shots = [];

  const stage = {
    engine,
    state: engine.state,
    hud: engine.hudSize,
    safe,
    portrait: engine.aspect < 0.9,
    duration,
    brand: promo.brand,
    choose: (landscape, portrait) => engine.aspect < 0.9 ? portrait : landscape,
    line(name) {
      if (!lines[name]) throw Error(`No line called "${name}" in ${folder}/script.json`);
      return lines[name];
    },
    cue: name => stage.line(name).at,
    shot(from, to, build) {
      shots.push({ from, to, build, world: new THREE.Group(), overlay: new THREE.Group() });
    },
  };

  const { default: film } = await import(`.${folder}/film.js`);
  await film(stage);
  shots.sort((a, b) => a.from - b.from);
  shots.forEach((shot, i) => {
    const next = shots[i + 1]?.from ?? duration;
    if (Math.abs(shot.to - next) > 1e-6) throw Error(`Shot ${i + 1} ends at ${shot.to} but the next one starts at ${next}`);
  });
  for (const shot of shots) {
    engine.scene.add(shot.world);
    engine.hud.add(shot.overlay);
    shot.update = await shot.build(shot.world, shot.overlay);
  }

  const shotAt = t => shots.find(shot => t >= shot.from - 1e-6 && t < shot.to - 1e-6) || shots.at(-1);
  window.outside = {};
  window.renderAt = async (t, samples) => {
    const current = shotAt(t);
    for (const shot of shots) shot.world.visible = shot.overlay.visible = shot === current;
    setFrameStart(t);
    const update = now => {
      engine.reset();
      current.update(Math.min(now, current.to - 1e-4));
    };
    for (let i = 0; i < samples; i++) {
      update(engine.sampleTime(t, i, samples));
      await footageReady();
    }
    engine.frame(t, update, samples);
    for (const string of textOutside(current.overlay, safe)) window.outside[string] ??= t;
    return engine.pixels();
  };
  window.fingerprintAt = async t => ({ shot: shots.indexOf(shotAt(t)), print: Array.from(fingerprint(await window.renderAt(t, 1), engine.width, engine.height)) });
}
