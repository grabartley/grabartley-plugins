import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { looksSame } from './fingerprint.js';
import { waitForTurn } from './queue.mjs';
import { openBrowser } from './server.mjs';

process.chdir(import.meta.dirname);
const { values: options } = parseArgs({ options: {
  only: { type: 'string' },
  sheet: { type: 'string' },
  draft: { type: 'boolean' },
  mux: { type: 'boolean' },
} });
const promo = JSON.parse(fs.readFileSync('promo.json', 'utf8'));
const WORK = '.work';
const MEGABYTE = 1e6;
const FRAMES_PER_PIECE = 60;
const BEST_QUALITY = 16, WORST_QUALITY = 30;
const CANNOT_SHRINK = { '.png': ': save it as .jpg or .webp', '.webm': ': make it shorter or smaller', '.mov': ': make it shorter or smaller' };

// Margins are top, right, bottom, left in units where the short side of the frame is 1080.
// The phone margins stay clear of the app's own buttons, caption and tabs.
const PHONE = [160, 140, 480, 60], EDGE = [54, 54, 54, 54];
const PRESETS = {
  'youtube-1440p': { type: 'video', width: 2560, height: 1440 },
  'youtube-1080p': { type: 'video', width: 1920, height: 1080 },
  'youtube-short': { type: 'video', width: 1080, height: 1920, margins: PHONE },
  'youtube-thumbnail': { type: 'image', width: 1280, height: 720, maxMB: 2 },
  'tiktok': { type: 'video', width: 1080, height: 1920, margins: PHONE },
  'tiktok-cover': { type: 'image', width: 1080, height: 1920, margins: PHONE },
};

function fail(message) {
  console.error(`FAILED: ${message}`);
  process.exit(1);
}

const ffmpeg = (...args) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args], { stdio: 'inherit' });
const megabytes = file => fs.statSync(file).size / MEGABYTE;
const range = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);

const split = (list, size) => range(0, Math.ceil(list.length / size)).map(i => list.slice(i * size, (i + 1) * size));
const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 24);

// Opens several renderers on one film and hands each the next task as soon as it is free.
async function withRenderers({ width, height, fps, samples, transparent, grain, film, margins }, count, work) {
  const queue = [], idle = [], job = JSON.stringify({ assets: promo.assets, width, height, fps, samples, transparent, grain, film, margins: margins.join() });
  let finished = false;
  const next = () => {
    while (queue.length && idle.length) {
      const renderer = idle.shift(), { task, resolve } = queue.shift();
      renderer.resolve = resolve;
      renderer.child.send(task);
    }
  };
  const renderers = range(0, count).map(() => {
    const child = spawn('node', ['render.mjs', job], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] }), renderer = { child };
    child.on('message', ({ result }) => {
      renderer.resolve?.(result);
      idle.push(renderer);
      next();
    });
    child.on('exit', () => { if (!finished) fail('a renderer stopped early, see the error above'); });
    return renderer;
  });
  const result = await work(task => new Promise(resolve => { queue.push({ task, resolve }); next(); }));
  finished = true;
  await Promise.all(renderers.map(({ child }) => { const ended = once(child, 'exit'); child.disconnect(); return ended; }));
  return result;
}

function describeOutside(found) {
  const first = {};
  for (const [string, time] of found.flatMap(Object.entries)) first[string] = Math.min(time, first[string] ?? Infinity);
  return Object.entries(first).map(([string, time]) => `"${string}" leaves the safe area at ${time.toFixed(2)} s`);
}

const probe = (file, ...args) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', ...args, '-of', 'json', file]));

function unpackFootage() {
  for (const [name, entry] of Object.entries(promo.footage ?? {})) {
    const { file, fps = 60 } = typeof entry === 'string' ? { file: entry } : entry;
    if (!fs.existsSync(file)) fail(`footage "${name}" is missing: ${file}`);
    const folder = path.join(WORK, 'footage', name), info = path.join(folder, 'info.json'), source = `${path.resolve(file)} ${fs.statSync(file).mtimeMs} ${fps}`;
    if (fs.existsSync(info) && JSON.parse(fs.readFileSync(info, 'utf8')).source === source) continue;
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
    const [{ width, height, color_space: matrix }] = probe(file, '-select_streams', 'v:0', '-show_streams').streams;
    // JPEG pictures always use the BT.601 matrix, while HD video uses BT.709 and is often not labelled.
    const from = matrix && !['unknown', 'gbr'].includes(matrix) ? 'auto' : 'bt709';
    ffmpeg('-i', file, '-an', '-vf', `fps=${fps},scale=in_color_matrix=${from}:out_color_matrix=bt601:out_range=pc,format=yuvj444p`, '-q:v', '2', path.join(folder, '%06d.jpg'));
    const count = fs.readdirSync(folder).length;
    fs.writeFileSync(info, JSON.stringify({ source, fps, count, width, height }));
    console.log(`footage ${name}: ${width}x${height}, ${(count / fps).toFixed(2)} s`);
  }
}

const filmFile = (film, file) => path.join('films', film, file);

function describe(output) {
  const preset = output.preset ? PRESETS[output.preset] ?? fail(`"${output.name}" has unknown preset "${output.preset}": use ${Object.keys(PRESETS).join(', ')}`) : {};
  const kind = output.type ?? preset.type, film = output.film ?? fail(`"${output.name}" needs a "film": the name of its folder in films/`), script = filmFile(film, 'script.json');
  if (!fs.existsSync(script)) fail(`"${output.name}": ${script} is missing`);
  const { duration } = JSON.parse(fs.readFileSync(script, 'utf8'));
  const defaults = {
    video: { fps: 60, samples: 24, grain: 2.2 },
    gif: { fps: 25, samples: 24, grain: 0 },
    image: { fps: 60, samples: 96, grain: 0 },
  }[kind] ?? fail(`"${output.name}" has unknown type "${kind}"`);
  const spec = { type: kind, film, margins: EDGE, from: 0, to: duration, transparent: false, audio: kind === 'video', width: 1920, height: 1080, ...defaults, ...preset, ...output };
  spec.extension = path.extname(spec.file);
  if (options.draft) {
    spec.samples = 6;
    spec.name += '-draft';
    spec.file = `${spec.file.slice(0, -spec.extension.length)}-draft${spec.extension}`;
  }
  if (kind === 'video' && !spec.transparent && (spec.width % 2 || spec.height % 2)) fail(`"${spec.name}": video width and height must be even`);
  if (kind === 'gif' && 100 % spec.fps) fail(`"${spec.name}": GIF frame times are whole hundredths of a second, so use 10, 20, 25 or 50 fps`);
  if (kind === 'video' && spec.transparent !== ['.webm', '.mov'].includes(spec.extension)) fail(`"${spec.name}": use .webm or .mov for transparent video and .mp4 for the rest`);
  if (kind === 'image' && !['.png', '.jpg', '.webp'].includes(spec.extension)) fail(`"${spec.name}": images are .png, .jpg or .webp`);
  if (spec.transparent && spec.extension === '.jpg') fail(`"${spec.name}": .jpg has no transparency`);
  return spec;
}

// Everything besides the film itself that decides how a finished frame looks.
const recipe = ({ width, height, fps, samples, grain, transparent, margins }, encode) => JSON.stringify([
  { width, height, fps, samples, grain, transparent, margins, encode },
  ...['engine.js', 'stage.js', 'fingerprint.js', 'render.mjs', 'node_modules/three/package.json'].map(file => hash(fs.readFileSync(file))),
]);

const readPrints = file => fs.existsSync(file) ? new Int32Array(Uint8Array.from(fs.readFileSync(file)).buffer) : [];

// Every frame is first drawn roughly and compared with the fingerprints kept from the last render,
// so any edit that changes the picture is found, wherever it was made.
async function frames(spec) {
  const folder = path.join(WORK, spec.name), list = path.join(folder, 'parts.txt'), file = name => path.join(folder, name);
  if (options.mux) return fs.existsSync(list) ? list : fail(`"${spec.name}" has no rendered frames to reuse`);
  fs.mkdirSync(folder, { recursive: true });
  const times = range(0, Math.round((spec.to - spec.from) * spec.fps)).map(frame => spec.from + frame / spec.fps);
  const encode = spec.transparent ? ['-c:v', 'png', '-pix_fmt', 'rgba'] : ['-c:v', 'libx264rgb', '-preset', 'veryfast', '-crf', '6'];
  const made = recipe(spec, encode);
  const release = await waitForTurn(`${spec.name} in ${process.cwd()}`, { onWait: (label, place) => console.log(`${spec.name}: waiting for ${label} to finish, number ${place} in the queue`) }).catch(error => fail(error.message));
  const shots = await withRenderers(spec, Math.min(promo.workers ?? 6, Math.ceil(times.length / 10)), async run => {
    const prints = (await Promise.all(split(times, FRAMES_PER_PIECE).map(part => run({ fingerprint: part })))).flat();
    const drawn = times.map((time, i) => ({ time, ...prints[i] }));
    const found = [...new Set(prints.map(({ shot }) => shot))].map(number => {
      const own = drawn.filter(({ shot }) => shot === number), name = hash(`${made} ${own.map(({ time }) => time).join()}`);
      const pieces = split(own.map(({ time }) => time), FRAMES_PER_PIECE).map((part, i) => ({ times: part, video: `${name}-${i}.mov`, outside: `${name}-${i}.json` }));
      return { print: Int32Array.from(own.flatMap(({ print }) => print)), kept: `${name}.print`, pieces };
    });
    const changed = found.filter(({ print, kept }) => !looksSame(print, readPrints(file(kept))));
    if (changed.length) fs.rmSync(list, { force: true });
    for (const { print, kept, pieces } of changed) {
      pieces.forEach(({ outside }) => fs.rmSync(file(outside), { force: true }));
      fs.writeFileSync(file(kept), print);
    }
    const left = found.map(({ pieces }) => pieces.filter(({ outside }) => !fs.existsSync(file(outside)))).filter(pieces => pieces.length);
    console.log(`${spec.name}: rendering ${left.flat().reduce((sum, piece) => sum + piece.times.length, 0)} of ${times.length} frames, in ${left.length} of ${found.length} shots`);
    await Promise.all(left.flat().map(async ({ times: part, video: output, outside }) => {
      const result = await run({ times: part, encode, output: file(output) });
      fs.writeFileSync(file(outside), JSON.stringify(result));
    }));
    return found;
  });
  release();
  const pieces = shots.flatMap(shot => shot.pieces), keep = new Set(['parts.txt', 'problems.json', ...shots.map(({ kept }) => kept), ...pieces.flatMap(({ video: output, outside }) => [output, outside])]);
  fs.writeFileSync(list, pieces.map(({ video: output }) => `file '${output}'`).join('\n'));
  fs.writeFileSync(file('problems.json'), JSON.stringify(describeOutside(pieces.map(({ outside }) => JSON.parse(fs.readFileSync(file(outside), 'utf8'))))));
  fs.readdirSync(folder).filter(name => !keep.has(name)).forEach(name => fs.rmSync(file(name)));
  return list;
}

const joined = list => ['-f', 'concat', '-safe', '0', '-i', list];

async function video(spec) {
  const list = await frames(spec), seconds = spec.to - spec.from, mix = filmFile(spec.film, 'mix.wav');
  const sound = spec.audio ? ['-ss', String(spec.from), '-t', String(seconds), '-i', mix] : [];
  if (spec.audio && !fs.existsSync(mix)) fail(`${mix} is missing: run python3 mix.py ${spec.film}, or set "audio": false on this output`);
  if (spec.transparent) {
    const codec = spec.extension === '.mov' ? ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le'] : ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-crf', '24', '-b:v', '0'];
    const audio = spec.audio ? ['-c:a', spec.extension === '.mov' ? 'pcm_s16le' : 'libopus'] : [];
    ffmpeg(...joined(list), ...sound, ...codec, ...audio, spec.file);
    return;
  }
  const keyframes = String(Math.round(spec.fps / 2));
  const picture = ['-vf', 'noise=alls=3:allf=t,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-g', keyframes, '-bf', '2', '-flags', '+cgop',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
  const audio = spec.audio ? ['-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '384k', '-ar', '48000'] : [];
  const encode = quality => ffmpeg(...joined(list), ...sound, ...picture, '-crf', String(quality), ...audio, '-movflags', '+faststart', spec.file);
  const fits = () => !spec.maxMB || megabytes(spec.file) <= spec.maxMB;
  encode(BEST_QUALITY);
  if (fits()) return;
  // Aiming for a bitrate instead misses badly here: fine grain makes the file size jump between quality steps.
  let [tooBig, small] = [BEST_QUALITY, WORST_QUALITY + 1], last = BEST_QUALITY;
  while (small - tooBig > 1) {
    last = Math.floor((tooBig + small) / 2);
    encode(last);
    if (fits()) small = last; else tooBig = last;
  }
  if (small > WORST_QUALITY) fail(`"${spec.name}": ${spec.maxMB} MB is too small for ${seconds} s, so make it shorter or smaller`);
  if (last !== small) encode(small);
  console.log(`${spec.name}: quality lowered from ${BEST_QUALITY} to ${small} to fit ${spec.maxMB} MB`);
}

async function gif(spec) {
  const list = await frames(spec);
  for (const colors of [256, 128, 64]) {
    const palette = `split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=${colors === 256 ? 'sierra2_4a' : 'bayer:bayer_scale=4'}:diff_mode=rectangle`;
    ffmpeg(...joined(list), '-filter_complex', palette, '-loop', String(spec.loop === false ? -1 : 0), spec.file);
    if (!spec.maxMB || megabytes(spec.file) <= spec.maxMB) {
      if (colors < 256) console.log(`${spec.name}: lowered to ${colors} colours to fit ${spec.maxMB} MB`);
      return;
    }
  }
}

// Many ffmpeg builds cannot write WebP, but Chrome always can.
async function writeWebp(master, file, quality) {
  const browser = await openBrowser(), page = await browser.newPage();
  const data = await page.evaluate(async ([png, level]) => {
    const picture = new Image();
    picture.src = `data:image/png;base64,${png}`;
    await picture.decode();
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [picture.width, picture.height];
    canvas.getContext('2d').drawImage(picture, 0, 0);
    return canvas.toDataURL('image/webp', level).split(',')[1];
  }, [fs.readFileSync(master, 'base64'), quality / 100]);
  await browser.close();
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
}

async function still(spec) {
  const folder = path.join(WORK, spec.name), master = path.join(folder, 'master.png');
  fs.mkdirSync(folder, { recursive: true });
  const outside = await withRenderers(spec, 1, run => run({ times: [spec.at ?? 0], encode: ['-frames:v', '1', '-pix_fmt', spec.transparent ? 'rgba' : 'rgb24'], output: master }));
  fs.writeFileSync(path.join(folder, 'problems.json'), JSON.stringify(describeOutside([outside])));
  if (spec.extension === '.png') return fs.copyFileSync(master, spec.file);
  for (const quality of [95, 90, 85, 80, 75]) {
    if (spec.extension === '.webp') await writeWebp(master, spec.file, quality);
    else ffmpeg('-i', master, '-q:v', String(Math.round((100 - quality) / 4) + 1), '-pix_fmt', 'yuvj444p', '-frames:v', '1', spec.file);
    if (!spec.maxMB || megabytes(spec.file) <= spec.maxMB) return;
  }
}

function check(spec) {
  const { streams, format } = probe(spec.file, '-count_packets', '-show_streams', '-show_format');
  const picture = streams.find(stream => stream.codec_type === 'video'), sound = streams.some(stream => stream.codec_type === 'audio');
  const problems = JSON.parse(fs.readFileSync(path.join(WORK, spec.name, 'problems.json'), 'utf8'));
  if (picture.width !== spec.width || picture.height !== spec.height) problems.push(`size is ${picture.width}x${picture.height}`);
  if (spec.maxMB && megabytes(spec.file) > spec.maxMB) problems.push(`file is ${megabytes(spec.file).toFixed(1)} MB, over ${spec.maxMB} MB${CANNOT_SHRINK[spec.extension] ?? ''}`);
  if (spec.type !== 'image') {
    const expected = Math.round((spec.to - spec.from) * spec.fps);
    if (Number(picture.nb_read_packets) !== expected) problems.push(`${picture.nb_read_packets} frames instead of ${expected}`);
    if (sound !== spec.audio) problems.push(spec.audio ? 'no sound' : 'unexpected sound');
    if (sound && spec.audio) {
      const { status, stdout, stderr } = spawnSync('python3', ['heard.py', spec.film, spec.file, String(spec.from), String(spec.to)], { encoding: 'utf8' });
      process.stdout.write(stdout);
      if (status !== 0) problems.push(`voice: ${stderr.trim()}`);
    }
    const black = spawnSync('ffmpeg', ['-hide_banner', '-i', spec.file, '-vf', 'blackdetect=d=0.3:pix_th=0.04:pic_th=0.9999', '-an', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/black_start:\S+/g);
    if (black && !spec.transparent) problems.push(`black picture at ${black.join(', ')}`);
  }
  const summary = `${spec.file}: ${picture.width}x${picture.height}, ${spec.type === 'image' ? '' : `${Number(format.duration).toFixed(2)} s, ${spec.fps} fps, `}${megabytes(spec.file).toFixed(2)} MB`;
  console.log(`${problems.length ? 'FAIL' : 'PASS'} ${summary}${problems.map(problem => `\n  ${problem}`).join('')}`);
  return problems.length === 0;
}

async function sheet(times, { width, height, film, margins }) {
  const folder = path.join(WORK, 'sheet'), cell = width >= height ? 640 : 320;
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  const outside = await withRenderers({ film, margins, width, height, fps: 60, samples: 24, transparent: false, grain: 0 }, Math.min(4, times.length), run => Promise.all(times.map((time, i) =>
    run({ times: [time], encode: ['-frames:v', '1', '-pix_fmt', 'rgb24'], output: path.join(folder, `frame${i}.png`) }))));
  const unit = Math.min(width, height) / 1080, [top, right, bottom, left] = margins.map(margin => Math.round(margin * unit));
  const guide = `drawbox=${left}:${top}:${width - left - right}:${height - top - bottom}:color=red@0.6:t=${Math.ceil(3 * unit)}`;
  const columns = Math.min(times.length, width >= height ? 3 : 6), rows = Math.ceil(times.length / columns);
  ffmpeg('-start_number', '0', '-i', path.join(folder, 'frame%d.png'), '-vf', `${guide},scale=${cell}:-2:flags=lanczos,tile=${columns}x${rows}:padding=6`, '-frames:v', '1', 'sheet.png');
  console.log(`sheet.png of "${film}", left to right then down: ${times.join(', ')}. The red box is the safe area.`);
  describeOutside(outside).forEach(problem => console.log(`  ${problem}`));
}

const chosen = promo.outputs.filter(({ name }) => !options.only || options.only.split(',').includes(name));
if (!chosen.length) fail('no output matches --only');
const specs = chosen.map(describe), results = [];
unpackFootage();
if (options.sheet) {
  await sheet(options.sheet.split(',').map(Number), specs[0]);
} else {
  for (const spec of specs) {
    fs.mkdirSync(path.dirname(spec.file), { recursive: true });
    await { video, gif, image: still }[spec.type](spec);
    results.push(check(spec));
  }
  process.exit(results.every(Boolean) ? 0 : 1);
}
