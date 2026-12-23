import * as THREE from 'three';
import { clamp, ease, lerp, progress, track } from '../../engine.js';
import { Burst, block, card, cursor, drawing, floor, text } from '../../kit.js';

const CLICK = 3.0;

export default function film({ engine, state, safe, portrait, choose, brand, cue, duration, shot }) {
  const caption = (overlay, string) => {
    const line = text(string, { size: 104, color: brand.ink, align: portrait ? 'center' : 'left' }).fit(safe.w - 60);
    line.position.set(portrait ? safe.x : safe.left + 60, safe.bottom + choose(80, 120), 0);
    overlay.add(line);
    return line;
  };

  shot(0, 2, (world, overlay) => {
    const hero = block(1.3, 1.3, 1.3, { color: brand.color, radius: 0.22 });
    world.add(hero, floor());
    const line = caption(overlay, 'One idea, up close.');
    return t => {
      engine.background(brand.paper, '#d6d1c9');
      const arrive = ease.outStrong(progress(t, -0.25, 0.7));
      hero.position.y = 0.66 + Math.abs(Math.sin(t * 3)) * 0.12;
      hero.rotation.y = lerp(-1.6, 0.5, arrive) + t * 0.12;
      state.fov = 26;
      state.eye.set(lerp(1.4, 0.3, arrive), lerp(0.7, 1.5, arrive), lerp(2.6, choose(5.6, 10), arrive) - t * 0.15);
      state.look.set(0, choose(0.55, 0.5), 0);
      state.lens = 0.04;
      line.reveal(t, cue('hook'));
    };
  });

  shot(2, 4, (world, overlay) => {
    const screen = pressed => drawing(640, 400, (context, width, height, family) => {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
      context.fillStyle = '#e9e5df';
      [[40, 44, 220, 26], [40, 104, 560, 16], [40, 134, 480, 16], [40, 164, 520, 16]].forEach(bar => context.fillRect(...bar));
      context.fillStyle = pressed ? '#2f9e5b' : brand.color;
      context.beginPath();
      context.roundRect(200, 260, 240, 80, 40);
      context.fill();
      context.fillStyle = '#ffffff';
      context.font = `600 34px "${family}"`;
      context.textAlign = 'center';
      context.fillText(pressed ? 'Done' : 'Start', 320, 312);
    });
    const width = choose(3.6, 2.15), panel = new THREE.Group(), before = card(screen(false), { width }), after = card(screen(true), { width }), pointer = cursor(0.36);
    pointer.position.z = 0.15;
    panel.add(before, after, pointer);
    const burst = new Burst(60, 0.07, [brand.color, '#ffffff', '#ffd23f'], 4);
    world.add(panel, burst.mesh);
    const line = caption(overlay, 'Show it working.');
    return t => {
      engine.background('#fff0d9', '#ffb25e');
      engine.wipe('#eefbe9', '#9ddc9f', ease.out(progress(t, CLICK, CLICK + 0.4)));
      const enter = ease.back(progress(t, 2, 2.35)), move = ease.inOut(progress(t, 2.35, 2.9)), press = Math.exp(-(((t - CLICK) * 22) ** 2));
      before.visible = t < CLICK;
      after.visible = !before.visible;
      panel.position.set(0, choose(0.25, 0.1), 0);
      panel.scale.setScalar(Math.max(0.001, enter) * (1 - 0.04 * press));
      panel.rotation.set(-0.08, lerp(-0.5, 0.18, ease.inOut(progress(t, 2, 4))), 0);
      pointer.position.x = lerp(1.6, 0.1, move) * width / 3.6;
      pointer.position.y = lerp(-0.95, -0.58, move) * width / 3.6;
      pointer.scale.setScalar(1 - 0.22 * press);
      burst.at(t - CLICK, new THREE.Vector3(0, -0.3, 0.4), { speed: 6, gravity: 5, life: 0.9, ground: -9 });
      state.fov = 26;
      state.eye.set(0, 0, choose(7.2, 9.6) - (t - 2) * 0.3);
      state.look.set(0, 0, 0);
      state.lens = 0.04;
      line.reveal(t, cue('action'));
    };
  });

  shot(4, 6, (world, overlay) => {
    const colors = ['#ff6a13', '#3b6fd8', '#2f9e5b', '#e5362f', '#8b46c9'];
    const pieces = colors.map((color, i) => block(0.8, 0.6 + i * 0.22, 0.8, { color }));
    world.add(...pieces, floor());
    const line = caption(overlay, 'Then show the range.');
    return t => {
      engine.background('#fff8ec', '#ffdfb2');
      pieces.forEach((piece, i) => {
        const age = t - 4.0 - i * 0.1, height = 0.6 + i * 0.22;
        piece.visible = age > 0;
        piece.position.set((i - 2) * choose(1.15, 0.92), height / 2 + Math.max(0, 1 - ease.spring(age, 2, 7)) * 2.4, 0);
        piece.rotation.y = -0.5 + t * 0.15;
      });
      state.fov = 24;
      state.shadow = 8;
      state.eye.set(track(t, [4, -1.6], [6, 1.2]), 1.7, choose(9.6, 23));
      state.look.set(0, choose(0.45, 0.7), 0);
      state.lens = 0.05;
      line.reveal(t, cue('range'));
    };
  });

  shot(6, duration, (world, overlay) => {
    const hero = block(1.3, 1.3, 1.3, { color: brand.color, radius: 0.22 });
    world.add(hero, floor());
    const name = text(brand.name, { size: 210, weight: 700, color: brand.ink }).fit(safe.w);
    const action = text('Go and get yours.', { size: 84, color: brand.ink }).fit(safe.w);
    name.position.set(safe.x, safe.top - choose(110, 130), 0);
    action.position.set(safe.x, safe.bottom + choose(80, 120), 0);
    overlay.add(name, action);
    return t => {
      engine.background('#fffaf1', '#ffdcae');
      const land = ease.spring(t - 6, 2.2, 7);
      hero.position.y = 0.66 + (1 - clamp(land)) * 0.6;
      hero.rotation.y = 0.6 + (1 - land) * 1.4;
      state.fov = 26;
      state.eye.set(0, 1.5, choose(10.5, 13) - (t - 6) * 0.25);
      state.look.set(0, 0.75, 0);
      state.lens = 0.04;
      name.reveal(t, 6);
      action.reveal(t, cue('end'));
    };
  });
}
