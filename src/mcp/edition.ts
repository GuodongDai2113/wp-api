import { registerExtensionDefinitions } from "../services/base/extension-scope.js";
import type { ToolDefinition } from "./registry/definition.js";
import { installTools } from "./registry/index.js";

/** 已安装扩展的只读快照，公开命令默认不安装任何扩展。 */
export let EXTENSION_NAMES: readonly string[] = Object.freeze([]);
/** 扩展提供工具、资源或模式，宿主统一限定其可见范围。 */
export interface WpApiExtension {
  /** 启动参数使用的唯一标识。 */ name: string;
  /** 此扩展独有的 MCP 工具。 */ tools?: readonly ToolDefinition[];
  /** 创建服务前同步注册资源与模式。 */ setup?: () => void;
}
/** 由宿主显式装配可信扩展，不扫描文件或加载外部模块。 */
export function registerWpApiExtension({ name, tools = [], setup }: WpApiExtension) {
  if (!/^[a-z][a-z0-9_-]*$/.test(name) || EXTENSION_NAMES.includes(name))
    throw new TypeError("Invalid or duplicate extension: " + name);
  if (setup?.constructor.name === "AsyncFunction") throw new TypeError("Extension setup must be synchronous.");
  const owned = tools.map((tool) => {
    if (!/^wp_[a-z0-9_]+$/.test(tool.name) || (tool.extension !== undefined && tool.extension !== name))
      throw new TypeError("Invalid extension tool: " + tool.name);
    return { ...tool, /** 统一绑定工具所属扩展。 */ extension: name };
  });
  installTools(owned, () => registerExtensionDefinitions(name, () => setup?.()));
  EXTENSION_NAMES = Object.freeze([...EXTENSION_NAMES, name]);
}
