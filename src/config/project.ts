import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import type { EnvironmentSource } from "./environment.js";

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

/** 读取项目 .env 并以进程环境覆盖同名值；不修改全局环境，不输出配置内容。 */
export function loadProjectEnvironment(filePath = join(resolveProjectRoot(), ".env"), overrides: EnvironmentSource = process.env): EnvironmentSource {
  let values: Record<string, string | undefined> = {};
  try {
    values = parseEnv(readFileSync(resolve(filePath), "utf8"));
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      throw new Error("Project .env configuration could not be loaded.", { cause: error });
    }
  }
  for (const [name, value] of Object.entries(overrides)) {
    if (value !== undefined) values[name] = value;
  }
  return Object.freeze(values);
}
