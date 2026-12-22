import { homedir } from "node:os";
import { resolve } from "node:path";

/** 将指定目录或当前系统的默认账号目录解析为绝对路径，不访问账号文件。 */
export function resolveAccountDirectory(directory?: string): string {
  if (directory !== undefined) return resolve(directory);
  return process.platform === "win32"
    ? resolve(process.env.APPDATA || homedir(), "wp-api")
    : resolve(process.env.XDG_CONFIG_HOME || resolve(homedir(), ".config"), "wp-api");
}
