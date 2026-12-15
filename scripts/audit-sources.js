// 只读核对 epg.pw 上游目录，避免将同名频道或临时空数据自动写入配置。
import { gunzipSync } from 'node:zlib';
import xml2js from 'xml2js';
import { loadConfig } from './config.js';
import { fetchWithRetry } from './utils.js';
import { t2s } from '../worker/matcher.js';

const regions = {
  CN: ['央视', '卫视', '卫星', '数字付费', '地方台', '少儿'],
  HK: ['港澳台', '卫星'],
  TW: ['港澳台'],
};

function key(name) {
  return t2s(name.normalize('NFKC')).toLowerCase().replace(/[\s()-]/g, '');
}

async function audit(region) {
  if (!Object.hasOwn(regions, region)) throw new Error('请选择 CN、HK 或 TW 目录');
  const { channels } = loadConfig();
  const url = `https://epg.pw/xmltv/epg_${region}.xml.gz`;
  const response = await fetchWithRetry(url, {}, 1, 30000);
  if (!response.ok) throw new Error(`目录下载失败 HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const xml = buffer[0] === 0x1f ? gunzipSync(buffer, { maxOutputLength: 64 * 1024 * 1024 }) : buffer;
  const { tv } = await xml2js.parseStringPromise(xml);
  if (!tv?.channel?.length) throw new Error('目录为空');
  const catalog = new Map();
  for (const channel of tv.channel) {
    const label = channel['display-name']?.[0];
    const name = label?._ ?? label;
    if (name) catalog.set(channel.$.id, { name, key: key(name), count: 0 });
  }
  for (const programme of tv.programme ?? []) {
    const item = catalog.get(programme.$.channel);
    if (item) item.count++;
  }
  console.log(`${region} 目录共 ${catalog.size} 个频道。下方仅列出待核对项，条数按目录快照统计。`);
  for (const ch of channels.filter(c => regions[region].includes(c.group))) {
    const ids = (ch.sources ?? []).filter(s => s.type === 'epgpw_api').map(s => s.id);
    const names = new Set([ch.id, ch.name, ch.logo, ...(ch.aliases ?? [])].filter(Boolean).map(key));
    const candidates = [...catalog].filter(([, item]) => names.has(item.key) && item.count);
    const issues = ids.filter(id => !catalog.get(id)?.count || !names.has(catalog.get(id).key));
    if (!issues.length && (ch.sources?.length || !candidates.length)) continue;
    const current = issues.map(id => `${id} ${catalog.get(id)?.name ?? '目录未收录'}`);
    const options = candidates.map(([id, item]) => `${id} ${item.name}（${item.count} 条）`);
    console.log(`${ch.name} [${current.join('、') || '无源'}]  同名候选 ${options.join('、') || '无'}`);
  }
}

audit((process.argv[2] || 'CN').toUpperCase()).catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
