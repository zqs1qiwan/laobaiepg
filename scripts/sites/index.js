/**
 * 数据源统一入口
 *
 * 每个数据源注册：
 *   getEpg(channel, channelId, date, retries) -> [{start, stop, title, desc}]
 */

import { getEpgCctv, getChannelsCctv } from './cctv.js';
import { getEpgCntv, getChannelsCntv, batchFetchCntv } from './cntv.js';
import { getEpgTvmao, getChannelsTvmao, isTvmaoCircuitBroken } from './tvmao.js';
import { getEpgTvb, getChannelsTvb } from './tvb.js';
import { getEpgNowtv, getChannelsNowtv } from './nowtv.js';
import { getEpgTbc, getChannelsTbc } from './tbc.js';
import { getEpgEpgpwApi, getChannelsEpgpwApi } from './epgpw_api.js';
import { getEpgTdm, getChannelsTdm } from './tdm.js';
// [2026-10-24 归档] BRTV 官方 EPG 接口 dynamic.rbc.cn 已下线（NXDOMAIN），暂停该源
// import { getEpgBrtv, getChannelsBrtv } from './brtv.js';
import { getEpgKankanews, getChannelsKankanews } from './kankanews.js';
import { getEpgShaanxi, getChannelsShaanxi } from './shaanxi.js';
import { getEpgIqilu, getChannelsIqilu } from './iqilu.js';
import { getEpgRedbull, getChannelsRedbull } from './redbull.js';

/**
 * 数据源注册表
 */
export const scraperRegistry = {
  epgpw_api: {
    getEpg: getEpgEpgpwApi,
    overlappingDays: true,
    getChannels: getChannelsEpgpwApi,
  },
  tdm: {
    getEpg: getEpgTdm,
    getChannels: getChannelsTdm,
  },
  tvmao: {
    getEpg: getEpgTvmao,
    isPaused: isTvmaoCircuitBroken,
    getChannels: getChannelsTvmao,
  },
  cctv: {
    getEpg: getEpgCctv,
    getChannels: getChannelsCctv,
  },
  cntv: {
    getEpg: getEpgCntv,
    batch: batchFetchCntv,
    getChannels: getChannelsCntv,
  },
  tvb: {
    getEpg: getEpgTvb,
    getChannels: getChannelsTvb,
  },
  nowtv: {
    getEpg: getEpgNowtv,
    getChannels: getChannelsNowtv,
  },
  tbc: {
    getEpg: getEpgTbc,
    getChannels: getChannelsTbc,
  },
  // [2026-10-24 归档] brtv 源暂停：上游 dynamic.rbc.cn 已下线
  // brtv: {
  //   getEpg: getEpgBrtv,
  //   getChannels: getChannelsBrtv,
  // },
  kankanews: {
    todayOnly: true,
    getEpg: getEpgKankanews,
    getChannels: getChannelsKankanews,
  },
  shaanxi: {
    todayOnly: true,
    getEpg: getEpgShaanxi,
    getChannels: getChannelsShaanxi,
  },
  iqilu: {
    todayOnly: true,
    getEpg: getEpgIqilu,
    getChannels: getChannelsIqilu,
  },
  redbull: {
    todayOnly: true,
    getEpg: getEpgRedbull,
    getChannels: getChannelsRedbull,
  },
};
