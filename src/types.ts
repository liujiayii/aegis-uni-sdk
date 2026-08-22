import type { AegisConfig } from "./custom-aegis/types";

export type {
  AegisBean,
  AegisConfig,
  AegisEnv,
  AegisEventParams,
  AegisExtFields,
  AegisExtKey,
  AegisLog,
  AegisReportParams,
  AegisSendOption,
  AegisSendType,
  AegisTimeParams,
} from "./custom-aegis/types";

/**
 * createAegis / installAegis 的入参。
 * 通用配置对所有端生效；微信端独有的官方 SDK 选项走 `mpWeixin` 透传。
 */
export type AegisOptions = AegisConfig & {
  /**
   * 仅微信小程序端生效：透传给官方 aegis-mp-sdk 构造函数的额外配置。
   * 其余端会忽略该字段。
   *
   * 例如 `{ reportApiSpeed: true, crashMonitor: true, blankScreen: { debug: true } }`。
   * ⚠️ 本 SDK 默认把 `reportApiSpeed` 与 `spa` 关掉，因为自研实现没有对应能力，
   *   开着会让微信端与其余端的数据无法横向比较。想要就在这里显式打开。
   */
  mpWeixin?: Record<string, any>;
};

/**
 * 上报实例的公共方法集。
 *
 * ⚠️ 这里只能放「微信官方实例与自研实例**都有**」的方法：
 * 微信端返回的是官方 aegis-mp-sdk 实例，少一个方法就会类型不通过；
 * 而业务代码是端无关的，多一个方法就会在某个端上静默 undefined。
 * 自研实例独有的能力（如 flush）请从 `aegis-uni-sdk/custom` 取 CustomAegis 使用。
 */
export type AegisReporter = {
  /** 动态改配置，例如登录后回填 uin */
  setConfig: (params: Record<any, any>) => void;
  /**
   * 自定义上报，默认 level 为 LogType.REPORT(2048)。
   * 入参里显式给了 level 就用入参的——这一点与 info/error 不同，见 README「与官方 SDK 的差异」。
   */
  report: (params: {
    msg: string;
    level?: any;
    ext1?: string;
    ext2?: string;
    ext3?: string;
    trace?: string;
  }) => void;
  /** 普通日志，仅白名单用户上报，level 固定 INFO(2) */
  info: (...msg: any[]) => void;
  /** 普通日志，全量用户上报，level 固定 INFO_ALL(-1) */
  infoAll: (...msg: any[]) => void;
  /** js 错误上报，level 固定 ERROR(4) */
  error: (...msg: any[]) => void;
  /** 自定义事件上报 */
  reportEvent: (event: string | ({ name: string } & Record<string, any>)) => void;
  /** 自定义测速，传字符串时必须同时给 duration */
  reportTime: (key: string | ({ name: string; duration: number } & Record<string, any>), duration?: number) => void;
  /** 自定义测速的对象形式 */
  reportT: (params: { name: string; duration: number } & Record<string, any>) => void;
  /** 开始计时，与 timeEnd 配对 */
  time: (key: string) => void;
  /** 结束计时并上报耗时 */
  timeEnd: (key: string | ({ name: string } & Record<string, any>)) => void;
  /** 把 PV 上报到另一个 aegis id */
  reportPv: (id: number) => void;
  /** 销毁实例 */
  destroy: () => void;
};
