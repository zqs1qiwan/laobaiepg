![LaobaiEPG · XMLTV for IPTV](docs/assets/laobaiepg.svg)

[简体中文](README.md) · [Dashboard](https://laobaiepg.laobaitv.net/) · [Service status](https://laobaiepg.laobaitv.net/status) · [Self-hosting](#deploy-your-own-instance) · [API](#http-api)

# LaobaiEPG

An **XMLTV programme guide** for IPTV players. Subscribe to the public feed, generate your own guide locally, or publish it through Cloudflare. Bring your own playlist for live streams.

[![Upstream grab workflow](https://github.com/zqs1qiwan/laobaiepg/actions/workflows/grab.yml/badge.svg)](https://github.com/zqs1qiwan/laobaiepg/actions/workflows/grab.yml)
[![MIT License](https://img.shields.io/badge/License-MIT-317b78.svg)](LICENSE)

## Subscribe

Paste this URL into your player's **EPG / XMLTV** settings, save it and refresh the guide.

```text
https://laobaiepg.laobaitv.net/guide.xml.gz
```

If your player cannot read gzip, use the XML link in the same row. Region-specific files reduce download size.

| Coverage | Compressed | Plain XML |
| --- | --- | --- |
| All channels with listings | [guide.xml.gz](https://laobaiepg.laobaitv.net/guide.xml.gz) | [guide.xml](https://laobaiepg.laobaitv.net/guide.xml) |
| Mainland China, including satellite channels | [guide_mainland.xml.gz](https://laobaiepg.laobaitv.net/guide_mainland.xml.gz) | [guide_mainland.xml](https://laobaiepg.laobaitv.net/guide_mainland.xml) |
| Hong Kong, Macao and Taiwan | [guide_hktw.xml.gz](https://laobaiepg.laobaitv.net/guide_hktw.xml.gz) | [guide_hktw.xml](https://laobaiepg.laobaitv.net/guide_hktw.xml) |
| Overseas, including sports | [guide_overseas.xml.gz](https://laobaiepg.laobaitv.net/guide_overseas.xml.gz) | [guide_overseas.xml](https://laobaiepg.laobaitv.net/guide_overseas.xml) |

## Match your playlist

Open **匹配测试** in the [dashboard](https://laobaiepg.laobaitv.net/). Enter one channel name per line or paste M3U entries for batch matching. Copy each returned ID into `tvg-id`, preserve your existing stream URL and reload both the playlist and the guide.

```diff
-#EXTINF:-1 tvg-name="浙江衛視 4K HD" group-title="卫视",浙江卫视
+#EXTINF:-1 tvg-id="zhejiangweishi" tvg-name="浙江衛視 4K HD" group-title="卫视",浙江卫视
```

| Playlist name | XMLTV ID | Regional feed |
| --- | --- | --- |
| `浙江衛視 4K HD` or `ZJTV` | `zhejiangweishi` | Mainland |
| `CCTV5PLUS` | `CCTV5+` | Mainland |
| `翡翠臺` | `tvbfeicuitai` | Hong Kong, Macao and Taiwan |
| `鳳凰資訊` | `fenghuangzixun` | Mainland, under the `卫星` group |

A match identifies a channel. Check `hasEpg` in the [catalogue](https://laobaiepg.laobaitv.net/channels.json) to see whether the current guide includes listings for it. `CCTV4K` and `CCTV4` have distinct IDs.

## Read-only dashboard

Switch between gzip and XML, copy a feed URL or download a guide. Select a coverage count to inspect the corresponding channels. The dashboard has light and dark themes and a [mobile layout](docs/assets/mobile.png).

![Local dashboard preview with channel coverage, file health and subscription links](docs/assets/panel.png)

The current dashboard matches names locally in the browser. It sends neither playlist contents nor match queries to the server. A public instance still exposes the catalogue, source IDs and file timestamps. Review what you intend to share before deploying.

## Run locally

The Node.js grabber runs independently of GitHub Actions and Cloudflare. Use Node.js 24 if possible. The minimum version is 20.18.1. Run these commands from the repository root.

```bash
npm ci
npm run check
npm run grab:channel -- CCTV4K --days 1
```

The last command queries live sources without writing files. To generate all channels, verify the files and preview them at [127.0.0.1:8788](http://127.0.0.1:8788/), run the following commands.

```bash
npm run grab -- --days 1
npm run verify:output
npm run dev:admin
```

Omit `--days 1` to use the per-source settings in [sources.yaml](config/sources.yaml). The grabber tries alternate sources for missing Beijing calendar days, then reuses missing days from `output/` or `EPG_PREVIOUS_DIR`. A full run stops before writing files if it obtains zero valid new listings.

| Maintenance task | Command |
| --- | --- |
| Validate channel IDs, aliases and groups | `npm run check:config` |
| Inspect the epg.pw catalogue without editing YAML | `npm run audit:sources -- CN` (also `HK` or `TW`) |
| Test all channels without writing files | `npm run grab:test -- --days 1` |
| Preview an extracted release | `npm run dev:admin -- previous-epg` |

## Deploy your own instance

The [grab workflow](.github/workflows/grab.yml) schedules runs at **00:55, 08:55 and 21:55 Beijing time** (UTC+8). It verifies the output, uploads the files to R2 and invalidates the channel index in KV when configured. The Worker serves published data. To run your own schedule, execute the grabber and verifier on a persistent host and arrange publication separately.

1. Fork and clone the repository, run `npm ci` and enable Actions in your fork.
2. Sign in with `npx wrangler login`. Create the [R2 bucket](https://developers.cloudflare.com/r2/reference/cli-commands/) with `npx wrangler r2 bucket create epg-data` and the [KV namespace](https://developers.cloudflare.com/workers/wrangler/commands/kv/) with `npx wrangler kv namespace create EPG_KV`.
3. Edit [wrangler.jsonc](wrangler.jsonc). Replace the KV `id` and `GITHUB_REPO`, remove or replace the upstream domain in `routes`, and remove unused `preview_id` and `preview_bucket_name`. Review the [CPU limit](https://developers.cloudflare.com/workers/platform/limits/) for your plan.
4. In your fork's Actions secrets, set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` for R2 reads and writes. For cache invalidation, also set `KV_NAMESPACE_ID` to the production namespace ID and grant the token permission to delete KV keys.
5. Run `npm run check` and `npm run deploy:worker`. Push the reviewed configuration to your fork's default branch. Pushes run checks only. Deploy Worker and dashboard changes separately.
6. Open **Actions → 抓取 EPG 节目单 → Run workflow**. For the first publication, leave `channel` and `days` empty and `test_mode` off. Confirm that `/status` returns HTTP 200 and download a guide from your own hostname.

> [!WARNING]
> Setting only `days=1` still publishes. Set `test_mode=true` or supply a channel to run a read-only test.

## HTTP API

| Request | Response |
| --- | --- |
| `GET /` | Dashboard when `Accept` includes `text/html`, otherwise instance metadata |
| `GET /match?name=CCTV5%2B` | One match object. Encode a literal plus as `%2B`. |
| `GET /match?name=ZJTV&name=CCTV4K` | An ordered `results` array. Send up to 50 names of 1–128 characters each. |
| `GET /channels.json` | All configured channels, including those without listings |
| `GET /status` | 200 when the full XML, gzip and catalogue are non-empty and accessible, otherwise 503 |

Guide URLs support `HEAD` and conditional requests. The guide cache lasts 15 minutes. Successful catalogue and match responses use a five-minute client cache. Check `last_modified` for age and `epgStatus` for coverage. The latter can be `fresh`, `partial` (some reused listings), `fallback` (all reused), `missing` or `unconfigured`.

These docs describe the current source tree. Deployed instances may run a different revision.

**Detailed guides in Chinese** · [Deployment](docs/deployment.md) · [Channels and providers](docs/channels.md) · [API examples](docs/api.md) · [Troubleshooting](docs/troubleshooting.md)

[Report an issue](https://github.com/zqs1qiwan/laobaiepg/issues/new?template=bug_report.yml) · [Request a channel](https://github.com/zqs1qiwan/laobaiepg/issues/new?template=channel_request.yml) · [Suggest a feature](https://github.com/zqs1qiwan/laobaiepg/issues/new?template=feature_request.yml)

## Credits and license

Thanks to [epg.pw](https://epg.pw) for programme data, [supzhang/epg](https://github.com/supzhang/epg) for the multi-source design, [iptv-org](https://github.com/iptv-org) for community resources and [taksssss/iptv-tool](https://github.com/taksssss/iptv-tool) for CCTV matching ideas.

[laobai](https://github.com/zqs1qiwan) · [MIT License](LICENSE)
