import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

/** 从模块位置查找项目根目录，避免启动工作目录影响源码和构建产物的配置定位。 */
export function resolveProjectRoot(): string {
  let directory = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(directory, "package.json"))) {
    const parent = dirname(directory);
    if (parent === directory) throw new Error("Cannot locate the wp-api project root.");
    directory = parent;
  }
  return directory;
}

/** 从项目 package.json 读取并校验当前发布版本，供运行时组件统一报告版本号。 */
export function readProjectPackageVersion(): string {
  const packageFile = join(resolveProjectRoot(), "package.json");
  let packageValue: unknown;
  try {
    packageValue = JSON.parse(readFileSync(packageFile, "utf8")) as unknown;
  } catch (error) {
    throw new Error("Project package.json could not be loaded.", { cause: error });
  }
  if (
    typeof packageValue !== "object"
    || packageValue === null
    || !("version" in packageValue)
    || typeof packageValue.version !== "string"
    || packageValue.version.trim().length === 0
  ) {
    throw new Error("Project package.json must define a non-empty version.");
  }
  return packageValue.version.trim();
}

/** 返回本机账号存储目录，不读取旧配置或环境文件。 */
export function resolveAccountDirectory(): string {
  return process.platform === "win32"
    ? join(process.env.APPDATA || homedir(), "wp-api")
    : join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "wp-api");
}
