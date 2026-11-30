import type { EnvironmentSource } from "../src/config/environment.js";
import { timingSafeEqual, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ConfigStore } from "../src/connections/store.js";
import { HttpError } from "../src/core/index.js";
import { createWordPressConnection, normalizeConnectionSiteUrl } from "../src/connections/registry.js";

/** 配置请求体允许占用的最大字节数。 */
const MAX_REQUEST_BYTES = 64 * 1024;
/** 配置服务默认空闲退出时间。 */
const DEFAULT_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
/** Vite 构建后的配置页面静态资源目录。 */
const CONFIG_UI_DIRECTORY = fileURLToPath(new URL("./ui/", import.meta.url));
/** 配置页面静态资源允许返回的 MIME 类型。 */
const STATIC_CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp"
});

/** 启动本地配置服务时可覆盖的运行参数。 */
export interface ConfigServerOptions {
  /** 覆盖项目环境配置，主要用于受控部署和测试。 */
  environment?: EnvironmentSource;
  /** 覆盖空闲自动退出时间，便于受控运行环境调整生命周期。 */
  idleTimeoutMs?: number;
  /** 覆盖连接测试使用的 fetch 实现。 */
  fetchImpl?: typeof fetch;
  /** 是否尝试自动打开系统浏览器。 */
  openBrowser?: boolean;
}

/** 已启动配置服务对命令行入口公开的控制句柄。 */
export interface ConfigServerHandle {
  /** 包含一次性令牌 fragment 的浏览器地址。 */
  url: string;
  /** 实际监听的回环地址 origin。 */
  origin: string;
  /** 服务完全关闭时完成的 Promise。 */
  finished: Promise<void>;
  /** 主动关闭本地配置服务。 */
  close: () => Promise<void>;
}

/** 浏览器页面提交的连接字段。 */
interface ClientFormInput {
  /** 新连接名称。 */
  name: string;
  /** WordPress 站点地址。 */
  siteUrl: string;
  /** WordPress 用户名。 */
  username: string;
  /** 新应用密码；编辑时允许省略以保留旧值。 */
  appPassword?: string;
  /** 新 Chufan 共享密码；编辑时允许省略以保留旧值。 */
  chufanPassword?: string;
  /** 编辑前的连接名称。 */
  originalName?: string;
}

/** 判断任意值是否是非数组对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 读取并校验浏览器提交的非空字符串。 */
function requireString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) throw new Error(`${fieldName} must be a non-empty string.`);
  return value.trim();
}

/** 将未知请求对象校验为连接表单数据。 */
function parseClientForm(value: unknown, allowMissingPassword: boolean): ClientFormInput {
  if (!isRecord(value)) throw new Error("Request body must be a JSON object.");
  const password = value.appPassword;
  const chufanPassword = value.chufanPassword;
  if (!allowMissingPassword && (typeof password !== "string" || password.trim().length === 0)) {
    throw new Error("Application Password must be a non-empty string.");
  }
  if (!allowMissingPassword && (typeof chufanPassword !== "string" || chufanPassword.trim().length === 0)) {
    throw new Error("Chufan Password must be a non-empty string.");
  }
  if (password !== undefined && typeof password !== "string") throw new Error("Application Password must be a string.");
  if (chufanPassword !== undefined && typeof chufanPassword !== "string") throw new Error("Chufan Password must be a string.");
  return {
    name: requireString(value.name, "Client name"),
    siteUrl: normalizeConnectionSiteUrl(requireString(value.siteUrl, "Site URL")),
    username: requireString(value.username, "Username"),
    appPassword: password,
    chufanPassword,
    originalName: typeof value.originalName === "string" ? value.originalName : undefined
  };
}

/** 从请求流读取有限大小的 JSON 对象。 */
async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const declaredLength = Number(request.headers["content-length"] ?? 0);
  if (declaredLength > MAX_REQUEST_BYTES) throw new Error("Request body is too large.");
  const chunks: Buffer[] = [];
  let received = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    received += bytes.length;
    if (received > MAX_REQUEST_BYTES) throw new Error("Request body is too large.");
    chunks.push(bytes);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new Error("Request body must be valid JSON.");
  }
}

/** 为配置页面、静态资源和 API 响应设置统一安全头。 */
function setSecurityHeaders(response: ServerResponse): void {
  response.setHeader("Cache-Control", "no-store, max-age=0");
  response.setHeader("Pragma", "no-cache");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'");
}

/** 返回 JSON API 响应。 */
function sendJson(response: ServerResponse, status: number, value: unknown): void {
  setSecurityHeaders(response);
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(`${JSON.stringify(value)}\n`);
}

/** 判断未知异常是否是带文件系统错误码的 Node 错误。 */
function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error;
}

/** 安全解析配置页面的 URL 路径，拒绝目录穿越和非法编码。 */
function resolveStaticAssetPath(pathname: string): string | null {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const relativePath = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
  if (relativePath.includes("\0")) return null;
  const targetPath = path.resolve(CONFIG_UI_DIRECTORY, relativePath);
  const rootPrefix = `${path.resolve(CONFIG_UI_DIRECTORY)}${path.sep}`;
  const comparableTarget = process.platform === "win32" ? targetPath.toLowerCase() : targetPath;
  const comparablePrefix = process.platform === "win32" ? rootPrefix.toLowerCase() : rootPrefix;
  return comparableTarget.startsWith(comparablePrefix) ? targetPath : null;
}

/** 尝试从 Vite 构建目录返回配置页面或同源静态资源。 */
async function serveStaticAsset(request: IncomingMessage, response: ServerResponse, pathname: string): Promise<boolean> {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const targetPath = resolveStaticAssetPath(pathname);
  if (!targetPath) return false;
  let content: Buffer;
  try {
    content = await readFile(targetPath);
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") return false;
    throw error;
  }
  setSecurityHeaders(response);
  response.statusCode = 200;
  response.setHeader("Content-Type", STATIC_CONTENT_TYPES[path.extname(targetPath).toLowerCase()] ?? "application/octet-stream");
  response.setHeader("Content-Length", content.byteLength);
  response.end(request.method === "HEAD" ? undefined : content);
  return true;
}

/** 使用恒定时间比较请求令牌，避免普通字符串比较泄露前缀信息。 */
function tokenMatches(requestToken: string, expectedToken: string): boolean {
  const actual = Buffer.from(requestToken, "utf8");
  const expected = Buffer.from(expectedToken, "utf8");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** 把内部异常转换为不包含凭据和远端响应细节的 UI 错误。 */
function safeErrorMessage(error: unknown, connectionTest = false): string {
  if (connectionTest) {
    if (error instanceof HttpError && (error.status === 401 || error.status === 403)) {
      return "WordPress authentication failed. Check the username, Application Password, and account permissions.";
    }
    return "Connection test failed. Check the site URL, network, TLS certificate, and WordPress REST API.";
  }
  return error instanceof Error ? error.message : "Configuration operation failed.";
}

/** 尝试用当前平台的默认浏览器打开本地配置地址。 */
function launchBrowser(url: string): void {
  const command = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => undefined);
  child.unref();
}

/** 启动只监听 IPv4 回环地址的一次性凭据配置服务。 */
export async function startConfigServer(options: ConfigServerOptions = {}): Promise<ConfigServerHandle> {
  const store = new ConfigStore({ environment: options.environment });
  const token = randomBytes(32).toString("base64url");
  let origin = "";
  let idleTimer: NodeJS.Timeout;
  let closed = false;
  let resolveFinished: () => void = () => undefined;
  const finished = new Promise<void>((resolve) => { resolveFinished = resolve; });

  /** 关闭 HTTP 监听器、数据库连接并完成 finished Promise。 */
  const closeServer = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    clearTimeout(idleTimer);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
    resolveFinished();
  };

  /** 重置收到合法请求后的空闲退出计时器。 */
  const resetIdleTimer = (): void => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { void closeServer(); }, options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS);
    idleTimer.unref();
  };

  /** 处理配置页面、静态资源和全部受保护的管理 API。 */
  const handleRequest = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    resetIdleTimer();
    const requestUrl = new URL(request.url ?? "/", origin);
    if (!requestUrl.pathname.startsWith("/api/")) {
      if (await serveStaticAsset(request, response, requestUrl.pathname)) return;
      sendJson(response, 404, { error: "Not found." });
      return;
    }
    const requestToken = request.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
    if (!tokenMatches(requestToken, token)) {
      sendJson(response, 401, { error: "Invalid configuration token." });
      return;
    }
    const requestOrigin = request.headers.origin;
    if ((requestOrigin && requestOrigin !== origin) || (request.method !== "GET" && requestOrigin !== origin)) {
      sendJson(response, 403, { error: "Invalid request origin." });
      return;
    }

    try {
      if (request.method === "GET" && requestUrl.pathname === "/api/clients") {
        sendJson(response, 200, { clients: await store.listClientsForConfiguration() });
        return;
      }
      if ((request.method === "POST" || request.method === "PUT") && requestUrl.pathname === "/api/clients") {
        const form = parseClientForm(await readJsonBody(request), request.method === "PUT");
        let appPassword = form.appPassword?.trim() ?? "";
        let chufanPassword = form.chufanPassword?.trim() ?? "";
        const originalName = form.originalName ?? form.name;
        if (request.method === "PUT" && (appPassword.length === 0 || chufanPassword.length === 0)) {
          const existing = await store.getClient(originalName);
          if (!existing) throw new Error(`Client "${originalName}" not found.`);
          if (appPassword.length === 0) appPassword = existing.appPassword;
          if (chufanPassword.length === 0) chufanPassword = existing.chufanPassword;
        }
        if (chufanPassword.length === 0) throw new Error("Chufan Password must be provided for a new client.");
        const saved = await store.saveClient({ name: form.name, siteUrl: form.siteUrl, username: form.username, appPassword, chufanPassword }, originalName);
        sendJson(response, 200, saved);
        return;
      }
      const clientRoute = requestUrl.pathname.match(/^\/api\/clients\/([^/]+)\/test$/);
      const deleteRoute = requestUrl.pathname.match(/^\/api\/clients\/([^/]+)$/);
      if (request.method === "POST" && clientRoute) {
        const client = await store.getClient(decodeURIComponent(clientRoute[1]));
        if (!client) throw new Error("Client not found.");
        try {
          await createWordPressConnection(client, undefined, { fetchImpl: options.fetchImpl, environment: options.environment }).client.request({ method: "GET", path: "wp/v2/users/me", query: { context: "edit" } });
        } catch (error) {
          sendJson(response, 400, { error: safeErrorMessage(error, true) });
          return;
        }
        sendJson(response, 200, { ok: true });
        return;
      }
      if (request.method === "DELETE" && deleteRoute) {
        await store.removeClient(decodeURIComponent(deleteRoute[1]));
        sendJson(response, 200, { ok: true });
        return;
      }
      if (request.method === "POST" && requestUrl.pathname === "/api/test") {
        const form = parseClientForm(await readJsonBody(request), true);
        let appPassword = form.appPassword?.trim() ?? "";
        let chufanPassword = form.chufanPassword?.trim() ?? "";
        if (form.originalName && (!appPassword || !chufanPassword)) {
          const existing = await store.getClient(form.originalName);
          if (!appPassword) appPassword = existing?.appPassword ?? "";
          if (!chufanPassword) chufanPassword = existing?.chufanPassword ?? "";
        }
        if (!appPassword) throw new Error("Application Password must be provided for a connection test.");
        if (!chufanPassword) throw new Error("Chufan Password must be provided for a connection test.");
        try {
          await createWordPressConnection({ name: form.name, siteUrl: form.siteUrl, username: form.username, appPassword, chufanPassword }, undefined, { fetchImpl: options.fetchImpl, environment: options.environment }).client.request({ method: "GET", path: "wp/v2/users/me", query: { context: "edit" } });
        } catch (error) {
          sendJson(response, 400, { error: safeErrorMessage(error, true) });
          return;
        }
        sendJson(response, 200, { ok: true });
        return;
      }
      if (request.method === "POST" && requestUrl.pathname === "/api/shutdown") {
        sendJson(response, 200, { ok: true });
        setImmediate(() => { void closeServer(); });
        return;
      }
      sendJson(response, 404, { error: "Not found." });
    } catch (error) {
      sendJson(response, 400, { error: safeErrorMessage(error) });
    }
  };

  /** 仅接受回环请求的底层 HTTP 服务。 */
  const server: Server = createServer((request, response) => {
    void handleRequest(request, response).catch(() => {
      if (!response.headersSent) sendJson(response, 500, { error: "Configuration service failed." });
      else response.destroy();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    await closeServer();
    throw new Error("Configuration service did not receive a TCP address.");
  }
  origin = `http://127.0.0.1:${address.port}`;
  const url = `${origin}/#token=${encodeURIComponent(token)}`;
  resetIdleTimer();
  if (options.openBrowser !== false) launchBrowser(url);
  return { url, origin, finished, close: closeServer };
}
