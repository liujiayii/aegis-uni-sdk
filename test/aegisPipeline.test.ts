import type { AegisLog } from "../src/custom-aegis/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRepeatLimiter,
  createSampler,
  createThrottler,
  groupLogsByFrom,
  truncateMsg,
} from "../src/custom-aegis/pipeline";
import { LogType } from "../src/log-type";

/**
 * Aegis 上报流控单测
 * ------------------------------------------------------------------
 * 简版是「一条日志一个 HTTP 请求」，一旦某个页面在循环里报错，就会变成请求风暴，
 * 既把 rumt 配额刷爆，也和业务请求抢连接。这里锁住四道闸门：
 * 聚合（攒批发送）、去重（同错误限流）、截断（超长 msg）、采样（按会话而非按条）。
 */

const makeLog = (msg: string, from?: string): AegisLog => ({ level: LogType.ERROR, msg, from });

afterEach(() => {
  vi.useRealTimers();
});

describe("createSampler：会话级采样", () => {
  it("random=1 → 全量上报", () => {
    const sampler = createSampler(() => 1);
    expect(sampler.allow()).toBe(true);
    expect(sampler.allow()).toBe(true);
  });

  it("random=0 → 整会话静默", () => {
    const sampler = createSampler(() => 0);
    expect(sampler.allow()).toBe(false);
    expect(sampler.allow()).toBe(false);
  });

  it("只在会话内判定一次：命中后不再重新摇号", () => {
    // 第一次摇到 0.5 命中（< 0.6），之后即使摇到 0.9 也必须保持命中，
    // 否则同一次崩溃的上下文日志会被撕成半截
    const randomSpy = vi.spyOn(Math, "random").mockReturnValueOnce(0.5).mockReturnValue(0.9);
    const sampler = createSampler(() => 0.6);
    expect(sampler.allow()).toBe(true);
    expect(sampler.allow()).toBe(true);
    expect(sampler.allow()).toBe(true);
    expect(randomSpy).toHaveBeenCalledTimes(1);
    randomSpy.mockRestore();
  });

  it("非法采样率按全量处理", () => {
    expect(createSampler(() => undefined).allow()).toBe(true);
    expect(createSampler(() => 5).allow()).toBe(true);
    expect(createSampler(() => -1).allow()).toBe(true);
    expect(createSampler(() => Number.NaN).allow()).toBe(true);
  });
});

describe("createRepeatLimiter：重复日志限流", () => {
  it("同一条日志超过上限即丢弃", () => {
    vi.useFakeTimers();
    const limiter = createRepeatLimiter(() => 3);
    const log = makeLog("boom");
    expect(limiter.allow(log)).toBe(true);
    expect(limiter.allow(log)).toBe(true);
    expect(limiter.allow(log)).toBe(true);
    expect(limiter.allow(log)).toBe(false);
    expect(limiter.allow(log)).toBe(false);
  });

  it("不同 msg / 不同 level 各自独立计数", () => {
    vi.useFakeTimers();
    const limiter = createRepeatLimiter(() => 1);
    expect(limiter.allow(makeLog("boom"))).toBe(true);
    expect(limiter.allow(makeLog("boom"))).toBe(false);
    // msg 不同
    expect(limiter.allow(makeLog("other"))).toBe(true);
    // level 不同
    expect(limiter.allow({ level: LogType.REPORT, msg: "boom" })).toBe(true);
  });

  it("跨过 1 分钟窗口后计数清零", () => {
    vi.useFakeTimers();
    const limiter = createRepeatLimiter(() => 1);
    const log = makeLog("boom");
    expect(limiter.allow(log)).toBe(true);
    expect(limiter.allow(log)).toBe(false);
    vi.advanceTimersByTime(60000);
    expect(limiter.allow(log)).toBe(true);
  });
});

describe("truncateMsg：超长 msg 截断", () => {
  it("超长按 maxLength 截断", () => {
    const result = truncateMsg(makeLog("x".repeat(50)), 10);
    expect(result.msg).toHaveLength(10);
  });

  it("未超长时原对象返回，不做无谓复制", () => {
    const log = makeLog("ok");
    expect(truncateMsg(log, 10)).toBe(log);
  });
});

describe("groupLogsByFrom：按页面分组", () => {
  it("同页合并、异页分开，缺 from 归到空串组", () => {
    const groups = groupLogsByFrom([
      makeLog("a", "pageA"),
      makeLog("b", "pageB"),
      makeLog("c", "pageA"),
      makeLog("d"),
    ]);
    expect(groups.size).toBe(3);
    expect(groups.get("pageA")).toHaveLength(2);
    expect(groups.get("pageB")).toHaveLength(1);
    expect(groups.get("")).toHaveLength(1);
  });

  it("from 从日志体里摘掉：它是 URL 参数不该出现在 body", () => {
    const groups = groupLogsByFrom([makeLog("a", "pageA")]);
    expect(groups.get("pageA")![0]).not.toHaveProperty("from");
    expect(groups.get("pageA")![0].msg).toBe("a");
  });
});

describe("createThrottler：聚合发送", () => {
  /** 造一个记录每批日志的聚合器 */
  const setup = (maxCount = 5, delay = 1000) => {
    const batches: AegisLog[][] = [];
    const throttler = createThrottler({
      getDelay: () => delay,
      maxCount,
      onFlush: (logs) => batches.push(logs),
    });
    return { batches, throttler };
  };

  it("攒够 maxCount 条立即发出一批", () => {
    vi.useFakeTimers();
    const { batches, throttler } = setup();
    for (let i = 0; i < 5; i++) {
      throttler.push(makeLog(`log-${i}`));
    }
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(5);
  });

  it("不足 maxCount 时等防抖时长再发", () => {
    vi.useFakeTimers();
    const { batches, throttler } = setup();
    throttler.push(makeLog("a"));
    expect(batches).toHaveLength(0);
    vi.advanceTimersByTime(999);
    expect(batches).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(1);
  });

  it("持续 push 会重置防抖计时，最终合成一批", () => {
    vi.useFakeTimers();
    const { batches, throttler } = setup();
    throttler.push(makeLog("a"));
    vi.advanceTimersByTime(900);
    throttler.push(makeLog("b"));
    vi.advanceTimersByTime(900);
    expect(batches).toHaveLength(0);
    vi.advanceTimersByTime(100);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(2);
  });

  it("flush 立即发出缓冲区，空缓冲不产生空请求", () => {
    vi.useFakeTimers();
    const { batches, throttler } = setup();
    throttler.push(makeLog("a"));
    throttler.flush();
    expect(batches).toHaveLength(1);
    // 再 flush 一次不能凭空多出一个请求
    throttler.flush();
    expect(batches).toHaveLength(1);
  });

  it("flush 后缓冲区清空，定时器不会把同一批重复发出去", () => {
    vi.useFakeTimers();
    const { batches, throttler } = setup();
    throttler.push(makeLog("a"));
    throttler.flush();
    vi.advanceTimersByTime(5000);
    expect(batches).toHaveLength(1);
  });

  it("destroy 后丢弃缓冲，定时器不再触发", () => {
    vi.useFakeTimers();
    const { batches, throttler } = setup();
    throttler.push(makeLog("a"));
    throttler.destroy();
    vi.advanceTimersByTime(5000);
    expect(batches).toHaveLength(0);
  });
});
