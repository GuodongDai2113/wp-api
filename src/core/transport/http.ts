import { NetworkError } from "../errors/network-error.js";
import { TimeoutError } from "../errors/timeout-error.js";
import type { NormalizedRequest } from "./contracts.js";
import { createTimeoutSignal } from "./timeout.js";

/** 可注入的 Fetch 实现，便于测试和替换传输环境。 */
export type FetchImplementation = typeof fetch;

/** 负责执行规范化请求的底层 HTTP 传输器。 */
export class HttpTransport {
  /** 实际执行网络请求的 Fetch 实现。 */
  private readonly fetchImplementation: FetchImplementation;

  /** 创建使用指定 Fetch 实现的 HTTP 传输器。 */
  constructor(fetchImplementation: FetchImplementation = fetch) {
    this.fetchImplementation = fetchImplementation;
  }

  /** 执行一次 HTTP 请求，并统一转换超时与网络异常。 */
  async send(request: NormalizedRequest): Promise<Response> {
    const timeout = createTimeoutSignal(request.timeoutMs, request.signal);
    try {
      return await this.fetchImplementation(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.body,
        redirect: "manual",
        signal: timeout.signal
      });
    } catch (error) {
      if (timeout.didTimeout()) {
        throw new TimeoutError(request.timeoutMs, { cause: error });
      }
      if (request.signal?.aborted) throw request.signal.reason ?? error;
      throw new NetworkError("Unable to complete the HTTP request.", {
        cause: error,
        details: { method: request.method, url: request.url }
      });
    } finally {
      timeout.dispose();
    }
  }
}

