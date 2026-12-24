// Tiny static server. It only listens on this computer, and never sees your
// Spotify login: the browser talks to Spotify directly.
import http from 'node:http';
import { readFile } from 'node:fs/promises';

const PORT = Number(process.env.PORT) || 8888;
const HOST = '127.0.0.1';
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', woff2: 'font/woff2' };
const files = new Set(['index.html', 'style.css', 'app.js', 'commands.js', 'match.js', 'spotify.js', 'listen.js', 'free.js', 'youtube.js', 'config.js', 'anybody.woff2']);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  // Spotify refuses "localhost" for logins, so always use the IP address.
  if ((req.headers.host || '').startsWith('localhost')) {
    res.writeHead(302, { Location: `http://${HOST}:${PORT}${url.pathname}` }).end();
    return;
  }
  const name = ['/', '/callback'].includes(url.pathname) ? 'index.html' : url.pathname.slice(1);
  if (!files.has(name)) { res.writeHead(404).end('Not found'); return; }
  try {
    const body = await readFile(new URL(`./docs/${name}`, import.meta.url));
    res.writeHead(200, { 'Content-Type': `${types[name.split('.').pop()]}; charset=utf-8`, 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(500).end('Could not read file');
  }
});

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. Try: PORT=8889 npm start` : e);
  process.exit(1);
});
server.listen(PORT, HOST, () => console.log(`Request Line is running. Open http://${HOST}:${PORT} in Chrome or Edge.`));
