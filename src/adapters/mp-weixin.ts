import type { AegisOptions, AegisReporter } from "../types";
import Aegis from "aegis-mp-sdk";

/**
 * 微信小程序端使用官方 aegis-mp-sdk。
 *
 * 这个文件只被 `src/index.ts` 里 `#ifdef MP-WEIXIN` 的分支引用，
 * 所以其余端产物里完全不会引入 aegis-mp-sdk（92KB 一点不占）。
 */
export function createMpWeixinReporter(options: AegisOptions): AegisReporter {
  const { mpWeixin, ...config } = options;
  return new Aegis({
    // 默认关掉自研实现没有对应能力的两项，避免微信端与其余端数据无法横向比较。
    // 想开就通过 mpWeixin 显式覆盖（它排在后面，优先级最高）。
    reportApiSpeed: false,
    spa: false,
    ...config,
    ...mpWeixin,
  });
}
