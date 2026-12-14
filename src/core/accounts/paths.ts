import { join } from "node:path";
import { homedir } from "node:os";

/** 返回本机账号存储目录，不读取旧配置或环境文件。 */
export function resolveAccountDirectory(): string {
  return process.platform === "win32"
    ? join(process.env.APPDATA || homedir(), "wp-api")
    : join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "wp-api");
}
