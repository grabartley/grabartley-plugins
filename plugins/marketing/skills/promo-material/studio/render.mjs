import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { openBrowser, serve } from './server.mjs';

const studio = import.meta.dirname;
const job = JSON.parse(process.argv[2]);
const { width, height, fps, times, samples, transparent, grain, encode, output, assets, film, margins } = job;

const encoder = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', '-', '-vf', 'vflip', ...encode, output], { stdio: ['pipe', 'inherit', 'inherit'] });
const encoded = once(encoder, 'close');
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
for (const time of times) {
  await page.evaluate(async ([t, n]) => { await fetch('/frame', { method: 'POST', body: await window.renderAt(t, n) }); }, [time, samples]);
}
process.send(await page.evaluate('window.outside'));
encoder.stdin.end();
const [code] = await encoded;
await browser.close();
server.close();
process.exit(code);
