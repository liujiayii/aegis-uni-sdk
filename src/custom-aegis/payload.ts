import type { AegisLog } from "./types";
import { LogType } from "../log-type";
import { OPTIONAL_LOG_FIELDS } from "./config";

/**
 * 安全序列化：兼容 Error、循环引用与超深对象，任何情况下都返回字符串。
 * 监控代码自己不能抛异常，所以这里不用裸 JSON.stringify。
 */
export function stringifySafe(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  // Error 直接 stringify 会得到 "{}"，信息全丢
  if (value instanceof Error) {
    return `${value.name}: ${value.message}`;
  }
  try {
    const seen = new WeakSet<object>();
    const result = JSON.stringify(value, (_key, val) => {
      if (typeof val === "object" && val !== null) {
        if (seen.has(val)) {
          return "[Circular]";
        }
        seen.add(val);
      }
      return val;
    });
    return result ?? String(value);
  } catch (error) {
    return `error happen when aegis stringify: ${(error as Error)?.message}`;
  }
}

/**
 * 把任意形态的 msg 归一成字符串。
 * info("a", "b") 这类多参调用会被拼成 "a b"，与官方一致。
 */
export function formatLogMsg(msg: unknown): string {
  if (typeof msg === "string") {
    return msg;
  }
  if (Array.isArray(msg)) {
    return msg.map(stringifySafe).join(" ");
  }
  return stringifySafe(msg);
}

/** 剔除值为假的可选字段，减少无效载荷（官方 format 阶段同逻辑） */
export function dropEmptyFields<T extends Record<string, any>>(log: T): T {
  const result = { ...log };
  OPTIONAL_LOG_FIELDS.forEach((field) => {
    if (!result[field]) {
      delete result[field];
    }
  });
  return result;
}

/**
 * 补齐日志必填字段并剔除内部字段。
 * `ctx` 是官方约定的内部上下文字段，不参与上报。
 */
export function filterLogFields(logs: AegisLog[]): Record<string, any>[] {
  return logs.map((log) => {
    const result: Record<string, any> = { level: LogType.INFO, msg: "" };
    Object.getOwnPropertyNames(log).forEach((key) => {
      if (key !== "ctx") {
        result[key] = (log as Record<string, any>)[key];
      }
    });
    return result;
  });
}

/**
 * 列式载荷：把 N 条日志压成「每个字段一个数组」的形状，这是 /collect 的协议格式。
 * 字段取所有日志的并集，某条缺该字段就补空串，最后带上 count。
 *
 * 例：[{level:"4",msg:"a"},{level:"2",msg:"b",ext1:"x"}]
 *  → {level:["4","2"], msg:["a","b"], ext1:["","x"], count:2}
 */
export function toColumnarPayload(logs: Record<string, any>[]): Record<string, any> {
  if (!logs || logs.length === 0) {
    return {};
  }
  const keys = Array.from(new Set(logs.flatMap((log) => Object.keys(log))));
  const payload: Record<string, any> = {};
  keys.forEach((key) => {
    payload[key] = logs.map((log) => log[key] || "");
  });
  payload.count = logs.length;
  return payload;
}

/** 事件/测速类上报统一套一层 payload 字符串，这是服务端要求的形状 */
export function wrapPayload(data: unknown): { payload: string } {
  return { payload: stringifySafe(data) };
}

/**
 * bean 转 querystring。
 * bean 内部一律存原始值，编码只在这里做一次——简版少了这步，
 * 遇到 model="iPhone 14 Pro" 或含 & 的值会直接污染后面的参数。
 */
export function toQueryString(bean: Record<string, any>): string {
  return Object.keys(bean)
    .filter((key) => bean[key] !== undefined && bean[key] !== null)
    .map((key) => `${key}=${encodeURIComponent(String(bean[key]))}`)
    .join("&");
}

/** 往 url 上追加 querystring，自动处理 ? / & */
export function appendQuery(url: string, query: string): string {
  if (!query) {
    return url;
  }
  return `${url}${url.includes("?") ? "&" : "?"}${query}`;
}
