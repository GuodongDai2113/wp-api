import type { WordPressClient } from "../../../core/index.js";

/** 站点设置更新输入；字段名称及类型由目标站点的 REST 模式决定。 */
export interface SettingsUpdateInput {
  /** 仅包含要修改的设置，保留空字符串、零、false、null 和嵌套 JSON 原值。 */
  data: Record<string, unknown>;
}

/** 读取当前连接有权限访问的全部 REST 站点设置，不缓存认证结果。 */
export async function querySettings(client: WordPressClient): Promise<Record<string, unknown>> {
  const response = await client.request<Record<string, unknown>>({ method: "GET", path: "wp/v2/settings" });
  return response.data;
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
  const response = await client.request<Record<string, unknown>>({
    method: "POST",
    path: "wp/v2/settings",
    body: input.data,
  });
  return response.data;
}
