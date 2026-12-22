import type { WordPressClient, WordPressClientOptions } from "@jellydai/wp-ts-sdk/client";
import { connectionOptions, createAccountClient, type WordPressClientContext } from "./client.js";
import { createAccountManager } from "./manager.js";
import type { Account, CreateAccountInput as StoredClient } from "./types.js";
export { normalizeClientSiteUrl } from "./url.js";
/** SDK 支持的通信策略。 */
export type CommunicationOptions = NonNullable<WordPressClientOptions["communication"]>;
/** MCP 仅公开账号名称与站点地址。 */
export type PublicClient = Pick<Account, "name" | "siteUrl">;
export type { StoredClient, WordPressClientContext };

/** 选择已保存 WordPress 客户及站点子路径的输入。 */
export interface WordPressClientInput {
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

/** 校验客户字符串字段存在且不是空字符串。 */
function requireNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${fieldName} must be a non-empty string.`);
  }
  return value.trim();
}

/** 返回全部已保存 client 的名称和站点地址，且不暴露账号或应用密码。 */
export async function listStoredClients(context: WordPressClientContext = {}): Promise<PublicClient[]> {
  const store = createAccountManager({ directory: context.accountDirectory });
  return (await store.list()).map(({ name, siteUrl }) => ({ name, siteUrl }));
}

/** 返回指定已保存 client 的名称和站点地址，不存在时立即报错。 */
export async function getStoredClient(name: string, context: WordPressClientContext = {}): Promise<PublicClient> {
  const store = createAccountManager({ directory: context.accountDirectory });
  const requestedName = requireNonEmptyString(name, "Client name");
  const client = await store.get(requestedName);
  if (!client) {
    throw new Error(`Client "${requestedName}" not found.`);
  }
  return { name: client.name, siteUrl: client.siteUrl };
}

/** 根据 operation 统一执行客户端列表或单条查询，并拒绝不适用字段。 */
export async function queryStoredClients(
  input: StoredClientQueryInput,
  context: WordPressClientContext = {},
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
export async function resolveWordPressClient(
  input: WordPressClientInput,
  context: WordPressClientContext = {},
): Promise<WordPressClient> {
  const requestedClient = requireNonEmptyString(input.client, "Client");
  const store = createAccountManager({ directory: context.accountDirectory });
  return store.createClient(requestedClient, { ...connectionOptions(context), siteUrl: input.siteUrl });
}

/** 根据已读取的凭据创建客户实体，并在发送任何请求前校验同源子路径覆盖。 */
export function createWordPressClient(
  storedClient: StoredClient,
  siteUrl?: string,
  context: WordPressClientContext = {},
): WordPressClient {
  return createAccountClient(storedClient, { ...connectionOptions(context), siteUrl });
}
