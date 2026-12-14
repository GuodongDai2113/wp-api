import { readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// 从当前测试源码生成显式运行清单，防止已删除用例的旧编译文件被再次执行。
const root = new URL("../", import.meta.url);
/** 递归收集所选测试目录内的源码，保留相对路径以定位统一构建目录中的测试文件。 */
function collectTests(directory, prefix = "") {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? collectTests(new URL(`${entry.name}/`, directory), `${prefix}${entry.name}/`)
      : entry.name.endsWith(".test.ts")
        ? [`${prefix}${entry.name}`]
        : [],
  );
}
const group = process.argv[2];
if (!["core", "mcp", "features", "features/base", "all"].includes(group)) {
  throw new Error(`Unknown test group: ${group}`);
}
const folder = group === "all" ? "" : group + "/";
const names = collectTests(new URL(`src/tests/${folder}`, root)).sort();
if (names.length === 0) throw new Error(`No test sources found for ${group}. Cannot run an empty test suite.`);
const files = names.map((name) =>
  fileURLToPath(new URL(`build/src/tests/${folder}${name.replace(/\.ts$/, ".js")}`, root)),
);
for (const file of files) {
  if (!existsSync(file)) throw new Error(`Compiled test file not found: ${file}`);
}
const result = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
