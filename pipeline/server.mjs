/**
 * 本地看板服务：静态托管 web/ + 一个刷新接口。
 *
 * 浏览器版没有原生桥，页面自己不能直接请求福彩接口（CORS 会拦），
 * 所以由这个服务代劳：POST /api/refresh -> 跑 fetch.mjs + build-data.mjs，
 * 返回成功后页面 reload 即可读到新的 data.js。
 *
 * 用法：npm run serve      （默认端口 8001）
 *
 * 注意：所有响应都带 Cache-Control: no-store。实测电视浏览器会直接复用
 * 缓存的 styles.css / app.js，改完代码看不到效果，必须禁缓存。
 */

import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 8001);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

let refreshing = false;

function runNode(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'pipeline', script)], {
      cwd: ROOT,
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(err.trim() || `exit code ${code}`));
    });
  });
}

function json(res, code, body) {
  const payload = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  // ---- 刷新接口：重新拉取官网数据并重建 data.js
  if (pathname === '/api/refresh') {
    if (req.method !== 'POST') {
      json(res, 405, { ok: false, error: 'POST only' });
      return;
    }
    if (refreshing) {
      json(res, 409, { ok: false, error: '正在刷新，请稍候' });
      return;
    }
    refreshing = true;
    const started = Date.now();
    try {
      await runNode('fetch.mjs');
      await runNode('build-data.mjs');
      console.log(`refresh ok in ${Date.now() - started} ms`);
      json(res, 200, { ok: true, ms: Date.now() - started });
    } catch (e) {
      console.error('refresh failed:', e.message);
      json(res, 500, { ok: false, error: e.message });
    } finally {
      refreshing = false;
    }
    return;
  }

  // ---- 静态文件
  let rel = pathname === '/' ? '/web/index.html' : pathname;
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`serving ${ROOT} at http://0.0.0.0:${PORT}/`);
  console.log(`看板: http://<本机IP>:${PORT}/web/index.html`);
  console.log(`刷新: POST http://<本机IP>:${PORT}/api/refresh`);
});
