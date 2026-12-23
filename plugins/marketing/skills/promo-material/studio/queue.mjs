import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

// The renderer that holds this local port has the graphics chip. The system frees the port however
// that build ends, so a stopped or crashed build can never leave the queue stuck.
const PORT = 47831, HOST = '127.0.0.1', GREETING = 'promo-studio', NO_ANSWER_MS = 10_000, STAGGER_MS = 250;

function claim(label, port) {
  const waiting = new Set();
  const server = net.createServer(socket => {
    waiting.add(socket);
    socket.on('error', () => {}).on('close', () => waiting.delete(socket));
    socket.write(`${JSON.stringify({ greeting: GREETING, label, place: waiting.size })}\n`);
  });
  return new Promise((resolve, reject) => {
    server.once('error', error => error.code === 'EADDRINUSE' ? resolve(null) : reject(error));
    server.listen({ port, host: HOST, exclusive: true }, () => resolve(() => {
      server.close();
      waiting.forEach(socket => socket.destroy());
    }));
  });
}

function read(text) {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

function released(port, onWait) {
  return new Promise((resolve, reject) => {
    const stranger = () => reject(Error(`port ${port} is used by another program, and the render queue needs it`));
    let text = '', place = 0, connected = false;
    const socket = net.connect({ port, host: HOST }, () => { connected = true; });
    const timer = setTimeout(() => { stranger(); socket.destroy(); }, NO_ANSWER_MS);
    socket.on('error', () => {});
    socket.on('data', data => {
      text += data;
      if (place || !text.includes('\n')) return;
      const { greeting, label, place: given } = read(text);
      if (greeting !== GREETING) return stranger();
      clearTimeout(timer);
      place = given;
      onWait(label, place);
    });
    socket.on('close', () => {
      clearTimeout(timer);
      if (text && !place) stranger();
      else resolve(connected ? Math.max(place, 1) : 1);
    });
  });
}

/** Wait until no other studio on this computer is rendering a film. Returns a function that ends the turn. */
export async function waitForTurn(label, { port = PORT, onWait = () => {} } = {}) {
  for (;;) {
    const release = await claim(label, port);
    if (release) return release;
    const place = await released(port, onWait);
    await sleep((place - 1) * STAGGER_MS);
  }
}
