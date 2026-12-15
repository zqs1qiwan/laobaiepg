import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import yaml from 'js-yaml';
import { scraperRegistry } from './sites/index.js';
import { buildAliasIndex, findChannel } from '../worker/matcher.js';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));

function requireValue(ok, message) {
  if (!ok) throw new Error('配置错误：' + message);
}

const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

export function validateConfig({ channels, crawl, output }) {
  requireValue(Array.isArray(channels) && channels.length, 'channels 不能为空');
  const ids = new Set();
  const groups = new Set();
  for (const [i, channel] of channels.entries()) {
    requireValue(nonempty(channel?.id) && nonempty(channel.name) && nonempty(channel.group),
      `第 ${i + 1} 个频道必须有 id、name、group`);
    const { id, group, aliases = [], sources } = channel;
    requireValue(!ids.has(id.toLowerCase()), `重复频道 ID ${id}`);
    ids.add(id.toLowerCase());
    groups.add(group);
    requireValue(Array.isArray(aliases) && aliases.every(nonempty), `${id} 的 aliases 必须为字符串列表`);
    requireValue(channel.logo == null || nonempty(channel.logo), `${id} 的 logo 无效`);
    // YAML 中仅保留注释的归档源会被解析为 null。
    requireValue(sources === null || Array.isArray(sources), `${id} 的 sources 缺失或格式错误，无源请填 []`);
    const seen = new Set();
    for (const source of sources ?? []) {
      requireValue(Object.hasOwn(scraperRegistry, source?.type), `${id} 未知数据源 ${source?.type}`);
      requireValue(nonempty(source.id), `${id} 的 ${source.type} 数据源 ID 必须是非空字符串`);
      const key = `${source.type}/${source.id}`;
      requireValue(!seen.has(key), `${id} 重复数据源 ${key}`);
      seen.add(key);
    }
  }

  const index = buildAliasIndex(channels);
  for (const channel of channels) {
    for (const name of [channel.name, ...(channel.aliases ?? [])]) {
      const other = [name, name.toLowerCase()].map(value => findChannel(value, index)).find(hit => hit !== channel);
      requireValue(!other, `名称冲突 ${name}（${channel.id} 与 ${other?.id}）`);
    }
  }

  requireValue(integer(crawl?.days ?? 7, 1, 7), 'crawl.days 必须为 1 到 7 的整数');
  requireValue(integer(crawl?.retry ?? 2, 0, 10), 'crawl.retry 必须为 0 到 10 的整数');
  requireValue(integer(crawl?.delay ?? 200, 0, 60000), 'crawl.delay 必须为 0 到 60000 的整数');
  requireValue(integer(crawl?.failure_limit ?? 3, 0, 100), 'crawl.failure_limit 必须为 0 到 100 的整数');
  requireValue(typeof (crawl?.change_source ?? true) === 'boolean', 'crawl.change_source 必须是布尔值');
  for (const [type, days] of Object.entries(crawl?.source_days ?? {})) {
    requireValue(Object.hasOwn(scraperRegistry, type), `source_days 未知数据源 ${type}`);
    requireValue(integer(days, 1, 7), `source_days.${type} 必须为 1 到 7 的整数`);
  }

  requireValue(nonempty(output?.local_dir ?? 'output'), '输出目录无效');
  requireValue(Array.isArray(output?.files), '缺少 output.files');
  const files = new Set();
  const regions = new Set();
  for (const file of output.files) {
    const { filename, groups: filter } = file;
    requireValue(/^guide(?:_[a-z0-9_-]+)?\.xml$/.test(filename) && !files.has(filename),
      `输出文件名无效或重复 ${filename}`);
    files.add(filename);
    requireValue(Array.isArray(filter) && (filename === 'guide.xml') === !filter.length,
      `${filename} 分组无效，仅 guide.xml 的 groups 应为空`);
    for (const group of filter) {
      requireValue(groups.has(group), `${filename} 未知分组 ${group}`);
      regions.add(group);
    }
  }
  requireValue(files.has('guide.xml'), '缺少全量 guide.xml');
  if (files.size > 1) {
    for (const group of groups) requireValue(regions.has(group), `分表未覆盖 ${group}`);
  }
}

export function loadConfig() {
  const read = name => yaml.load(readFileSync(resolve(ROOT, 'config', name), 'utf8'));
  const { channels } = read('channels.yaml');
  const { crawl = {}, output } = read('sources.yaml');
  validateConfig({ channels, crawl, output });
  return { channels, crawl, output };
}
