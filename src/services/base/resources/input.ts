import { getResourceTargetConfig } from "./definitions.js";
import type { PostBody, TermBody } from "@jellydai/wp-ts-sdk/includes";
import { resolveContentInput } from "../../support/files/content.js";
import { convertHtmlToGutenberg } from "../../support/content-utils/gutenberg.js";
import { readJsonObjectFile } from "../../support/files/json.js";
import { isJsonObject } from "../../support/objects.js";
import { assertResourceBodyFields } from "./write-fields.js";
import { resourceName, type ResourceTarget } from "./definitions.js";
import { type PostResourceBodyInput, type TaxonomyResourceBodyInput } from "./types.js";
/** 文件读取和区块转换前的业务输入。 */
export type AnyResourceBodyInput = Partial<PostResourceBodyInput & TaxonomyResourceBodyInput>;
/** 解析内联或文件形式的 WordPress REST meta。 */
async function resolveResourceMeta(input: AnyResourceBodyInput): Promise<Record<string, unknown> | undefined> {
  if (input.meta !== undefined && input.metaFile !== undefined) {
    throw new Error("Provide either meta or metaFile, not both.");
  }
  if (input.meta !== undefined) {
    if (!isJsonObject(input.meta)) {
      throw new Error("meta must be a JSON object.");
    }
    return input.meta;
  }
  if (input.metaFile === undefined) {
    return undefined;
  }
  return readJsonObjectFile(input.metaFile, { label: "Meta file" });
}

/** 先校验工具字段与目标能力，再读取本地文件并生成原生写入数据。 */
export async function prepareResourceData(
  target: ResourceTarget,
  bodyInput: AnyResourceBodyInput,
  config = getResourceTargetConfig(target),
): Promise<PostBody & TermBody> {
  const { contentFile, metaFile, gutenberg, ...inline } = bodyInput;
  if (gutenberg !== undefined && typeof gutenberg !== "boolean") throw new TypeError("gutenberg must be a boolean.");
  if (target.type === "taxonomy" && (contentFile !== undefined || gutenberg !== undefined))
    throw new Error("Fields are not supported for " + resourceName(target) + ": contentFile, gutenberg.");
  const data = { ...inline };
  assertResourceBodyFields(config, data);
  if (metaFile !== undefined || inline.meta !== undefined) data.meta = await resolveResourceMeta(bodyInput);
  if (data.meta) config.metaHooks?.validateMeta?.(data.meta);
  if (target.type === "post") {
    const content = await resolveContentInput({ content: inline.content, contentFile });
    if (content !== undefined) data.content = gutenberg ? convertHtmlToGutenberg(content) : content;
  }
  return data;
}
