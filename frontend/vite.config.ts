import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// react-router 7 的 exports 把 development 设为默认导出，生产构建也会打进 dev 警告代码。
// 构建时显式指向 production 入口；dev 保持不变以保留开发期警告。
const routerProd = path.resolve("node_modules/react-router/dist/production");

export default defineConfig(({ command }) => ({
  plugins: [react()],
  resolve: {
    alias:
      command === "build"
        ? [
            { find: /^react-router$/, replacement: path.join(routerProd, "index.mjs") },
            { find: /^react-router\/dom$/, replacement: path.join(routerProd, "dom-export.mjs") },
          ]
        : [],
  },
  server: {
    host: "0.0.0.0",
    port: 5174,
    strictPort: true,
    proxy: {
      "/api": "http://localhost:5082",
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    clearMocks: true,
  },
}));
