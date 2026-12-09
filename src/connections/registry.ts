import type { EnvironmentSource } from "../config/environment.js";
import { loadEnvironmentConfig } from "../config/environment.js";
import { createDiagnosticFetch } from "./diagnostic-fetch.js";
import { ConfigStore, type StoredClient, type PublicClient } from "./store.js";
import { WordPressClient, normalizeBaseUrl } from "../core/index.js";

/** MCP client 工具和远端连接解析共用的运行上下文。 */
export interface WordPressConnectionContext {
  /** 可选账号目录，用于独立部署与隔离测试。 */
  accountDirectory?: string;
  /** 覆盖项目环境配置，主要用于受控部署和测试。 */
  environment?: EnvironmentSource;
  /** 覆盖网络请求实现，主要用于测试或受控运行环境。 */
  fetchImpl?: typeof fetch;
  /** 接收网络诊断信息的日志对象。 */
  logger?: Pick<Console, "error">;
}

/** 需要连接 WordPress 站点的 MCP 工具共用输入。 */
export interface WordPressConnectionInput {
  /** 本次调用显式选择的已保存 client 名称。 */
  client?: string;
  /** 本次调用使用的同源 WordPress 子路径覆盖地址。 */
  siteUrl?: string;
}

/** 已保存客户端统一查询工具输入。 */
export interface StoredClientQueryInput {
  /** 查询操作；list 返回全部公开客户端信息，get 按名称返回单个客户端。 */
  operation: "list" | "get";
  /** get 操作必填的客户端名称；list 操作不接受。 */
  name?: string;
}

/** 校验 MCP client 字符串字段存在且不是空字符串。 */
function requireNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${fieldName} must be a non-empty string.`);
  }
  return value;
}

/** 返回全部已保存 client 的名称和站点地址，且不暴露账号或应用密码。 */
export async function listStoredClients(
  context: WordPressConnectionContext = {}
): Promise<PublicClient[]> {
  const store = new ConfigStore({ directory: context.accountDirectory });
  try {
    return await store.listClients();
  } finally {
    await store.close();
  }
}

/** 返回指定已保存 client 的名称和站点地址，不存在时立即报错。 */
export async function getStoredClient(
  name: string,
  context: WordPressConnectionContext = {}
): Promise<PublicClient> {
  const store = new ConfigStore({ directory: context.accountDirectory });
  const requestedName = requireNonEmptyString(name, "Client name");
  const client = (await store.listClients().finally(() => store.close())).find((entry) => entry.name === requestedName);
  if (!client) {
    throw new Error(`Client "${requestedName}" not found.`);
  }
  return { name: client.name, siteUrl: client.siteUrl };
}

/** 根据 operation 统一执行客户端列表或单条查询，并拒绝不适用字段。 */
export async function queryStoredClients(
  input: StoredClientQueryInput,
  context: WordPressConnectionContext = {}
): Promise<PublicClient[] | PublicClient> {
  if (input.operation === "list") {
    if (input.name !== undefined) {
      throw new Error("Client list does not accept name; use operation=get for one client.");
    }
    return listStoredClients(context);
  }
  if (input.operation === "get") {
    return getStoredClient(requireNonEmptyString(input.name, "Client name"), context);
  }
  throw new TypeError("operation must be list or get.");
}

/**
 * 根据显式 client 名称创建 WordPressClient。
 * 临时站点地址只能改变同源路径，确保保存的应用密码不会发送到其他源。
 */
export async function resolveWordPressConnection(
  input: WordPressConnectionInput,
  context: WordPressConnectionContext = {}
): Promise<ResolvedWordPressConnection> {
  const requestedClient = requireNonEmptyString(input.client, "Client");
  const store = new ConfigStore({ directory: context.accountDirectory });
  const storedClient = await store.getClient(requestedClient).finally(() => store.close());
  if (!storedClient) {
    throw new Error(`Client "${requestedClient}" not found.`);
  }

  return createWordPressConnection(storedClient, input.siteUrl, context);
}

/** 根据已读取的凭据创建连接，并在发送任何请求前校验同源子路径覆盖。 */
export function createWordPressConnection(storedClient: StoredClient, siteUrl?: string, context: WordPressConnectionContext = {}): ResolvedWordPressConnection {
  const savedSiteUrl = normalizeConnectionSiteUrl(storedClient.siteUrl);
  let baseUrl = savedSiteUrl;
  if (siteUrl !== undefined) {
    const overrideSiteUrl = normalizeConnectionSiteUrl(
      requireNonEmptyString(siteUrl, "Site URL override")
    );
    if (new URL(overrideSiteUrl).origin !== new URL(savedSiteUrl).origin) {
      throw new Error("Site URL override must have the same origin as the saved site URL.");
    }
    baseUrl = overrideSiteUrl;
  }

  const { debug, ...communication } = loadEnvironmentConfig(context.environment);
  return {
    siteUrl: baseUrl,
    chufanPassword: storedClient.chufanPassword,
    client: new WordPressClient({
      baseUrl,
      authentication: { username: storedClient.username, applicationPassword: storedClient.appPassword },
      communication,
      fetchImplementation: createDiagnosticFetch(context.fetchImpl, debug ? context.logger ?? console : undefined)
    })
  };
}

/** 已解析连接的通信实例及业务上下文；不得记录或序列化密码。 */
export interface ResolvedWordPressConnection {
  /** 已配置认证的通信实例。 */
  client: WordPressClient;
  /** 规范化后的实际站点根地址。 */
  siteUrl: string;
  /** 仅用于 Chufan 签名的共享密钥。 */
  chufanPassword: string;
}

/** 校验业务站点地址不含查询或片段，并复用 core 的规范化规则。 */
export function normalizeConnectionSiteUrl(value: string): string {
  const url = new URL(value);
  if (url.search || url.hash) throw new TypeError("WordPress base URL must not include a query string or fragment.");
  return normalizeBaseUrl(value);
}

/** 只需要通信客户端时复用完整连接解析过程。 */
export async function resolveWordPressClient(input: WordPressConnectionInput, context: WordPressConnectionContext = {}): Promise<WordPressClient> {
  return (await resolveWordPressConnection(input, context)).client;
}
