import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Script, runInNewContext } from 'node:vm';
import yaml from 'js-yaml';
import { loadConfig, validateConfig, ROOT } from '../scripts/config.js';
import { buildAliasIndex, findChannel } from '../worker/matcher.js';
import { GUIDES } from '../worker/router.js';

const { channels, output } = loadConfig();
const index = buildAliasIndex(channels);
const find = name => findChannel(name, index)?.id;

test('Worker 路由和抓取分表一致，每个频道恰好在一个地区表内', () => {
  assert.deepEqual(output.files.map(f => f.filename), GUIDES);
  for (const ch of channels) {
    assert.equal(output.files.filter(f => f.groups.includes(ch.group)).length, 1, ch.id);
    assert.equal(find(ch.id), ch.id);
    assert.equal(find(ch.name), ch.id);
    for (const alias of ch.aliases ?? []) {
      assert.equal(find(alias), ch.id, alias);
      assert.equal(find(alias.toLowerCase()), ch.id, alias);
    }
  }
  assert.equal(channels.find(ch => ch.id === 'CCTV4K').sources[0].id, 'cctv4k');
});

test('正则与别名处理全角、繁体、清晰度、多位数和 +，拒绝无效编号', () => {
  for (const [name, id] of [
    ['ＣＣＴＶ－５＋ 体育赛事','CCTV5+'], ['CCTV5PLUS HD','CCTV5+'], ['CCTV 4K','CCTV4K'],
    ['CCTV-4K UHD','CCTV4K'], ['cctv-14 少儿','CCTV14'], ['浙江衛視 4K HD','zhejiangweishi'],
    ['CHC影迷电影','chcyingmidianying'], ['CHC高清电影','chcgaoqingdianying'], ['espnu hd','espnu'],
  ]) assert.equal(find(name), id, name);
  for (const name of ['CCTV','CCTV 123','CCTV-999','CCTV1abc','CCTV+','浙江卫视99']) assert.equal(find(name), undefined, name);
  for (const name of ['翡翠臺','鳳凰資訊','無線新聞']) assert.ok(find(name));
});

test('拒绝不安全的输出路径、未知源、重复 ID、缺失分组和非法抓取参数', () => {
  for (const [modify, error] of [
    [c => c.output.files[1].filename = '../guide.xml', /文件名/],
    [c => c.channels[0].sources[0].type = 'constructor', /未知数据源/],
    [c => c.channels.push(c.channels[0]), /重复频道/],
    [c => c.output.files[1].groups.pop(), /未覆盖/],
    [c => c.crawl.retry = -1, /retry/],
    [c => c.crawl.source_days.tvmao = 10, /tvmao/],
    [c => c.channels[0].aliases.push('CCTV1'), /冲突/],
  ]) {
    const config = loadConfig();
    modify(config);
    assert.throws(() => validateConfig(config), error);
  }
});

test('CLI 对错误参数和拼错的 --test 立即报错，精确查找不连带 CCTV10', () => {
  function cli(...args) {
    return spawnSync(process.execPath, ['scripts/grab.js', ...args], { cwd: ROOT, encoding: 'utf8' });
  }
  for (const args of [['--days','0'], ['--days','8'], ['--channel'], ['--tes'], ['--channel','   ']]) {
    assert.equal(cli(...args, '--check').status, 1);
  }
  const result = cli('--check','--channel','CCTV1');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /共 1 个频道/);
});

test('管理页脚本可解析，M3U 提取名称时排除播放地址和 URL 参数', () => {
  const html = readFileSync(new URL('../admin/index.html', import.meta.url), 'utf8');
  assert.match(html, /defer src="\.\/matcher\.cjs"[\s\S]*defer src="\.\/panel\.js"/);
  assert.doesNotMatch(html, /\son\w+\s*=|<script>/i);
  const script = readFileSync(new URL('../admin/panel.js', import.meta.url), 'utf8');
  new Script(script);
  assert.doesNotMatch(script, /\/match\?|\.innerHTML/);
  const matcher = readFileSync(new URL('../admin/matcher.cjs', import.meta.url), 'utf8');
  const { parseNames: parse, findChannel: lookup, buildAliasIndex: build } =
    runInNewContext(matcher + '\n({ parseNames, findChannel, buildAliasIndex })');
  assert.equal(lookup('CCTV5PLUS', build(loadConfig().channels)).id, 'CCTV5+');
  const playlist = '#EXTM3U\n#EXTINF:-1 tvg-name="CCTV1",测试\nhttps://example.com/live?token=xyz\n#EXTINF:-1,翡翠台\nrtsp://test';
  assert.deepEqual([...parse(playlist)], ['CCTV1', '翡翠台']);
  assert.deepEqual([...parse('CCTV1\nCCTV1\n\nhttps://example.org')], ['CCTV1', 'CCTV1']);
});

test('工作流 YAML 可读', () => {
  for (const file of ['check','grab','test-iqilu','test-tvmao','test-zbrt']) {
    const workflow = yaml.load(readFileSync(new URL('../.github/workflows/' + file + '.yml', import.meta.url), 'utf8'));
    assert.ok(workflow.jobs);
  }
});
