/**
 * 频道名匹配引擎
 * 浏览器以普通脚本加载，Node 和 Worker 通过 CommonJS 使用同一套匹配规则。
 *
 * 匹配优先级：
 *   1. 精确匹配（原始名 / ID）
 *   2. 归一化匹配（小写 + 去空格 + 全角转半角 + 去 HD/4K 后缀）
 *   3. 繁简转换匹配（繁体 → 简体后重新匹配）
 *   4. CCTV 正则匹配（CCTV-1、CCTV 1、CCTV1综合 等变体自动归一化）
 *   5. 保留频道编号和 +，不对未知编号做截断匹配
 */

// ============================================================
// 繁简转换映射（常见电视频道名中出现的繁体字）
// 精简版：只覆盖频道名常见字，不是完整繁简转换库
// ============================================================
const T2S = {
  // 常见字
  '臺':'台','衛':'卫','視':'视','電':'电','頻':'频','導':'导','錄':'录',
  '華':'华','國':'国','際':'际','經':'经','濟':'济','財':'财','軍':'军',
  '農':'农','業':'业','紀':'纪','實':'实','藝':'艺','樂':'乐','體':'体',
  '動':'动','畫':'画','聯':'联','網':'网','訊':'讯','報':'报','綜':'综',
  '節':'节','預':'预','劇':'剧','戲':'戏','場':'场','園':'园',
  '廣':'广','傳':'传','東':'东','車':'车','計':'计','學':'学',
  '達':'达','環':'环','勢':'势','點':'点','線':'线','調':'调','長':'长',
  '開':'开','關':'关','門':'门','間':'间','運':'运','選':'选','聞':'闻',
  '與':'与','歡':'欢','風':'风','雲':'云','會':'会','寶':'宝',
  '歷':'历','書':'书','來':'来','類':'类','無':'无','衝':'冲',
  '現':'现','裡':'里','區':'区','鳳':'凤','黃':'黄','個':'个',
  '飛':'飞','夢':'梦','覺':'觉','優':'优','馬':'马','時':'时',
  '遊':'游','戰':'战','複':'复','號':'号','機':'机','愛':'爱','輪':'轮',
  '陽':'阳','雜':'杂','萬':'万','連':'连','從':'从','獎':'奖','費':'费',
  '禮':'礼','鑑':'鉴','識':'识','寫':'写','應':'应','係':'系','對':'对',
  '轉':'转','據':'据','離':'离','雞':'鸡','絲':'丝','魚':'鱼','蘭':'兰',
  '釣':'钓','資':'资','產':'产','務':'务','員':'员','師':'师','鄉':'乡',
  '專':'专','壽':'寿','異':'异','語':'语','說':'说','課':'课',
  '論':'论','議':'议','護':'护','賽':'赛','質':'质','響':'响','頭':'头',
  '題':'题','養':'养','齊':'齐','齒':'齿','龍':'龙',
};

/**
 * 繁体转简体（频道名级别，非通用转换）
 */
function t2s(str) {
  if (!str) return '';
  let result = '';
  for (const ch of str) {
    result += T2S[ch] || ch;
  }
  return result;
}

// CCTV4K 的 4K 是频道名的一部分，不能剥成 CCTV。多重清晰度后缀要一并去除。
function normalizeName(name) {
  let value = String(name ?? '').normalize('NFKC').trim().toLowerCase();
  value = value.replace(/(?:\s+(?:uhd|fhd|hd))+$/, '');
  // 数字频道和分辨率之间若有显式分隔符，先处理分辨率。
  value = value.replace(/(\d)[\s_-]+[48]k(?=\s*(?:uhd|hd|高清)?$)/, '$1');
  value = value.replace(/\s+/g, '').replace(/^cctv-(?=\d)/, 'cctv');
  value = value.replace(/(?:超高清|高清|标清|超清|蓝光|uhd|fhd|hd)+$/g, '');
  if (!/^(?:cctv|央视)[48]k$/.test(value)) {
    value = value.replace(/(?<!\d)[48]k$/, '');
  }
  return value;
}

function buildAliasIndex(channels) {
  const index = new Map();
  function add(name, channel) {
    if (name && !index.has(name)) index.set(name, channel);
  }
  const names = channel => [channel.id, channel.name, ...(channel.aliases ?? [])];
  // 分遍建立索引，确保前面频道的别名、简化名不会抢占后面频道的真实 ID 和名称。
  for (const channel of channels) add(channel.id, channel);
  for (const channel of channels) add(channel.name, channel);
  for (const channel of channels) {
    for (const name of names(channel)) add(name, channel);
  }
  for (const channel of channels) {
    for (const name of names(channel)) {
      add(normalizeName(name), channel);
      add(normalizeName(t2s(name)), channel);
    }
  }
  return index;
}

function findChannel(name, index) {
  if (!name) return null;
  const norm = normalizeName(name);
  const simple = normalizeName(t2s(name));
  const matched = index.get(name) ?? index.get(norm) ?? index.get(simple);
  if (matched) return matched;

  // CCTV 123 不能匹配到 CCTV-12，CCTV5+ 不能退化为 CCTV5。
  const cctv = /^cctv(\d{1,2})(plus|\+|k)?(?:[\u3400-\u9fff]+)?$/.exec(simple);
  if (!cctv) return null;
  const suffix = cctv[2] === 'plus' ? '+' : (cctv[2] ?? '');
  return index.get('cctv' + cctv[1] + suffix) ?? null;
}

function parseNames(input) {
  const lines = input.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const playlist = lines.some(line => /^#EXT(?:M3U|INF)/i.test(line));
  const names = playlist ? lines.filter(line => /^#EXTINF:/i.test(line)).map(line => {
    const tvgName = line.match(/\btvg-name\s*=\s*"([^"]+)"/i)?.[1]?.trim();
    const label = line.match(/^(?:[^",]|"[^"]*")*,(.*)$/)?.[1]?.trim();
    return tvgName || label;
  }) : lines.filter(line => !line.startsWith('#'));
  return names.filter(name => name && !name.includes('://'));
}

if (typeof module !== 'undefined') {
  module.exports = { t2s, normalizeName, buildAliasIndex, findChannel, parseNames };
}
