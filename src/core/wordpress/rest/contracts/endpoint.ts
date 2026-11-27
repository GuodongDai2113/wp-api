/** API 端点定义，用于将业务服务与具体路径解耦。 */
/** WordPress REST 端点契约。 */
export interface EndpointDefinition {
  /** REST 命名空间，例如 wp/v2 或 jelly/v1。 */
  namespace: string;
  /** 命名空间下的资源路径。 */
  path: string;
}

/** 构建端点路径时允许使用的路径参数值。 */
export type EndpointParameter = string | number;

/** WordPress REST 端点契约。 */
