import { resolveWordPressClient, type WordPressClientInput } from "../../accounts/index.js";
import { connectionOptions } from "../../accounts/client.js";
import { WordPressClient } from "@jellydai/wp-ts-sdk/client";
import { normalizeRestApiDomain } from "../../services/base/router/service.js";
import { createDiagnosticFetch } from "../diagnostic-fetch.js";
import type { WpApiToolInput, WpApiToolContext } from "../types.js";

/** 读取可选字符串字段，并拒绝其他 JSON 类型。 */
function readOptionalString(input: WpApiToolInput, key: string): string | undefined {
  const value = input[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Error(`Expected string field: ${key}`);
  }
  return value;
}

/** 通过保存的客户配置建立连接，并让请求参与当前调用的诊断。 */
function savedClient(input: WordPressClientInput, context: WpApiToolContext) {
  const resolver = context.resolveClientImpl ?? resolveWordPressClient;
  return resolver(input, { ...context, fetchImpl: createDiagnosticFetch(context.fetchImpl) });
}

/** 普通业务工具仅允许已保存的客户和同源地址覆盖。 */
export function authenticatedClient(input: WpApiToolInput, context: WpApiToolContext) {
  return savedClient(
    {
      client: readOptionalString(input, "client"),
      siteUrl: readOptionalString(input, "siteUrl"),
    },
    context,
  );
}

/** 路由目录支持匿名 HTTPS 或已保存客户，禁止混用两种连接参数。 */
export function routeClient(input: WpApiToolInput, context: WpApiToolContext) {
  if (input.siteUrl !== undefined || input.refresh !== undefined) {
    throw new TypeError("wp_route_query does not accept siteUrl or refresh; metadata is always fetched live.");
  }
  if (input.client !== undefined) {
    if (input.domain !== undefined) throw new TypeError("Provide either domain or client, not both.");
    if (typeof input.client !== "string" || !input.client.trim())
      throw new TypeError("client must be a non-blank saved client name.");
    return savedClient({ client: input.client }, context);
  }
  const domain = normalizeRestApiDomain(input.domain);
  return new WordPressClient({
    baseUrl: `https://${domain}`,
    ...connectionOptions({ ...context, fetchImpl: createDiagnosticFetch(context.fetchImpl) }),
  });
}
