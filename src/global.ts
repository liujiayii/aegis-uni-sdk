/* eslint-disable ts/consistent-type-definitions -- 声明合并只有 interface 能做，type 别名无法 merge 进已有的全局 Uni */
import type { AegisReporter } from "./types";

/**
 * `uni.$aegis` 的全局类型声明。
 *
 * 用法：在项目 tsconfig.json 的 compilerOptions.types 里加上 "aegis-uni-sdk/types"
 * ```json
 * { "compilerOptions": { "types": ["aegis-uni-sdk/types"] } }
 * ```
 * 之后全项目的 `uni.$aegis?.report(...)` 都有类型提示。
 *
 * 本文件必须是 module（末尾的 `export {}`）才能用 `declare global`。
 */
declare global {
  interface Uni {
    /** 由 installAegis() 挂载的 aegis 上报实例 */
    $aegis?: AegisReporter;
  }
}

export {};
