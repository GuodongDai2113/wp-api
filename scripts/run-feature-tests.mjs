import { readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// 从当前测试源码生成显式运行清单，防止已删除用例的旧编译文件被再次执行。
const root = new URL("../", import.meta.url);
const names = readdirSync(new URL("src/tests/features/", root)).filter((name) => name.endsWith(".test.ts")).sort();
if (names.length === 0) throw new Error("没有找到 feature 测试源码，拒绝报告空测试成功。");
const files = names.map((name) => fileURLToPath(new URL(`build/feature-tests/tests/features/${name.replace(/\.ts$/, ".js")}`, root)));
for (const file of files) {
  if (!existsSync(file)) throw new Error(`缺少编译后的测试文件：${file}`);
}
const result = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
