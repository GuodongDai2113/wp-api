import { WordPressClient, type WordPressClientOptions } from "@jellydai/wp-ts-sdk/client";
import type { AccountClientOptions, CreateAccountInput } from "./types.js";
import { normalizeClientSiteUrl } from "./url.js";

/** 客户加载与本地账号查询共用的运行上下文。 */
export interface WordPressClientContext extends Pick<
  WordPressClientOptions,
  "communication" | "signal" | "totalTimeoutMs" | "hooks"
> {
  /** 可选账号目录，用于独立部署与隔离测试。 */
  accountDirectory?: string;
  /** 覆盖网络请求实现，主要用于测试或受控运行环境。 */
  fetchImpl?: typeof fetch;
}

/** 只传递通信配置，避免把工具上下文或身份信息传给匿名客户端。 */
export function connectionOptions({
  communication,
  signal,
  totalTimeoutMs,
  hooks,
  fetchImpl,
}: WordPressClientContext): AccountClientOptions {
  return { communication, signal, totalTimeoutMs, hooks, fetchImplementation: fetchImpl };
}

/** 已保存账号与配置页面共用同源校验，身份始终由账号决定。 */
export function createAccountClient(account: CreateAccountInput, { siteUrl, ...connection }: AccountClientOptions) {
  const saved = normalizeClientSiteUrl(account.siteUrl);
  const baseUrl = siteUrl === undefined ? saved : normalizeClientSiteUrl(siteUrl);
  if (new URL(baseUrl).origin !== new URL(saved).origin) {
    throw new Error("Site URL override must have the same origin as the saved site URL.");
  }
  return new WordPressClient({
    ...connection,
    name: account.name,
    baseUrl,
    authentication: { username: account.username, applicationPassword: account.appPassword },
  });
}
