import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { openBrowser, serve } from './server.mjs';

// One browser with one film loaded. It takes tasks from build.mjs until build.mjs lets go or stops.
process.on('disconnect', () => process.exit());

const studio = import.meta.dirname;
const { width, height, fps, samples, transparent, grain, assets, film, margins } = JSON.parse(process.argv[2]);

let encoder = null;
const server = await serve(studio, path.resolve(studio, assets), async frame => {
  if (!encoder.stdin.write(frame)) await once(encoder.stdin, 'drain');
});
const browser = await openBrowser();
const page = await browser.newPage();
page.on('console', message => {
  if (message.type() === 'error' && !message.text().includes('404')) console.error(message.text().slice(0, 800));
});
const query = new URLSearchParams({ width, height, fps, transparent, grain, film, margins });
await page.goto(`http://127.0.0.1:${server.address().port}/index.html?${query}`);
await page.waitForFunction('window.ready || window.failed', null, { timeout: 0 });
const failed = await page.evaluate('window.failed');
if (failed) {
  console.error(failed);
  process.exit(1);
}

async function fingerprint(times) {
  const found = [];
  for (const time of times) found.push(await page.evaluate(t => window.fingerprintAt(t), time));
  return found;
}

async function draw({ times, encode, output }) {
  encoder = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', '-', '-vf', 'vflip', ...encode, output], { stdio: ['pipe', 'inherit', 'inherit'] });
  const encoded = once(encoder, 'close');
  await page.evaluate('window.outside = {}');
  for (const time of times) {
    await page.evaluate(async ([t, n]) => { await fetch('/frame', { method: 'POST', body: await window.renderAt(t, n) }); }, [time, samples]);
  }
  encoder.stdin.end();
  const [code] = await encoded;
  if (code !== 0) process.exit(1);
  return page.evaluate('window.outside');
}

process.on('message', async task => process.send({ result: task.fingerprint ? await fingerprint(task.fingerprint) : await draw(task) }));
process.send({ ready: true });
