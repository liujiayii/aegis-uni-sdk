import { describe, expect, it } from "vitest";
import {
  appendQuery,
  dropEmptyFields,
  filterLogFields,
  formatLogMsg,
  stringifySafe,
  toColumnarPayload,
  toQueryString,
  wrapPayload,
} from "../src/custom-aegis/payload";
import { LogType } from "../src/log-type";

/**
 * Aegis 上报载荷组装单测
 * ------------------------------------------------------------------
 * 锁住与腾讯云 rumt 服务端的协议形状。这一层错了不会报任何错——
 * 请求照样 200，数据在看板上却是空的或串位的，属于最难发现的一类故障：
 * - 列式载荷字段没对齐 → level 和 msg 错位，错误日志挂到别的等级上
 * - querystring 不编码 → model="iPhone 14 Pro" 的空格截断参数，
 *   含 & 的值直接把后面的 bean 字段吞掉
 */

describe("toColumnarPayload：列式载荷", () => {
  it("单条日志 → 每个字段一个单元素数组，并带 count", () => {
    expect(toColumnarPayload([{ level: "4", msg: "boom" }])).toEqual({
      level: ["4"],
      msg: ["boom"],
      count: 1,
    });
  });

  it("多条日志字段不一致 → 取并集，缺失的补空串而不是 undefined", () => {
    const payload = toColumnarPayload([
      { level: "4", msg: "a" },
      { level: "2", msg: "b", ext1: "x" },
    ]);
    expect(payload).toEqual({
      level: ["4", "2"],
      msg: ["a", "b"],
      ext1: ["", "x"],
      count: 2,
    });
    // 关键：每个字段的数组长度必须等于 count，否则服务端按下标对齐时会整体串位
    expect(payload.level).toHaveLength(payload.count);
    expect(payload.msg).toHaveLength(payload.count);
    expect(payload.ext1).toHaveLength(payload.count);
  });

  it("字段顺序不同也能对齐到同一列", () => {
    const payload = toColumnarPayload([
      { msg: "a", level: "4" },
      { level: "2", msg: "b" },
    ]);
    expect(payload.level).toEqual(["4", "2"]);
    expect(payload.msg).toEqual(["a", "b"]);
  });

  it("空数组 → 空对象，不带 count", () => {
    expect(toColumnarPayload([])).toEqual({});
  });
});

describe("toQueryString：bean 编码", () => {
  it("含空格的值被编码，不会截断后续参数", () => {
    const query = toQueryString({ model: "iPhone 14 Pro", netType: 1 });
    expect(query).toBe("model=iPhone%2014%20Pro&netType=1");
    expect(query.split("&")).toHaveLength(2);
  });

  it("含 & 与 = 的值被编码，不会吞掉后面的字段", () => {
    const query = toQueryString({ from: "pages/home/index?a=1&b=2", aid: "abc" });
    expect(query).toBe("from=pages%2Fhome%2Findex%3Fa%3D1%26b%3D2&aid=abc");
    // 只允许出现分隔用的那一个 &
    expect(query.split("&")).toHaveLength(2);
    expect(query).toContain("aid=abc");
  });

  it("中文被编码", () => {
    expect(toQueryString({ msg: "下单失败" })).toBe("msg=%E4%B8%8B%E5%8D%95%E5%A4%B1%E8%B4%A5");
  });

  it("undefined / null 字段直接跳过，空串保留", () => {
    expect(toQueryString({ a: "1", b: undefined, c: null, d: "" })).toBe("a=1&d=");
  });
});

describe("appendQuery：上报地址拼装", () => {
  it("url 不含 query → 用 ? 起始", () => {
    expect(appendQuery("https://rumt-zh.com/collect", "id=1")).toBe("https://rumt-zh.com/collect?id=1");
  });

  it("url 自带 query → 用 & 续接", () => {
    expect(appendQuery("https://rumt-zh.com/collect?x=1", "id=1")).toBe("https://rumt-zh.com/collect?x=1&id=1");
  });

  it("空 query → 原样返回，不留下多余的 ?", () => {
    expect(appendQuery("https://rumt-zh.com/collect", "")).toBe("https://rumt-zh.com/collect");
  });
});

describe("stringifySafe：安全序列化", () => {
  it("字符串原样返回，不加引号", () => {
    expect(stringifySafe("boom")).toBe("boom");
  });

  it("原生 Error 保留名称与信息（裸 JSON.stringify 会得到 {}）", () => {
    expect(stringifySafe(new TypeError("bad call"))).toBe("TypeError: bad call");
  });

  it("循环引用不抛异常", () => {
    const obj: Record<string, any> = { a: 1 };
    obj.self = obj;
    expect(() => stringifySafe(obj)).not.toThrow();
    expect(stringifySafe(obj)).toContain("[Circular]");
  });

  it("undefined → 字符串 undefined，而不是真的 undefined", () => {
    expect(stringifySafe(undefined)).toBe("undefined");
  });
});

describe("formatLogMsg：msg 归一", () => {
  it("多参上报被拼成空格分隔的一条", () => {
    expect(formatLogMsg(["下单失败", "code=500"])).toBe("下单失败 code=500");
  });

  it("对象被序列化", () => {
    expect(formatLogMsg({ code: 500 })).toBe("{\"code\":500}");
  });

  it("字符串原样", () => {
    expect(formatLogMsg("boom")).toBe("boom");
  });
});

describe("dropEmptyFields / filterLogFields：字段清理", () => {
  it("值为假的可选字段被剔除，msg 保留", () => {
    const result = dropEmptyFields({ level: "4", msg: "", ext1: "", ext2: "x", trace: undefined });
    expect(result).toEqual({ level: "4", msg: "", ext2: "x" });
  });

  it("补齐 level/msg 默认值并剔除内部字段 ctx", () => {
    const result = filterLogFields([{ ctx: { any: 1 }, ext1: "x" } as any]);
    expect(result).toEqual([{ level: LogType.INFO, msg: "", ext1: "x" }]);
    expect(result[0]).not.toHaveProperty("ctx");
  });
});

describe("wrapPayload：事件/测速载荷", () => {
  it("套一层 payload 字符串", () => {
    expect(wrapPayload({ custom: [{ name: "a", duration: 1 }] })).toEqual({
      payload: "{\"custom\":[{\"name\":\"a\",\"duration\":1}]}",
    });
  });
});
