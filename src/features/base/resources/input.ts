import type {
  PostResourceBodyInput as NativePost,
  TaxonomyResourceBodyInput as NativeTerm,
} from "../../../includes/rest/types.js";
import { resolveContentInput } from "../../support/files/content.js";
import { convertHtmlToGutenberg } from "../../support/content-utils/gutenberg.js";
import { readJsonObjectFile } from "../../support/files/json.js";
import { isJsonObject } from "../../../includes/objects.js";
import { assertResourceBodyFields } from "../../../includes/rest/validation.js";
import { resourceName, type ResourceTarget } from "./definitions.js";
import { postKeys, termKeys, type PostResourceBodyInput, type TaxonomyResourceBodyInput } from "./types.js";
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
): Promise<NativePost & NativeTerm> {
  const { contentFile, metaFile, gutenberg, ...inline } = bodyInput;
  if (target.type === "taxonomy" && (contentFile !== undefined || gutenberg !== undefined))
    throw new Error("Fields are not supported for " + resourceName(target) + ": contentFile, gutenberg.");
  const mapping: Record<string, string> = target.type === "post" ? postKeys : termKeys;
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(inline)) {
    if (!Object.hasOwn(mapping, key))
      throw new Error("Fields are not supported for " + resourceName(target) + ": " + key + ".");
    if (value !== undefined) data[mapping[key]] = value;
  }
  assertResourceBodyFields(target, data);
  if (metaFile !== undefined || inline.meta !== undefined) data.meta_input = await resolveResourceMeta(bodyInput);
  if (target.type === "post") {
    const content = await resolveContentInput({ content: inline.content, contentFile });
    if (content !== undefined) data.post_content = gutenberg ? convertHtmlToGutenberg(content) : content;
  }
  return data;
}
