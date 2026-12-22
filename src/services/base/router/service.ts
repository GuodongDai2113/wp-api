import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";
import { createWordPress } from "@jellydai/wp-ts-sdk/includes";

/** 读取远程 WordPress REST 接口结构时支持的输入。 */
export interface ApiRouteInput {
  /** 在所选单个参数或字段中继续定位嵌套 properties，数组自动进入 items。 */
  propertyPath?: string[];
  /** 目标 WordPress 站点的裸域名，不包含协议、端口、路径、查询或 fragment。 */
  domain?: string;
  /** 显式选择已保存客户；省略时使用匿名模式。 */
  client?: string;
  /** REST API 路径；默认为 `wp-json`，也接受省略 `wp-json/` 前缀的简写。 */
  apiPath?: string;
  /** 根路由路径、namespace 或已选参数/字段目录的名称筛选文本。 */
  search?: string;
  /** 路由、参数或字段目录中跳过的匹配条目数量。 */
  offset?: number;
  /** 目录最多返回的条目数量，默认 20。 */
  limit?: number;
  /** 默认概览不展开定义；full 返回完整定义。 */
  detail?: "overview" | "full";
  /** 按需展开根路由目录、请求参数或响应字段；不指定时仅返回当前层级。 */
  section?: "routes" | "arguments" | "fields";
  /** 参数目录的 HTTP 方法筛选，例如 POST；仅用于 arguments。 */
  httpMethod?: string;
  /** 精确选择顶层参数或字段名；完整嵌套定义通过 full 按需读取。 */
  names?: string[];
}

/** 单条 WordPress REST 路由的轻量摘要。 */
export interface ApiRouteSummary {
  /** 路由在 `wp-json/` 下的绝对路径。 */
  path: string;
  /** 路由注册的 namespace；无法从响应读取时为 null。 */
  namespace: string | null;
  /** 路由支持的去重 HTTP 方法。 */
  methods: string[];
}

/** WordPress REST 根路由索引的分页摘要。 */
export interface ApiRouteIndexSummary {
  /** WordPress 返回的全部 namespace 名称。 */
  namespaces: string[];
  /** 当前分页返回的轻量路由列表。 */
  routes: ApiRouteSummary[];
  /** 应用搜索条件后的路由总数。 */
  total: number;
  /** 当前分页跳过的路由数量。 */
  offset: number;
  /** 当前分页允许返回的最大路由数量。 */
  limit: number;
  /** 是否仍有未返回的匹配路由。 */
  hasMore: boolean;
}

/** 远程 WordPress REST 接口结构工具返回的稳定包装结构。 */
export interface ApiRouteResult {
  /** 本次查询使用的身份模式，不代表每个声明方法均已获得操作授权。 */
  mode: "anonymous" | "authenticated";
  /** 经过校验和小写规范化的目标域名。 */
  domain: string;
  /** 规范化后的 REST 路径；根索引固定为 `wp-json`。 */
  apiPath: string;
  /** 实际发起只读请求的完整 URL，保留客户配置的站点子目录。 */
  url: string;
  /** 为获取接口定义而使用的 HTTP 方法。 */
  method: "GET" | "OPTIONS";
  /** 当前响应采用概览还是完整模式。 */
  detail: "overview" | "full";
  /** WordPress 站点实时返回的路由索引或 OPTIONS schema。 */
  schema: unknown;
  /** 当前层级的按需读取提示；原始完整响应不附加提示。 */
  next?: string;
}

/** 判断未知值是否为可安全读取属性的普通对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 从 WordPress 路由端点数组中收集去重后的 HTTP 方法。 */
function collectRouteMethods(routeDefinition: unknown): string[] {
  if (!isRecord(routeDefinition)) {
    return [];
  }
  const methods = new Set<string>(readStringArray(routeDefinition.methods));
  for (const endpoint of Array.isArray(routeDefinition.endpoints) ? routeDefinition.endpoints : []) {
    if (!isRecord(endpoint) || !Array.isArray(endpoint.methods)) {
      continue;
    }
    for (const method of endpoint.methods) {
      if (typeof method === "string") {
        methods.add(method);
      }
    }
  }
  return [...methods].sort();
}

/** 读取未知数组中的字符串值并去重排序。 */
function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return [...new Set(value.filter((item): item is string => typeof item === "string"))].sort();
}

/** 将 WordPress REST 根索引压缩为可筛选、可分页的轻量路由目录。 */
export function summarizeApiRouteIndex(
  data: unknown,
  input: Pick<ApiRouteInput, "search" | "offset" | "limit">,
): ApiRouteIndexSummary {
  const root = isRecord(data) ? data : {};
  const namespaces = Array.isArray(root.namespaces)
    ? root.namespaces.filter((value): value is string => typeof value === "string")
    : [];
  const routes = isRecord(root.routes) ? root.routes : {};
  if (input.search !== undefined && (typeof input.search !== "string" || input.search.trim() === "")) {
    throw new TypeError("search must be a non-blank string when provided.");
  }
  if (input.offset !== undefined && (!Number.isInteger(input.offset) || input.offset < 0)) {
    throw new TypeError("offset must be a non-negative integer when provided.");
  }
  if (input.limit !== undefined && (!Number.isSafeInteger(input.limit) || input.limit < 1)) {
    throw new TypeError("limit must be a positive safe integer when provided.");
  }
  const search = input.search?.trim().toLowerCase() ?? "";
  const offset = input.offset ?? 0;
  const limit = input.limit ?? 20;
  const matchingRoutes = Object.entries(routes)
    .map(([path, definition]): ApiRouteSummary => ({
      path,
      namespace: isRecord(definition) && typeof definition.namespace === "string" ? definition.namespace : null,
      methods: collectRouteMethods(definition),
    }))
    .filter(
      (route) =>
        search === "" ||
        route.path.toLowerCase().includes(search) ||
        route.namespace?.toLowerCase().includes(search) === true,
    )
    .sort((left, right) => left.path.localeCompare(right.path));

  return {
    namespaces,
    routes: matchingRoutes.slice(offset, offset + limit),
    total: matchingRoutes.length,
    offset,
    limit,
    hasMore: offset + limit < matchingRoutes.length,
  };
}

/** 校验并规范化目标站点裸域名，确保工具只能自行拼接 HTTPS 地址。 */
export function normalizeRestApiDomain(domain: unknown): string {
  if (typeof domain !== "string" || domain.trim() === "") {
    throw new TypeError("domain is required and must be a non-blank hostname such as example.com.");
  }

  const candidate = domain.trim().toLowerCase();
  if (
    candidate.length > 253 ||
    candidate.includes(":") ||
    candidate.includes("/") ||
    candidate.includes("?") ||
    candidate.includes("#") ||
    candidate.includes("@") ||
    candidate.includes("\\") ||
    !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*\.?$/.test(
      candidate,
    )
  ) {
    throw new TypeError(
      "domain must be a bare hostname without a protocol, port, credentials, path, query, or fragment.",
    );
  }
  return candidate.replace(/\.$/, "");
}

/** 校验 REST 路径并移除可选的 `wp-json/` 前缀，返回供 WordPress client 请求的相对路径。 */
export function normalizeApiRoutePath(apiPath: unknown): string {
  if (apiPath === undefined) {
    return "";
  }
  if (typeof apiPath !== "string" || apiPath.trim() === "") {
    throw new TypeError("apiPath must be a non-blank string when provided.");
  }

  let normalized = apiPath.trim().replace(/^\/+|\/+$/g, "");
  if (
    normalized === "" ||
    normalized.includes("%") ||
    normalized.includes("?") ||
    normalized.includes("#") ||
    normalized.includes("\\") ||
    normalized.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    throw new TypeError(
      "apiPath must be a safe unencoded REST path without a query, fragment, backslash, or dot segment.",
    );
  }
  if (normalized === "wp-json") {
    return "";
  }
  if (normalized.startsWith("wp-json/")) {
    normalized = normalized.slice("wp-json/".length);
  }
  return normalized;
}

/** 在发起请求前检查披露层级与筛选组合，避免无效输入触发下载或静默忽略筛选。 */
function validateDisclosureInput(input: ApiRouteInput, requestPath: string): void {
  if (input.detail !== undefined && !["overview", "full"].includes(input.detail)) {
    throw new TypeError("detail must be overview or full when provided.");
  }
  if (input.section !== undefined && !["routes", "arguments", "fields"].includes(input.section)) {
    throw new TypeError("section must be routes, arguments or fields.");
  }
  if (input.search !== undefined && (typeof input.search !== "string" || input.search.trim() === "")) {
    throw new TypeError("search must be a non-blank string when provided.");
  }
  if (input.offset !== undefined && (!Number.isInteger(input.offset) || input.offset < 0)) {
    throw new TypeError("offset must be a non-negative integer when provided.");
  }
  if (input.limit !== undefined && (!Number.isSafeInteger(input.limit) || input.limit < 1)) {
    throw new TypeError("limit must be a positive safe integer when provided.");
  }
  if (
    (input.section === "routes" && requestPath !== "") ||
    ((input.section === "arguments" || input.section === "fields") && requestPath === "")
  ) {
    throw new TypeError("routes requires the root index; arguments and fields require a specific apiPath.");
  }
  if (
    input.httpMethod !== undefined &&
    (input.section !== "arguments" || typeof input.httpMethod !== "string" || !/^[A-Za-z]+$/.test(input.httpMethod))
  ) {
    throw new TypeError("httpMethod requires section arguments and an HTTP method such as POST.");
  }
  if (
    input.names !== undefined &&
    ((input.section !== "arguments" && input.section !== "fields") ||
      !Array.isArray(input.names) ||
      input.names.length === 0 ||
      input.names.some((name) => typeof name !== "string" || name.trim() === ""))
  ) {
    throw new TypeError("names requires section arguments or fields and one or more non-blank exact names.");
  }
  if (
    requestPath !== "" &&
    input.section === undefined &&
    (input.search !== undefined || input.offset !== undefined || input.limit !== undefined)
  ) {
    throw new TypeError("Select section arguments or fields before filtering or paging a specific apiPath.");
  }
}

/** 仅在选定参数或字段分区后构建分页目录；完整模式保留所有原始约束，不截断嵌套定义。 */
function selectApiDefinitions(data: unknown, input: ApiRouteInput): unknown {
  const root = isRecord(data) ? data : {};
  const responseSchema = isRecord(root.schema) ? root.schema : {};
  const endpoints = Array.isArray(root.endpoints) ? root.endpoints.filter(isRecord) : [];
  const httpMethod = input.httpMethod?.toUpperCase();
  const entries =
    input.section === "fields"
      ? Object.entries(isRecord(responseSchema.properties) ? responseSchema.properties : {}).map(
          ([name, definition]) => ({ name, methods: [] as string[], definition }),
        )
      : endpoints.flatMap((endpoint) => {
          const methods = readStringArray(endpoint.methods);
          return httpMethod && !methods.includes(httpMethod)
            ? []
            : Object.entries(isRecord(endpoint.args) ? endpoint.args : {}).map(([name, definition]) => ({
                name,
                methods,
                definition,
              }));
        });
  if (httpMethod && !endpoints.some((endpoint) => readStringArray(endpoint.methods).includes(httpMethod))) {
    throw new TypeError(`No endpoint defines HTTP method ${httpMethod}.`);
  }
  const missing = input.names?.filter((name) => !entries.some((entry) => entry.name === name)) ?? [];
  if (missing.length > 0) {
    throw new TypeError(`Unknown ${input.section} names: ${missing.join(", ")}.`);
  }
  const search = input.search?.trim().toLowerCase() ?? "";
  const matching = entries.filter(
    (entry) => (!input.names || input.names.includes(entry.name)) && entry.name.toLowerCase().includes(search),
  );
  const offset = input.offset ?? 0;
  const limit = input.limit ?? 20;
  return {
    section: input.section,
    items: matching.slice(offset, offset + limit).map((entry) => ({
      name: entry.name,
      ...(input.section === "arguments" ? { methods: entry.methods } : {}),
      ...(input.detail === "full" ? { definition: entry.definition } : summarizeDefinition(entry.definition)),
    })),
    total: matching.length,
    offset,
    limit,
    hasMore: offset + limit < matching.length,
  };
}

/** 提取参数和响应字段的主要约束，不展开嵌套对象或数组定义。 */
function summarizeDefinition(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};
  const keys = [
    "type",
    "description",
    "required",
    "readonly",
    "format",
    "context",
    "minimum",
    "maximum",
    "minLength",
    "maxLength",
    "pattern",
  ];
  return {
    ...Object.fromEntries(keys.filter((key) => Object.hasOwn(value, key)).map((key) => [key, value[key]])),
    ...(Array.isArray(value.enum) ? { enum: value.enum.slice(0, 20), enumCount: value.enum.length } : {}),
    ...(isRecord(value.properties) ? { propertyCount: Object.keys(value.properties).length } : {}),
    ...(isRecord(value.items) ? { itemType: value.items.type } : {}),
  };
}

/** 默认仅披露 namespace、方法及条目数量；下一层目录和完整约束由调用方显式选择。 */
function describeApiOverview(data: unknown, input: ApiRouteInput, requestPath: string): unknown {
  const root = isRecord(data) ? data : {};
  if (requestPath === "") {
    if (
      input.section === "routes" ||
      input.search !== undefined ||
      input.offset !== undefined ||
      input.limit !== undefined
    ) {
      const { namespaces: _namespaces, ...directory } = summarizeApiRouteIndex(data, {
        ...input,
        limit: input.limit ?? 20,
      });
      return directory;
    }
    return {
      namespaces: readStringArray(root.namespaces),
      routeCount: isRecord(root.routes) ? Object.keys(root.routes).length : 0,
    };
  }
  const endpoints = Array.isArray(root.endpoints) ? root.endpoints.filter(isRecord) : [];
  const responseSchema = isRecord(root.schema) ? root.schema : {};
  return {
    namespace: typeof root.namespace === "string" ? root.namespace : null,
    methods: [...new Set([...readStringArray(root.methods), ...collectRouteMethods(root)])].sort(),
    endpoints: endpoints.map((endpoint) => ({
      methods: readStringArray(endpoint.methods),
      argumentCount: isRecord(endpoint.args) ? Object.keys(endpoint.args).length : 0,
    })),
    fieldCount: isRecord(responseSchema.properties) ? Object.keys(responseSchema.properties).length : 0,
  };
}

/** 实时读取匿名或认证 REST 元数据，在 MCP 内完成筛选、摘要及嵌套定义提取。 */
export async function getApiRoute(client: WordPressClient, input: ApiRouteInput): Promise<ApiRouteResult> {
  const authenticated = input.client !== undefined;
  const domain = authenticated ? new URL(client.siteUrl).hostname : normalizeRestApiDomain(input.domain);
  const requestPath = normalizeApiRoutePath(input.apiPath);
  validateDisclosureInput(input, requestPath);
  if (
    input.propertyPath !== undefined &&
    (!Array.isArray(input.propertyPath) ||
      input.propertyPath.length < 1 ||
      input.propertyPath.length > 20 ||
      input.propertyPath.some(
        (key) => typeof key !== "string" || !key || ["__proto__", "constructor", "prototype"].includes(key),
      ) ||
      input.names?.length !== 1 ||
      input.detail !== "full" ||
      !["fields", "arguments"].includes(input.section ?? ""))
  ) {
    throw new TypeError(
      "propertyPath requires one name, fields/arguments and full=true; use 1 to 20 safe property names.",
    );
  }
  const apiPath = requestPath === "" ? "wp-json" : `wp-json/${requestPath}`;
  const method = requestPath === "" ? "GET" : "OPTIONS";
  const { discovery } = createWordPress(client).native;
  const response =
    method === "GET"
      ? await discovery.index({ authenticated })
      : await discovery.schema(requestPath, { authenticated });
  const detail = input.detail ?? "overview";
  const selected = input.section === "arguments" || input.section === "fields";
  return {
    mode: authenticated ? "authenticated" : "anonymous",
    domain,
    apiPath,
    /** 直接使用 SDK 解析后的实际地址，兼容查询参数模式和自定义 REST 前缀。 */
    url: response.url,
    method,
    detail,
    schema: selected
      ? selectNestedDefinitions(selectApiDefinitions(response.data, input), input.propertyPath)
      : input.section === "routes"
        ? describeApiOverview(response.data, input, requestPath)
        : detail === "overview"
          ? describeApiOverview(response.data, input, requestPath)
          : response.data,
  };
}

/** 精确返回嵌套字段完整定义，同时保留祖先约束，避免省略 required、枚举或重复组边界。 */
function selectNestedDefinitions(selection: unknown, path: string[] | undefined): unknown {
  if (!path) return selection;
  const result = selection as { items: Array<{ definition: unknown }> };
  if (result.items.length !== 1)
    throw new TypeError("propertyPath must select exactly one definition; remove conflicting filters or pagination.");
  return {
    ...result,
    items: result.items.map((entry) => {
      let definition = entry.definition;
      const ancestors: Record<string, unknown>[] = [];
      for (const key of path) {
        if (!isRecord(definition)) throw new TypeError("Invalid nested definition.");
        const { properties: _properties, items, ...constraints } = definition;
        ancestors.push(constraints);
        if (definition.type === "array") {
          if (!isRecord(items)) throw new TypeError("Array schema has no object items.");
          const { properties: _itemProperties, ...itemConstraints } = items;
          ancestors.push(itemConstraints);
          definition = items;
        }
        const properties = isRecord(definition) && isRecord(definition.properties) ? definition.properties : {};
        if (!Object.hasOwn(properties, key)) throw new TypeError(`Unknown nested property: ${key}.`);
        definition = properties[key];
      }
      return { ...entry, propertyPath: path, ancestors, definition };
    }),
  };
}
