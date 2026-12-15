import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorker } from '../worker/router.js';

const worker = createWorker({ html: '<html>面板</html>', svg: '<svg/>' });
const meta = { size: 4, etag: '123', uploaded: new Date('2026-02-01T12:00:00Z') };
const channel = { id: 'CCTV5+', name: 'CCTV-5+ 体育赛事', group: '央视' };
const catalog = JSON.stringify([channel]);

function fixture(bindings = {}) {
  const events = [];
  const pending = [];
  const env = {
    EPG_BUCKET: {
      async head(key) { events.push('head ' + key); return meta; },
      async get(key) {
        events.push('get ' + key);
        if (key.endsWith('channels.json')) return { text: async () => catalog };
        return { ...meta, body: new Response('data').body };
      },
    },
    ...bindings,
  };
  const ctx = { waitUntil(p) { pending.push(p); } };
  const request = (path, options) => worker.fetch(new Request('https://example.org' + path, options), env, ctx);
  return { request, events, pending };
}

test('根路径内容协商、CORS、HEAD 和方法限制', async () => {
  const { request } = fixture();
  const page = await request('/', { headers: { Accept: 'text/html' } });
  assert.equal(page.headers.get('Vary'), 'Accept');
  assert.match(await page.text(), /面板/);
  assert.equal((await (await request('/')).json()).name, 'LaobaiEPG');
  for (const path of ['/','/favicon.svg','/status','/channels.json','/match','/unknown']) {
    assert.equal((await request(path, { method: 'HEAD' })).body, null, path);
  }
  const options = await request('/', { method: 'OPTIONS' });
  assert.match(options.headers.get('Access-Control-Allow-Methods'), /HEAD/);
  assert.equal((await request('/', { method: 'POST' })).status, 405);
  assert.equal((await request('/guide_private.xml')).status, 404);
});

test('面板禁止嵌入和内联脚本，只提供约定的静态资源', async () => {
  const files = [];
  const { request, events } = fixture({
    PANEL_ASSETS: { async fetch(req) { files.push(new URL(req.url).pathname); return new Response('file'); } },
  });
  const html = await request('/', { headers: { Accept: 'text/html' } });
  const csp = html.headers.get('Content-Security-Policy');
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /connect-src 'self';/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.equal(html.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(html.headers.get('X-Frame-Options'), 'DENY');
  for (const path of ['/panel.js', '/panel.css', '/matcher.cjs']) {
    const asset = await request(path);
    assert.equal(asset.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(await asset.text(), 'file');
  }
  for (const path of ['/index.html', '/failed_channels.json', '/config/channels.yaml', '/unknown.js']) {
    assert.equal((await request(path)).status, 404);
  }
  assert.deepEqual(files, ['/panel.js', '/panel.css', '/matcher.cjs']);
  assert.deepEqual(events, []);
});

test('状态接口检查必要对象，空桶、未绑定和局部失败不会报告成功', async () => {
  const ok = await fixture().request('/status');
  assert.equal((await ok.json()).ok, true);
  for (const bucket of [undefined, { head: () => null }, {
    async head(key) { if (key.endsWith('.gz')) throw new Error('不可用'); return meta; },
  }]) {
    const res = await fixture({ EPG_BUCKET: bucket }).request('/status');
    assert.equal(res.status, 503);
    assert.equal((await res.json()).ok, false);
  }
});

test('KV 失败或污染时回源，批量匹配复用一次索引并保持顺序', async t => {
  t.mock.method(console, 'warn', () => {});
  for (const get of [async () => 'broken', async () => { throw new Error('KV故障'); }]) {
    const kv = { get, async put() { throw new Error('不可写'); } };
    const { request, events, pending } = fixture({ EPG_KV: kv });
    const res = await request('/match?name=cctv5plus&name=X&name=CCTV5%2B');
    assert.deepEqual((await res.json()).results.map(r => r.success), [true,false,true]);
    assert.deepEqual(events, ['get xmltv/channels.json']);
    await Promise.all(pending);
  }
});

test('单个匹配兼容旧接口，内容变更立即重建索引，空参数不访问存储', async () => {
  let text = catalog;
  const { request, events } = fixture({ EPG_KV: { get: async () => text } });
  const hit = await (await request('/match?name=CCTV5%2B')).json();
  assert.deepEqual(hit.matched, channel);
  text = JSON.stringify([{ name: '其他', id: 'other' }]);
  assert.equal((await (await request('/match?name=CCTV5%2B')).json()).success, false);
  assert.equal((await request('/match?name=%20')).status, 400);
  assert.equal((await request('/match?' + 'name=test&'.repeat(51))).status, 400);
  assert.deepEqual(events, []);
});

test('GET 和 HEAD 共享 ETag，支持条件请求，HEAD 不读取正文', async () => {
  const { request, events } = fixture();
  const head = await request('/guide.xml.gz', { method: 'HEAD' });
  assert.equal(head.body, null);
  assert.equal(head.headers.get('Content-Length'), '4');
  assert.equal(head.headers.get('Content-Type'), 'application/gzip');
  const get = await request('/guide.xml.gz');
  assert.equal(get.headers.get('ETag'), '"123"');
  assert.equal(get.headers.get('ETag'), head.headers.get('ETag'));
  assert.equal(await get.text(), 'data');
  const tag = await request('/guide.xml.gz', { headers: { 'If-None-Match': 'W/"123"' } });
  assert.equal(tag.status, 304);
  assert.equal(tag.body, null);
  assert.deepEqual(events, ['head xmltv/guide.xml.gz','get xmltv/guide.xml.gz','get xmltv/guide.xml.gz']);
  const since = await request('/guide.xml', { method: 'HEAD', headers: { 'If-Modified-Since': meta.uploaded.toUTCString() } });
  assert.equal(since.status, 304);
});

test('Cache API 故障不会影响 GET，缓存键忽略查询字符串', async t => {
  t.mock.method(console, 'warn', () => {});
  const { request, pending } = fixture();
  const keys = [];
  const cache = {
    async match(key) { keys.push(key.url); throw new Error('unavailable'); },
    async put(key, copy) { keys.push(key.url); await copy.text(); throw new Error('no space'); },
  };
  globalThis.caches = { default: cache };
  t.after(() => { delete globalThis.caches; });
  const res = await request('/guide.xml?v=2');
  assert.equal(await res.text(), 'data');
  await Promise.all(pending);
  assert.deepEqual(keys, ['https://example.org/guide.xml','https://example.org/guide.xml']);
});

test('异步 R2 异常由统一错误处理捕获，响应不泄漏内部信息', async t => {
  t.mock.method(console, 'error', () => {});
  const { request } = fixture({ EPG_BUCKET: { async get() { throw new Error('sensitive'); } } });
  const res = await request('/channels.json');
  assert.equal(res.status, 500);
  assert.doesNotMatch(await res.text(), /sensitive/);
  const missing = await fixture({ EPG_BUCKET: undefined }).request('/guide.xml');
  assert.equal(missing.status, 503);
  assert.ok(missing.headers.get('Retry-After'));
});
