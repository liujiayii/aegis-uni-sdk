import type { BeanCollector } from "./bean";
import type { RepeatLimiter, Sampler, Throttler } from "./pipeline";
import type { Sender } from "./sender";
import type {
  AegisBean,
  AegisConfig,
  AegisEventParams,
  AegisExtFields,
  AegisLog,
  AegisReportParams,
  AegisSendOption,
  AegisTimeParams,
} from "./types";
import { LogType } from "../log-type";
import { createBeanCollector, resolveFrom, SESSION_ID } from "./bean";
import {
  AEGIS_SDK_VERSION,
  DEFAULT_DELAY,
  EXT_KEYS,
  MAX_LOG_LENGTH,
  MAX_REPEAT_TIMES,
  normalizeEnv,
  resolveReportUrls,
  THROTTLE_LOG_COUNT,
} from "./config";
import {
  appendQuery,
  dropEmptyFields,
  filterLogFields,
  formatLogMsg,
  stringifySafe,
  toColumnarPayload,
  toQueryString,
  wrapPayload,
} from "./payload";
import { createRepeatLimiter, createSampler, createThrottler, groupLogsByFrom, truncateMsg } from "./pipeline";
import { createSender } from "./sender";

/** 自定义测速的单个 ext 字段长度上限（官方 slice(0, 1024)） */
const MAX_EXT_LENGTH = 1024;

/** 自定义测速允许的最大耗时 */
const MAX_CUSTOM_TIME = 2147483646;

/** 事件与测速类上报的聚合条数上限（官方为 10） */
const PAYLOAD_THROTTLE_COUNT = 10;

/**
 * 跨端 Aegis 上报实例。
 *
 * 微信小程序走官方 aegis-mp-sdk，其余各端（H5 / App / 支付宝 / 抖音 / 快手 / 京东）走这里。
 * 上报协议与官方 aegis-mp-sdk@1.39.4 逐字段对齐，方法签名也保持一致，
 * 业务代码不需要区分自己跑在哪个端。
 *
 * 未实现的官方能力（依赖微信私有 API 或收益过低）：
 * gzip 压缩、远程采样白名单、白屏/卡顿/崩溃/内存监控、trace 注入、离线日志、页面性能。
 * 自动 PV 与自动接口测速没接线，但 reportPv / reportTime 已就绪，想开随时接。
 */
export class CustomAegis {
  config: AegisConfig;

  private urls = resolveReportUrls();
  private bean: BeanCollector;
  private sender: Sender;
  private sampler: Sampler;
  private repeatLimiter: RepeatLimiter;
  /** 普通日志聚合器 */
  private logThrottler: Throttler;
  /** 自定义事件聚合器 */
  private eventThrottler: Throttler;
  /** 自定义测速聚合器 */
  private customThrottler: Throttler;
  /** time() 打的时间戳 */
  private timeMap = new Map<string, number>();
  private destroyed = false;

  constructor(config: AegisConfig) {
    this.config = { ...config };
    this.urls = resolveReportUrls(this.config.hostUrl);

    // 网络类型就绪后把排队的日志冲出去
    this.bean = createBeanCollector(() => this.sender?.flushPending());
    this.sender = createSender({
      isReady: () => this.bean.isReady(),
      onReport: (logs, isErr) => this.config.onReport?.(logs, isErr),
    });

    this.sampler = createSampler(() => this.config.random);
    this.repeatLimiter = createRepeatLimiter(() => this.config.repeat ?? MAX_REPEAT_TIMES);

    this.logThrottler = createThrottler({
      getDelay: () => this.config.delay ?? DEFAULT_DELAY,
      maxCount: THROTTLE_LOG_COUNT,
      onFlush: (logs) => this.sendLogs(logs),
    });
    this.eventThrottler = createThrottler({
      getDelay: () => this.config.delay ?? DEFAULT_DELAY,
      maxCount: PAYLOAD_THROTTLE_COUNT,
      onFlush: (logs) => this.sendWrapped(this.urls.event, logs, (items) => items),
    });
    this.customThrottler = createThrottler({
      getDelay: () => this.config.delay ?? DEFAULT_DELAY,
      maxCount: PAYLOAD_THROTTLE_COUNT,
      onFlush: (logs) => this.sendWrapped(this.urls.custom, logs, (items) => ({ custom: items })),
    });

    // 退到后台前把缓冲区清空，否则最后一批日志会随进程一起没
    try {
      if (typeof uni.onAppHide === "function") {
        uni.onAppHide(() => this.flush());
      }
    } catch {
      // 忽略：部分端没有该生命周期
    }
  }

  /** 动态修改配置，hostUrl 变了会重新拼上报地址 */
  setConfig(config: Partial<AegisConfig>) {
    this.config = { ...this.config, ...config };
    if (config.hostUrl) {
      this.urls = resolveReportUrls(this.config.hostUrl);
    }
    return this.config;
  }

  /**
   * aegis.report，默认 level 为 REPORT(2048)。
   * ⚠️ 与 info/error 不同：这里的 level 只是**默认值**，入参显式给了就用入参的
   *   （官方 report 的 Object.assign 末尾不覆盖 level，info/error 才覆盖）。
   *   App.vue 的 onError 和 request.ts 的接口错误都靠这条把日志投进正确的桶。
   */
  report(...msg: any[]) {
    this.pushLog(LogType.REPORT, msg, false);
  }

  /** aegis.info，普通日志，仅白名单用户上报 */
  info(...msg: any[]) {
    this.pushLog(LogType.INFO, msg);
  }

  /** aegis.infoAll，全量用户上报 */
  infoAll(...msg: any[]) {
    this.pushLog(LogType.INFO_ALL, msg);
  }

  /** aegis.error，js 错误 */
  error(...msg: any[]) {
    this.pushLog(LogType.ERROR, msg);
  }

  /** 自定义事件上报 */
  reportEvent(event: string | AegisEventParams) {
    if (this.destroyed || !event) {
      return;
    }
    const params: AegisEventParams = typeof event === "string" ? { name: event } : { ...event };
    if (!params.name) {
      console.warn("[aegis] reportEvent params error: name is required");
      return;
    }
    if (typeof params.name !== "string") {
      console.warn("[aegis] reportEvent params name must be string");
      params.name = String(params.name);
    }
    this.eventThrottler.push({
      ...this.mergeExtDefaults(params),
      name: params.name,
      from: params.from ?? this.currentFrom(),
    } as unknown as AegisLog);
  }

  /** 自定义测速，key 为字符串时必须同时给 duration */
  reportTime(key: string | AegisTimeParams, duration?: number) {
    if (typeof key === "string") {
      if (typeof duration !== "number") {
        console.warn("[aegis] reportTime duration must be a number");
        return;
      }
      this.submitCustomTime({ name: key, duration });
      return;
    }
    this.reportT(key);
  }

  /** 自定义测速的对象形式 */
  reportT(params: AegisTimeParams) {
    if (!params?.name) {
      console.warn("[aegis] reportT params error: name is required");
      return;
    }
    this.submitCustomTime(params);
  }

  /** 开始计时 */
  time(key: string) {
    if (!key) {
      return;
    }
    this.timeMap.set(key, Date.now());
  }

  /** 结束计时并上报耗时 */
  timeEnd(key: string | (AegisExtFields & { name: string; from?: string })) {
    const name = typeof key === "string" ? key : key?.name;
    if (!name) {
      console.warn("[aegis] timeEnd params error: name is required");
      return;
    }
    const start = this.timeMap.get(name);
    if (typeof start !== "number") {
      console.warn(`[aegis] timeEnd: "${name}" 没有配对的 time() 调用`);
      return;
    }
    this.timeMap.delete(name);
    const extra = typeof key === "string" ? {} : key;
    this.submitCustomTime({ ...extra, name, duration: Date.now() - start });
  }

  /**
   * 把 PV 上报到另一个 aegis id（官方 mp-sdk 的 reportPv 语义）。
   * 注意地址是 /collect/{id}，且 bean 里要去掉自己的 id。
   */
  reportPv(id: number | string) {
    if (this.destroyed || !id) {
      return;
    }
    this.sender.send(() => {
      const { id: _selfId, ...restBean } = this.snapshotBean();
      const query = toQueryString({ ...restBean, from: this.currentFrom() });
      return {
        url: appendQuery(`${this.urls.log}/${id}`, query),
        method: "GET",
        type: "pv",
      } satisfies AegisSendOption;
    });
  }

  /** 立即发出所有缓冲区里的日志 */
  flush() {
    this.logThrottler.flush();
    this.eventThrottler.flush();
    this.customThrottler.flush();
  }

  /** 销毁实例，清空缓冲与监听 */
  destroy() {
    if (this.destroyed) {
      return;
    }
    this.flush();
    this.destroyed = true;
    this.logThrottler.destroy();
    this.eventThrottler.destroy();
    this.customThrottler.destroy();
    this.repeatLimiter.destroy();
    this.bean.destroy();
    this.sender.destroy();
    this.timeMap.clear();
  }

  get LogType() {
    return LogType;
  }

  get __version__() {
    return AEGIS_SDK_VERSION;
  }

  /** 当前会话 id，便于业务侧串联日志 */
  get sessionId() {
    return SESSION_ID;
  }

  /**
   * 普通日志入口：格式化 → 采样 → 去重 → 截断 → 聚合。
   * 采样放在最前面，命中静默就不必做后面的活。
   * @param level 该方法对应的日志等级
   * @param args 业务传入的原始参数
   * @param forceLevel true 时忽略入参里的 level（info/infoAll/error），false 时入参优先（report）
   */
  private pushLog(level: LogType, args: any[], forceLevel = true) {
    if (this.destroyed) {
      return;
    }
    let log = this.createLog(level, args, forceLevel);
    if (!this.sampler.allow()) {
      return;
    }
    const hooked = this.config.beforeReport?.(log);
    if (hooked === false) {
      return;
    }
    if (hooked && typeof hooked === "object") {
      log = hooked;
    }
    if (!this.repeatLimiter.allow(log)) {
      return;
    }
    this.logThrottler.push(truncateMsg(log, this.config.maxLength ?? MAX_LOG_LENGTH));
  }

  /**
   * 组装一条日志。
   * 单参数且带 msg 字段时，把 ext1/ext2/trace 等一并透传（官方同逻辑）；
   * 否则把所有入参当 msg 拼接。
   */
  private createLog(level: LogType, args: any[], forceLevel: boolean): AegisLog {
    const single = args.length === 1 ? (args[0] as AegisReportParams) : undefined;
    const params: AegisReportParams = single && single.msg !== undefined ? single : { msg: args };
    const platformName = this.bean.platformName;
    const msg = formatLogMsg(params.msg);
    return {
      ...this.mergeExtDefaults(params),
      level: forceLevel ? level : (params.level ?? level),
      // 保留简版的端前缀，看板上能直接按端筛
      msg: platformName ? `${platformName}:${msg}` : msg,
      trace: params.trace,
      from: params.from ?? this.currentFrom(),
    };
  }

  /** 把配置里的 ext1~ext10 默认值合进日志，单条日志上的同名字段优先 */
  private mergeExtDefaults<T extends AegisExtFields>(params: T): T & AegisExtFields {
    const result: AegisExtFields = {};
    EXT_KEYS.forEach((key) => {
      const value = params[key] ?? this.config[key];
      if (value !== undefined && value !== null && value !== "") {
        result[key] = String(value);
      }
    });
    return { ...params, ...result };
  }

  /** 当前日志归属页面 */
  private currentFrom() {
    return resolveFrom(this.config.pageUrl);
  }

  /** 完整 bean：配置侧字段 + 设备侧字段 */
  private snapshotBean(): AegisBean {
    const { id, uin, version, env } = this.config;
    const extBean: AegisExtFields = {};
    // 只有 ext1~ext3 会作为 bean 维度上报，ext4 以后仅存在于日志体里
    (["ext1", "ext2", "ext3"] as const).forEach((key) => {
      if (this.config[key]) {
        extBean[key] = String(this.config[key]);
      }
    });
    return {
      id: id || "",
      uin: uin ?? "",
      // 官方在 version 缺省时回填 SDK 版本号，这里保持一致
      version: version || AEGIS_SDK_VERSION,
      env: normalizeEnv(env),
      ...this.bean.get(),
      ...extBean,
    };
  }

  /** 普通日志按 from 分组后逐组上报，页面维度才不会串 */
  private sendLogs(logs: AegisLog[]) {
    groupLogsByFrom(logs).forEach((groupLogs, from) => {
      this.sender.send(() => {
        const query = toQueryString({ ...this.snapshotBean(), from: from || this.currentFrom() });
        return {
          url: appendQuery(this.urls.log, query),
          method: "POST",
          type: "log",
          // 服务端要的是列式载荷，且 body 直接给字符串，避免各端二次序列化
          data: stringifySafe(toColumnarPayload(filterLogFields(groupLogs).map(dropEmptyFields))),
          logs: groupLogs,
        } satisfies AegisSendOption;
      });
    });
  }

  /** 事件 / 测速类上报：统一套一层 payload，按 from 分组 */
  private sendWrapped(url: string, logs: AegisLog[], shape: (items: Record<string, any>[]) => unknown) {
    groupLogsByFrom(logs).forEach((groupLogs, from) => {
      this.sender.send(() => {
        const query = toQueryString({ ...this.snapshotBean(), from: from || this.currentFrom() });
        return {
          url: appendQuery(url, query),
          method: "POST",
          type: url === this.urls.event ? "event" : "custom",
          data: stringifySafe(wrapPayload(shape(groupLogs.map(dropEmptyFields)))),
          logs: groupLogs,
        } satisfies AegisSendOption;
      });
    });
  }

  /** 组装自定义测速日志 */
  private submitCustomTime(params: AegisTimeParams) {
    if (this.destroyed) {
      return;
    }
    const { name, duration, from } = params;
    if (typeof duration !== "number" || Number.isNaN(duration) || duration <= 0 || duration > MAX_CUSTOM_TIME) {
      console.warn(`[aegis] 自定义测速 "${name}" 的 duration 不合法：${duration}`);
      return;
    }
    const merged = this.mergeExtDefaults(params);
    const extFields: AegisExtFields = {};
    EXT_KEYS.forEach((key) => {
      if (merged[key]) {
        extFields[key] = String(merged[key]).slice(0, MAX_EXT_LENGTH);
      }
    });
    this.customThrottler.push({
      ...extFields,
      name,
      duration,
      from: from ?? this.currentFrom(),
    } as unknown as AegisLog);
  }
}
