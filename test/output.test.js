import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import xml2js from 'xml2js';
import { writeOutput } from '../scripts/output.js';
import { dateRange } from '../scripts/programmes.js';

const [from, next] = dateRange(2, Date.UTC(2026, 0, 1));
const files = [{ filename: 'guide.xml', groups: [] }, { filename: 'guide_mainland.xml', groups: ['地方台'] }];
const channels = ['a','b','c'].map((id, i) => ({
  id, name: id + '&测试', group: i ? '地方台' : '海外', sources: i === 2 ? [] : [{ type: 'cntv', id }],
}));
const programme = (start, title) => ({ start, title, stop: null, desc: '中文 <>&🎬', icon: 'https://example.org/1.jpg' });

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'laobaiepg-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('按北京日期补旧，分表、全量、索引和 gzip 一致，失败清单可清空', async t => {
  const outputDir = await temp(t);
  const options = { outputDir, from, files, channels };
  const old = new Map([
    ['a', [programme(from, '旧版'), programme(next, '明天')]],
    ['b', [programme(from, '旧乙')]],
  ]);
  await writeOutput({ ...options, fresh: old });
  const fresh = new Map([['a', [programme(from, '今天')]]]);
  const index = await writeOutput({ ...options, fresh });
  assert.deepEqual(index.map(c => c.epgStatus), ['partial','fallback','unconfigured']);
  assert.deepEqual(index.map(c => c.programmeCount), [2,1,0]);
  const read = name => readFile(join(outputDir, name));
  for (const { filename } of files) {
    const xml = await read(filename);
    assert.deepEqual(gunzipSync(await read(filename + '.gz')), xml);
    const { tv } = await xml2js.parseStringPromise(xml);
    const titles = tv.programme.map(p => p.title[0]._);
    assert.deepEqual(titles, filename === 'guide.xml' ? ['今天','明天','旧乙'] : ['旧乙']);
    assert.equal(tv.programme.at(-1).desc[0]._, '中文 <>&🎬');
    assert.equal(tv.programme.at(-1).icon[0].$.src, 'https://example.org/1.jpg');
    assert.match(tv.channel[0].icon[0].$.src, /^https:\/\//);
  }
  assert.deepEqual(JSON.parse(await read('failed_channels.json')).channels.map(c => c.id), ['b']);
  await writeOutput({ ...options, fresh: old });
  assert.deepEqual(JSON.parse(await read('failed_channels.json')).channels, []);
  assert.equal((await readdir(outputDir)).some(f => f.startsWith('.grab-')), false);
});

test('旧 XML 有坏行、过期节目和非法结束时间时，保留其他有效记录', async t => {
  const outputDir = await temp(t);
  await writeFile(join(outputDir, 'guide.xml'), `<tv>
    <programme channel="b"><title>缺少开始</title></programme>
    <programme start="20251231235959 +0800" channel="b"><title>过期</title></programme>
    <programme start="20260101001000 +0800" stop="bad" channel="b"><title>有效</title></programme>
    <programme start="bad" channel="b"><title>无效</title></programme>
    <programme start="20260101001000 +0800" channel="b"><title>重复</title></programme>
  </tv>`);
  const fresh = new Map([['a',[programme(from, '今天')]]]);
  const index = await writeOutput({ channels, outputDir, fresh, files, from });
  assert.equal(index[1].programmeCount, 1);
  const xml = await readFile(join(outputDir,'guide_mainland.xml'), 'utf8');
  assert.match(xml, /有效/);
  assert.doesNotMatch(xml, /NaN|过期|无效|重复/);
});

test('全量零结果不得覆盖旧文件', async t => {
  const outputDir = await temp(t);
  const file = join(outputDir, 'guide.xml');
  await writeFile(file, 'original');
  await assert.rejects(writeOutput({ channels, outputDir, fresh: new Map(), files, from }), /停止发布/);
  assert.equal(await readFile(file, 'utf8'), 'original');
});
