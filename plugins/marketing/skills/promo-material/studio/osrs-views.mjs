// Ranks clear camera positions near a map tile by testing sight lines against the exported map.
// node osrs-views.mjs <map> <x> <y> [--distance 3.6] [--height 1] [--tall 1.6] [--reach 3] [--top 8]
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const args = process.argv.slice(2), options = { distance: 3.6, height: 1, tall: 1.6, reach: 3, top: 8 }, words = [];
while (args.length) { const a = args.shift(); if (a.startsWith('--')) options[a.slice(2)] = Number(args.shift()); else words.push(a); }
const [name, wx, wy] = [words[0], Number(words[1]), Number(words[2])], { distance, height, tall, reach, top } = options;
if (!name || !Number.isFinite(wx) || !Number.isFinite(wy)) throw new Error('Usage: node osrs-views.mjs <map> <x> <y>');
const folder = resolve(JSON.parse(await readFile('promo.json', 'utf8')).assets);
const meta = JSON.parse(await readFile(`${folder}/${name}.json`, 'utf8'));
const whole = async file => { const b = await readFile(file); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const F = new Float32Array(await whole(`${folder}/${name}.bin`)), H = new Float32Array(await whole(`${folder}/${name}.height`));
const N = 2 * meta.R + 1, SEE = 45, sx = wx - meta.cx, sz = meta.cy - wy;
const ground = (x, z) => {
  const gx = Math.min(Math.max(x + meta.R, 0), N - 1.001), gy = Math.min(Math.max(meta.R - z, 0), N - 1.001), i = Math.floor(gx), k = Math.floor(gy), a = gx - i, b = gy - k;
  return (H[k * N + i] * (1 - a) + H[k * N + i + 1] * a) * (1 - b) + (H[(k + 1) * N + i] * (1 - a) + H[(k + 1) * N + i + 1] * a) * b;
};
const G = Math.ceil(SEE + distance + reach) + 2, W = 2 * G + 1, counts = new Uint32Array(W * W + 1), spans = [];
const cellOf = (v, from) => Math.floor(v - from + G);
for (const pass of [0, 1]) {
  if (pass) { for (let i = 1; i <= W * W; i++) counts[i] += counts[i - 1]; spans.push(new Uint32Array(counts[W * W])); }
  for (let o = 0; o < F.length; o += 21) {
    const x0 = cellOf(Math.min(F[o], F[o + 7], F[o + 14]), sx), x1 = cellOf(Math.max(F[o], F[o + 7], F[o + 14]), sx), z0 = cellOf(Math.min(F[o + 2], F[o + 9], F[o + 16]), sz), z1 = cellOf(Math.max(F[o + 2], F[o + 9], F[o + 16]), sz);
    for (let z = Math.max(z0, 0); z <= Math.min(z1, W - 1); z++) for (let x = Math.max(x0, 0); x <= Math.min(x1, W - 1); x++) {
      const c = z * W + x; if (pass) spans[0][--counts[c]] = o; else counts[c]++;
    }
  }
}
const cells = spans[0];
// Walks the grid cells under the ray, so only triangles along it are tested.
function hit(ox, oy, oz, dx, dy, dz, limit) {
  let x = cellOf(ox, sx), z = cellOf(oz, sz), nearest = limit;
  const ix = Math.sign(dx), iz = Math.sign(dz), stepX = ix ? 1 / Math.abs(dx) : Infinity, stepZ = iz ? 1 / Math.abs(dz) : Infinity;
  let nextX = ix ? ((x + (ix > 0 ? 1 : 0)) - (ox - sx + G)) / dx : Infinity, nextZ = iz ? ((z + (iz > 0 ? 1 : 0)) - (oz - sz + G)) / dz : Infinity;
  for (;;) {
    if (x < 0 || z < 0 || x >= W || z >= W) return nearest;
    nearest = cast(z * W + x, ox, oy, oz, dx, dy, dz, nearest);
    const leave = Math.min(nextX, nextZ); if (leave >= nearest) return nearest;
    if (nextX < nextZ) { x += ix; nextX += stepX; } else { z += iz; nextZ += stepZ; }
  }
}
function cast(cell, ox, oy, oz, dx, dy, dz, limit) {
  let best = limit;
  for (let q = counts[cell]; q < counts[cell + 1]; q++) {
    const o = cells[q];
    const e1x = F[o + 7] - F[o], e1y = F[o + 8] - F[o + 1], e1z = F[o + 9] - F[o + 2], e2x = F[o + 14] - F[o], e2y = F[o + 15] - F[o + 1], e2z = F[o + 16] - F[o + 2];
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-9) continue;
    const tx = ox - F[o], ty = oy - F[o + 1], tz = oz - F[o + 2], u = (tx * px + ty * py + tz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (dx * qx + dy * qy + dz * qz) / det;
    if (v < 0 || u + v > 1) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (t > 0.02 && t < best) best = t;
  }
  return best;
}
const found = [];
for (let i = -reach; i <= reach; i++) for (let k = -reach; k <= reach; k++) {
  const x = sx + i, z = sz - k, y = ground(x, z), room = [];
  for (let a = 0; a < 8; a++) for (const h of [0.35, tall * 0.7]) room.push(hit(x, y + h, z, Math.cos(a * Math.PI / 4), 0, Math.sin(a * Math.PI / 4), 0.6));
  if (Math.min(...room) < 0.6) continue;
  const roof = hit(x, y + 0.3, z, 0, 1, 0, 20) < 20;
  for (let turn = 0; turn < 360; turn += 15) {
    const r = turn * Math.PI / 180, ex = x + Math.sin(r) * distance, ez = z + Math.cos(r) * distance, ey = Math.max(y + height, ground(ex, ez) + 0.25);
    let clear = 0, rays = 0;
    for (const side of [-1.1, -0.45, 0, 0.45, 1.1]) for (const h of [0.15, 0.5, 0.95]) {
      const tx = x + Math.cos(r) * side - ex, ty = y + tall * h - ey, tz = z - Math.sin(r) * side - ez, l = Math.hypot(tx, ty, tz), weight = Math.abs(side) > 1 ? 1 : 3;
      rays += weight; if (hit(ex, ey, ez, tx / l, ty / l, tz / l, l - 0.1) >= l - 0.1) clear += weight;
    }
    if (clear / rays < 0.9) continue;
    let depth = 0; for (const side of [-0.35, 0, 0.35]) depth += hit(x, y + tall, z, -Math.sin(r + side), 0.03, -Math.cos(r + side), SEE) / 3;
    found.push({ tile: [wx + i, wy + k], turn, clear: clear / rays, depth, roof, score: clear / rays * 2 + Math.min(depth, 25) / 25 - Math.hypot(i, k) * 0.06 - (roof ? 0.6 : 0) });
  }
}
found.sort((a, b) => b.score - a.score);
const kept = []; for (const f of found) if (!kept.some(q => Math.abs((q.turn - f.turn + 540) % 360 - 180) < 45)) kept.push(f);
if (!kept.length) console.log(`No clear view within ${reach} tiles. Raise --reach, or lower --distance.`);
for (const f of kept.slice(0, top)) console.log(`stand ${f.tile.join(',')}  camera turn ${String(f.turn).padStart(3)}  clear ${Math.round(f.clear * 100)}%  open behind ${f.depth.toFixed(0)} tiles${f.roof ? '  under a roof' : ''}`);
