import { createController } from "@jellydai/wp-ts-sdk/includes";
import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";

/** 菜单树和概览只读取指定的原生字段。 */
export function menuItems(client: WordPressClient) {
  return createController(client, {
    /** 经典导航菜单项集合。 */ route: "menu-items",
    /** 单项写入由 SDK 专用接口处理。 */ methods: ["GET"],
  });
}
