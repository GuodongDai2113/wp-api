import type { EndpointDefinition, EndpointParameter } from "./contracts/endpoint.js";
/** 定义并解析 WordPress REST 端点。 */

/** 创建经过基础校验的 API 端点定义。 */
export function defineEndpoint(namespace: string, path: string): EndpointDefinition {
  const normalizedNamespace = namespace.trim().replace(/^\/+|\/+$/g, "");
  const normalizedPath = path.trim().replace(/^\/+|\/+$/g, "");
  if (!normalizedNamespace) throw new TypeError("Endpoint namespace must not be empty.");
  if (!normalizedPath) throw new TypeError("Endpoint path must not be empty.");
  return Object.freeze({ namespace: normalizedNamespace, path: normalizedPath });
}

/** 使用路径参数替换端点中的 :name 占位符并返回完整 API 路径。 */
export function resolveEndpoint(
  endpoint: EndpointDefinition,
  parameters: Readonly<Record<string, EndpointParameter>> = {}
): string {
  const resolvedPath = endpoint.path.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, (_match, name: string) => {
    const value = parameters[name];
    if (value === undefined) throw new TypeError(`Missing endpoint parameter: ${name}`);
    return encodeURIComponent(String(value));
  });
  return `${endpoint.namespace}/${resolvedPath}`;
}

/** WordPress REST 端点定义与解析。 */
