import { z } from "zod";
import { normalizeRestApiDomain } from "../../features/base/router/service.js";

/** 判断站点地址是否是适合作为 WordPress 根地址的 HTTP(S) URL。 */
export function isSafeSiteUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.username === "" &&
      url.password === "" &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}

/** 判断 MCP 分页大小是否符合 WordPress REST 的单页上限。 */
export function isValidPerPage(value: number): boolean {
  return value >= 1 && value <= 100;
}

/** WordPress 站点根地址的 MCP 校验 schema。 */
export const siteUrlSchema = z
  .string()
  .url()
  .refine(
    isSafeSiteUrl,
    "WordPress site URL must use HTTP or HTTPS and cannot contain credentials, a query, or a fragment.",
  );

/** `wp_route_query` 使用的裸域名 schema，固定由服务端拼接 HTTPS 和 REST 路径。 */
export const restApiDomainSchema = z.string().refine((value) => {
  try {
    normalizeRestApiDomain(value);
    return true;
  } catch {
    return false;
  }
}, "Domain must be a bare hostname such as example.com, without https://, a port, credentials, path, query, or fragment.");

/** 不执行 trim 转换、但拒绝空字符串和纯空白字符串的 MCP schema。 */
export const nonBlankStringSchema = z
  .string()
  .min(1)
  .refine((value) => value.trim().length > 0, "Value must contain at least one non-whitespace character.");

/** 所有需要连接 WordPress 站点的工具都支持的通用输入字段。 */
export const globalInputShape = {
  /** 已保存的客户名称，禁止传入账号凭据。 */
  client: nonBlankStringSchema.describe("Saved client name."),
  /** 可选的同源站点地址。 */
  siteUrl: siteUrlSchema.optional().describe("Same-origin site URL override."),
};

/** 原生插件与主题查询支持的包类型。 */
export const packageTypeSchema = z.enum(["plugin", "theme"]).describe("WordPress package type.");
