import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";

import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";
import type { WpApiToolContext, WpApiToolInput } from "../types.js";
import type { resourceSchemas } from "../schemas/resources.js";
import type { EXTENSION_NAMES } from "../extensions.js";

/** 每个工具的协议元数据与执行策略，动态参数在服务装配时生成。 */
interface Metadata {
  /** 对外稳定的协议名称。 */
  name: string;
  /** 客户端显示的标题。 */
  title: string;
  /** 供模型选择工具及判断副作用的说明。 */
  description: string;
  /** 标识读写、破坏性、幂等性及外部交互。 */
  annotations: ToolAnnotations;
  /** 省略表示所有实例都提供的基础能力。 */
  extension?: (typeof EXTENSION_NAMES)[number];
  /** 指定执行前需要校验的本地文件，列表导出仅在 list 操作时生效。 */
  localPath?: "file" | "jsonFile" | "listOutput";
  /** 共用资源服务的写入动作，用于生成回执及判定批量失败。 */
  resourceMutation?: "upsert" | "delete";
  /** 将领域返回值中的部分失败或未知写入状态映射为协议错误。 */
  executionError?: (data: Record<string, unknown>) => boolean;
  /** 只有查询工具暴露查找和详情参数，domain 表示领域服务也需要读取详情级别。 */
  query?: "standard" | "domain";
  /** 在当前拓展作用域内构造工具专属参数。 */
  inputSchema: (resources: ReturnType<typeof resourceSchemas>) => z.ZodRawShape;
}

/** 连接方式决定处理函数是否必须接收已解析的客户端。 */
export type ToolDefinition = Metadata &
  (
    | {
        /** 本地工具不读取远端连接。 */
        connection: "local";
        /** 基于本地配置或模式目录处理请求。 */
        handler: (input: WpApiToolInput, context: WpApiToolContext) => unknown;
      }
    | {
        /** 远端业务使用保存的连接，路由查询还可使用匿名连接。 */
        connection: "authenticated" | "public-or-authenticated";
        /** 使用已解析的客户端调用领域服务。 */
        handler: (client: WordPressClient, input: WpApiToolInput, context: WpApiToolContext) => unknown;
      }
  );

/** 将协议对象适配到领域服务的输入类型，具体操作约束仍由各服务校验。 */
export function remote<Input>(service: (client: WordPressClient, input: Input) => unknown) {
  return (client: WordPressClient, input: WpApiToolInput) => service(client, input as Input);
}

/** 显式分派整次写入，避免把批量创建文件中的来源编号误当成更新目标。 */
export function upsert(
  create: (client: WordPressClient, input: WpApiToolInput) => unknown,
  update: (client: WordPressClient, input: WpApiToolInput) => unknown,
) {
  return (client: WordPressClient, input: WpApiToolInput) => {
    const { operation, ...args } = input;
    if (operation === "update") return update(client, args);
    if (operation !== "create") throw new TypeError("Upsert requires operation=create or update.");
    if (args.id !== undefined) throw new TypeError("Omit id for create.");
    return create(client, args);
  };
}
