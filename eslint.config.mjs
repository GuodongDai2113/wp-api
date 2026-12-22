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
    // 账号文件解析错误必须脱敏，避免通过原始异常暴露文件内容。
    files: ["src/accounts/store.ts"],
    rules: { "preserve-caught-error": "off" },
  },
  {
    // HTML 校验使用正则显式拒绝控制字符。
    files: ["src/services/support/content-utils/gutenberg.ts"],
    rules: { "no-control-regex": "off" },
  },
);
