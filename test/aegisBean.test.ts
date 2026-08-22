import { afterEach, describe, expect, it, vi } from "vitest";
import {
  collectDeviceInfo,
  formatSize,
  resolveAid,
  resolveFrom,
  resolveNetworkType,
  resolvePlatformType,
} from "../src/custom-aegis/bean";
import { NetworkTypeNum, PlatTypeNum } from "../src/log-type";

/**
 * Aegis bean 采集单测
 * ------------------------------------------------------------------
 * bean 是每条上报都会带的维度字段，错了整个看板的筛选维度就是脏的。
 * 这里锁住三件此前简版做错的事：
 * 1. 枚举未命中必须回落 100（简版拿 Object.values 的下标当值，unknown 发成了 0，服务端不认）
 * 2. from 取页面栈**栈顶**（简版取 [0] 栈底，from 永远是首页；启动早期空栈还会直接抛异常）
 * 3. sr 是屏幕分辨率、vp 是视口，两者取不同字段（简版都取了 window*，完全重复）
 */

/** 恢复成 setupUni 里的默认空栈，避免用例间互相污染 */
afterEach(() => {
  vi.stubGlobal("getCurrentPages", vi.fn(() => [] as any[]));
});

describe("resolvePlatformType：系统平台 → 服务端数值", () => {
  it.each([
    ["android", PlatTypeNum.android],
    ["ios", PlatTypeNum.ios],
    ["windows", PlatTypeNum.windows],
    ["mac", PlatTypeNum.macos],
    ["linux", PlatTypeNum.linux],
    ["devtools", PlatTypeNum.devtools],
  ])("%s → %i", (platform, expected) => {
    expect(resolvePlatformType(platform)).toBe(expected);
  });

  it("大小写不敏感", () => {
    expect(resolvePlatformType("Android")).toBe(PlatTypeNum.android);
    expect(resolvePlatformType("IOS")).toBe(PlatTypeNum.ios);
  });

  it("未知平台与空值都回落 other(100)，不是 0", () => {
    expect(resolvePlatformType("harmony")).toBe(100);
    expect(resolvePlatformType("")).toBe(100);
    expect(resolvePlatformType(undefined)).toBe(100);
  });
});

describe("resolveNetworkType：网络类型 → 服务端数值", () => {
  it.each([
    ["wifi", NetworkTypeNum.wifi],
    ["2g", NetworkTypeNum.net2g],
    ["3g", NetworkTypeNum.net3g],
    ["4g", NetworkTypeNum.net4g],
    ["5g", NetworkTypeNum.net5g],
    ["6g", NetworkTypeNum.net6g],
  ])("%s → %i", (networkType, expected) => {
    expect(resolveNetworkType(networkType)).toBe(expected);
  });

  it("none / unknown / 空值都回落 unknown(100)，不是 0", () => {
    expect(resolveNetworkType("none")).toBe(100);
    expect(resolveNetworkType("unknown")).toBe(100);
    expect(resolveNetworkType("")).toBe(100);
    expect(resolveNetworkType(undefined)).toBe(100);
  });
});

describe("formatSize：尺寸格式化", () => {
  it("按服务端约定用 ` * ` 分隔并四舍五入", () => {
    expect(formatSize(375.4, 812.6)).toBe("375 * 813");
  });

  it("取不到值时补 0 而不是 NaN", () => {
    expect(formatSize()).toBe("0 * 0");
    expect(formatSize(undefined, 812)).toBe("0 * 812");
  });
});

describe("collectDeviceInfo：vp 与 sr 取不同字段", () => {
  it("vp 取 window*，sr 取 screen*", () => {
    vi.mocked(uni.getSystemInfoSync).mockReturnValue({
      platform: "ios",
      model: "iPhone 14 Pro",
      windowWidth: 390,
      windowHeight: 750,
      screenWidth: 390,
      screenHeight: 844,
      uniPlatform: "web",
    } as any);
    const info = collectDeviceInfo();
    expect(info.vp).toBe("390 * 750");
    // 关键：sr 必须是屏幕高 844，不能跟着 vp 一起变成 750
    expect(info.sr).toBe("390 * 844");
    expect(info.platform).toBe(PlatTypeNum.ios);
    expect(info.model).toBe("iPhone 14 Pro");
    expect(info.platformName).toBe("web");
  });

  it("getSystemInfoSync 抛异常时给出兜底值，不往外抛", () => {
    vi.mocked(uni.getSystemInfoSync).mockImplementation(() => {
      throw new Error("no system info");
    });
    expect(() => collectDeviceInfo()).not.toThrow();
    expect(collectDeviceInfo()).toMatchObject({ platform: 100, model: "", vp: "0 * 0", sr: "0 * 0" });
  });
});

describe("resolveFrom：日志归属页面", () => {
  it("空页面栈 → 空串，且不抛异常（简版在这里会 TypeError）", () => {
    expect(() => resolveFrom()).not.toThrow();
    expect(resolveFrom()).toBe("");
  });

  it("多页栈取栈顶（当前页），不是栈底首页", () => {
    vi.stubGlobal("getCurrentPages", vi.fn(() => [
      { route: "pages/home/index/index" },
      { route: "packages/home/car-detail/index" },
    ]));
    expect(resolveFrom()).toBe("packages/home/car-detail/index");
  });

  it("带页面参数时拼进 query", () => {
    vi.stubGlobal("getCurrentPages", vi.fn(() => [
      { route: "packages/home/car-detail/index", options: { carId: "9", storeCode: "SZ01" } },
    ]));
    expect(resolveFrom()).toBe("packages/home/car-detail/index?carId=9&storeCode=SZ01");
  });

  it("options 为空对象时不拼多余的 ?", () => {
    vi.stubGlobal("getCurrentPages", vi.fn(() => [{ route: "pages/mine/index", options: {} }]));
    expect(resolveFrom()).toBe("pages/mine/index");
  });

  it("栈顶没有 route → 空串", () => {
    vi.stubGlobal("getCurrentPages", vi.fn(() => [{}]));
    expect(resolveFrom()).toBe("");
  });

  it("getCurrentPages 抛异常时兜底空串", () => {
    vi.stubGlobal("getCurrentPages", vi.fn(() => {
      throw new Error("not ready");
    }));
    expect(resolveFrom()).toBe("");
  });

  it("显式传 pageUrl 时优先用它，并截断到 2048", () => {
    expect(resolveFrom("pages/custom/page")).toBe("pages/custom/page");
    expect(resolveFrom("x".repeat(3000))).toHaveLength(2048);
  });
});

describe("resolveAid：设备标识", () => {
  it("已有缓存 → 直接复用，不重新写盘", () => {
    vi.mocked(uni.getStorageSync).mockReturnValue("cached-aid-1234");
    expect(resolveAid()).toBe("cached-aid-1234");
    expect(uni.setStorageSync).not.toHaveBeenCalled();
  });

  it("无缓存 → 生成 uuid 并落盘（简版在这里永远拿不到值，一直上报空 aid）", () => {
    vi.mocked(uni.getStorageSync).mockReturnValue(undefined);
    const aid = resolveAid();
    expect(aid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uni.setStorageSync).toHaveBeenCalledWith("AEGIS_ID", aid);
  });

  it("存储不可用时仍返回非空标识，不把异常抛给业务", () => {
    vi.mocked(uni.getStorageSync).mockImplementation(() => {
      throw new Error("storage disabled");
    });
    expect(() => resolveAid()).not.toThrow();
    expect(resolveAid()).not.toBe("");
  });
});
