[项目首页](../README.md) · [部署与发布](deployment.md) · [频道与数据源](channels.md) · [HTTP API](api.md) · [故障排查](troubleshooting.md)

# 故障排查

| 看到的现象 | 第一步 |
| --- | --- |
| 全部没有节目 | 打开同一实例的 `/status`，再试 [XML 原版](../README.md#订阅节目单) |
| 只有少数频道空白 | [核对 ID、分表和日期](#能匹配却没有节目) |
| 名称里带 `+` 的频道匹配错误 | M3U 保留 `+`，请求地址中写 `%2B` |
| 更新后仍显示旧节目 | [检查文件时间与缓存](#发布中断或数据没有更新) |
| 频道状态显示「沿用」 | [区分新节目和旧节目](#怎么看频道状态) |
| 本地能看到，线上看不到 | [确认部署到了正确的实例](#面板或本地预览异常) |

## 能匹配却没有节目

从播放列表里取出一个具体频道，按下面顺序检查，通常不需要重跑全部来源。

1. **查 ID。** 在同一实例的「匹配测试」输入频道名。把返回的 ID 原样复制到 `tvg-id`。例如 `CCTV5PLUS` 对应 `CCTV5+`，`CCTV4K` 和 `CCTV4` 应分别配置。保存后重新加载播放列表。
2. **查节目状态。** 在「频道列表」搜索该 ID。`hasEpg=false` 时，当前 XML 里没有该频道。`hasEpg=true` 只表示文件中有节目，未必包含你要看的日期或时段。
3. **查分表。** 临时切换到完整的 `guide.xml`。如果完整表正常，按[分组映射](channels.md#新增频道)选回对应分表。例如凤凰资讯台属于「卫星」，在大陆分表中。
4. **查时区。** XMLTV 的 `20261215110000 +0000` 对应北京时间 2026 年 12 月 15 日 19:00。若整体相差 8 小时，先核对播放器时区及手动偏移，避免重复换算。
5. **查具体来源。** 自建实例可运行 `npm run grab:channel -- CCTV5+ --days 1`。若没有新节目，查看来源返回的频道和时段，再按[数据源维护指南](channels.md#核对来源)处理。

## 怎么看频道状态

| `epgStatus` | 含义 | 建议 |
| --- | --- | --- |
| `fresh` | 所有已收录节目都来自本轮 | 有空档时核对上游是否提供完整日期 |
| `partial` | 同时有本轮抓到的日期和上次保留的日期 | 查看 `fallbackCount`，检查缺少的日期 |
| `fallback` | 节目全部沿用旧表 | 已有节目仍能显示，优先恢复本轮来源 |
| `missing` | 有数据源，但新旧数据都没有可用节目 | 核对源 ID、来源可用性和限速记录 |
| `unconfigured` | 没有配置来源，也没有可用旧节目 | 找到可靠来源后补充 `sources` |

总览把 `fresh` 和 `partial` 计入「本次更新」，`fallback` 计入「全部沿用」，其余两种计入「暂无节目」。点任一行即可打开对应频道列表。列表中的「含旧数据」同时包含 `partial` 和 `fallback`。

**读懂一次本地结果。** 某次校验共有 198 个频道，179 个抓到新节目，1 个完全沿用旧数据，13 个有来源但无节目，5 个未配置来源。覆盖率是 `(179 + 1) / 198 = 90.9%`。失败清单统计的是有来源但本轮没抓到新节目的频道，所以是 `1 + 13 = 14` 个。这个例子展示统计口径，实时数据以实例为准。

在仓库根目录用 PowerShell 查看需要排查的频道。

```powershell
Get-Content -Raw -Encoding utf8 output/channels.json |
  ConvertFrom-Json |
  ForEach-Object { $_ } |
  Where-Object { $_.epgStatus -in 'partial', 'fallback', 'missing', 'unconfigured' } |
  Select-Object id, name, epgStatus, programmeCount, fallbackCount
```

需要详细日志时，可在 PowerShell 使用以下命令。调试完成后还原环境变量。

```powershell
$env:DEBUG = '1'
npm run grab:channel -- CCTV4K --days 1
Remove-Item Env:DEBUG
```

## 发布中断或数据没有更新

**先区分生成、发布和读取三个阶段。**

| 观察结果 | 处理方法 |
| --- | --- |
| Actions 只有「项目检查」 | 推送只触发检查。需要刷新数据时运行「抓取 EPG 节目单」。 |
| 抓取有日志，未上传 | 检查是否指定了 `channel`、勾选了 `test_mode`，或在校验步骤失败。 |
| 首次运行无法下载上一版 | 新桶没有旧文件时可继续生成。已有实例出现同样警告时，检查账户、桶名、前缀和读取权限。 |
| 全量抓取没有获取到节目 | 脚本会停止写入。先用单频道测试确认来源、网络和限速状态，保留上一版。 |
| `/status` 返回 503 | 找出缺失的 `guide_xml`、`guide_xml_gz` 或 `channels_json`，核对 `EPG_BUCKET` 及 `xmltv/` 前缀。 |
| `/status` 正常但文件时间旧 | 对照各对象的 `last_modified` 和工作流上传日志。`timestamp` 只记录检查时间。 |
| 文件已更新，频道名仍然不对 | 确认发布时清除了生产 KV 的 `channels_index`。KV 有效期 15 分钟，客户端索引缓存 5 分钟。 |
| 下载结果比 HEAD 旧 | 节目单 GET 可缓存 15 分钟，临时查询参数不会改变缓存键。检查播放器自身的刷新周期。 |
| 只有某个地区分表出错 | `/status` 未覆盖分表。对相应 URL 执行 `curl -I`，再重新校验全部产物。 |

### 恢复一套一致的文件

工作流逐个上传文件，最后才上传 `channels.json`。部分上传失败时，旧索引和新节目表可能暂时并存。

1. 先修复上传失败的原因。优先重新运行一次正常全量发布，让全部文件来自同一次生成。
2. 如果需要检查旧版，在对应 Actions 运行的 **Artifacts** 中找 `epg-output-运行编号`。工作流只在存在 `output/channels.json` 时尝试保存，配置保留 7 天。即使任务失败也可能生成附件，使用前要验证。
3. 将一整套文件解压到独立目录，使用对应版本配置运行 `npm run verify:output -- previous-epg` 和 `npm run dev:admin -- previous-epg`。检查节目日期仍有用后，才考虑重新发布该版本。
4. 恢复后比对各文件时间、分表和索引，必要时按[发布步骤](deployment.md#自行安排抓取)清除 KV 频道缓存。

## 面板或本地预览异常

- **本地预览为空。** `--channel` 和 `--test` 都不写文件。执行 `npm run grab -- --days 1` 后运行 `npm run verify:output`，通过后启动 `npm run dev:admin`。在另一台设备上访问 `127.0.0.1` 会指向那台设备本身。
- **页面只有文字，没有样式或交互。** 检查 `/panel.css`、`/matcher.cjs`、`/panel.js` 能否正常加载。保留 [wrangler.jsonc](../wrangler.jsonc) 中的 `assets` 和 `PANEL_ASSETS`，部署时同时发布 Worker 与面板资源。直接打开本地 HTML 时请保留整个 `admin/` 目录。
- **台标显示文字。** 默认不请求外部台标。需要时在「频道列表」勾选「加载外部台标」。允许的域名是 `logo.laobaitv.net`，其他地址或加载失败时显示文字。
- **线上界面与本地不同。** 对照面板底部域名和 GitHub 仓库链接。抓取工作流只发布节目文件，更新界面需要重新部署 Worker。
- **无法复制。** 浏览器不允许剪贴板写入时，页面会弹出手动复制框，也可以选中订阅地址复制。

## 提交反馈

[报告节目单问题](https://github.com/zqs1qiwan/laobaiepg/issues/new?template=bug_report.yml)时提供频道原名、匹配 ID、使用的文件名、具体日期与时区、播放器名称和实际现象。请先移除播放地址、订阅令牌、Cookie 和账号信息。需要收录新频道时使用[新增频道申请](https://github.com/zqs1qiwan/laobaiepg/issues/new?template=channel_request.yml)。
