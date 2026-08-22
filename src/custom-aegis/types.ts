import type { LogType } from "../log-type";

/** 上报环境，不在此列表内的值服务端会归到 others */
export type AegisEnv = "production" | "development" | "gray" | "pre" | "daily" | "local" | "test" | "others";

/** 扩展字段名，官方支持 ext1~ext10 */
export type AegisExtKey = "ext1" | "ext2" | "ext3" | "ext4" | "ext5" | "ext6" | "ext7" | "ext8" | "ext9" | "ext10";

/** 扩展字段集合 */
export type AegisExtFields = Partial<Record<AegisExtKey, string>>;

/** 实例配置，字段名与官方 Config 对齐，仅保留跨端能实现的部分 */
export type AegisConfig = {
  /** 上报 id，aegis 控制台分配 */
  id: string;
  /** 用户唯一标识 */
  uin?: string | number;
  /** 应用版本，不传则回落到 SDK 版本号（官方行为） */
  version?: string | number;
  /** 上报环境 */
  env?: AegisEnv;
  /** 上报域名 */
  hostUrl?: string;
  /** 聚合发送的防抖时长（ms） */
  delay?: number;
  /** 同一条日志在 1 分钟窗口内允许上报的次数上限 */
  repeat?: number;
  /** 会话级采样率，[0, 1]，1 为全量 */
  random?: number;
  /** 单条日志 msg 的最大长度，超出截断 */
  maxLength?: number;
  /** 页面路径，传了则固定用它当 from，不再从页面栈推导 */
  pageUrl?: string;
  /** 上报前的最后一次改写机会，返回 false 丢弃该条日志 */
  beforeReport?: (log: AegisLog) => AegisLog | boolean | void;
  /** 上报完成回调 */
  onReport?: (logs: AegisLog[], isErr: boolean) => void;
} & AegisExtFields;

/** 一条普通日志（对应 /collect） */
export type AegisLog = {
  level: LogType;
  msg: string;
  /** 错误堆栈 */
  trace?: string;
  /**
   * 日志创建时所属页面。发送时按它分组，让聚合窗口内的跨页日志各归各页；
   * 官方是发送时才算 from，聚合期间跳页会串页。
   */
  from?: string;
} & AegisExtFields;

/** report / info 等方法的入参，msg 必填其余可选 */
export type AegisReportParams = {
  msg: any;
  level?: LogType;
  trace?: string;
  from?: string;
} & AegisExtFields;

/** 自定义事件入参（对应 /collect/events） */
export type AegisEventParams = {
  name: string;
  from?: string;
} & AegisExtFields;

/** 自定义测速入参（对应 /speed/custom） */
export type AegisTimeParams = {
  name: string;
  duration: number;
  from?: string;
} & AegisExtFields;

/** 上报类型，决定用哪个上报地址与载荷格式 */
export type AegisSendType = "log" | "event" | "custom" | "pv";

/** 采集到的 bean，会以 querystring 挂在每个上报请求上 */
export type AegisBean = {
  id: string;
  uin: string | number;
  aid: string;
  version: string | number;
  env: AegisEnv;
  sessionId: string;
  referer: string | number;
  platform: number;
  netType: number;
  model: string;
  /** 视口尺寸 `宽 * 高` */
  vp: string;
  /** 屏幕分辨率 `宽 * 高` */
  sr: string;
} & AegisExtFields;

/** 一次上报请求 */
export type AegisSendOption = {
  url: string;
  method: "GET" | "POST";
  type: AegisSendType;
  /** POST body，GET 时不传 */
  data?: Record<string, any> | string;
  /** 本次请求携带的日志，供 onReport 回调使用 */
  logs?: AegisLog[];
};
