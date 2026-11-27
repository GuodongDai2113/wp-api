import { createHash, createHmac, randomBytes } from "node:crypto";

/**
 * 按 Chufan v1 协议构造绑定方法、路由、时间戳、Nonce 和请求体的 HMAC 请求头。
 * WordPress 应用密码仍负责用户认证与能力校验，共享密钥只用于请求完整性和防重放。
 */
export function buildChufanRequestHeaders(
  method: string,
  apiPath: string,
  body: string | Uint8Array,
  chufanPassword: string
): Record<string, string> {
  if (!chufanPassword.trim()) {
    throw new Error("Chufan password is required for Chufan plugin and theme operations.");
  }
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(18).toString("base64url");
  const route = `/${apiPath.replace(/^\/+/, "")}`;
  const bodyHash = createHash("sha256").update(body).digest("hex");
  const payload = [method.toUpperCase(), route, timestamp, nonce, bodyHash].join("\n");
  return {
    "X-Chufan-Timestamp": timestamp,
    "X-Chufan-Nonce": nonce,
    "X-Chufan-Signature": createHmac("sha256", chufanPassword).update(payload).digest("hex")
  };
}
