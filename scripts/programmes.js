import { cleanText, formatBeijingDateDash } from './utils.js';

export const DAY_MS = 86_400_000;
const OFFSET_MS = 8 * 3_600_000;

// 同一次抓取共用一个北京时间零点，避免长任务跨日后日期范围漂移。
export function dateRange(days, now = Date.now()) {
  const midnight = Math.floor((Number(now) + OFFSET_MS) / DAY_MS) * DAY_MS - OFFSET_MS;
  return Array.from({ length: days }, (_, i) => new Date(midnight + i * DAY_MS));
}

// XMLTV 精度到秒。上游乱序、缺字段或跨日重复时，同一秒只保留第一条有效记录。
export function normalizeProgrammes(items, from, until = Infinity) {
  const unique = new Map();
  for (const item of items) {
    if (!(item?.start instanceof Date)) continue;
    const start = Math.floor(item.start.getTime() / 1000) * 1000;
    if (!Number.isFinite(start) || start < from || start >= until || unique.has(start)) continue;
    const title = cleanText(item.title);
    if (!title) continue;
    const stop = Math.floor(item.stop?.getTime?.() / 1000) * 1000;
    unique.set(start, {
      start: new Date(start), stop: stop > start ? new Date(stop) : null,
      title, desc: cleanText(item.desc), icon: cleanText(item.icon),
    });
  }
  return [...unique.values()].sort((a, b) => a.start - b.start);
}

function groupByDate(items) {
  const groups = new Map();
  for (const item of items) {
    const date = formatBeijingDateDash(item.start);
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date).push(item);
  }
  return groups;
}

// 双源补充和旧版兜底共用同一条规则：某日已有新节目时，保留该日的新版本。
export function mergeDays(primary, backup) {
  const days = groupByDate(primary);
  for (const [date, items] of groupByDate(backup)) {
    if (!days.has(date)) days.set(date, items);
  }
  const programmes = [...days.keys()].sort().flatMap(date => days.get(date));
  // 完成跨天合并后再推断结束时间，不能让最后一条节目覆盖次日或中间缺失的整天。
  return programmes.map((item, i) => {
    const next = programmes[i + 1]?.start;
    let stop = item.stop;
    if (next && stop > next) stop = next;
    if (!stop) {
      const midnight = new Date(dateRange(1, item.start)[0].getTime() + DAY_MS);
      stop = next && next < midnight ? next : midnight;
    }
    return { ...item, stop };
  });
}
