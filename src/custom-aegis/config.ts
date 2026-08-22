import type { AegisEnv, AegisExtKey } from "./types";

/**
 * 官方 SDK 在 config.version 缺省时会把 bean.version 回填成 SDK 自身版本号，
 * 这里保留同一行为，避免字段为空导致服务端丢维度。
 */
export const AEGIS_SDK_VERSION = "1.39.4";

/** 默认上报域名（国内站） */
export const DEFAULT_HOST_URL = "https://rumt-zh.com";

/** 聚合发送的防抖时长，与官方 delay 默认值一致 */
export const DEFAULT_DELAY = 1000;

/** 攒够这么多条就立即发，不再等防抖，防止错误风暴时日志堆积 */
export const THROTTLE_LOG_COUNT = 5;

/** 单条日志 msg 最大长度 */
export const MAX_LOG_LENGTH = 10240;

/** from 字段最大长度 */
export const MAX_FROM_LENGTH = 2048;

/** 同一条日志在窗口内的上报次数上限 */
export const MAX_REPEAT_TIMES = 60;

/** 重复计数的清零周期（ms） */
export const CLEAR_REPEAT_CACHE_TIMEOUT = 60000;

/** 连续失败多少次后熔断，彻底停止上报 */
export const MAX_FAIL_REQUEST_NUM = 60;

/** 上报请求超时（ms），比业务请求短得多，避免占用连接 */
export const REPORT_TIMEOUT = 5000;

/** 本地存储 aid 的 key，沿用官方同名 key，保证存量设备 id 不变 */
export const AID_STORAGE_KEY = "AEGIS_ID";

/** 官方 format 阶段会剔除的空字段白名单，值为假时直接删掉，减少无效载荷 */
export const OPTIONAL_LOG_FIELDS = [
  "ext1",
  "ext2",
  "ext3",
  "ext4",
  "ext5",
  "ext6",
  "ext7",
  "ext8",
  "ext9",
  "ext10",
  "level",
  "trace",
  "tag",
  "seq",
  "code",
] as const;

/** ext1~ext10 字段名，供配置默认值合并使用 */
export const EXT_KEYS: AegisExtKey[] = [
  "ext1",
  "ext2",
  "ext3",
  "ext4",
  "ext5",
  "ext6",
  "ext7",
  "ext8",
  "ext9",
  "ext10",
];

/** 服务端认识的环境值，其余一律归到 others */
const VALID_ENVS: AegisEnv[] = ["production", "development", "gray", "pre", "daily", "local", "test", "others"];

/** 校正环境值，非法值回落 others（官方同逻辑） */
export function normalizeEnv(env?: string): AegisEnv {
  if (env && VALID_ENVS.includes(env as AegisEnv)) {
    return env as AegisEnv;
  }
  return "others";
}

/** 各上报类型对应的地址，按官方 setConfigUrl 拼装 */
export function resolveReportUrls(hostUrl?: string) {
  const host = typeof hostUrl === "string" && hostUrl ? hostUrl : DEFAULT_HOST_URL;
  return {
    /** 普通日志 */
    log: `${host}/collect`,
    /** 自定义事件 */
    event: `${host}/collect/events`,
    /** 自定义测速 */
    custom: `${host}/speed/custom`,
    /** 页面 PV */
    pv: `${host}/collect/pv`,
  };
}

/** 上报地址集合 */
export type AegisReportUrls = ReturnType<typeof resolveReportUrls>;
