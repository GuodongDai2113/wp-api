import { hasHeader, mergeHeaders } from "../../core/utils/headers.js";

/** 请求体序列化后的传输数据。 */
export interface SerializedBody {
  /** 可直接交给 Fetch 的请求体。 */
  body?: BodyInit;
  /** 序列化过程补充的请求头。 */
  headers: Readonly<Record<string, string>>;
}

/** 判断值是否可以作为原生 Fetch 请求体直接发送。 */
function isNativeBody(value: unknown): value is BodyInit {
  return typeof value === "string"
    || value instanceof ArrayBuffer
    || ArrayBuffer.isView(value)
    || value instanceof Blob
    || value instanceof FormData
    || value instanceof URLSearchParams
    || value instanceof ReadableStream;
}

/** 将调用方请求数据序列化为 Fetch 可接受的请求体。 */
export function serializeRequestBody(
  value: unknown,
  initialHeaders: Readonly<Record<string, string>> = {}
): SerializedBody {
  if (value === undefined) return { headers: initialHeaders };
  if (isNativeBody(value)) return { body: value, headers: initialHeaders };

  const headers = hasHeader(initialHeaders, "content-type")
    ? initialHeaders
    : mergeHeaders(initialHeaders, { "Content-Type": "application/json; charset=utf-8" });
  try {
    return { body: JSON.stringify(value), headers };
  } catch (error) {
    throw new TypeError("Request body must be JSON serializable or a native BodyInit value.", { cause: error });
  }
}

/** WordPress REST 请求正文序列化。 */
