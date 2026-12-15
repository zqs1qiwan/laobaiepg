import test from 'node:test';
import assert from 'node:assert/strict';
import { crawlChannels } from '../scripts/crawl.js';
import { dateRange, DAY_MS, normalizeProgrammes, mergeDays } from '../scripts/programmes.js';
import { formatBeijingDateDash, formatXmltvTime } from '../scripts/utils.js';

const now = Date.parse('2026-12-31T16:00:00Z');
const [today, tomorrow] = dateRange(2, now);
const channel = (id, ...types) => ({ id, name: id, sources: types.map(type => ({ id, type })) });
const row = (date, title) => ({ start: date, title });
const config = { delay: 0, days: 2, retry: 0 };

test('北京时间跨年和跨月不依赖运行时系统时区', () => {
  assert.equal(formatBeijingDateDash(dateRange(1, now - 1)[0]), '2026-12-31');
  assert.equal(formatBeijingDateDash(today), '2027-01-01');
  assert.equal(formatXmltvTime(tomorrow), '20270101160000 +0000');
});

test('无序、重复、无效、越界和含 XML 非法字符的节目归一化', () => {
  const later = new Date(+today + 60000);
  const rows = normalizeProgrammes([
    { start: later, stop: today, title: '节目\u0001🎬 ' }, null,
    row(new Date(NaN), '无效'), row(new Date(+today - 1), '过期'), row(tomorrow, '越界'),
    row(today, '  '), row(today, 42), row(today, '首条'), row(new Date(+today + 333), '重复'),
  ], today, tomorrow);
  const merged = mergeDays(rows, []);
  assert.deepEqual(merged.map(p => p.title), ['首条', '节目🎬']);
  assert.deepEqual(merged.map(p => p.stop), [later, tomorrow]);
});

test('同一源串行，不同源并行，零重试配置传到请求层', async () => {
  let finished = false;
  let inFlight = false;
  const registry = {
    a: { async getEpg(ch, id, date, retries) {
      assert.equal(inFlight, false);
      assert.equal(retries, 0);
      inFlight = true;
      await new Promise(resolve => setImmediate(resolve));
      finished = true;
      inFlight = false;
      return [row(date, id)];
    } },
    b: { async getEpg(ch, id, date) {
      assert.equal(finished, false);
      return [row(date, id)];
    } },
  };
  const data = await crawlChannels([channel('1','a'), channel('2','a'), channel('3','b')], config,
    { days: 1, registry, now });
  assert.deepEqual([...data.keys()], ['1','2','3']);
});

test('单日失败保留其他日期，备用源只补缺失日', async () => {
  const requests = [];
  const registry = {
    primary: { getEpg(ch, id, date) {
      if (+date === +tomorrow) throw new Error('单日故障');
      return [row(date, '主源')];
    } },
    extra: { getEpg(ch, id, date) {
      requests.push(date);
      return [row(date, '补充')];
    } },
  };
  const channels = [channel('x','primary','extra')];
  const data = await crawlChannels(channels, config, { now, registry });
  assert.deepEqual(requests, [tomorrow]);
  assert.deepEqual(data.get('x').map(p => p.title), ['主源', '补充']);
  const single = await crawlChannels(channels, { ...config, change_source: false }, { now, registry });
  assert.equal(single.get('x').length, 1);
});

test('仅当天的源不受 --days 扩大，双源合并避免对同一天重复请求', async () => {
  const calls = [];
  const registry = {
    kankanews: { todayOnly: true, getEpg(ch, id, date) {
      calls.push(['kankanews', date]); return [row(date, '主源')];
    } },
    tvmao: { getEpg(ch, id, date) {
      calls.push(['tvmao', date]); return [row(date, '次日')];
    } },
  };
  const data = await crawlChannels([channel('a','kankanews','tvmao')], config, { now, days: 2, registry });
  assert.deepEqual(calls, [['kankanews',today], ['tvmao',tomorrow]]);
  assert.deepEqual(data.get('a').map(p => p.title), ['主源','次日']);
});

test('CNTV 每十个频道一批，不能把响应中的其他频道填给缺失频道', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    calls++;
    const ids = new URL(url).searchParams.get('c').split(',');
    const response = {};
    for (const id of ids.filter(id => id !== '2')) {
      response[id] = { program: [{ t: id, st: now / 1000, et: (now + 1000) / 1000 }] };
    }
    return Response.json(response);
  });
  const channels = Array.from({ length: 21 }, (_, i) => channel(String(i), 'cntv'));
  const data = await crawlChannels(channels, config, { now, days: 1 });
  assert.equal(calls, 3);
  assert.equal(data.size, 20);
  assert.equal(data.has('2'), false);
  assert.equal(data.get('20')[0].title, '20');
});

test('网络失败到达阈值停止排队任务，换源仍可用，下一轮重新探测', async () => {
  let requests = 0;
  const registry = {
    slow: { getEpg() { requests++; throw new DOMException('超时', 'TimeoutError'); } },
    other: { getEpg(ch, id, date) { return [row(date, '备用')]; } },
  };
  const channels = ['1','2','3','4'].map(id => channel(id,'slow','other'));
  for (let run = 1; run <= 2; run++) {
    const data = await crawlChannels(channels, { ...config, failure_limit: 2 }, { now, registry });
    assert.equal(requests, run * 2);
    assert.equal(data.size, 4);
  }
});

test('epg.pw 跨日响应限定在请求窗口，末档结束时间晚于开播时间', async t => {
  const entries = [0, 1, 2].map(offset => ({
    title: '节目' + offset, start_date: new Date(+today + offset * DAY_MS).toISOString(),
  }));
  t.mock.method(globalThis, 'fetch', async () => Response.json({ epg_list: entries }));
  const data = await crawlChannels([channel('a','epgpw_api')], config, { now });
  const rows = data.get('a');
  assert.equal(rows.length, 2);
  assert.ok(rows.every(p => +p.stop - p.start === DAY_MS));
});

test('相邻日期时间表不一致时按请求当天优先，当天接口为空则补用相邻响应', async () => {
  const registry = {
    source: {
      overlappingDays: true,
      getEpg(ch, id, date) {
        if (+date === +today) return [row(today, '今天'), row(tomorrow, '预告')];
        if (id === 'a') return [row(new Date(+tomorrow + 60000), '明天修订')];
        return [];
      },
    },
  };
  const data = await crawlChannels([channel('a','source'), channel('b','source')], config, { now, registry });
  assert.deepEqual(data.get('a').map(p => p.title), ['今天','明天修订']);
  assert.deepEqual(data.get('b').map(p => p.title), ['今天','预告']);
});

test('空表不是网络故障，连续空表不会中止整个来源', async () => {
  const registry = { source: { getEpg(ch,id,date) { return id === '3' ? [row(date, id)] : []; } } };
  const data = await crawlChannels(['1','2','3'].map(id => channel(id, 'source')),
    { ...config, failure_limit: 1 }, { now, registry });
  assert.deepEqual([...data.keys()], ['3']);
});
