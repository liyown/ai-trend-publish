import { ExtensionPlatformId } from "@trendpublish/contracts";
import { bilibiliDriver } from "./bilibili.ts";
import { cnblogsDriver } from "./cnblogs.ts";
import { csdnDriver } from "./csdn.ts";
import {
  baijiahaoDriver,
  doubanDriver,
  douyinDriver,
  EXTRA_EDITOR_DRIVERS,
  mediumDriver,
  oschinaDriver,
  segmentfaultDriver,
  sohuDriver,
  substackDriver,
  weiboDriver,
  weixinChannelsDriver,
  weixinWebDriver,
  xueqiuDriver,
} from "./editor-platforms.ts";
import { jianshuDriver } from "./jianshu.ts";
import { juejinDriver } from "./juejin.ts";
import { toutiaoDriver } from "./toutiao.ts";
import type { PlatformDriver, PlatformMeta } from "./types.ts";
import { xiaohongshuDriver } from "./xiaohongshu.ts";
import { zhihuDriver } from "./zhihu.ts";

export * from "./types.ts";
export {
  baijiahaoDriver,
  bilibiliDriver,
  cnblogsDriver,
  csdnDriver,
  doubanDriver,
  douyinDriver,
  jianshuDriver,
  juejinDriver,
  mediumDriver,
  oschinaDriver,
  segmentfaultDriver,
  sohuDriver,
  substackDriver,
  toutiaoDriver,
  weiboDriver,
  weixinChannelsDriver,
  weixinWebDriver,
  xiaohongshuDriver,
  xueqiuDriver,
  zhihuDriver,
};

export const PLATFORM_DRIVERS: readonly PlatformDriver[] = [
  zhihuDriver,
  juejinDriver,
  xiaohongshuDriver,
  toutiaoDriver,
  csdnDriver,
  bilibiliDriver,
  jianshuDriver,
  cnblogsDriver,
  ...EXTRA_EDITOR_DRIVERS,
];

export const PLATFORM_META_LIST: readonly PlatformMeta[] = PLATFORM_DRIVERS.map(
  (driver) => driver.meta,
);

const DRIVER_BY_ID = new Map<string, PlatformDriver>(
  PLATFORM_DRIVERS.map((driver) => [driver.meta.id, driver]),
);

export function getPlatformDriver(platform: string): PlatformDriver | undefined {
  return DRIVER_BY_ID.get(platform);
}

export function getPlatformMeta(platform: string): PlatformMeta | undefined {
  return DRIVER_BY_ID.get(platform)?.meta;
}

export function isSupportedExtensionPlatform(value: string): value is ExtensionPlatformId {
  return DRIVER_BY_ID.has(value);
}
