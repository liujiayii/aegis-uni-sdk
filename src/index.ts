import type { AegisOptions, AegisReporter } from "./types";
// #ifndef MP-WEIXIN
import { createCustomReporter } from "./adapters/custom";
// #endif
// #ifdef MP-WEIXIN
import { createMpWeixinReporter } from "./adapters/mp-weixin";
// #endif

export { LogType, NetworkTypeNum, PlatTypeNum } from "./log-type";
export type * from "./types";

/**
 * 创建 aegis 上报实例。
 *
 * 端的差异在这里一次性解决，业务代码不需要写任何条件编译：
 * - 微信小程序 → 官方 aegis-mp-sdk（附带崩溃/卡顿/白屏/内存等私有能力）
 * - 其余各端 → 自研跨端实现（上报协议与官方逐字段对齐）
 *
 * 分流靠 uni-app 的条件编译在**编译期**完成，所以各端产物只含自己那一份实现。
 * ⚠️ 这依赖发布产物原样保留下面这些注释指令，详见 README「原理与注意事项」。
 */
export function createAegis(options: AegisOptions): AegisReporter {
  let reporter: AegisReporter;
  // #ifdef MP-WEIXIN
  reporter = createMpWeixinReporter(options);
  // #endif
  // #ifndef MP-WEIXIN
  reporter = createCustomReporter(options);
  // #endif
  return reporter;
}

/**
 * 创建实例并挂到 `uni.$aegis`，返回该实例。
 *
 * 挂上之后全项目都能用 `uni.$aegis?.report({ msg: "..." })`，
 * 类型提示需要在 tsconfig 的 compilerOptions.types 里加 "aegis-uni-sdk/types"。
 */
export function installAegis(options: AegisOptions): AegisReporter {
  const reporter = createAegis(options);
  uni.$aegis = reporter;
  return reporter;
}
