import type { WordPressClient } from "../../../core/index.js";

/** 只读目录采用固定路由，远程返回的类型不会自动获得本地写入权限。 */
const routes = {
  /** 文章类型，包括站点公开到 REST 的自定义类型。 */
  postTypes: "types",
  /** 站点公开的分类法。 */
  taxonomies: "taxonomies",
  /** 当前用户可见的文章状态。 */
  statuses: "statuses",
} as const;

/** 远程注册目录查询参数。 */
export interface RegistryInput {
  /** 要读取的目录种类。 */
  resource: keyof typeof routes;
  /** 查询整个目录或按原生标识查询单项。 */
  operation: "list" | "get";
  /** 单项查询使用的原生标识。 */
  name?: string;
  /** 以查看或编辑上下文请求当前账号有权读取的字段。 */
  context?: "view" | "edit";
}

/** 从当前连接实时读取 WordPress 注册目录，保持按标识索引的原生响应。 */
export async function queryRegistry(client: WordPressClient, input: RegistryInput) {
  const { resource, operation, name, context } = input;
  if (!Object.hasOwn(routes, resource)) throw new TypeError("Unknown registry resource.");
  if (operation !== "list" && operation !== "get") throw new TypeError("Registry operation must be list or get.");
  if (operation === "get" ? typeof name !== "string" || !/^[a-zA-Z0-9_-]+$/.test(name) : name !== undefined)
    throw new TypeError("Provide a valid name only for registry get.");
  if (context !== undefined && context !== "view" && context !== "edit")
    throw new TypeError("Invalid registry context.");
  const response = await client.request<Record<string, unknown>>({
    /** 目录查询只允许读取。 */
    method: "GET",
    /** 单个资源使用独立路径段。 */
    path: "wp/v2/" + routes[resource] + (name ? "/" + name : ""),
    /** 省略时使用 WordPress 默认上下文。 */
    query: context ? { context } : undefined,
  });
  return response.data;
}
