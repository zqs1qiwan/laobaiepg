[项目首页](../README.md) · [部署与发布](deployment.md) · [频道与数据源](channels.md) · [HTTP API](api.md) · [故障排查](troubleshooting.md)

# HTTP API

以下请求默认使用本地预览实例。先在已有 `output/` 的仓库根目录运行 `npm run dev:admin`，再打开另一个终端执行示例。查询部署实例时，将 `http://127.0.0.1:8788` 换成对应站点的根地址。

| 路径 | 成功响应 | 适合做什么 |
| --- | --- | --- |
| `/` | 请求头 `Accept` 包含 `text/html` 时返回面板，其他情况返回 JSON | 查看实例仓库和接口入口 |
| `/status` | JSON 对象 | 检查三份核心文件是否存在、何时上传 |
| `/channels.json` | JSON 数组 | 查询分组、别名、数据源和节目覆盖 |
| `/match?name=...` | 单个结果或带 `results` 的对象 | 将播放列表里的名称映射为 XMLTV ID |
| `/guide.xml`、`/guide_mainland.xml`、`/guide_hktw.xml`、`/guide_overseas.xml` | XMLTV | 下载完整表或地区分表，每个路径都可追加 `.gz` |

路由支持 `GET` 和 `HEAD`，`HEAD` 不返回正文。`OPTIONS` 返回 204。公开接口允许跨域读取，`Access-Control-Allow-Origin` 为 `*`。没有写入或触发抓取的 API。

## 匹配频道

```bash
curl -sS "http://127.0.0.1:8788/match?name=CCTV5%2B"
```

```json
{
  "query": "CCTV5+",
  "normalized": "cctv5+",
  "matched": {
    "id": "CCTV5+",
    "name": "CCTV-5+ 体育赛事",
    "group": "央视"
  },
  "success": true
}
```

URL 中的加号要写成 `%2B`，否则可能被解析为空格。播放器的 `tvg-id` 使用原始值 `CCTV5+`。`normalized` 展示基础归一化结果，匹配器还会尝试常见繁简转换和 CCTV 编号规则。

### 批量查询

重复传入 `name`，每次 1–50 个。每项去除首尾空白后长度为 1–128，按 JavaScript 字符串长度计算。多个名称返回 `results` 数组，保留顺序和重复项。只传一个时，接口直接返回单个对象。

```bash
curl -sS "http://127.0.0.1:8788/match?name=ZJTV&name=unknown-example"
```

```json
{
  "results": [
    {
      "query": "ZJTV",
      "normalized": "zjtv",
      "matched": { "id": "zhejiangweishi", "name": "浙江卫视", "group": "卫视" },
      "success": true
    },
    { "query": "unknown-example", "normalized": "unknown-example", "matched": null, "success": false }
  ]
}
```

只传频道名称，避免把播放地址、令牌或整份 M3U 放进查询参数。新版面板的 **匹配测试** 在浏览器中执行，无需向这个接口发送输入。

## 判断频道能否展示节目

`/channels.json` 包含全部已配置频道。生成 XMLTV 时只写入 `hasEpg=true` 的频道，分表还会过滤 `group`。匹配结果中的 `success` 仅表示识别出频道。

| 字段 | 含义 |
| --- | --- |
| `id`、`name`、`group` | XMLTV ID、显示名、用于分表的分组 |
| `region`、`aliases` | 可空的区域值和别名数组 |
| `logo`、`logo_url` | 原始台标配置和最终图标地址 |
| `sources` | 按优先级排列的来源数组，每项有 `type` 和 `id` |
| `hasEpg`、`programmeCount` | 本次文件是否含节目、合并后的节目总条数 |
| `fallbackCount` | 沿用旧表的节目条数。本轮新条数等于 `programmeCount - fallbackCount`。 |
| `epgStatus` | `fresh`、`partial`、`fallback`、`missing`、`unconfigured`，见[状态说明](troubleshooting.md#怎么看频道状态) |

在浏览器控制台或支持顶层 await 的 JavaScript 模块里，可以一次查出别名对应的频道、节目数和状态。

```js
const base = 'http://127.0.0.1:8788';
const params = new URLSearchParams();
for (const name of ['浙江衛視 4K HD', 'CCTV5+', '翡翠臺']) params.append('name', name);

async function read(path) {
  const response = await fetch(base + path);
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

const [data, channels] = await Promise.all([read('/match?' + params), read('/channels.json')]);
const byId = new Map(channels.map(ch => [ch.id, ch]));
console.table((data.results ?? [data]).map(({ query, matched }) => {
  const ch = byId.get(matched?.id);
  return { query, id: matched?.id, status: ch?.epgStatus, count: ch?.programmeCount };
}));
```

## 检查实例状态

```bash
curl -i "http://127.0.0.1:8788/status"
curl -I "http://127.0.0.1:8788/guide_hktw.xml.gz"
```

`/status` 读取 R2 元数据。`guide_xml`、`guide_xml_gz` 和 `channels_json` 都存在且非空时返回 HTTP 200 和 `ok=true`。其余情况返回 503 和 `ok=false`，缺少或不可读的对象会省略对应字段。

- `timestamp` 是检查时刻。判断文件新旧要读各对象的 `last_modified`，时间为 ISO 格式，`size` 的单位是字节。
- 状态检查不解析节目内容，也不检查每份地区分表。监控分表时对目标路径单独发送 `HEAD`。判断未来某日是否有节目需要读取 XMLTV。
- `failed_channels.json` 仅供发布和运维使用，没有公开下载路由。

## 下载与缓存

`.xml` 返回 `text/xml;charset=utf-8`。`.xml.gz` 返回 `application/gzip` 文件，客户端需要解压后再解析 XML。XMLTV 节目时间以 UTC 的 `+0000` 表示。

| 对象 | 缓存行为 |
| --- | --- |
| 节目单 | 成功响应 `max-age=900` 秒。Worker 的 GET 缓存键仅使用域名和路径，添加随机查询参数不能强制刷新。HEAD 直接查 R2 元数据。 |
| 频道索引、匹配响应 | 客户端 `max-age=300` 秒。配置 KV 时，`channels_index` 有效期 900 秒。发布任务可主动删除该键。 |
| `/status` | `no-store`，每次检查核心文件元数据 |

保存上次 GET 返回的 `ETag` 或 `Last-Modified`，下次请求发送 `If-None-Match` 或 `If-Modified-Since`。前者优先。收到 304 就继续使用本地副本，200 时再替换。GET 仍可能命中边缘缓存，所以刚上传时与 HEAD 的时间戳可能短暂不同。

## 常见响应码

| HTTP | 处理方式 |
| --- | --- |
| 200 且 `success=false` | 名称未匹配，检查别名和加号编码 |
| 400 | 检查 `name` 数量、空白项和长度 |
| 404 | 核对路径和允许公开的文件名 |
| 405 | 改用 GET、HEAD 或 OPTIONS |
| 503 | 文件或索引尚未就绪。节目单和索引相关接口会提示 `Retry-After: 300`，状态页可检查缺少的对象。 |
| 500 | 查看对应 Worker 实例的错误日志，避免在公开反馈中粘贴密钥 |

具体行为由 [router.js](../worker/router.js) 和 [storage.js](../worker/storage.js) 实现。
