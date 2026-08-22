import type { AegisOptions, AegisReporter } from "../types";
import { CustomAegis } from "../custom-aegis";

/**
 * 非微信端（H5 / App / 支付宝 / 抖音 / 快手 / 京东）使用的自研跨端实现。
 *
 * 这个文件只被 `src/index.ts` 里 `#ifndef MP-WEIXIN` 的分支引用，
 * 所以微信端产物里不会出现自研实现的任何代码。
 */
export function createCustomReporter(options: AegisOptions): AegisReporter {
  // mpWeixin 是微信端专属配置，自研实现直接丢掉
  const { mpWeixin: _mpWeixin, ...config } = options;
  return new CustomAegis(config);
}
