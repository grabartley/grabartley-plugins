import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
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

async function render(jobs) {
  const outside = {};
  const codes = await Promise.all(jobs.map(async job => {
    const child = spawn('node', ['render.mjs', JSON.stringify({ assets: promo.assets, ...job, margins: job.margins.join() })], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    child.on('message', found => Object.entries(found).forEach(([string, time]) => { outside[string] = Math.min(time, outside[string] ?? Infinity); }));
    return (await once(child, 'close'))[0];
  }));
  if (codes.some(code => code !== 0)) fail('a renderer stopped early, see the error above');
  return Object.entries(outside).map(([string, time]) => `"${string}" leaves the safe area at ${time.toFixed(2)} s`);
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

async function frames(spec) {
  const folder = path.join(WORK, spec.name), list = path.join(folder, 'parts.txt');
  if (options.mux) return fs.existsSync(list) ? list : fail(`"${spec.name}" has no rendered frames to reuse`);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  const total = Math.round((spec.to - spec.from) * spec.fps), workers = Math.min(promo.workers ?? 6, Math.ceil(total / 10));
  const encode = spec.transparent ? ['-c:v', 'png', '-pix_fmt', 'rgba'] : ['-c:v', 'libx264rgb', '-preset', 'veryfast', '-crf', '6'];
  const parts = range(0, workers).map(i => `part${i}.mov`);
  const problems = await render(parts.map((part, i) => ({
    ...spec, encode, output: path.join(folder, part),
    times: range(Math.floor(total * i / workers), Math.floor(total * (i + 1) / workers)).map(frame => spec.from + frame / spec.fps),
  })));
  fs.writeFileSync(list, parts.map(part => `file '${part}'`).join('\n'));
  fs.writeFileSync(path.join(folder, 'problems.json'), JSON.stringify(problems));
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
  const problems = await render([{ ...spec, times: [spec.at ?? 0], encode: ['-frames:v', '1', '-pix_fmt', spec.transparent ? 'rgba' : 'rgb24'], output: master }]);
  fs.writeFileSync(path.join(folder, 'problems.json'), JSON.stringify(problems));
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
    const black = spawnSync('ffmpeg', ['-hide_banner', '-i', spec.file, '-vf', 'blackdetect=d=0.3:pix_th=0.04:pic_th=0.9999', '-an', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/black_start:\S+/g);
    if (black && !spec.transparent) problems.push(`black picture at ${black.join(', ')}`);
  }
  const summary = `${spec.file}: ${picture.width}x${picture.height}, ${spec.type === 'image' ? '' : `${Number(format.duration).toFixed(2)} s, ${spec.fps} fps, `}${megabytes(spec.file).toFixed(2)} MB`;
  console.log(`${problems.length ? 'FAIL' : 'PASS'} ${summary}${problems.map(problem => `\n  ${problem}`).join('')}`);
  return problems.length === 0;
}

async function sheet(times, { width, height, film, margins }) {
  const samples = 24;
  const chunks = range(0, Math.min(4, times.length)).map(i => times.map((time, index) => ({ time, index })).filter(({ index }) => index % 4 === i));
  const folder = path.join(WORK, 'sheet'), cell = width >= height ? 640 : 320;
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  const problems = await render(chunks.map((chunk, i) => ({
    film, margins, width, height, fps: 60, samples, transparent: false, grain: 0, times: chunk.map(({ time }) => time),
    encode: ['-pix_fmt', 'rgb24', '-start_number', '0'], output: path.join(folder, `${i}_%d.png`),
  })));
  chunks.forEach((chunk, i) => chunk.forEach(({ index }, order) => fs.renameSync(path.join(folder, `${i}_${order}.png`), path.join(folder, `frame${index}.png`))));
  const unit = Math.min(width, height) / 1080, [top, right, bottom, left] = margins.map(margin => Math.round(margin * unit));
  const guide = `drawbox=${left}:${top}:${width - left - right}:${height - top - bottom}:color=red@0.6:t=${Math.ceil(3 * unit)}`;
  const columns = Math.min(times.length, width >= height ? 3 : 6), rows = Math.ceil(times.length / columns);
  ffmpeg('-start_number', '0', '-i', path.join(folder, 'frame%d.png'), '-vf', `${guide},scale=${cell}:-2:flags=lanczos,tile=${columns}x${rows}:padding=6`, '-frames:v', '1', 'sheet.png');
  console.log(`sheet.png of "${film}", left to right then down: ${times.join(', ')}. The red box is the safe area.`);
  problems.forEach(problem => console.log(`  ${problem}`));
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
