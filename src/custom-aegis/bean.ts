import { NetworkTypeNum, PlatTypeNum } from "../log-type";
import { AID_STORAGE_KEY, MAX_FROM_LENGTH } from "./config";

/** 会话 id，进程级常量，与官方 Aegis.sessionID 同构 */
export const SESSION_ID = `session-${Date.now()}`;

/** 网络类型就绪的兜底时长：回调万一不来也不能让日志永远堵在队列里 */
const NET_TYPE_READY_TIMEOUT = 3000;

/** 平台匹配表，顺序即优先级，命中即停（与官方一致） */
const PLATFORM_PATTERNS: [PlatTypeNum, RegExp][] = [
  [PlatTypeNum.android, /android/i],
  [PlatTypeNum.ios, /ios/i],
  [PlatTypeNum.windows, /windows/i],
  [PlatTypeNum.macos, /mac/i],
  [PlatTypeNum.linux, /linux/i],
  [PlatTypeNum.devtools, /devtools/i],
];

/** 网络类型匹配表，unknown 放最前面以便先吃掉 none */
const NETWORK_PATTERNS: [NetworkTypeNum, RegExp][] = [
  [NetworkTypeNum.unknown, /unknown|none/i],
  [NetworkTypeNum.wifi, /wifi/i],
  [NetworkTypeNum.net2g, /2g/i],
  [NetworkTypeNum.net3g, /3g/i],
  [NetworkTypeNum.net4g, /4g/i],
  [NetworkTypeNum.net5g, /5g/i],
  [NetworkTypeNum.net6g, /6g/i],
];

/** 设备侧 bean，由 SDK 自行采集，业务不可配 */
export type DeviceBean = {
  aid: string;
  sessionId: string;
  referer: string | number;
  platform: number;
  netType: number;
  model: string;
  /** 视口尺寸 */
  vp: string;
  /** 屏幕分辨率 */
  sr: string;
};

/** 系统平台字符串 → 服务端数值，未命中回落 other(100) */
export function resolvePlatformType(platform?: string): PlatTypeNum {
  if (!platform) {
    return PlatTypeNum.other;
  }
  const matched = PLATFORM_PATTERNS.find(([, pattern]) => pattern.test(platform));
  return matched ? matched[0] : PlatTypeNum.other;
}

/** 网络类型字符串 → 服务端数值，未命中回落 unknown(100) */
export function resolveNetworkType(networkType?: string): NetworkTypeNum {
  if (!networkType) {
    return NetworkTypeNum.unknown;
  }
  const matched = NETWORK_PATTERNS.find(([, pattern]) => pattern.test(networkType));
  return matched ? matched[0] : NetworkTypeNum.unknown;
}

/** 尺寸格式化成服务端约定的 `宽 * 高`，拿不到值时补 0 而不是 NaN */
export function formatSize(width?: number, height?: number): string {
  return `${Math.round(width || 0)} * ${Math.round(height || 0)}`;
}

/**
 * 计算日志归属页面。
 * ⚠️ 取的是页面栈**栈顶**（当前页），简版取的是 `[0]`（栈底），
 *   所以 from 永远是首页；且 App 启动早期页面栈为空时 `[0].route` 会直接抛异常。
 * 返回原始字符串，编码统一交给 toQueryString。
 */
export function resolveFrom(pageUrl?: string): string {
  if (pageUrl) {
    return pageUrl.slice(0, MAX_FROM_LENGTH);
  }
  try {
    if (typeof getCurrentPages !== "function") {
      return "";
    }
    const pages = getCurrentPages();
    const current = pages?.[pages.length - 1] as { route?: string; options?: Record<string, any> } | undefined;
    if (!current?.route) {
      return "";
    }
    const options = current.options;
    const optionKeys = options ? Object.keys(options) : [];
    const query = optionKeys.length ? `?${optionKeys.map((key) => `${key}=${options![key]}`).join("&")}` : "";
    return `${current.route}${query}`.slice(0, MAX_FROM_LENGTH);
  } catch {
    return "";
  }
}

/** 生成 uuid v4 作为设备标识 */
function createAid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const rand = (Math.random() * 16) | 0;
    return (char === "x" ? rand : (rand & 0x3) | 0x8).toString(16);
  });
}

/**
 * 取设备标识，没有则生成并落盘。
 * ⚠️ 必须用同步存储：简版用 `uni.getStorage` 的 success 回调，而 key 不存在时
 *   uni 走的是 fail 分支，导致首次启动永远生成不出 aid，一直用空串上报。
 */
export function resolveAid(): string {
  try {
    const cached = uni.getStorageSync(AID_STORAGE_KEY);
    if (cached && typeof cached === "string") {
      return cached;
    }
    const aid = createAid();
    uni.setStorageSync(AID_STORAGE_KEY, aid);
    return aid;
  } catch {
    // 存储不可用时也不能让 aid 空着，退化成单次会话标识
    return createAid();
  }
}

/** 取启动场景值作为 referer，非小程序端通常拿不到，回落空串 */
export function resolveReferer(): string | number {
  try {
    if (typeof uni.getLaunchOptionsSync === "function") {
      return uni.getLaunchOptionsSync()?.scene ?? "";
    }
  } catch {
    // 忽略：拿不到场景值不影响上报
  }
  return "";
}

/** 同步采集设备信息，各端 getSystemInfoSync 均可用，不必等异步回调 */
export function collectDeviceInfo() {
  try {
    const info = uni.getSystemInfoSync();
    return {
      platform: resolvePlatformType(info.platform),
      model: info.model || "",
      vp: formatSize(info.windowWidth, info.windowHeight),
      // ⚠️ sr 是屏幕分辨率，取 screen*；简版这里错用了 window*，与 vp 完全重复
      sr: formatSize(info.screenWidth, info.screenHeight),
      platformName: info.uniPlatform || "",
    };
  } catch {
    return {
      platform: PlatTypeNum.other,
      model: "",
      vp: formatSize(),
      sr: formatSize(),
      platformName: "",
    };
  }
}

/** bean 采集器 */
export type BeanCollector = {
  /** 当前设备 bean 快照 */
  get: () => DeviceBean;
  /** 网络类型是否已就绪，未就绪时日志应先入队 */
  isReady: () => boolean;
  /** uni 平台名，用于给 msg 打端前缀 */
  platformName: string;
  destroy: () => void;
};

/**
 * 创建 bean 采集器。
 * 设备信息全部同步拿到，只有网络类型需要异步，就绪后回调通知 sender 冲队列
 * （对应官方的 tryFlushRequestQueue）。
 */
export function createBeanCollector(onReady?: () => void): BeanCollector {
  const device = collectDeviceInfo();
  const bean: DeviceBean = {
    aid: resolveAid(),
    sessionId: SESSION_ID,
    referer: resolveReferer(),
    platform: device.platform,
    netType: NetworkTypeNum.unknown,
    model: device.model,
    vp: device.vp,
    sr: device.sr,
  };

  let ready = false;
  let readyTimer: ReturnType<typeof setTimeout> | undefined;
  let networkListener: ((res: { networkType: string }) => void) | undefined;

  const markReady = () => {
    if (ready) {
      return;
    }
    ready = true;
    if (readyTimer) {
      clearTimeout(readyTimer);
      readyTimer = undefined;
    }
    onReady?.();
  };

  // 回调迟迟不来也要放行，否则启动期的日志会被永久堵住
  readyTimer = setTimeout(markReady, NET_TYPE_READY_TIMEOUT);

  try {
    uni.getNetworkType({
      success: (res) => {
        bean.netType = resolveNetworkType(res.networkType);
      },
      complete: markReady,
    });
  } catch {
    markReady();
  }

  try {
    if (typeof uni.onNetworkStatusChange === "function") {
      networkListener = (res) => {
        bean.netType = resolveNetworkType(res.networkType);
      };
      uni.onNetworkStatusChange(networkListener);
    }
  } catch {
    // 忽略：监听不上就用首次取到的值
  }

  return {
    get: () => ({ ...bean }),
    isReady: () => ready,
    platformName: device.platformName,
    destroy() {
      if (readyTimer) {
        clearTimeout(readyTimer);
        readyTimer = undefined;
      }
      try {
        if (networkListener && typeof uni.offNetworkStatusChange === "function") {
          uni.offNetworkStatusChange(networkListener);
        }
      } catch {
        // 忽略：部分端不支持取消监听
      }
    },
  };
}
