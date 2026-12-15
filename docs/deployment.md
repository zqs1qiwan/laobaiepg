[项目首页](../README.md) · [部署与发布](deployment.md) · [频道与数据源](channels.md) · [HTTP API](api.md) · [故障排查](troubleshooting.md)

# 部署与发布

| 目标 | 从哪里开始 | 所需资源 |
| --- | --- | --- |
| 在电脑上查看生成结果 | [本地预览](#本地预览) | Node.js 和能访问数据源的网络 |
| 让 NAS 或服务器定时生成文件 | [自行安排抓取](#自行安排抓取) | 定时任务、持久目录和自己的文件服务 |
| 使用公共订阅域名和自动更新 | [部署 Worker](#部署-worker) → [配置自动发布](#配置自动发布) | Cloudflare Workers、R2、可选 KV、GitHub Actions |
| 判断面板能否公开 | [公开访问的边界](#公开访问的边界) | 明确可公开的数据和流量预算 |

## 数据如何更新

```mermaid
flowchart LR
  A["GitHub Actions 或自建定时任务"] --> B["Node.js 抓取"]
  S["频道与数据源配置"] --> B
  P["上一版 XML"] --> B
  B --> C["生成并校验文件"]
  C --> D["上传到 R2"]
  D --> E["Worker"]
  K["KV 频道缓存"] <--> E
  E --> F["播放器和面板"]
```

默认由 [grab.yml](../.github/workflows/grab.yml) 负责调度、取回上一版、抓取、校验和上传。Worker 没有定时抓取入口。停用 Actions 后，已发布的文件仍可供读取，新的节目需要另行生成和发布。

## 本地预览

推荐 Node.js 24，最低版本为 20.18.1。以下命令均在仓库根目录执行。

```bash
npm ci
npm run check
npm run grab -- --days 1
npm run verify:output
npm run dev:admin
```

- `check` 校验配置、运行测试、试构建 Worker，并用本地运行时验证路由。它不会部署。
- `grab` 会访问数据源并更新 `output/`。只想检查一个频道时，改用 `npm run grab:channel -- CCTV4K --days 1`，结果仅打印在终端。
- `verify:output` 检查 XML、gzip、频道索引、失败记录、节目时间与数量。出现错误时先修复，不要上传。
- `dev:admin` 只在本机 [127.0.0.1:8788](http://127.0.0.1:8788/) 读文件。可用环境变量 `PORT` 修改端口，按 Ctrl+C 退出。`npm run dev:worker` 则使用 Wrangler 在 8787 端口模拟 Worker，默认不会把 `output/` 导入本地 R2。

已经有一套解压后的文件时，可把目录作为参数传入。下例要求 `previous-epg/channels.json` 等文件直接位于这个目录下。校验时应使用生成该版本时的频道配置。

```bash
npm run verify:output -- previous-epg
npm run dev:admin -- previous-epg
```

## 自行安排抓取

在 NAS、服务器或任务计划程序中指定仓库根目录作为工作目录。首次安装和锁文件变动后执行 `npm ci`。单次任务依次执行以下两步，第一步成功后再执行第二步。

```bash
npm run grab
npm run verify:output
```

1. 保留上一版。默认从 `output/` 读取旧 XML，也可以把 `EPG_PREVIOUS_DIR` 指向单独保存的上次成功目录。临时环境要先恢复旧文件才能补缺。
2. 避免两个任务同时写入同一目录。把 `output/` 当作生成目录，校验通过后再切换文件服务使用的版本。仅需播放器订阅时，只发布对应的 XML 和 gzip 即可。
3. 沿用仓库的 Worker 时，仍需把 4 份 XML、4 份 gzip、`failed_channels.json` 和 `channels.json` 上传到 `epg-data/xmltv/`，最后上传频道索引。若使用 KV，再删除 `channels_index`。具体上传和重试逻辑见 [grab.yml](../.github/workflows/grab.yml)。
4. 确认替代任务能稳定发布后，再停用原有定时抓取，避免两个发布者覆盖彼此的结果。

## 部署 Worker

### 1. 准备资源

Fork、克隆自己的仓库并在根目录运行 `npm ci`。下列命令会登录 Cloudflare 并创建远程资源。已有同名资源时，确认归属和用途后复用。

```bash
npx wrangler login
npx wrangler r2 bucket create epg-data
npx wrangler kv namespace create EPG_KV
```

记下生产 KV 的 `id`。如果需要隔离远程预览，用 `npx wrangler kv namespace create EPG_KV --preview` 单独创建预览命名空间。可参考 [R2 命令](https://developers.cloudflare.com/r2/reference/cli-commands/)和 [KV 命令](https://developers.cloudflare.com/workers/wrangler/commands/kv/)。

### 2. 替换实例配置

编辑 [wrangler.jsonc](../wrangler.jsonc)，保留入口、资源绑定名、`assets` 和 `rules`。该文件随仓库公开，不要写入 API 令牌。

| 配置项 | 需要做什么 |
| --- | --- |
| `name`、`vars.GITHUB_REPO` | 设置服务名和自己的 `用户名/仓库名`。仓库名会出现在公开接口和面板链接中。 |
| `r2_buckets` | `EPG_BUCKET` 指向 `epg-data`。不用远程预览时删除 `preview_bucket_name`，否则填自己的预览桶。 |
| `kv_namespaces` | 把 `EPG_KV.id` 换为生产 ID，删除或替换 `preview_id`。不用 KV 时删除整段 `kv_namespaces` 并留空下文的 `KV_NAMESPACE_ID`，Worker 将读取 R2 索引。 |
| `routes` | 改为自己有权限的域名和区域，或移除整个 `routes` 使用 `workers.dev`。检查 [Wrangler 路由配置](https://developers.cloudflare.com/workers/wrangler/configuration/)。 |
| `limits` | 当前示例设置 `cpu_ms` 为 30000。使用默认值可移除整个 `limits`，按实际套餐核对 [Worker 限制](https://developers.cloudflare.com/workers/platform/limits/)。 |
| `assets` | 保留 `PANEL_ASSETS` 和 `run_worker_first: true`。Worker 负责首页内容协商、页面安全响应头和静态资源路径限制。参见 [静态资源绑定](https://developers.cloudflare.com/workers/static-assets/binding/)。 |

**改桶名或目录时需要同步改代码。** 工作流的下载和上传步骤直接使用 `epg-data/xmltv/`，而 [storage.js](../worker/storage.js) 使用 `xmltv/` 前缀。仅修改 [sources.yaml](../config/sources.yaml) 里的 `output.r2` 不会改变实际发布位置。修改 `output.local_dir` 后也要同步工作流中的 `output/` 路径。

### 3. 检查并部署

```bash
npm run check
npm run deploy:worker
```

第二条命令会部署 Worker 和面板资源。记录 Wrangler 返回的地址。空桶首次访问 `/status` 会返回 503，待首轮发布后再检查。

## 配置自动发布

把核对过的配置和工作流推送到自己仓库的默认分支，启用 Actions。在 **Settings → Secrets and variables → Actions** 添加仓库密钥。

| 名称 | 用途 |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | R2 和 KV 所属的 Cloudflare 账户 |
| `CLOUDFLARE_API_TOKEN` | 允许读取上一版 R2 对象、写入新对象。若启用 KV 失效，还需[删除 KV 键的权限](https://developers.cloudflare.com/api/kv/keys/methods/delete/)。 |
| `KV_NAMESPACE_ID` | 选填。填生产 KV 的 ID 才会在上传后主动清除频道索引。 |

在 **Actions → 抓取 EPG 节目单 → Run workflow** 中选择分支。首次发布时保留默认值。找不到按钮时，检查默认分支上的工作流文件和[手动触发条件](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)。

| `channel` | `test_mode` | `days` | 实际效果 |
| --- | --- | --- | --- |
| `CCTV4K` | 任意 | `1` | 测试指定频道，不写文件、不上传 |
| 空 | 勾选 | `1` | 测试所有频道，不写文件、不上传 |
| 空 | 未勾选 | 空 | 按来源默认天数生成、校验并上传 |
| 空 | 未勾选 | `1` 至 `7` | 覆盖查询天数并正式发布，仅当天源仍查一天 |

> [!WARNING]
> **只填 `days=1` 也会发布。** 只读试跑请勾选 `test_mode` 或指定 `channel`。

### 验收与后续维护

将下例中的域名换成部署时得到的实际地址。

```powershell
$base = 'https://epg.example.com'
Invoke-RestMethod "$base/status"
Invoke-RestMethod "$base/match?name=CCTV5%2B"
(Invoke-WebRequest -UseBasicParsing -Method Head "$base/guide.xml.gz").Headers
```

确认 `ok` 为 `true`，文件的 `last_modified` 与本次发布相符，匹配返回 `CCTV5+`，压缩文件大小大于零。最后用播放器刷新订阅。分表需要逐个检查，详见 [API](api.md)。

- 定时任务使用 UTC 的 `16:55`、`00:55`、`13:55`，对应北京时间 `00:55`、`08:55`、`21:55`。任务超时为 60 分钟，新一轮不会主动取消已运行的任务。GitHub 高负载时可能延迟，公开仓库长期无活动也可能停用任务，见[定时触发规则](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)。
- 推送和拉取请求触发[项目检查](../.github/workflows/check.yml)。更新 YAML 后需要一次全量发布。更新 Worker、面板或资源绑定需要重新部署。如果两类文件都变了，两步都要做。
- 文件逐个上传，每个最多尝试 4 次。中途失败时可能出现新旧文件并存，见[发布故障处理](troubleshooting.md#发布中断或数据没有更新)。

## 公开访问的边界

当前面板适合**本来就准备公开分发**的节目单。部署前先判断能否接受以下行为。

| 访客能做什么 | 部署者需注意什么 |
| --- | --- |
| 查看面板、订阅 XML、调用开放的 JSON 接口 | 访客可以复制频道、别名、来源类型和 ID、台标地址、实例仓库名、文件大小和更新时间。频道配置里不要放私有 URL、凭证或令牌。 |
| 点击刷新、复制链接、匹配频道 | 刷新只读取已发布的数据。当前版本在浏览器里匹配，不把输入传到 `/match`。主动调用公开 API 时，查询参数仍会随请求发到服务端。 |
| 下载文件或重复查询 | 公开访问会产生请求和存储读取。仓库默认没有按访客限流，建议监控用量，按正常播放器刷新频率配置[速率限制](https://developers.cloudflare.com/waf/rate-limiting-rules/)。 |
| 手动启用外部台标 | 默认关闭。开启后浏览器仅从 `logo.laobaitv.net` 加载台标。XMLTV 中的图标由播放器自行请求。 |

[路由](../worker/router.js)仅接受 GET、HEAD、OPTIONS。网页没有修改 YAML、写入节目单、触发 Actions 或部署 Worker 的接口。页面限制脚本和网络请求来源，禁止被其他站点嵌入，参见 [OWASP 内容安全策略](https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html)和 [MDN 页面嵌入限制](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors)。

如果频道目录或来源需要保密，部署前应给相关域名和接口加访问控制，同时检查其他可达域名、公开仓库和桶的访问设置。只隐藏首页仍会暴露 `/channels.json` 等接口。需要匿名订阅时，可单独发布允许公开的 XML 文件，并验证播放器是否支持你的认证方式。
