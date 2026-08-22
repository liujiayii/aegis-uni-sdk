import type { AegisLog } from "./types";
import { CLEAR_REPEAT_CACHE_TIMEOUT } from "./config";

/** 会话级采样器 */
export type Sampler = {
  allow: () => boolean;
};

/**
 * 采样只在会话内判定一次：命中就整个会话都上报，没命中就整个会话都静默。
 * 这是官方 isGetSample 的语义——按用户采样，而不是按条采样，
 * 否则同一次崩溃的上下文日志会被撕成半截。
 */
export function createSampler(getRandom: () => number | undefined): Sampler {
  let decided = false;
  let allowed = true;
  return {
    allow() {
      if (!decided) {
        decided = true;
        const random = getRandom();
        const rate = typeof random === "number" && random >= 0 && random <= 1 ? random : 1;
        allowed = Math.random() < rate;
      }
      return allowed;
    },
  };
}

/** 重复日志限流器 */
export type RepeatLimiter = {
  allow: (log: AegisLog) => boolean;
  destroy: () => void;
};

/**
 * 同一条日志（level + msg 相同）在 1 分钟窗口内超过 repeat 次就丢弃，
 * 防止 setInterval 里的错误把配额刷爆。
 * 用惰性判断窗口而不是定时器，免得留一个永不销毁的 interval。
 */
export function createRepeatLimiter(getRepeat: () => number): RepeatLimiter {
  const counter = new Map<string, number>();
  let windowStart = Date.now();

  return {
    allow(log) {
      const now = Date.now();
      if (now - windowStart >= CLEAR_REPEAT_CACHE_TIMEOUT) {
        counter.clear();
        windowStart = now;
      }
      const key = `${log.level}_${log.msg}`;
      const count = (counter.get(key) || 0) + 1;
      counter.set(key, count);
      return count <= getRepeat();
    },
    destroy() {
      counter.clear();
    },
  };
}

/** msg 超长截断，超大日志服务端会直接拒收 */
export function truncateMsg(log: AegisLog, maxLength: number): AegisLog {
  if (!log.msg || typeof log.msg !== "string" || log.msg.length <= maxLength) {
    return log;
  }
  return { ...log, msg: log.msg.slice(0, maxLength) };
}

/**
 * 按 from 分组，并把 from 从日志体里摘掉（它是 URL 参数不是 body 字段）。
 * 聚合窗口里可能混着多个页面的日志，分组后各归各页，页面维度才准。
 */
export function groupLogsByFrom(logs: AegisLog[]): Map<string, AegisLog[]> {
  const groups = new Map<string, AegisLog[]>();
  logs.forEach((log) => {
    const { from = "", ...rest } = log;
    const group = groups.get(from);
    if (group) {
      group.push(rest as AegisLog);
    } else {
      groups.set(from, [rest as AegisLog]);
    }
  });
  return groups;
}

/** 聚合器 */
export type Throttler = {
  push: (log: AegisLog) => void;
  /** 立即发出缓冲区里的日志 */
  flush: () => void;
  destroy: () => void;
};

/**
 * 聚合发送：攒够 maxCount 条立即发，否则防抖 delay 毫秒后发。
 * 简版一条日志一个请求，错误风暴时会变成请求风暴。
 */
export function createThrottler(options: {
  getDelay: () => number;
  maxCount: number;
  onFlush: (logs: AegisLog[]) => void;
}): Throttler {
  const { getDelay, maxCount, onFlush } = options;
  let buffer: AegisLog[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const flush = () => {
    clearTimer();
    if (!buffer.length) {
      return;
    }
    const logs = buffer;
    buffer = [];
    onFlush(logs);
  };

  return {
    push(log) {
      buffer.push(log);
      if (buffer.length >= maxCount) {
        flush();
        return;
      }
      clearTimer();
      timer = setTimeout(flush, getDelay());
    },
    flush,
    destroy() {
      clearTimer();
      buffer = [];
    },
  };
}
