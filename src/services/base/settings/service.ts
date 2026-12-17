import { createController } from "@jellydai/wp-ts-sdk/includes";
import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";

/** 站点设置更新输入；字段名称及类型由目标站点的 REST 模式决定。 */
export interface SettingsUpdateInput {
  /** 仅包含要修改的设置，保留空字符串、零、false、null 和嵌套 JSON 原值。 */
  data: Record<string, unknown>;
}

/** 工具直接接受站点原生字段及插件选项，使用 SDK 控制器保留键名和显式空值。 */
function settings(client: WordPressClient) {
  return createController(client, {
    /** 站点设置集合。 */ route: "settings",
    /** 仅允许读取和局部更新。 */ methods: ["GET", "POST"],
  });
}

/** 读取当前连接有权限访问的全部 REST 站点设置，不缓存认证结果。 */
export async function querySettings(client: WordPressClient): Promise<Record<string, unknown>> {
  return settings(client).get<Record<string, unknown>>();
}

/** 校验更新对象并提交指定设置；直接返回远端结果，不根据输入推断保存成功。 */
export async function updateSettings(
  client: WordPressClient,
  input: SettingsUpdateInput,
): Promise<Record<string, unknown>> {
  if (
    typeof input.data !== "object" ||
    input.data === null ||
    Array.isArray(input.data) ||
    Object.keys(input.data).length === 0
  ) {
    throw new TypeError("Settings update requires a non-empty data object.");
  }
  return settings(client).post<Record<string, unknown>>(input.data);
}
