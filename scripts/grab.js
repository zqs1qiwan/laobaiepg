#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { loadConfig, ROOT } from './config.js';
import { dateRange } from './programmes.js';
import { crawlChannels } from './crawl.js';
import { writeOutput } from './output.js';
import { generateSummary } from './xmltv.js';
import { logger, formatBeijingDateDash } from './utils.js';
import { buildAliasIndex, findChannel } from '../worker/matcher.js';

function selectChannels(channels, query) {
  if (!query) return channels;
  const exact = findChannel(query, buildAliasIndex(channels));
  if (exact) return [exact];
  const matches = channels.filter(ch => [ch.name, ch.id, ...(ch.aliases ?? [])]
    .some(name => name.toLowerCase().includes(query.toLowerCase())));
  if (!matches.length) throw new Error(`未找到频道 ${query}`);
  return matches;
}

async function main() {
  const { values } = parseArgs({ options: {
    channel: { type: 'string' }, days: { type: 'string' },
    test: { type: 'boolean' }, check: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) {
    console.log('用法：node scripts/grab.js [--check] [--days 1-7] [--channel 名称或ID] [--test]');
    return;
  }
  if (values.days !== undefined && !/^[1-7]$/.test(values.days)) throw new Error('--days 必须是 1 到 7 的整数');
  if (values.channel !== undefined && !values.channel.trim()) throw new Error('--channel 缺少频道名称');
  const days = values.days ? Number(values.days) : undefined;
  const query = values.channel?.trim();
  const test = values.test || Boolean(query);
  const { channels, crawl, output } = loadConfig();
  const targets = selectChannels(channels, query);
  const inactive = targets.filter(ch => !ch.sources?.length);
  logger.info(`配置有效，共 ${targets.length} 个频道，${inactive.length} 个无源，${output.files.length} 个输出表`);
  if (inactive.length) logger.info(`未配置数据源：${inactive.map(ch => ch.name).join('、')}`);
  if (values.check) return;

  const now = Date.now();
  const [from] = dateRange(1, now);
  logger.info(`${test ? '只读测试' : '全量抓取'}，从北京时间 ${formatBeijingDateDash(from)} 起，${days ? days + ' 天' : '按源配置天数'}`);
  const fresh = await crawlChannels(targets, crawl, { days, now });
  const { totalChannels, totalProgrammes } = generateSummary(targets, fresh);
  logger.info(`成功 ${totalChannels}，失败 ${targets.length - totalChannels - inactive.length}，节目 ${totalProgrammes} 条`);
  if (test) {
    if (query) {
      for (const ch of targets) {
        for (const p of (fresh.get(ch.id) ?? []).slice(0, 10)) {
          logger.info(`${ch.name} ${p.start.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}  ${p.title}`);
        }
      }
    }
    logger.info('测试模式，不写入文件');
    return;
  }
  await writeOutput({
    channels, fresh, files: output.files, from,
    outputDir: resolve(ROOT, output.local_dir ?? 'output'),
    previousDir: process.env.EPG_PREVIOUS_DIR || undefined,
  });
}

main().catch(err => {
  logger.error(process.env.DEBUG ? err.stack : err.message);
  process.exitCode = 1;
});
