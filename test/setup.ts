import { vi } from "vitest";

/**
 * 测试环境的 uni 全局 mock。
 * 只 mock 本 SDK 真正会用到的 API——缺哪个补哪个，别整包塞进来。
 */
const uniMock = {
  getSystemInfoSync: vi.fn(() => ({
    environment: "",
    platform: "devtools",
  })),
  getStorageSync: vi.fn(),
  setStorageSync: vi.fn(),
  removeStorageSync: vi.fn(),
  // 默认同步回调，让 bean 采集器立刻进入就绪态，日志不必排队
  getNetworkType: vi.fn((options?: { success?: (res: { networkType: string }) => void; complete?: () => void }) => {
    options?.success?.({ networkType: "wifi" });
    options?.complete?.();
  }),
  onNetworkStatusChange: vi.fn(),
  offNetworkStatusChange: vi.fn(),
  onAppHide: vi.fn(),
  getLaunchOptionsSync: vi.fn(() => ({ scene: "" })),
  request: vi.fn(),
  showToast: vi.fn(),
};

vi.stubGlobal("uni", uniMock);
// 页面栈：from 字段靠它推导，默认给空栈以覆盖「启动早期还没有页面」的场景
vi.stubGlobal("getCurrentPages", vi.fn(() => [] as any[]));
