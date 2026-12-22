import { createWordPress } from "@jellydai/wp-ts-sdk/includes";
import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";
import { isJsonObject } from "../../support/objects.js";

/** 站点设置更新输入；字段名称及类型由目标站点的 REST 模式决定。 */
export interface SettingsUpdateInput {
  /** 仅包含要修改的设置，保留空字符串、零、false、null 和嵌套 JSON 原值。 */
  data: Record<string, unknown>;
}

/** 原生接口保留插件字段，仍须确认站点返回设置对象。 */
function settingsData(data: unknown): Record<string, unknown> {
  if (!isJsonObject(data)) throw new TypeError("Expected a REST object.");
  return data;
}

/** 读取当前连接有权限访问的全部 REST 站点设置，不缓存认证结果。 */
export async function querySettings(client: WordPressClient): Promise<Record<string, unknown>> {
  return settingsData((await createWordPress(client).native.settings.get()).data);
}

/** 校验更新对象并提交指定设置；直接返回远端结果，不根据输入推断保存成功。 */
export async function updateSettings(
  client: WordPressClient,
  input: SettingsUpdateInput,
): Promise<Record<string, unknown>> {
  if (!isJsonObject(input.data) || !Object.values(input.data).some((value) => value !== undefined)) {
    throw new TypeError("Settings update requires a non-empty data object.");
  }
  return settingsData((await createWordPress(client).native.settings.update(input.data)).data);
}
