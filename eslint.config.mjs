import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["build/**", "coverage/**", "docs/**"]),
  {
    // 脚本和服务端使用 Node.js 的全局变量。
    files: ["**/*.{js,mjs,cjs,ts,tsx}"],
    extends: [js.configs.recommended],
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    // 由 TypeScript 解析类型和模块，避免把类型声明误判为未定义变量。
    files: ["**/*.{ts,tsx}"],
    extends: [tseslint.configs.recommended],
    rules: {
      // 解构时使用剩余属性过滤字段，允许显式标记的未用形参。
      "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true, argsIgnorePattern: "^_" }],
    },
  },
  {
    // 账号解析错误可能附带凭据，禁止把底层异常传给调用方。
    files: ["src/core/accounts/store.ts"],
    rules: { "preserve-caught-error": "off" },
  },
  {
    // URL 与 HTML 校验使用正则显式拒绝控制字符。
    files: [
      "src/core/rest/url.ts",
      "src/features/base/links/validation.ts",
      "src/features/support/content-utils/gutenberg.ts",
    ],
    rules: { "no-control-regex": "off" },
  },
);
