import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WordPressClient } from "@jellydai/wp-ts-sdk/client";

/** 记录 SDK 实际发出的请求，便于核对协议和写入次数。 */
interface Call {
  /** 包含子目录与查询参数的完整地址。 */ url: URL;
  /** WordPress 路由，保留前导斜杠。 */ route: string;
  /** 请求方法。 */ method: string;
  /** SDK 序列化后的正文或上传表单。 */ body: RequestInit["body"];
  /** 仅用于验证授权头是否存在。 */ authenticated: boolean;
}

/** 使用真实 SDK 和隔离的响应队列，任何额外请求或遗漏请求都使当前测试失败。 */
export function site(t: TestContext, ...responses: object[]) {
  const calls: Call[] = [];
  t.after(() => assert.equal(calls.length, responses.length, "Unexpected number of HTTP requests"));
  const client = new WordPressClient({
    /** 保留站点子路径，避免路由拼接错误被根域名掩盖。 */ baseUrl: "https://example.test/site",
    /** 使用非默认路由模式检验服务是否遵循 SDK 的地址配置。 */ route: { mode: "query" },
    /** 虚拟身份仅用于验证匿名访问是否移除了授权头。 */ authentication: {
      username: "editor",
      applicationPassword: "fixture-only",
    },
    /** 由测试决定失败响应，禁止重试干扰调用次数。 */ communication: { retryAttempts: 0 },
    /** 捕获请求并按顺序返回本地数据，全程不访问网络。 */
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://example.test");
      assert.equal(url.pathname, "/site/index.php");
      const response = responses[calls.length];
      calls.push({
        url,
        /** 解码后的查询式 REST 路径。 */ route: url.searchParams.get("rest_route") ?? "",
        /** 缺省请求方法为读取。 */ method: init?.method ?? "GET",
        /** 保留真实的序列化结果。 */ body: init?.body,
        /** 只记录授权头是否存在。 */ authenticated: new Headers(init?.headers).has("authorization"),
      });
      assert.ok(response, "Unexpected HTTP request");
      if (response instanceof Error) throw response;
      return response instanceof Response ? response : Response.json(response);
    },
  });
  return { client, calls };
}

/** 为集合响应附加 WordPress 统计头，支持模拟跨页变化。 */
export function page(items: object[], total = items.length, pages = total ? 1 : 0) {
  return Response.json(items, { headers: { "X-WP-Total": String(total), "X-WP-TotalPages": String(pages) } });
}

/** 解析 SDK 已经编码的 JSON 正文，遇到表单或空正文直接失败。 */
export function body(call: Call) {
  assert.equal(typeof call.body, "string");
  return JSON.parse(String(call.body)) as Record<string, unknown>;
}

/** 为文件读写建立专属临时目录，测试结束后仅清理本次创建的目录。 */
export async function directory(t: TestContext) {
  const path = await mkdtemp(join(tmpdir(), "wp-api-service-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}
