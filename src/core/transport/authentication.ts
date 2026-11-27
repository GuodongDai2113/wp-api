import { mergeHeaders } from "./headers.js";

/** WordPress Basic Authentication 配置。 */
export interface BasicAuthenticationConfig {
  /** WordPress 用户名。 */
  username: string;
  /** WordPress 应用密码。 */
  applicationPassword: string;
}

/** Bearer Token 认证配置。 */
export interface BearerAuthenticationConfig {
  /** Bearer 访问令牌。 */
  bearerToken: string;
}

/** 通信客户端支持的认证配置。 */
export type AuthenticationConfig =
  | BasicAuthenticationConfig
  | BearerAuthenticationConfig;

/** 根据认证配置生成 Authorization 请求头。 */
export function createAuthenticationHeaders(
  authentication?: AuthenticationConfig,
): Readonly<Record<string, string>> {
  if (!authentication) return Object.freeze({});

  if ("bearerToken" in authentication) {
    if (!authentication.bearerToken.trim())
      throw new TypeError("Bearer token must not be empty.");
    return Object.freeze({
      Authorization: `Bearer ${authentication.bearerToken}`,
    });
  }

  if (
    !authentication.username.trim() ||
    !authentication.applicationPassword.trim()
  ) {
    throw new TypeError(
      "WordPress username and application password must not be empty.",
    );
  }
  const credentials = Buffer.from(
    `${authentication.username}:${authentication.applicationPassword}`,
    "utf8",
  ).toString("base64");
  return Object.freeze({ Authorization: `Basic ${credentials}` });
}

/** 将认证头合并到请求头，并拒绝调用方自行覆盖 Authorization。 */
export function applyAuthentication(
  headers: Readonly<Record<string, string>>,
  authentication?: AuthenticationConfig,
): Readonly<Record<string, string>> {
  if (
    Object.keys(headers).some((name) => name.toLowerCase() === "authorization")
  ) {
    throw new TypeError(
      "Authorization header must be managed by the authentication layer.",
    );
  }
  return mergeHeaders(headers, createAuthenticationHeaders(authentication));
}
