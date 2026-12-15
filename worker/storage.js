import { buildAliasIndex } from './matcher.js';

const PREFIX = 'xmltv/';
const KV_KEY = 'channels_index';
const GUIDE_TTL = 900;

function cacheFailure(err) {
  console.warn('缓存不可用', err.message);
}

export async function checkStatus(bucket) {
  const status = { ok: false, timestamp: new Date().toISOString() };
  if (!bucket) return status;
  const files = [
    ['guide.xml', 'guide_xml'],
    ['guide.xml.gz', 'guide_xml_gz'],
    ['channels.json', 'channels_json'],
  ];
  const checks = await Promise.allSettled(files.map(([file]) => bucket.head(PREFIX + file)));
  checks.forEach((result, i) => {
    const object = result.value;
    if (object?.size) {
      status[files[i][1]] = { size: object.size, last_modified: object.uploaded?.toISOString() };
    }
  });
  status.ok = files.every(([, key]) => Boolean(status[key]));
  return status;
}

// 仅复用内容完全相同的已解析索引。每次仍读取 KV 或 R2，发布后无需等待实例回收。
let lastCatalog;
function parseCatalog(text) {
  if (lastCatalog?.text === text) return lastCatalog;
  const channels = JSON.parse(text);
  if (!Array.isArray(channels) || !channels.length || !channels.every(ch =>
    typeof ch?.id === 'string' && typeof ch.name === 'string' &&
    (ch.aliases == null || (Array.isArray(ch.aliases) && ch.aliases.every(a => typeof a === 'string'))))) {
    throw new Error('频道索引无效');
  }
  let index;
  lastCatalog = { text, get index() { return index ??= buildAliasIndex(channels); } };
  return lastCatalog;
}

export async function loadCatalog({ EPG_KV: kv, EPG_BUCKET: bucket }, ctx) {
  if (kv) {
    try {
      const text = await kv.get(KV_KEY, { type: 'text' });
      if (text) return parseCatalog(text);
    } catch (err) {
      cacheFailure(err);
    }
  }
  const obj = await bucket?.get(PREFIX + 'channels.json');
  if (!obj) return null;
  const text = await obj.text();
  let catalog;
  try {
    catalog = parseCatalog(text);
  } catch (err) {
    console.error(err.message);
    return null;
  }
  if (kv) {
    ctx.waitUntil(Promise.resolve().then(() => kv.put(KV_KEY, text, { expirationTtl: 900 })).catch(cacheFailure));
  }
  return catalog;
}

function isCurrent(request, headers) {
  const validators = request.headers.get('If-None-Match');
  if (validators !== null) {
    const tag = headers.get('ETag');
    return validators.split(',').some(v => v.trim() === '*' || v.trim().replace(/^W\//, '') === tag);
  }
  const since = request.headers.get('If-Modified-Since');
  return since && Date.parse(since) >= Date.parse(headers.get('Last-Modified'));
}

function notModified(headers) {
  const result = new Headers(headers);
  result.delete('Content-Length');
  return new Response(null, { status: 304, headers: result });
}

function guideHeaders(filename, object) {
  const headers = new Headers({
    'Content-Type': filename.endsWith('.gz') ? 'application/gzip' : 'text/xml;charset=utf-8',
    'Cache-Control': `public, max-age=${GUIDE_TTL}`,
  });
  if (object.size != null) headers.set('Content-Length', object.size);
  if (object.uploaded) headers.set('Last-Modified', object.uploaded.toUTCString());
  if (object.httpEtag || object.etag) {
    headers.set('ETag', object.httpEtag || '"' + object.etag.replace(/^"|"$/g, '') + '"');
  }
  return headers;
}

export async function getGuide(request, bucket, ctx, url) {
  const head = request.method === 'HEAD';
  const filename = url.pathname.slice(1);
  // 只缓存无条件 GET，忽略不影响内容的查询参数。HEAD 只读取 R2 元数据。
  const cache = !head && globalThis.caches?.default;
  const key = new Request(url.origin + url.pathname);
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) {
        if (!isCurrent(request, hit.headers)) return hit;
        ctx.waitUntil(hit.body?.cancel().catch(cacheFailure) ?? Promise.resolve());
        return notModified(hit.headers);
      }
    } catch (err) {
      cacheFailure(err);
    }
  }
  const obj = await bucket?.[head ? 'head' : 'get'](PREFIX + filename);
  if (!obj || obj.size === 0) {
    return new Response(`${filename} 尚未生成，请稍后重试`,
      { status: 503, headers: { 'Retry-After': '300', 'Cache-Control': 'no-store' } });
  }
  const headers = guideHeaders(filename, obj);
  if (isCurrent(request, headers)) {
    if (!head) await obj.body?.cancel();
    return notModified(headers);
  }
  const response = new Response(head ? null : obj.body, { headers });
  if (cache) {
    const copy = response.clone();
    ctx.waitUntil(Promise.resolve().then(() => cache.put(key, copy)).catch(cacheFailure));
  }
  return response;
}
