// 在本机使用与 Worker 相同的路由，只读访问本地发布目录，无需 Cloudflare 账号。
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { resolve } from 'node:path';
import { createWorker } from '../worker/router.js';
import { loadConfig, ROOT } from './config.js';

const dir = resolve(ROOT, process.argv[2] || loadConfig().output.local_dir || 'output');
const port = Number(process.env.PORT || 8788);
const origin = `http://127.0.0.1:${port}`;
const panel = {
  async fetch(request) {
    // 仅由路由中列出的静态资源路径调用。
    const file = new URL(request.url).pathname.slice(1);
    return new Response(await readFile(resolve(ROOT, 'admin', file)));
  },
};
const bucket = {
  async head(key) {
    const path = resolve(dir, key.slice('xmltv/'.length));
    try {
      const { size, mtime } = await stat(path);
      return { path, size, uploaded: mtime, etag: `${size}-${mtime.getTime()}` };
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  },
  async get(key) {
    const object = await this.head(key);
    if (!object) return null;
    return {
      ...object, text: () => readFile(object.path, 'utf8'),
      get body() { return Readable.toWeb(createReadStream(object.path)); },
    };
  },
};

createServer(async (req, res) => {
  try {
    const worker = createWorker({
      html: await readFile(resolve(ROOT, 'admin/index.html'), 'utf8'),
      svg: await readFile(resolve(ROOT, 'admin/favicon.svg'), 'utf8'),
    });
    const request = new Request(origin + req.url, { method: req.method, headers: req.headers });
    const response = await worker.fetch(request, { EPG_BUCKET: bucket, PANEL_ASSETS: panel }, {});
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res);
    else res.end();
  } catch (err) {
    console.error(err.message);
    res.writeHead(500).end();
  }
}).listen(port, '127.0.0.1', () => console.log(`管理面板 ${origin}，只读目录 ${dir}`));
