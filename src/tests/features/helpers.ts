import "../../features/extension/index.js";
import { WordPressClient } from "../../core/index.js";

/** 测试捕获的实际请求信息。 */
export interface CapturedRequest {
  /** 完整请求 URL，包含子目录和查询参数。 */
  url: URL;
  /** Fetch 收到的实际请求选项。 */
  init: RequestInit;
}

/** 构造 JSON 响应，可选择携带 WordPress 分页响应头。 */
export function jsonResponse(data: unknown, status = 200, pagination?: readonly [number, number]): Response {
  return new Response(JSON.stringify(data), { status, headers: {
    "Content-Type": "application/json",
    ...(pagination ? { "X-WP-Total": String(pagination[0]), "X-WP-TotalPages": String(pagination[1]) } : {})
  } });
}

/** 创建只访问注入 Fetch 的客户端并保留请求记录，不访问真实网络。 */
export function mockClient(respond: (request: CapturedRequest, index: number) => Response | Promise<Response>) {
  const requests: CapturedRequest[] = [];
  const fetchImplementation: typeof fetch = async (input, init = {}) => {
    const request = { url: new URL(String(input)), init };
    requests.push(request);
    return respond(request, requests.length - 1);
  };
  const client = new WordPressClient({ baseUrl: "https://example.test/site", fetchImplementation,
    communication: { retryAttempts: 0, retryDelayMs: 0 } });
  return { client, requests, fetchImplementation };
}

/** 读取 core 序列化后的 JSON 请求体，用于验证业务字段映射。 */
export function requestBody(request: CapturedRequest): Record<string, unknown> {
  return JSON.parse(String(request.init.body)) as Record<string, unknown>;
}
