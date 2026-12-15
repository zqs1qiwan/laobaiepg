// 使用本地 workerd 与临时 R2、KV 验证 Wrangler 导出的完整 Worker 包。
import { Miniflare } from 'miniflare';
import assert from 'node:assert/strict';
import { gzipSync, gunzipSync } from 'node:zlib';

const mf = new Miniflare({
  scriptPath: 'dist/index.js', modules: true,
  modulesRules: [{ type: 'Text', include: ['**/*.html', '**/*.svg'] }],
  compatibilityDate: '2024-01-01', compatibilityFlags: ['nodejs_compat'],
  r2Buckets: ['EPG_BUCKET'], kvNamespaces: ['EPG_KV'],
  assets: {
    directory: 'admin', binding: 'PANEL_ASSETS',
    routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
  },
});

try {
  const request = (path, init) => mf.dispatchFetch('http://localhost' + path, init);
  const index = await request('/', { headers: { Accept: 'text/html' } });
  assert.match(index.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await index.text(), /LaobaiEPG 管理面板/);
  assert.equal((await (await request('/')).json()).name, 'LaobaiEPG');
  assert.equal((await request('/index.html')).status, 404);
  for (const file of ['panel.css', 'panel.js', 'matcher.cjs']) {
    const response = await request('/' + file);
    assert.equal(response.status, 200, file);
    assert.match(response.headers.get('content-type'), file.endsWith('css') ? /text\/css/ : /text\/javascript/);
    assert.ok((await response.text()).length > 100, file);
  }
  assert.match(await (await request('/favicon.svg')).text(), /<svg/);
  assert.equal((await request('/status')).status, 503);
  const bucket = await mf.getR2Bucket('EPG_BUCKET');
  const xml = '<tv><channel id="test"/></tv>';
  await bucket.put('xmltv/guide.xml', xml);
  await bucket.put('xmltv/guide.xml.gz', Uint8Array.from(gzipSync(xml)).buffer);
  await bucket.put('xmltv/channels.json', JSON.stringify([{ id: 'test', name: '测试频道' }]));
  assert.equal((await request('/status')).status, 200);
  const match = await request('/match?name=test&name=unknown');
  assert.deepEqual((await match.json()).results.map(r => r.success), [true, false]);
  const get = await request('/guide.xml');
  assert.equal(await get.text(), xml);
  const head = await request('/guide.xml', { method: 'HEAD' });
  assert.equal(head.headers.get('etag'), get.headers.get('etag'));
  assert.equal(await head.text(), '');
  const conditional = await request('/guide.xml', { headers: { 'If-None-Match': get.headers.get('etag') } });
  assert.equal(conditional.status, 304);
  const compressed = await request('/guide.xml.gz');
  assert.equal(gunzipSync(Buffer.from(await compressed.arrayBuffer())).toString(), xml);
  console.log('Worker 本地运行时检查通过，页面、R2、频道索引、条件请求和 gzip 均可用');
} finally {
  await mf.dispose();
}
