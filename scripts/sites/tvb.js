/**
 * 香港无线电视 TVB 数据源
 * API: https://programme.tvb.com/api/schedule?input_date=YYYYMMDD&network_code={code}&_t={timestamp}
 * network_code: J=翡翠台, P=明珠台, B=TVB Plus, C=无线新闻台
 */

import { fetchWithRetry, logger, formatBeijingDate } from '../utils.js';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

/**
 * 获取 TVB 某频道某天的节目单
 * @param {Object} channel   - 频道配置
 * @param {string} channelId - 频道 network_code (J/P/B/C)
 * @param {Date}   date      - 日期
 */
export async function getEpgTvb(channel, channelId, date, retries = 2) {
  const epgs = [];

  const dateStr = formatBeijingDate(date);
  const ts = Math.floor(Date.now() / 1000);
  const url = `https://programme.tvb.com/api/schedule?input_date=${dateStr}&network_code=${channelId}&_t=${ts}`;

  const res = await fetchWithRetry(url, { headers: HEADERS }, retries, 10000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const json = await res.json();
  const list = json?.data?.list;
  if (!Array.isArray(list) || list.length === 0) {
    logger.warn(`[tvb] ${channel.name} (${channelId}) ${dateStr}: 无数据`);
    return epgs;
  }

  const schedules = list[0].schedules || [];
  for (const s of schedules) {
    const title = s.programme_title || s.en_programme_title || '';
    if (!title || !s.event_time) continue;

    const start = new Date(s.event_time * 1000);
    const stop = null;
    const desc = s.synopsis || s.en_synopsis || '';

    epgs.push({ start, stop, title, desc });
  }

  logger.debug(`[tvb] ${channel.name} (${channelId}) ${dateStr}: ${epgs.length} 条节目`);

  return epgs;
}

export async function getChannelsTvb() {
  return [
    { id: 'J', name: 'TVB 翡翠台' },
    { id: 'P', name: 'TVB 明珠台' },
    { id: 'B', name: 'TVB Plus' },
    { id: 'C', name: 'TVB 无线新闻台' },
  ];
}
