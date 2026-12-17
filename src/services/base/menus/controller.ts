import { createController } from "@jellydai/wp-ts-sdk/includes";
import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";

/** 专用菜单项接口不支持自定义元数据和字段投影，使用 SDK 控制器保留原生字段。 */
export function menuItems(client: WordPressClient) {
  return createController(client, {
    /** 经典导航菜单项集合。 */ route: "menu-items",
    /** 仅读取或提交元数据，删除交由 SDK 专用接口处理。 */ methods: ["GET", "POST"],
  });
}
