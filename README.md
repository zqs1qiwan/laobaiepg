![LaobaiEPG · IPTV 电子节目指南](docs/assets/laobaiepg.svg)

[English](README_EN.md) · [管理面板](https://laobaiepg.laobaitv.net/) · [服务状态](https://laobaiepg.laobaitv.net/status) · [部署指南](docs/deployment.md) · [常见问题](docs/troubleshooting.md)

# LaobaiEPG

给 IPTV 播放器提供 **XMLTV 电子节目单**。你可以直接订阅，也可以在自己的电脑或服务器上抓取、合并和发布。项目提供节目时间、标题和频道信息，直播地址由你的播放列表提供。

[![上游仓库抓取状态](https://github.com/zqs1qiwan/laobaiepg/actions/workflows/grab.yml/badge.svg)](https://github.com/zqs1qiwan/laobaiepg/actions/workflows/grab.yml)
[![MIT License](https://img.shields.io/badge/License-MIT-317b78.svg)](LICENSE)

## 订阅节目单

把下面的地址粘贴到播放器的 **EPG / XMLTV 地址** 设置中，保存后刷新节目单。

```text
https://laobaiepg.laobaitv.net/guide.xml.gz
```

如果导入失败，先试同一行的 XML 版。只看部分频道时，可以复制对应分表的链接。

| 频道范围 | gzip 压缩版 | XML 原版 |
| --- | --- | --- |
| 全部有节目的频道 | [guide.xml.gz](https://laobaiepg.laobaitv.net/guide.xml.gz) | [guide.xml](https://laobaiepg.laobaitv.net/guide.xml) |
| 大陆 · 含央视、卫视、卫星等 | [guide_mainland.xml.gz](https://laobaiepg.laobaitv.net/guide_mainland.xml.gz) | [guide_mainland.xml](https://laobaiepg.laobaitv.net/guide_mainland.xml) |
| 港澳台 | [guide_hktw.xml.gz](https://laobaiepg.laobaitv.net/guide_hktw.xml.gz) | [guide_hktw.xml](https://laobaiepg.laobaitv.net/guide_hktw.xml) |
| 海外 · 含海外体育 | [guide_overseas.xml.gz](https://laobaiepg.laobaitv.net/guide_overseas.xml.gz) | [guide_overseas.xml](https://laobaiepg.laobaitv.net/guide_overseas.xml) |

## 给播放列表匹配频道

1. 打开[管理面板](https://laobaiepg.laobaitv.net/#match)的 **匹配测试**，输入频道名。批量核对时可每行填一个名称，或在新版面板中粘贴 M3U 内容。
2. 将返回的频道 ID 原样填入 M3U 的 `tvg-id`。保留原来的显示名、其他属性和下一行的播放地址。
3. 重新加载播放列表和节目单。匹配成功只说明找到了频道，实际节目覆盖请看[频道索引](https://laobaiepg.laobaitv.net/channels.json)的 `hasEpg`。

例如，播放列表把浙江卫视写成了 `浙江衛視 4K HD`，只需改动这一行。

```diff
-#EXTINF:-1 tvg-name="浙江衛視 4K HD" group-title="卫视",浙江卫视
+#EXTINF:-1 tvg-id="zhejiangweishi" tvg-name="浙江衛視 4K HD" group-title="卫视",浙江卫视
```

| 播放列表里的名称 | 应填的 `tvg-id` | 可用分表 |
| --- | --- | --- |
| `浙江衛視 4K HD` 或 `ZJTV` | `zhejiangweishi` | 大陆 |
| `CCTV5PLUS` | `CCTV5+` | 大陆 |
| `翡翠臺` | `tvbfeicuitai` | 港澳台 |
| `鳳凰資訊` | `fenghuangzixun` | 大陆，配置分组为「卫星」 |

匹配时支持常见繁简字、清晰度后缀和频道别名。`CCTV4K` 和 `CCTV4` 是两个频道。遇到[能匹配却没有节目](docs/troubleshooting.md#能匹配却没有节目)时，先核对分表和数据日期。

## 只读管理面板

总览可以切换 XML 和 gzip、复制订阅地址、下载分表。点击「本次更新」「全部沿用」或「暂无节目」即可查看相应频道。支持深浅色主题和[手机布局](docs/assets/mobile.png)。

![只读面板的本地预览，展示频道覆盖率、核心文件状态和订阅地址](docs/assets/panel.png)

截图来自本地示例。新版匹配功能在浏览器中运行，播放列表和输入名称不会上传。公开部署时，访客仍可读取频道目录和来源 ID，详见[公开访问的边界](docs/deployment.md#公开访问的边界)。

## 抓取需要 GitHub Actions 吗

**默认的定时抓取和上传由 GitHub Actions 执行。抓取脚本可以独立运行。** [抓取工作流](.github/workflows/grab.yml)计划每天北京时间 **00:55、08:55、21:55** 启动。Worker 从 R2 提供已发布的文件，KV 缓存频道索引。访问面板或下载节目单不会触发抓取。

本地试跑推荐 Node.js 24，最低版本为 20.18.1。在仓库根目录执行以下命令，无需 Cloudflare 密钥。

```bash
npm ci
npm run check
npm run grab:channel -- CCTV4K --days 1
```

单频道测试会联网并打印节目，不写文件。要在本地面板浏览节目，请继续运行以下命令，生成或更新 `output/`。

```bash
npm run grab -- --days 1
npm run verify:output
npm run dev:admin
```

打开 [127.0.0.1:8788](http://127.0.0.1:8788/)。省略 `--days 1` 即按各来源的默认天数抓取。以上命令都不会上传文件。

## 文档导航

| 我想做什么 | 从这里开始 |
| --- | --- |
| 部署自己的实例，或改用 NAS 定时抓取 | [部署与发布](docs/deployment.md) |
| 添加别名、修复来源、调整抓取天数 | [频道与数据源](docs/channels.md) |
| 批量匹配频道、读取更新状态、减少重复下载 | [HTTP API](docs/api.md) |
| 排查空节目单、时间偏差、旧缓存和发布失败 | [故障排查](docs/troubleshooting.md) |

文档描述当前仓库版本。公共服务或其他实例可能运行不同版本，请以对应实例返回的内容为准。

[反馈节目单问题](https://github.com/zqs1qiwan/laobaiepg/issues/new?template=bug_report.yml) · [申请新增频道](https://github.com/zqs1qiwan/laobaiepg/issues/new?template=channel_request.yml) · [建议新功能](https://github.com/zqs1qiwan/laobaiepg/issues/new?template=feature_request.yml)

## 致谢与许可

感谢 [epg.pw](https://epg.pw) 提供节目数据，感谢 [supzhang/epg](https://github.com/supzhang/epg)、[iptv-org](https://github.com/iptv-org) 和 [taksssss/iptv-tool](https://github.com/taksssss/iptv-tool) 提供的抓取、频道和匹配参考。

[laobai](https://github.com/zqs1qiwan) · [MIT License](LICENSE)
