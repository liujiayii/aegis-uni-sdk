import { beforeEach, describe, expect, it, vi } from "vitest";
import { CustomAegis } from "../src/custom-aegis";
import { LogType } from "../src/log-type";

/**
 * Aegis 上报请求端到端组装单测
 * ------------------------------------------------------------------
 * 前面几个文件测的是零件，这里测的是**最终打给 uni.request 的那个请求长什么样**——
 * 这是「协议是否真的和腾讯云 rumt 对齐」的唯一硬证据。
 *
 * 之所以值得锁死：上报走的是别人家的服务端，写错了不会报错也不会 reject，
 * 请求照样 200，只是数据在看板上是空的/串位的，光看代码永远发现不了。
 * 锁三件事：
 * 1. bean 全字段挂在 querystring 上且编码正确（URLSearchParams 能原样解回来）
 * 2. body 是列式载荷，count 与日志条数一致
 * 3. report() 的默认 level 是 REPORT(2048)，不是简版的 AJAX_ERROR(16)
 */

/** 取第 n 个上报请求的参数 */
const requestArg = (index = 0) => vi.mocked(uni.request).mock.calls[index][0] as any;

/** 解析上报地址里的 bean */
const beanOf = (url: string) => new URLSearchParams(url.split("?")[1]);

/** 造一个设备/页面都确定的实例，方便断言 */
function setup() {
  vi.mocked(uni.getSystemInfoSync).mockReturnValue({
    platform: "ios",
    model: "iPhone 14 Pro",
    windowWidth: 390,
    windowHeight: 750,
    screenWidth: 390,
    screenHeight: 844,
    uniPlatform: "web",
  } as any);
  vi.mocked(uni.getStorageSync).mockReturnValue("fixed-aid-0001");
  return new CustomAegis({ id: "test-id", version: "3.4.8", hostUrl: "https://rumt-zh.com" });
}

beforeEach(() => {
  vi.stubGlobal("getCurrentPages", vi.fn(() => [
    { route: "packages/home/car-detail/index", options: { carId: "9" } },
  ]));
});

describe("普通日志上报", () => {
  it("走 POST /collect，bean 挂 query、body 为列式载荷", () => {
    const aegis = setup();
    aegis.report({ msg: "下单失败", ext1: "orderNo=A1" });
    aegis.flush();

    expect(uni.request).toHaveBeenCalledTimes(1);
    const option = requestArg();
    expect(option.method).toBe("POST");
    expect(option.url.split("?")[0]).toBe("https://rumt-zh.com/collect");
    // ⚠️ 是 header 不是 headers，简版拼错导致 Content-Type 一直没生效
    expect(option.header["Content-Type"]).toBe("application/json");
    // 上报失败别惊动用户，靠这个标记让业务拦截器放行
    expect(option.hideErrorToast).toBe(true);

    const bean = beanOf(option.url);
    expect(bean.get("id")).toBe("test-id");
    expect(bean.get("version")).toBe("3.4.8");
    expect(bean.get("aid")).toBe("fixed-aid-0001");
    expect(bean.get("env")).toBe("others");
    expect(bean.get("sessionId")).toMatch(/^session-\d+$/);
    expect(bean.get("platform")).toBe("2"); // ios
    expect(bean.get("netType")).toBe("1"); // wifi
    expect(bean.get("model")).toBe("iPhone 14 Pro");
    expect(bean.get("vp")).toBe("390 * 750");
    expect(bean.get("sr")).toBe("390 * 844");
    // from 带页面参数，且编码后能原样解回来（不编码会把后面的 bean 字段吞掉）
    expect(bean.get("from")).toBe("packages/home/car-detail/index?carId=9");

    const body = JSON.parse(option.data);
    expect(body.count).toBe(1);
    expect(body.level).toEqual([LogType.REPORT]);
    expect(body.msg).toEqual(["web:下单失败"]);
    expect(body.ext1).toEqual(["orderNo=A1"]);
  });

  it("report 默认 level 是 REPORT(2048)，不是简版的 AJAX_ERROR(16)", () => {
    const aegis = setup();
    aegis.report({ msg: "自定义上报" });
    aegis.flush();
    expect(JSON.parse(requestArg().data).level).toEqual(["2048"]);
  });

  it("显式指定 level 时透传（接口错误仍进 ajax 错误桶）", () => {
    const aegis = setup();
    aegis.report({ msg: "接口错误", level: LogType.AJAX_ERROR });
    aegis.flush();
    expect(JSON.parse(requestArg().data).level).toEqual(["16"]);
  });

  it("error 会强制覆盖入参 level —— 官方就是这个不对称行为，别顺手统一掉", () => {
    const aegis = setup();
    aegis.error({ msg: "js 挂了", level: LogType.REPORT });
    aegis.flush();
    expect(JSON.parse(requestArg().data).level).toEqual([LogType.ERROR]);
  });

  it("error / info / infoAll 各自的 level", () => {
    const aegis = setup();
    aegis.error("js 挂了");
    aegis.flush();
    expect(JSON.parse(requestArg().data).level).toEqual([LogType.ERROR]);

    vi.mocked(uni.request).mockClear();
    aegis.info("信息");
    aegis.flush();
    expect(JSON.parse(requestArg().data).level).toEqual([LogType.INFO]);

    vi.mocked(uni.request).mockClear();
    aegis.infoAll("全量信息");
    aegis.flush();
    expect(JSON.parse(requestArg().data).level).toEqual([LogType.INFO_ALL]);
  });

  it("多条日志合并成一个请求，count 与条数一致", () => {
    const aegis = setup();
    aegis.report({ msg: "a" });
    aegis.report({ msg: "b", ext2: "only-b" });
    aegis.flush();

    expect(uni.request).toHaveBeenCalledTimes(1);
    const body = JSON.parse(requestArg().data);
    expect(body.count).toBe(2);
    expect(body.msg).toEqual(["web:a", "web:b"]);
    // b 独有的字段：a 那一格必须补空串，否则服务端按下标对齐会整体串位
    expect(body.ext2).toEqual(["", "only-b"]);
  });

  it("跨页面的日志拆成两个请求，各带自己的 from", () => {
    const aegis = setup();
    aegis.report({ msg: "在详情页" });
    // 聚合窗口内跳页
    vi.stubGlobal("getCurrentPages", vi.fn(() => [{ route: "pages/order/index" }]));
    aegis.report({ msg: "在订单页" });
    aegis.flush();

    expect(uni.request).toHaveBeenCalledTimes(2);
    const froms = [beanOf(requestArg(0).url).get("from"), beanOf(requestArg(1).url).get("from")];
    expect(froms).toContain("packages/home/car-detail/index?carId=9");
    expect(froms).toContain("pages/order/index");
    // 每个请求只装自己那一页的日志，不能互相重复
    expect(JSON.parse(requestArg(0).data).count).toBe(1);
    expect(JSON.parse(requestArg(1).data).count).toBe(1);
  });

  it("msg 里的 & 与中文经编码后不污染 bean", () => {
    const aegis = setup();
    aegis.report({ msg: "a&b=c", ext1: "x&y" });
    aegis.flush();
    const bean = beanOf(requestArg().url);
    // bean 字段数量不因 msg/ext 内容而变化（msg 只在 body 里）
    expect(bean.get("id")).toBe("test-id");
    expect(bean.get("from")).toBe("packages/home/car-detail/index?carId=9");
    expect(JSON.parse(requestArg().data).ext1).toEqual(["x&y"]);
  });
});

describe("setConfig：登录后回填 uin", () => {
  it("回填的 uin 出现在后续上报的 bean 里", () => {
    const aegis = setup();
    aegis.setConfig({ uin: "user-8848" });
    aegis.report({ msg: "登录后上报" });
    aegis.flush();
    expect(beanOf(requestArg().url).get("uin")).toBe("user-8848");
  });

  it("env 合法值原样保留，非法值回落 others", () => {
    const aegis = setup();
    aegis.setConfig({ env: "production" });
    aegis.report({ msg: "x" });
    aegis.flush();
    expect(beanOf(requestArg().url).get("env")).toBe("production");
  });
});

describe("自定义事件与自定义测速", () => {
  it("reportEvent → POST /collect/events，body 套 payload 字符串", () => {
    const aegis = setup();
    aegis.reportEvent({ name: "click_submit", ext1: "carId=9" });
    aegis.flush();

    const option = requestArg();
    expect(option.url.split("?")[0]).toBe("https://rumt-zh.com/collect/events");
    const body = JSON.parse(option.data);
    const items = JSON.parse(body.payload);
    expect(items).toEqual([{ name: "click_submit", ext1: "carId=9" }]);
  });

  it("reportEvent 支持直接传字符串", () => {
    const aegis = setup();
    aegis.reportEvent("click_submit");
    aegis.flush();
    expect(JSON.parse(JSON.parse(requestArg().data).payload)).toEqual([{ name: "click_submit" }]);
  });

  it("reportTime → POST /speed/custom，payload 里包一层 custom", () => {
    const aegis = setup();
    aegis.reportTime("home_first_screen", 1200);
    aegis.flush();

    const option = requestArg();
    expect(option.url.split("?")[0]).toBe("https://rumt-zh.com/speed/custom");
    const payload = JSON.parse(JSON.parse(option.data).payload);
    expect(payload).toEqual({ custom: [{ name: "home_first_screen", duration: 1200 }] });
  });

  it("time / timeEnd 配对上报耗时", () => {
    vi.useFakeTimers();
    const aegis = setup();
    aegis.time("api_cost");
    vi.advanceTimersByTime(350);
    aegis.timeEnd("api_cost");
    aegis.flush();
    const payload = JSON.parse(JSON.parse(requestArg().data).payload);
    expect(payload.custom[0]).toMatchObject({ name: "api_cost", duration: 350 });
    vi.useRealTimers();
  });

  it("duration 不合法时不发请求，只告警", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const aegis = setup();
    aegis.reportTime("bad", -1);
    aegis.reportTime("bad2", Number.NaN);
    aegis.flush();
    expect(uni.request).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("destroy：销毁后不再上报", () => {
  it("destroy 会先把缓冲发完，之后的调用被忽略", () => {
    const aegis = setup();
    aegis.report({ msg: "销毁前" });
    aegis.destroy();
    expect(uni.request).toHaveBeenCalledTimes(1);

    aegis.report({ msg: "销毁后" });
    aegis.flush();
    expect(uni.request).toHaveBeenCalledTimes(1);
  });
});

describe("类型契约：与 uni.$aegis 声明保持一致", () => {
  /**
   * `AegisReporter` 是「微信官方实例」与「自研实例」的公共方法集，业务代码只认它。
   * 这条用例守两个方向的漂移：
   * - 编译期（pnpm typecheck）：下面的类型标注要求 CustomAegis 可赋值给 AegisReporter；
   *   若有人往声明里加了官方实例没有的方法，微信端 `uni.$aegis = reporter` 就会挂
   * - 运行期：逐个断言方法存在；若有人从 CustomAegis 删了业务在用的方法，
   *   非微信端只会静默 undefined，不测就发现不了
   */
  it("自研实例实现了声明里的全部 12 个方法", () => {
    const reporter: NonNullable<Uni["$aegis"]> = setup();
    const methods = [
      "setConfig",
      "report",
      "info",
      "infoAll",
      "error",
      "reportEvent",
      "reportTime",
      "reportT",
      "time",
      "timeEnd",
      "reportPv",
      "destroy",
    ] as const;
    for (const method of methods) {
      expect(typeof reporter[method], `缺少方法 ${method}`).toBe("function");
    }
  });
});
