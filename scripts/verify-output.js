import { readFile, appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import xml2js from 'xml2js';
import { ROOT, loadConfig } from './config.js';

const { channels, output } = loadConfig();
const dir = resolve(ROOT, process.argv[2] || output.local_dir || 'output');
const read = file => readFile(resolve(dir, file));
const index = JSON.parse(await read('channels.json'));
const failed = JSON.parse(await read('failed_channels.json'));
assert.deepEqual(index.map(c => c.id), channels.map(c => c.id), '频道索引与当前配置不符');
assert.ok(index.some(c => c.programmeCount > c.fallbackCount), '没有新节目');
const failures = index.filter(c => c.epgStatus === 'fallback' || c.epgStatus === 'missing');
assert.deepEqual(failed.channels.map(c => c.id), failures.map(c => c.id), '抓取失败清单与索引不符');

for (const { filename, groups } of output.files) {
  const xml = await read(filename);
  assert.ok(xml.equals(gunzipSync(await read(filename + '.gz'))), filename + ' 和压缩包内容不一致');
  const { tv } = await xml2js.parseStringPromise(xml);
  const expected = index.filter(ch => ch.hasEpg && (!groups.length || groups.includes(ch.group)));
  assert.deepEqual((tv?.channel ?? []).map(c => c.$.id), expected.map(c => c.id), filename + ' 频道不符');
  const counts = new Map(expected.map(c => [c.id, 0]));
  const last = new Map();
  for (const item of tv?.programme ?? []) {
    const { start, stop, channel } = item.$;
    assert.ok(counts.has(channel), filename + ' 未声明的频道 ' + channel);
    assert.ok(/^\d{14} \+0000$/.test(start) && /^\d{14} \+0000$/.test(stop) && start < stop,
      `${channel} 时间异常 ${start} - ${stop}`);
    assert.ok(!last.has(channel) || last.get(channel) <= start, `${channel} 节目重叠 ${start}`);
    last.set(channel, stop);
    counts.set(channel, counts.get(channel) + 1);
  }
  for (const ch of expected) assert.equal(counts.get(ch.id), ch.programmeCount, filename + ' ' + ch.id);
  console.log(`${filename} 和 gzip 校验通过，${expected.length} 个频道，${tv?.programme?.length ?? 0} 条节目`);
}

const summary = [
  '### EPG 抓取结果', '', '| 项目 | 数量 |', '|---|---:|',
  `| 总频道 | ${index.length} |`,
  `| 新抓到节目 | ${index.filter(c => c.programmeCount > c.fallbackCount).length} |`,
  `| 沿用部分或全部旧数据 | ${index.filter(c => c.fallbackCount).length} |`,
  `| 抓取失败 | ${failures.length} |`,
  `| 无数据源 | ${index.filter(c => !c.sources.length).length} |`,
  `| 最终有节目单 | ${index.filter(c => c.hasEpg).length} |`,
  `| 节目总数 | ${index.reduce((n, c) => n + c.programmeCount, 0)} |`, '',
].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
