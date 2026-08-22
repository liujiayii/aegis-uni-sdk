import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/**
 * 产物自检。
 *
 * 存在的意义：本 SDK 的端分流靠 uni-app 在**编译期**读取产物里的条件编译注释完成。
 * 如果哪天有人给构建加了 minify / 打开了 removeComments / 换成了 bundler，
 * 注释会被剥掉，条件编译**静默失效**——包照样能发布、能安装、能跑，
 * 只是微信端会把官方 SDK 和自研实现双份打进包，其余端还会莫名引入 aegis-mp-sdk。
 * 这种故障没有任何报错，只能靠这里守。
 *
 * 匹配规则直接抄自 uni-app 自己的实现，保证「自检看到的」等于「编译器看到的」：
 * @dcloudio/uni-cli-shared/lib/preprocess/lib/regexrules.js → js.if.start / js.if.end
 * 注意它要求指令紧跟在 `//` 或 `/*` 之后，所以 JSDoc 正文里出现的同名字样不会被误判。
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];

/** uni-app 认定的条件编译起始指令 */
const DIRECTIVE_START = /[ \t]*(?:\/\/|\/\*)[ \t]*#(ifndef|ifdef|if)[ \t]+([^\n*]*)/g;
/** uni-app 认定的条件编译结束指令 */
const DIRECTIVE_END = /[ \t]*(?:\/\/|\/\*)[ \t]*#endif[ \t]*/g;

/** 产物里必须存在的文件 */
const requiredFiles = [
  "dist/index.js",
  "dist/index.d.ts",
  "dist/global.d.ts",
  "dist/log-type.js",
  "dist/adapters/custom.js",
  "dist/adapters/mp-weixin.js",
  "dist/custom-aegis/index.js",
];

for (const file of requiredFiles) {
  if (!existsSync(resolve(root, file))) {
    errors.push(`缺少产物文件：${file}`);
  }
}

const entryPath = resolve(root, "dist/index.js");
if (existsSync(entryPath)) {
  const entry = readFileSync(entryPath, "utf8");
  const starts = [...entry.matchAll(DIRECTIVE_START)];
  const ends = [...entry.matchAll(DIRECTIVE_END)];
  const ifdefCount = starts.filter((match) => match[1] === "ifdef").length;
  const ifndefCount = starts.filter((match) => match[1] === "ifndef").length;

  if (starts.length === 0) {
    errors.push(
      "dist/index.js 里一条条件编译指令都没有。极可能是构建被加了 minify 或 removeComments"
      + "——注释就是分流的载体，必须原样保留，见 tsconfig.build.json 里的说明。",
    );
  }
  if (ifdefCount === 0 || ifndefCount === 0) {
    errors.push(`微信端与非微信端的分支必须各自存在（#ifdef=${ifdefCount}, #ifndef=${ifndefCount}）。`);
  }
  if (starts.length !== ends.length) {
    errors.push(`条件编译指令不配对：起始 ${starts.length} 个但 #endif ${ends.length} 个，uni-app 编译会直接报错。`);
  }
  // 两个 adapter 的 import 必须各自被包住，否则会被无条件引入、白白打进产物
  if (!/#ifdef MP-WEIXIN[\s\S]{0,200}?adapters\/mp-weixin/.test(entry)) {
    errors.push("adapters/mp-weixin 的 import 没有被 `#ifdef MP-WEIXIN` 包住：其余端会白引入 aegis-mp-sdk。");
  }
  if (!/#ifndef MP-WEIXIN[\s\S]{0,200}?adapters\/custom/.test(entry)) {
    errors.push("adapters/custom 的 import 没有被 `#ifndef MP-WEIXIN` 包住：微信端会白引入自研实现。");
  }

  if (errors.length === 0) {
    console.log(
      `[verify:dist] OK —— 条件编译指令完整且配对（#ifdef=${ifdefCount}, #ifndef=${ifndefCount}, #endif=${ends.length}），`
      + `${requiredFiles.length} 个产物文件齐全`,
    );
  }
}

if (errors.length > 0) {
  console.error("[verify:dist] 产物自检失败：");
  for (const error of errors) {
    console.error(`  ✗ ${error}`);
  }
  process.exit(1);
}
