import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // 本 SDK 不碰 DOM，node 环境足够，省掉 jsdom 依赖
    environment: "node",
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.ts"],
    clearMocks: true,
    restoreMocks: true,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // 入口与适配层含条件编译，测试环境下跑不到（会加载官方 UMD SDK），不计覆盖率
      exclude: ["src/index.ts", "src/adapters/**", "src/global.ts", "src/types.ts", "src/**/*.d.ts"],
    },
  },
});
