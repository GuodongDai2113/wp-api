import { WordPressClient } from "@jellydai/wp-ts-sdk/client";

/** 校验业务站点地址不含查询或片段，并复用 SDK 的规范化规则。 */
export function normalizeClientSiteUrl(value: string): string {
  return new WordPressClient({ baseUrl: value }).siteUrl;
}
