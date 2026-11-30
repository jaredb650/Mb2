// Mindless Brawler II — zero-dependency static dev server.
//   node server.js            → http://localhost:8000
//   PORT=8102 node server.js  → pick a port
// The game is plain static files: any static host (GitHub Pages, `python3 -m http.server`)
// works too, and index.html also runs straight from disk.
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = __dirname, PORT = process.env.PORT || 8000;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.ico': 'image/x-icon', '.md': 'text/plain; charset=utf-8',
};

http.createServer((req, res) => {
  const send = (code, body, type) => {
    res.writeHead(code, { 'Content-Type': type || 'text/plain', 'Cache-Control': 'no-cache' });
    res.end(body);
  };
  let u;
  try { u = decodeURIComponent(req.url.split('?')[0]); } catch (e) { return send(400, 'bad request'); }
  const fp = path.normalize(path.join(ROOT, u === '/' ? 'index.html' : u.replace(/^\/+/, '')));
  if (fp !== ROOT && !fp.startsWith(ROOT + path.sep)) return send(403, 'forbidden');   // no path traversal
  fs.readFile(fp, (err, data) => err ? send(404, 'not found') : send(200, data, MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream'));
}).listen(PORT, () => console.log(`\n  Mindless Brawler II  →  http://localhost:${PORT}\n`));
