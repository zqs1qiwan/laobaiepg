import { scraperRegistry } from './sites/index.js';
import { dateRange, DAY_MS, normalizeProgrammes, mergeDays } from './programmes.js';
import { logger, sleep, formatBeijingDate } from './utils.js';

// 每个源共享一条队列，包括换源、补充和批量请求。某个源退避时其他队列仍可运行。
function createQueue(delay, failureLimit) {
  const tails = new Map();
  const failures = new Map();
  const paused = type => failureLimit > 0 && failures.get(type) >= failureLimit;

  function schedule(type, request) {
    const previous = tails.get(type) ?? Promise.resolve();
    const task = previous.then(async () => {
      if (paused(type)) return null;
      try {
        const result = await request();
        failures.delete(type);
        return result;
      } catch (err) {
        if (['TimeoutError', 'AbortError'].includes(err.name) || /^(fetch failed|HTTP (429|5\d\d))$/.test(err.message)) {
          failures.set(type, (failures.get(type) ?? 0) + 1);
          if (paused(type)) logger.warn(`[${type}] 连续 ${failureLimit} 次网络失败，本轮暂停该源`);
        } else {
          failures.delete(type);
        }
        throw err;
      }
    });
    const cooldown = () => delay && !paused(type) ? sleep(delay) : undefined;
    tails.set(type, task.then(cooldown, cooldown));
    return task;
  }
  return { schedule, paused };
}

export async function crawlChannels(channels, config, {
  now = Date.now(), days, registry = scraperRegistry,
} = {}) {
  const { schedule, paused } = createQueue(config.delay ?? 200, config.failure_limit ?? 3);
  const retries = config.retry ?? 2;
  const datesFor = type => dateRange(registry[type].todayOnly ? 1 :
    days ?? config.source_days?.[type] ?? config.days ?? 7, now);

  async function readSource(channel, source, dates) {
    const { type, id } = source;
    const adapter = registry[type];
    const rows = [];
    const adjacent = [];
    for (const date of dates) {
      if (paused(type) || adapter.isPaused?.()) break;
      try {
        const items = await schedule(type, () =>
          adapter.isPaused?.() ? [] : adapter.getEpg(channel, id, date, retries));
        if (!items) break;
        if (adapter.overlappingDays) {
          // epg.pw 的同一日期可能出现在相邻响应里。当天的完整表优先，避免时间微调后出现两份节目。
          for (const item of items) {
            const start = item?.start;
            if (start >= date && start < +date + DAY_MS) rows.push(item);
            else adjacent.push(item);
          }
        } else {
          rows.push(...items);
        }
      } catch (err) {
        logger.warn(`[${type}] ${channel.name} ${formatBeijingDate(date)}：${err.message}`);
        if (type === 'tvmao' && err.message.includes('限速')) break;
      }
    }
    const valid = normalizeProgrammes(rows, +dates[0], +dates.at(-1) + DAY_MS);
    if (!adjacent.length) return valid;
    const requested = new Set(dates.map(formatBeijingDate));
    const extra = normalizeProgrammes(adjacent, +dates[0], +dates.at(-1) + DAY_MS)
      .filter(p => requested.has(formatBeijingDate(p.start)));
    return mergeDays(valid, extra);
  }

  // 只合并首选同一个批量源的频道。每个响应必须按源 ID 精确拆分。
  async function readBatch(type, sources) {
    const adapter = registry[type];
    const dates = datesFor(type);
    const ids = [...new Set(sources.map(s => s.id))];
    const rows = new Map(ids.map(id => [id, []]));
    for (const date of dates) {
      for (let i = 0; i < ids.length; i += 10) {
        const chunk = ids.slice(i, i + 10);
        try {
          const batch = await schedule(type, () => adapter.batch(chunk, formatBeijingDate(date), retries));
          if (!batch) break;
          for (const id of chunk) rows.get(id).push(...(batch.get(id) ?? []));
        } catch (err) {
          logger.warn(`[${type}] ${formatBeijingDate(date)} 批量请求失败：${err.message}`);
        }
      }
    }
    for (const [id, items] of rows) {
      rows.set(id, normalizeProgrammes(items, +dates[0], +dates.at(-1) + DAY_MS));
    }
    return rows;
  }

  const batches = new Map();
  for (const channel of channels) {
    const first = channel.sources?.[0];
    if (!first || !registry[first.type].batch) continue;
    if (!batches.has(first.type)) batches.set(first.type, []);
    batches.get(first.type).push(first);
  }
  for (const [type, sources] of batches) batches.set(type, readBatch(type, sources));

  async function fetchChannel(channel) {
    const sources = channel.sources ?? [];
    if (!sources.length) return [];
    const primary = sources[0];
    let targetDates = datesFor(primary.type);
    let result = [];
    for (const source of sources) {
      const dates = datesFor(source.type);
      const available = new Set(result.map(p => formatBeijingDate(p.start)));
      const supplement = primary.type === 'kankanews' && source.type === 'tvmao';
      // 主源完全失败时，备用源可以提供其全部日期。部分失败仅补缺失日。
      if (!result.length || supplement) targetDates = dates;
      const missing = dates.filter(date => date <= targetDates.at(-1) && !available.has(formatBeijingDate(date)));
      if (!missing.length) continue;
      const batch = source === primary && batches.get(source.type);
      const fresh = batch ? (await batch).get(source.id) : await readSource(channel, source, missing);
      if (fresh.length) {
        result = mergeDays(result, fresh);
        logger.info(`${channel.name} [${source.type}] ${fresh.length} 条节目`);
      }
      if (config.change_source === false) break;
    }
    if (!result.length) logger.warn(`${channel.name} 所有源均无有效节目`);
    return result;
  }

  const rows = await Promise.all(channels.map(fetchChannel));
  const data = new Map();
  channels.forEach(({ id }, i) => {
    if (rows[i].length) data.set(id, rows[i]);
  });
  return data;
}
