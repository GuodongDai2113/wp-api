import { createController, type MediaItem } from "@jellydai/wp-ts-sdk/includes";
import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";
import type { MediaUploadPayload } from "./service.js";
import { isJsonObject, nativeFields } from "../../support/objects.js";

/** 仅在 SDK 专用接口未开放字段投影或别名更新时使用原生字段控制器。 */
export function mediaController(client: WordPressClient) {
  return createController(client, {
    /** 使用站点的媒体集合。 */ route: "media",
    /** 仅供字段投影和别名更新。 */ methods: ["GET", "POST"],
    /** 媒体筛选条件由 SDK 编码。 */ queryFields: {
      /** 媒体大类。 */ mediaType: "media_type",
      /** 具体内容类型。 */ mimeType: "mime_type",
    },
  });
}

/** 把 SDK 媒体和嵌套缩略图字段还原为 MCP 使用的 REST 名称。 */
export function nativeMedia(item: MediaItem): MediaUploadPayload {
  const result = nativeFields(item, [
    "sourceUrl",
    "mimeType",
    "mediaType",
    "altText",
    "mediaDetails",
    "missingImageSizes",
    "editRoot",
    "generateSubSizes",
    "convertFormat",
  ]);
  const details = item.mediaDetails;
  if (isJsonObject(details) && isJsonObject(details.sizes)) {
    result.media_details = {
      ...details,
      /** 仅还原缩略图地址和类型。 */
      sizes: Object.fromEntries(
        Object.entries(details.sizes).map(([key, size]) => [key, nativeFields(size, ["sourceUrl", "mimeType"])]),
      ),
    };
  }
  return result;
}
