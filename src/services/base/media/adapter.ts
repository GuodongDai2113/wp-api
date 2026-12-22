import { createController, type MediaItem } from "@jellydai/wp-ts-sdk/includes";
import type { WordPressClient } from "@jellydai/wp-ts-sdk/client";
import type { MediaUploadPayload } from "./service.js";
import { isJsonObject, nativeFields } from "../../support/objects.js";

/** 投影查询可省略附件编号，使用控制器读取原生字段。 */
export function mediaController(client: WordPressClient) {
  return createController(client, {
    /** 使用站点的媒体集合。 */ route: "media",
    /** 仅供字段投影。 */ methods: ["GET"],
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
