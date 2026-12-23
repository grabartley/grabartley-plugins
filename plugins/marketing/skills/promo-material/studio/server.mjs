import http from 'node:http';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
};

function resolve(url, studio, assets) {
  const name = decodeURIComponent(url.split('?')[0]);
  const [root, file] = name.startsWith('/assets/') ? [assets, name.slice('/assets/'.length)] : [studio, name];
  const target = path.join(root, file);
  return target.startsWith(root + path.sep) ? target : null;
}

export function openBrowser() {
  const gpu = process.platform === 'darwin' ? ['--use-angle=metal'] : [];
  return chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', ...gpu] });
}

export function serve(studio, assets, onFrame) {
  const server = http.createServer((request, response) => {
    if (request.method === 'POST') {
      const chunks = [];
      request.on('data', chunk => chunks.push(chunk));
      request.on('end', async () => {
        await onFrame(Buffer.concat(chunks));
        response.end();
      });
      return;
    }
    const file = resolve(request.url, studio, assets);
    fs.readFile(file ?? '', (error, data) => {
      response.writeHead(error ? 404 : 200, { 'Content-Type': TYPES[path.extname(file ?? '')] || 'application/octet-stream' });
      response.end(error ? undefined : data);
    });
  });
  return new Promise(ready => server.listen(0, '127.0.0.1', () => ready(server)));
}
