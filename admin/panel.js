'use strict';

// 只有实例地址、显示主题可持久化。匹配始终使用本地索引。
const $ = id => document.getElementById(id);
const $$ = selector => document.querySelectorAll(selector);
const element = (tag, className, text) => {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text != null) item.textContent = text;
  return item;
};

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

function getPreference(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function setPreference(key, value) {
  try { localStorage.setItem(key, value); } catch { /* 禁用存储时仍可在本页使用 */ }
}

function changeTheme(light) {
  document.documentElement.classList.toggle('light', light);
  $('theme').replaceChildren(icon(light ? 'moon' : 'sun'));
  $('theme').title = light ? '切换深色模式' : '切换浅色模式';
}

changeTheme(getPreference('epg_theme') === 'light');
$('theme').onclick = () => {
  const light = !document.documentElement.classList.contains('light');
  changeTheme(light);
  setPreference('epg_theme', light ? 'light' : 'dark');
};

const pages = { status: '节目单概览', channels: '频道列表', match: '匹配测试', guide: '使用指南' };
let base = location.origin;
let channels = [];
let index = null;
let group = '';
let format = 'gz';

function showPage() {
  const requested = location.hash.slice(1);
  const name = Object.hasOwn(pages, requested) ? requested : 'status';
  for (const id of Object.keys(pages)) $(id).hidden = name !== id;
  for (const link of $$('nav a')) {
    if (link.hash === '#' + name) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('pageTitle').textContent = pages[name];
  document.title = pages[name] + ' · LaobaiEPG 管理面板';
  if (name === 'channels') filterChannels();
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', showPage);
showPage();

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 2000);
}

function copyButton(text, isId = false) {
  const btn = element('button', isId ? 'id-text' : 'secondary');
  btn.type = 'button';
  btn.title = isId ? '复制频道 ID' : '复制订阅地址';
  btn.setAttribute('aria-label', btn.title + ' ' + text);
  if (isId) btn.append(text, icon('copy'));
  else btn.append(icon('copy'), '复制');
  btn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast(isId ? '已复制频道 ID' : '已复制订阅地址');
    } catch {
      window.prompt('请手动复制', text);
    }
  };
  return btn;
}

const feeds = [
  ['完整节目单', 'guide.xml', 'layers'],
  ['大陆频道', 'guide_mainland.xml', 'map'],
  ['港澳台频道', 'guide_hktw.xml', 'signal'],
  ['海外频道', 'guide_overseas.xml', 'globe'],
];

function tile(symbol) {
  const box = element('span', 'tile');
  box.append(icon(symbol));
  return box;
}

function renderFeeds() {
  for (const btn of $$('[data-format]')) btn.setAttribute('aria-pressed', btn.dataset.format === format);
  $('subscriptions').replaceChildren(...feeds.map(([title, path, symbol], i) => {
    const url = base + '/' + path + (format === 'gz' ? '.gz' : '');
    const row = element('div', 'feed');
    const label = element('div', 'feed-name', title);
    if (!i) label.append(element('span', 'small-tag', '推荐'));
    const download = element('a', 'plain square');
    download.href = url;
    download.download = url.split('/').pop();
    download.title = '下载 ' + download.download;
    download.setAttribute('aria-label', download.title);
    download.append(icon('download'));
    row.append(tile(symbol), label, element('code', 'url', url), copyButton(url), download);
    return row;
  }));
  const url = base + '/guide.xml.gz';
  const row = element('div', 'feed');
  row.append(element('code', 'url', url), copyButton(url));
  $('guideLink').replaceChildren(row);
}

for (const btn of $$('[data-format]')) {
  btn.onclick = () => {
    format = btn.dataset.format;
    if (base) renderFeeds();
  };
}

function showRepo(repo) {
  const root = 'https://github.com/' + (/^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : 'zqs1qiwan/laobaiepg');
  $('repository').href = root;
  $('repository').title = root;
  const links = [
    ['频道配置', '/blob/HEAD/config/channels.yaml'], ['数据源维护', '/blob/HEAD/docs/channels.md'],
    ['部署指南', '/blob/HEAD/docs/deployment.md'], ['故障排查', '/blob/HEAD/docs/troubleshooting.md'],
    ['抓取记录', '/actions/workflows/grab.yml'],
  ];
  $('docLinks').replaceChildren(...links.map(([text, path]) => {
    const link = element('a', '', text + ' ↗');
    link.href = root + path;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }));
}

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});
function beijing(value) {
  return Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)) : '未知';
}

function fileSize(size) {
  return size >= 1048576 ? (size / 1048576).toFixed(2) + ' MB' : (size / 1024).toFixed(1) + ' KB';
}

function renderStatus(info, available) {
  const files = [['guide_xml', 'guide.xml'], ['guide_xml_gz', 'guide.xml.gz'], ['channels_json', 'channels.json']];
  const ready = info.ok && available;
  $('health').className = 'pill ' + (ready ? 'good' : 'warn');
  $('health').textContent = ready ? '文件就绪' : '数据未就绪';
  const updated = info.guide_xml?.last_modified;
  $('updated').textContent = updated ? '更新于 ' + beijing(updated) + '（北京时间）' : '暂无更新时间';
  $('statusRows').replaceChildren(...files.map(([key, filename]) => {
    const file = info[key];
    const row = element('div', 'file-row');
    const badge = element('span', 'indicator' + (file ? '' : ' bad'));
    badge.append(icon(file ? 'ok' : 'error'));
    badge.title = file ? '文件可用' : '未检测到文件';
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', badge.title);
    row.append(tile('file'), element('span', 'filename', filename),
      element('span', 'size', file ? fileSize(file.size) : '未就绪'),
      element('span', 'meta', file ? beijing(file.last_modified) : '—'), badge);
    return row;
  }));
}

function coverage() {
  const total = channels.length;
  const covered = channels.filter(ch => ch.hasEpg).length;
  const fallback = channels.filter(ch => ch.epgStatus === 'fallback').length;
  const programmes = channels.reduce((sum, ch) => sum + (Number(ch.programmeCount) || 0), 0);
  const percent = total ? (covered * 100 / total).toFixed(1) : '0';
  $('arc').setAttribute('stroke-dasharray', percent + ' 100');
  $('rate').textContent = total ? percent + '%' : '—';
  const numbers = { total, covered, fresh: covered - fallback, fallback, missing: total - covered, programmes };
  for (const [key, value] of Object.entries(numbers)) {
    $(key).textContent = total ? value.toLocaleString('zh-CN') : '—';
  }
}

async function requestJson(path) {
  const res = await fetch(base + path, {
    headers: { Accept: 'application/json' }, cache: 'no-cache', credentials: 'same-origin',
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json();
  if (!res.ok && !(path === '/status' && data.ok === false)) throw new Error('HTTP ' + res.status);
  return data;
}

let revision = 0;
async function refresh() {
  if (!base) return;
  const current = ++revision;
  $('reload').disabled = true;
  const [status, catalog] = await Promise.allSettled([requestJson('/status'), requestJson('/channels.json')]);
  if (current !== revision) return;
  $('reload').disabled = false;
  const { value: list } = catalog;
  const valid = Array.isArray(list) && list.length && list.every(ch =>
    typeof ch?.name === 'string' && typeof ch.id === 'string' &&
    (ch.aliases == null || (Array.isArray(ch.aliases) && ch.aliases.every(a => typeof a === 'string'))) &&
    (ch.sources == null || (Array.isArray(ch.sources) && ch.sources.every(s => typeof s?.type === 'string'))));
  const info = status.value || {};
  const issues = [];
  if (valid) {
    channels = list;
    index = buildAliasIndex(channels);
    if (!channels.some(ch => ch.group === group)) group = '';
    buildGroups();
    if (!$('channels').hidden) filterChannels();
    if ($('matchResult').hasChildNodes()) singleMatch();
    if (matches.length) batchMatch();
  } else {
    issues.push(index ? '索引刷新失败，当前显示上次读取的频道数据。' : '未读取到频道索引，暂时无法匹配频道。');
  }
  if (!info.ok) issues.push(status.reason ? '无法连接状态接口，请检查实例地址。' : '请检查完整节目单、压缩文件和频道索引是否均已发布。');
  $('notice').hidden = !issues.length;
  $('notice').textContent = issues.join(' ');
  coverage();
  renderStatus(info, valid);
}

$('reload').onclick = refresh;

// 频道状态、搜索和分组共用同一过滤入口。
const filters = {
  all: () => true,
  has: ch => ch.hasEpg,
  fresh: ch => ch.hasEpg && ch.epgStatus !== 'fallback',
  fallback: ch => ch.epgStatus === 'fallback',
  empty: ch => !ch.hasEpg,
  failed: ch => ch.sources?.length && (!ch.hasEpg || ch.epgStatus === 'fallback'),
  reused: ch => ch.fallbackCount > 0,
  inactive: ch => !ch.sources?.length,
};
function resetFilters(status = 'all') {
  group = '';
  $('epgFilter').value = status;
  $('searchInput').value = '';
  buildGroups();
}
$('seeAll').onclick = () => resetFilters();
for (const button of $$('[data-filter]')) {
  button.onclick = () => { resetFilters(button.dataset.filter); location.hash = 'channels'; };
}
$('clearFilters').onclick = () => { resetFilters(); filterChannels(); };
$('epgFilter').onchange = $('logos').onchange = $('searchInput').oninput = filterChannels;

function buildGroups() {
  const groups = ['', ...new Set(channels.map(c => c.group).filter(Boolean))];
  $('groupFilters').replaceChildren(...groups.map(name => {
    const btn = element('button', '', name || '全部');
    btn.setAttribute('aria-pressed', name === group);
    btn.onclick = () => {
      group = name;
      for (const b of $$('#groupFilters button')) b.setAttribute('aria-pressed', b === btn);
      filterChannels();
    };
    return btn;
  }));
}

function state(ch) {
  if (!ch.hasEpg) return ch.sources?.length ? ['抓取失败', 'bad'] : ['未配置来源', 'warn'];
  if (ch.epgStatus === 'fallback') return ['全部沿用', 'warn'];
  if (ch.fallbackCount) return ['部分沿用', 'warn'];
  return ['有节目单', 'good'];
}

function logoFor(ch) {
  const box = element('div', 'logo', ch.name.replace(/^CCTV-?/i, '').slice(0, 2));
  if ($('logos').checked) {
    const url = ch.logo_url || 'https://logo.laobaitv.net/' + encodeURIComponent(ch.logo || ch.id);
    if (/^https:\/\/logo\.laobaitv\.net\//i.test(url)) {
      const image = element('img');
      image.alt = '';
      image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer';
      image.onerror = () => image.remove();
      image.src = url;
      box.append(image);
    }
  }
  return box;
}

function channelCard(ch) {
  const card = element('article', 'panel channel');
  const top = element('div', 'card-name');
  const title = element('div');
  title.append(element('strong', '', ch.name), copyButton(ch.id, true));
  top.append(logoFor(ch), title, element('span', 'small-tag', ch.group));
  const details = element('details');
  const aliases = ch.aliases || [];
  const sources = ch.sources || [];
  details.append(element('summary', '', '别名 ' + aliases.length + ' · 数据源 ' + sources.length));
  for (const items of [aliases, sources.map(s => s.type + ' · ' + s.id)]) {
    const tags = element('div', 'tags');
    for (const label of items) tags.append(element('span', 'source', label));
    if (items.length) details.append(tags);
  }
  const line = element('div', 'card-info');
  const [label, style] = state(ch);
  const count = (ch.programmeCount ?? 0) + ' 条节目' + (ch.fallbackCount ? ' · 沿用 ' + ch.fallbackCount : '');
  line.append(element('span', 'pill ' + style, label), element('span', 'meta', count));
  card.append(top, line, details);
  return card;
}

let rendering = 0;
function filterChannels() {
  const query = $('searchInput').value.trim().toLowerCase();
  const include = filters[$('epgFilter').value];
  const hit = query && index && findChannel(query, index);
  const list = channels.filter(ch => {
    if ((group && ch.group !== group) || !include(ch)) return false;
    if (!query || hit === ch) return true;
    return [ch.name, ch.id, ...(ch.aliases || []), ...(ch.sources || []).flatMap(s => [s.type, s.id])]
      .some(val => String(val).toLowerCase().includes(query));
  });
  $('listCount').textContent = '显示 ' + list.length + ' / ' + channels.length + ' 个频道';
  const grid = $('channelGrid');
  const current = ++rendering;
  grid.replaceChildren();
  if (!list.length) {
    grid.append(element('p', 'empty', index ? '没有符合条件的频道，请尝试重置筛选。' : '等待加载频道索引…'));
    return;
  }
  let offset = 0;
  function appendPage() {
    if (current !== rendering || $('channels').hidden) return;
    grid.append(...list.slice(offset, offset + 30).map(channelCard));
    offset += 30;
    if (offset < list.length) requestAnimationFrame(appendPage);
  }
  appendPage();
}

// 匹配页不发请求。批量结果按页绘制，避免大型播放列表阻塞页面。
function singleMatch() {
  const name = $('matchInput').value.trim();
  const result = $('matchResult');
  const box = element('div', 'match-info');
  result.replaceChildren(box);
  if (!index) { box.textContent = '频道索引尚未加载，请刷新数据。'; return; }
  if (!name || name.includes('://')) { box.textContent = '请输入频道名称。'; return; }
  const ch = findChannel(name, index);
  if (!ch) {
    box.append(element('strong', 'warn', '未找到频道'), '归一化名称 ' + normalizeName(name));
    return;
  }
  const [label, style] = state(ch);
  box.append(element('strong', '', ch.name), copyButton(ch.id, true),
    element('span', 'pill ' + style, label), element('span', 'meta', ch.group + ' · 归一化名称 ' + normalizeName(name)));
}

$('singleForm').onsubmit = event => { event.preventDefault(); singleMatch(); };
$('matchInput').oninput = () => $('matchResult').replaceChildren();
for (const btn of $$('.examples button')) {
  btn.onclick = () => { $('matchInput').value = btn.textContent; singleMatch(); };
}

let matches = [];
function clearResults() {
  matches = [];
  $('batchBody').replaceChildren();
  $('batchSummary').textContent = '';
  $('batchResult').hidden = $('moreResults').hidden = true;
}

function moreResults() {
  const body = $('batchBody');
  for (const [name, ch] of matches.slice(body.rows.length, body.rows.length + 100)) {
    const row = body.insertRow();
    row.insertCell().textContent = name;
    row.insertCell().textContent = ch?.name || '—';
    const id = row.insertCell();
    if (ch) id.append(copyButton(ch.id, true));
    else id.textContent = '—';
    const [label, style] = ch ? state(ch) : ['未匹配', 'bad'];
    const status = row.insertCell();
    status.className = style;
    status.textContent = label;
  }
  $('moreResults').hidden = body.rows.length >= matches.length;
}

function batchMatch() {
  clearResults();
  const summary = $('batchSummary');
  if (!index) { summary.textContent = '请先加载频道索引。'; return; }
  const names = parseNames($('batchInput').value);
  if (!names.length || names.some(name => name.length > 128)) {
    summary.textContent = '请输入有效频道名，每条不超过 128 个字符。';
    return;
  }
  matches = names.map(name => [name, findChannel(name, index)]);
  const count = matches.filter(([, ch]) => ch).length;
  summary.textContent = '共 ' + names.length + ' 行，已匹配 ' + count + ' 行，未匹配 ' + (names.length - count) + ' 行';
  $('batchResult').hidden = false;
  moreResults();
}

$('clearBatch').onclick = () => { $('batchInput').value = ''; clearResults(); };
$('batchInput').oninput = clearResults;
$('moreResults').onclick = moreResults;
$('batchButton').onclick = batchMatch;

function connect(origin) {
  base = origin;
  channels = [];
  index = null;
  clearResults();
  $('matchResult').replaceChildren();
  resetFilters();
  coverage();
  renderStatus({}, false);
  if (!$('channels').hidden) filterChannels();
  $('host').textContent = new URL(origin).host + ' · 只读';
  showRepo();
  renderFeeds();
  requestJson('/').then(info => {
    if (origin === base) showRepo(info.repo);
  }).catch(() => {});
  refresh();
}

if (location.protocol === 'file:') {
  base = '';
  $('workerForm').hidden = false;
  $('reload').disabled = true;
  $('health').textContent = '待连接';
  $('updated').textContent = '请先连接 Worker';
  const input = $('workerUrlInput');
  input.value = getPreference('epg_worker_url') || '';
  function useWorker() {
    try {
      const url = new URL(input.value);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error();
      setPreference('epg_worker_url', url.origin);
      $('connectionNote').textContent = '';
      connect(url.origin);
    } catch {
      $('connectionNote').textContent = '请输入不含账户信息的 HTTP 或 HTTPS 地址。';
    }
  }
  $('workerForm').onsubmit = event => { event.preventDefault(); useWorker(); };
  if (input.value) useWorker();
} else {
  connect(base);
}
