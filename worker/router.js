import { findChannel, normalizeName } from './matcher.js';
import { checkStatus, getGuide, loadCatalog } from './storage.js';

const METHODS = 'GET, HEAD, OPTIONS';
export const GUIDES = ['guide.xml', 'guide_mainland.xml', 'guide_hktw.xml', 'guide_overseas.xml'];
const guidePaths = new Set(GUIDES.flatMap(file => ['/' + file, '/' + file + '.gz']));
const JSON_TYPE = 'application/json;charset=utf-8';
const repoDefault = 'zqs1qiwan/laobaiepg';
const panelFiles = new Map([
  ['/panel.css', 'text/css'],
  ['/panel.js', 'text/javascript'],
  ['/matcher.cjs', 'text/javascript'],
]);
const panelHeaders = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https://logo.laobaitv.net; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status, headers: { 'Content-Type': JSON_TYPE, 'Cache-Control': 'no-store', ...headers },
  });
}

function info(env, origin) {
  const repo = env.GITHUB_REPO || repoDefault;
  return {
    name: 'LaobaiEPG', version: '1.0.0', description: 'IPTV EPG 管理系统',
    project: 'https://github.com/' + repoDefault, repo, github: 'https://github.com/' + repo,
    endpoints: {
      guide: '/guide.xml', guide_gz: '/guide.xml.gz', guide_mainland: '/guide_mainland.xml',
      guide_hktw: '/guide_hktw.xml', guide_overseas: '/guide_overseas.xml',
      channels: '/channels.json', match: '/match?name=浙江卫视', status: '/status',
    },
    usage: {
      iptv_player: `EPG URL: ${origin}/guide.xml.gz`,
      note: '使用 /match 测试频道别名，多个 name 参数可批量查询。',
    },
  };
}

function match(name, index) {
  const channel = findChannel(name, index);
  return {
    query: name,
    normalized: normalizeName(name),
    matched: channel ? { id: channel.id, name: channel.name, group: channel.group } : null,
    success: Boolean(channel),
  };
}

async function route(request, env, ctx, assets) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: METHODS } });
  }
  if (path === '/') {
    const headers = { Vary: 'Accept', 'Cache-Control': 'no-cache' };
    if (request.headers.get('Accept')?.includes('text/html')) {
      return new Response(assets.html, { headers: { ...headers, ...panelHeaders, 'Content-Type': 'text/html;charset=utf-8' } });
    }
    return json(info(env, url.origin), 200, headers);
  }
  if (panelFiles.has(path)) {
    const file = await env.PANEL_ASSETS?.fetch(request);
    if (!file) return new Response('Not Found', { status: 404 });
    const headers = new Headers(file.headers);
    headers.set('Content-Type', panelFiles.get(path) + ';charset=utf-8');
    headers.set('Cache-Control', 'no-cache');
    return new Response(file.body, { status: file.status, headers });
  }
  if (path === '/favicon.ico') return Response.redirect(new URL('/favicon.svg', url), 302);
  if (path === '/favicon.svg') {
    return new Response(assets.svg, {
      headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' },
    });
  }
  if (path === '/status') {
    const status = await checkStatus(env.EPG_BUCKET);
    return json(status, status.ok ? 200 : 503);
  }
  if (path === '/match' || path === '/channels.json') {
    const names = url.searchParams.getAll('name').map(value => value.trim());
    if (path === '/match' && (!names.length || names.length > 50 || names.some(n => !n || n.length > 128))) {
      return json({ error: '请提供 1 至 50 个 name 参数，每个名称限 1 至 128 个字符' }, 400);
    }
    const catalog = await loadCatalog(env, ctx);
    if (!catalog) return json({ error: '频道列表未就绪，请等待抓取完成' }, 503, { 'Retry-After': '300' });
    if (path === '/channels.json') {
      return new Response(catalog.text, {
        headers: { 'Content-Type': JSON_TYPE, 'Cache-Control': 'public, max-age=300' },
      });
    }
    const results = names.map(name => match(name, catalog.index));
    return json(names.length === 1 ? results[0] : { results }, 200, { 'Cache-Control': 'public, max-age=300' });
  }
  if (guidePaths.has(path)) return getGuide(request, env.EPG_BUCKET, ctx, url);
  return new Response('Not Found', { status: 404 });
}

export function createWorker(assets) {
  return {
    async fetch(request, env, ctx) {
      let response;
      try {
        response = await route(request, env, ctx, assets);
      } catch (err) {
        console.error('Worker error', err);
        response = json({ error: 'Internal Server Error' }, 500);
      }
      const headers = new Headers(response.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      headers.set('Access-Control-Allow-Methods', METHODS);
      headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, If-None-Match, If-Modified-Since');
      headers.set('Access-Control-Expose-Headers', 'ETag, Last-Modified, Retry-After');
      headers.set('X-Content-Type-Options', 'nosniff');
      return new Response(request.method === 'HEAD' ? null : response.body, { status: response.status, headers });
    },
  };
}
