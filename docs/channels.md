[项目首页](../README.md) · [部署与发布](deployment.md) · [频道与数据源](channels.md) · [HTTP API](api.md) · [故障排查](troubleshooting.md)

# 频道与数据源

| 现象 | 先检查什么 |
| --- | --- |
| 播放器中的名字匹配不到，但列表里有这个频道 | [补别名](#给现有频道补别名) |
| 频道存在但没有节目，或节目属于另一套频道 | [核对来源](#核对来源) |
| 现有频道都对不上 | [新增频道](#新增频道) |
| 只有今天有节目，或明天沿用了旧节目 | [日期与换源规则](#日期与换源规则) |

## 给现有频道补别名

先在面板的 **匹配测试** 输入实际名称。匹配器会尝试原始 ID、标准名、别名、大小写与全半角归一化、部分繁简转换和 CCTV 编号规则。`浙江衛視 4K HD` 已能命中浙江卫视，无需逐一增加所有清晰度写法。

下面是 [channels.yaml](../config/channels.yaml) 中已有的浙江卫视条目，采用等价的紧凑写法。修改现有条目时不要再追加一份。

```yaml
- id: zhejiangweishi
  name: 浙江卫视
  group: 卫视
  aliases: [浙江卫视, 浙江卫视4K, 浙江台, ZhejiangTV, ZJTV, 浙江]
  sources:
    - type: tvmao
      id: "ZJTV-ZJTV1"
    - type: epgpw_api
      id: "545962"
    - type: cntv
      id: "zhejiang"
  logo: 浙江卫视
```

- 顶层 `id` 是对外的 XMLTV 频道 ID，对应 M3U 的 `tvg-id`。修改它会影响已有播放列表和旧节目复用。每个频道 ID 必须唯一，校验忽略大小写。
- 在 `aliases` 中追加经过核实的播放列表名称，避免只写「体育」「新闻」等容易误配的别名。保存后运行 `npm run check:config` 检查冲突。
- `sources[].id` 是对应提供方使用的频道标识。即便全是数字也要加引号，避免 YAML 解析成数字。更换上游只需改该来源，不必改顶层 ID。
- `logo` 可填台标名或完整 HTTP(S) 地址。缺省时使用频道名生成图标地址。面板只按需加载允许的台标域名，播放器能否显示图标取决于其自身设置。

## 核对来源

以下命令只读下载 epg.pw 的目录快照。根据频道所属地区选择一条运行。

```bash
npm run audit:sources -- CN
npm run audit:sources -- HK
npm run audit:sources -- TW
```

列表中的同名候选和节目数只反映该快照。对照频道地区、语言和当天几个时段的实际节目，再将确认过的 ID 填入配置。若要验证一个备用源，可在本地临时把它排在首位，并根据日志中的来源名判断是否命中。验证完再决定最终顺序。

```bash
npm run check:config
npm run grab:channel -- zhejiangweishi --days 1
```

单频道测试会打印来源、节目数和最多前 10 条节目。精确名称、ID 和别名优先，未命中时可能按子串选中多个频道。**查看日志里的目标频道数和节目数**，空结果也可能正常退出。全量只读测试可用 `npm run grab:test -- --days 1`。

## 新增频道

在 [channels.yaml](../config/channels.yaml) 现有 `channels:` 列表末尾添加一项。下面是用于验证配置结构的占位条目。提交前替换示例名称、ID，并填入已经核对过的来源。

```yaml
- id: example_local
  name: 示例地方台
  group: 地方台
  aliases: [示例频道]
  sources: []
```

使用 `sources: []` 时频道可被查到，但没有可抓取的来源。要获得新节目，请按浙江卫视示例配置至少一个来源。分表取决于 `group`，与播放列表的 `group-title` 无关。

| 输出文件 | 收录的 `group` |
| --- | --- |
| `guide.xml` | 所有有节目的频道 |
| `guide_mainland.xml` | 央视、卫视、卫星、数字付费、地方台、少儿 |
| `guide_hktw.xml` | 港澳台 |
| `guide_overseas.xml` | 海外体育、海外 |

新增分组时，同步更新 [sources.yaml](../config/sources.yaml) 的 `output.files`，让每个频道只进入一个地区分表。新增文件名还需调整 [Worker 路由](../worker/router.js)、[面板订阅列表](../admin/panel.js)、[发布工作流](../.github/workflows/grab.yml) 和文档。

## 日期与换源规则

按北京时间划分日期。每个来源的查询天数从 `crawl.source_days` 读取，未单独设置时使用 `crawl.days`。命令行 `--days 1` 到 `--days 7` 可以覆盖两者，仅当天源仍固定查一天。查询天数不保证上游一定有足够的节目。

| 已配置来源 | 默认查询 | 特点 |
| --- | --- | --- |
| `epgpw_api` | 7 天 | 相邻响应可能重复，优先保留请求当日的节目 |
| `cntv` | 7 天 | 作为首选时按日期批量请求，每批最多 10 个不同的源 ID |
| `tdm`、`tvb` | 7 天 | 分别用于澳门和香港频道 |
| `tvmao` | 2 天 | 有独立限速退避，触发后等待 2 分钟，累计 3 次后本轮暂停 |
| `kankanews`、`shaanxi`、`iqilu`、`redbull` | 1 天 | 注册为 `todayOnly`，只请求当天 |

`cctv`、`nowtv`、`tbc` 也已注册。`brtv` 已归档，请勿作为可用来源填写。

1. 先查 `sources` 第一项。如果完全没有节目，备用源可以按自己的天数查询。如果只有部分日期缺失，通常仅补当前目标日期范围内缺少的天。`kankanews` 搭配 `tvmao` 时允许用后者扩展日期范围。
2. 同一天内，首选源已有有效节目时保留该日版本。不会把另一来源的节目插入这一天的零散空档。
3. 仍缺少的日期可从上一版 XML 补齐，只保留从今天起 7 天窗口内的旧节目。例如今天抓到新表，明天抓取失败，旧表有明天的节目，则此频道为 `partial`。所以即使用 `--days 1`，最终文件也可能有多天内容。
4. 全量抓取若没有任何有效新节目，写入阶段会停止。上一版优先读取 `guide.xml`，无有效记录时再读取目录中已有的地区分表。

### 调节请求负载

| 配置 | 仓库当前值 | 调整方式 |
| --- | --- | --- |
| `crawl.delay` | 300 毫秒 | 同一来源的队列在请求后等待，多个来源可以并行。频繁限速时先降低查询天数或增大间隔。 |
| `crawl.retry` | 2 | 网络错误、429 和 5xx 等可重试请求的额外次数，允许 0–10。来源可能有更严格限制。 |
| `crawl.failure_limit` | 3 | 同一来源连续网络失败且重试耗尽后，本轮暂停。空节目表不会计为网络故障。设为 0 可关闭通用暂停规则。 |
| `crawl.change_source` | `true` | 允许尝试备用源。关闭后只查首选源，生成时仍可复用旧日期。 |

### 接入新的提供方

在 [scripts/sites](../scripts/sites) 实现 `getEpg(channel, id, date, retries)`，返回节目数组。`start` 是有效的 `Date`，`stop` 可为 `Date` 或 `null`，`title` 必填，`desc`、`icon` 可选。把接口注册到 [scraperRegistry](../scripts/sites/index.js)，按需声明 `todayOnly`、`overlappingDays` 或批量方法。

用固定样本测试空响应、跨日、重复节目和无效时间。抓取队列见 [crawl.js](../scripts/crawl.js)，按日合并见 [programmes.js](../scripts/programmes.js)，文件和索引生成见 [output.js](../scripts/output.js)。

## 发布前检查

```bash
npm run check
npm run grab
npm run verify:output
npm run dev:admin
```

在本地面板核对新增名称、频道 ID、节目数和分表。发布配置后再运行一次[全量抓取](deployment.md#配置自动发布)。若改动了 [matcher.cjs](../admin/matcher.cjs)，还需要重新部署 Worker 和面板资源。
