import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import xml2js from 'xml2js';
import { logger } from './utils.js';
import { DAY_MS, mergeDays, normalizeProgrammes } from './programmes.js';
import { generateXmltv, logoUrl } from './xmltv.js';

function parseTime(value) {
  const match = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\s*([+-]\d{4})?$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, offset] = match;
  return new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${offset ?? 'Z'}`);
}

async function readGuide(path, from) {
  const result = new Map();
  try {
    const { tv } = await xml2js.parseStringPromise(await readFile(path, 'utf8'));
    if (!tv) return result;
    for (const item of tv.programme ?? []) {
      const { start, stop, channel } = item?.$ ?? {};
      if (!channel || !start) continue;
      if (!result.has(channel)) result.set(channel, []);
      const title = item.title?.[0];
      const desc = item.desc?.[0];
      result.get(channel).push({
        start: parseTime(start), stop: parseTime(stop),
        title: title?._ ?? title, desc: desc?._ ?? desc, icon: item.icon?.[0]?.$?.src,
      });
    }
    for (const [id, items] of result) {
      const valid = normalizeProgrammes(items, from, +from + 7 * DAY_MS);
      if (valid.length) result.set(id, valid);
      else result.delete(id);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') logger.warn(`无法读取旧节目单 ${path}，${err.message}`);
    result.clear();
  }
  return result;
}

// 全量文件、分表和索引从同一份合并结果生成。旧全量丢失时兼容仅保留分表的目录。
async function loadPrevious(dir, files, from) {
  const old = await readGuide(join(dir, 'guide.xml'), from);
  if (old.size) return old;
  for (const { filename } of files) {
    if (filename === 'guide.xml') continue;
    const regional = await readGuide(join(dir, filename), from);
    for (const [id, rows] of regional) old.set(id, rows);
  }
  return old;
}

function buildIndex(channels, data, fresh) {
  return channels.map(channel => {
    const { id, name, group, region = null, logo = '', aliases = [] } = channel;
    const sources = (channel.sources ?? []).map(({ type, id }) => ({ type, id }));
    const programmeCount = data.get(id)?.length ?? 0;
    const freshCount = fresh.get(id)?.length ?? 0;
    const fallbackCount = programmeCount - freshCount;
    let epgStatus = sources.length ? 'missing' : 'unconfigured';
    if (freshCount) epgStatus = fallbackCount ? 'partial' : 'fresh';
    else if (fallbackCount) epgStatus = 'fallback';
    return {
      id, name, group, region, logo, logo_url: logoUrl(channel), aliases, sources,
      hasEpg: programmeCount > 0, programmeCount, epgStatus, fallbackCount,
    };
  });
}

export async function writeOutput({ channels, fresh, files, from, outputDir, previousDir = outputDir }) {
  if (!channels.some(ch => fresh.get(ch.id)?.length)) throw new Error('全量抓取没有获取到节目，停止发布');
  const previous = await loadPrevious(previousDir, files, from);
  const data = new Map();
  for (const { id } of channels) {
    data.set(id, mergeDays(fresh.get(id) ?? [], previous.get(id) ?? []));
  }

  const index = buildIndex(channels, data, fresh);
  const timestamp = new Date().toISOString();
  const failed = index.filter(ch => ch.sources.length && !fresh.get(ch.id)?.length)
    .map(ch => ({
      id: ch.id, name: ch.name, sources: ch.sources.map(s => s.type),
      failedAt: timestamp, fallbackCount: ch.fallbackCount,
    }));
  logger.info(`${failed.length} 个频道抓取失败，${index.filter(ch => ch.fallbackCount).length} 个频道沿用部分或全部旧数据`);

  await mkdir(outputDir, { recursive: true });
  const stage = await mkdtemp(join(outputDir, '.grab-'));
  const filenames = [];
  async function stageFile(filename, contents) {
    await writeFile(join(stage, filename), contents);
    filenames.push(filename);
  }
  try {
    for (const { filename, groups } of files) {
      const xml = generateXmltv(channels, data, groups);
      await stageFile(filename, xml);
      await stageFile(filename + '.gz', gzipSync(xml));
      logger.info(`${filename} ${(Buffer.byteLength(xml) / 1024).toFixed(0)} KB`);
    }
    // 即使本次无失败也要上传空列表，清除上一次在 R2 中留下的记录。
    await stageFile('failed_channels.json', JSON.stringify({ timestamp, channels: failed }, null, 2));
    await stageFile('channels.json', JSON.stringify(index, null, 2));
    for (const name of filenames) await rename(join(stage, name), join(outputDir, name));
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
  return index;
}
