import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import yaml from 'js-yaml';
import { ROOT, loadConfig, validateConfig } from '../scripts/config.js';
import { createWorker, GUIDES } from '../worker/router.js';

const read = file => readFileSync(resolve(ROOT, file), 'utf8').replaceAll('\r\n', '\n');
const guides = readdirSync(resolve(ROOT, 'docs')).filter(name => name.endsWith('.md'));

test('文档引用的本地文件、命令和订阅地址与项目一致', () => {
  const { scripts } = JSON.parse(read('package.json'));
  const home = ['README.md', 'README_EN.md'];
  for (const file of [...home, ...guides.map(name => 'docs/' + name)]) {
    const md = read(file);
    for (const [, ref] of md.matchAll(/\[[^\]\n]*\]\(([^)\s]+)\)/g)) {
      if (/^(?:https?:|#)/.test(ref)) continue;
      const target = resolve(ROOT, dirname(file), ref.split('#')[0]);
      assert.ok(existsSync(target), file + ' 引用缺失文件 ' + ref);
    }
    for (const [, command] of md.matchAll(/npm run ([a-z:-]+)/g)) {
      assert.ok(Object.hasOwn(scripts, command), file + ' 命令不存在 ' + command);
    }
    if (home.includes(file)) {
      for (const name of GUIDES) {
        for (const ext of ['', '.gz']) {
          assert.ok(md.includes('/' + name + ext + ')'), file + ' 缺少订阅地址 ' + name + ext);
        }
      }
    }
  }
});

test('频道文档的 YAML 示例通过配置校验', () => {
  const snippets = [...read('docs/channels.md').matchAll(/\x60{3}yaml\n([\s\S]*?)\n\x60{3}/g)];
  assert.ok(snippets.length);
  for (const [, source] of snippets) {
    const config = loadConfig();
    for (const item of yaml.load(source)) {
      const current = config.channels.find(ch => ch.id === item.id);
      if (current) Object.assign(current, item);
      else config.channels.push(item);
    }
    validateConfig(config);
  }
});

test('API 文档的单个和批量查询示例与 Worker 实际响应相同', async () => {
  const worker = createWorker({});
  const text = JSON.stringify(loadConfig().channels);
  const env = { EPG_BUCKET: { get: async () => ({ text: async () => text }) } };
  const examples = [...read('docs/api.md').matchAll(/curl -sS "(http:\/\/127\.0\.0\.1:\d+\/match\?[^"]+)"\n\x60{3}\n\n\x60{3}json\n([\s\S]*?)\n\x60{3}/g)];
  assert.ok(examples.length >= 2);
  for (const [, url, expected] of examples) {
    const res = await worker.fetch(new Request(url), env, {});
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), JSON.parse(expected));
  }
});
