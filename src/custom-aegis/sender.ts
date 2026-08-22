import type { AegisLog, AegisSendOption } from "./types";
import { MAX_FAIL_REQUEST_NUM, REPORT_TIMEOUT } from "./config";

/** 未就绪时最多缓存多少个待发请求，防止启动即刷屏把内存吃光 */
const MAX_PENDING_SIZE = 200;

/**
 * 延迟构造上报请求。
 * 必须是工厂而不是现成的 option：入队时 bean 还没就绪（netType 未知），
 * 真正发送时才现算，才能带上完整 bean。
 */
export type SendOptionFactory = () => AegisSendOption | undefined;

export type Sender = {
  send: (factory: SendOptionFactory) => void;
  /** bean 就绪后冲掉排队的请求 */
  flushPending: () => void;
  destroy: () => void;
};

/**
 * 创建上报发送器。
 * 两道闸门：bean 未就绪先排队；连续失败超过阈值直接熔断，不再骚扰服务端。
 */
export function createSender(options: {
  isReady: () => boolean;
  onReport?: (logs: AegisLog[], isErr: boolean) => void;
}): Sender {
  const { isReady, onReport } = options;
  let pending: SendOptionFactory[] = [];
  let failCount = 0;
  let destroyed = false;

  const request = (option: AegisSendOption) => {
    const logs = option.logs || [];
    uni.request({
      url: option.url,
      method: option.method,
      data: option.data,
      // ⚠️ 是 header 不是 headers，简版拼错了，Content-Type 一直没生效
      header: { "Content-Type": "application/json" },
      timeout: REPORT_TIMEOUT,
      // 上报失败是监控自己的事，别让业务拦截器弹「网络开小差了」给用户看；
      // 同时也切断了「上报失败 → 再上报」的递归可能
      hideErrorToast: true,
      success: () => {
        failCount = 0;
        onReport?.(logs, false);
      },
      fail: () => {
        failCount += 1;
        onReport?.(logs, true);
      },
    });
  };

  const resolveAndSend = (factory: SendOptionFactory) => {
    try {
      const option = factory();
      if (option?.url) {
        request(option);
      }
    } catch {
      // 忽略：上报组装失败不能反过来影响业务
    }
  };

  return {
    send(factory) {
      if (destroyed || failCount >= MAX_FAIL_REQUEST_NUM) {
        return;
      }
      if (!isReady()) {
        if (pending.length < MAX_PENDING_SIZE) {
          pending.push(factory);
        }
        return;
      }
      resolveAndSend(factory);
    },
    flushPending() {
      if (destroyed || !pending.length) {
        return;
      }
      const factories = pending;
      pending = [];
      factories.forEach(resolveAndSend);
    },
    destroy() {
      destroyed = true;
      pending = [];
    },
  };
}
