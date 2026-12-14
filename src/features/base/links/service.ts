import {
  addLinkToContent,
  listLinksInContent,
  removeLinkFromContent,
  updateLinkInContent,
  type ContentLinkEntry,
} from "../../support/content-utils/links.js";
import { extractPostContent, isSafeLinkHref } from "./validation.js";
import type { WordPressClient } from "../../../core/index.js";
import { getResourceConfig, type PostResourceName } from "../resources/definitions.js";
import { assertPositiveId } from "../../support/validation.js";
import type { WordPressResourceEntity } from "../resources/service.js";

/** 链接工具接收的 MCP 风格输入。 */
export interface LinkInput {
  /** 列表动作的零基偏移，默认 0。 */
  offset?: number;
  /** 列表动作最多返回的条数，1～100，默认 20。 */
  limit?: number;
  /** 要操作的已注册内容资源。 */
  resource: PostResourceName;
  /** 要执行的链接动作。 */
  action: "list" | "add" | "update" | "remove";
  /** 要读取或更新的正安全整数资源 ID。 */
  id: number;
  /** 添加动作的匹配文本，或更新和移除动作的可选锚文本过滤条件。 */
  text?: string;
  /** 添加动作的目标地址，或更新和移除动作定位的现有地址。 */
  href?: string;
  /** 更新动作写入的新目标地址。 */
  newHref?: string;
  /** 更新动作写入的新锚文本。 */
  newText?: string;
}

/** 正文链接查询工具输入。 */
export type LinkQueryInput = Omit<LinkInput, "action" | "newHref" | "newText">;

/** 正文链接替换工具输入，operation 保留新增、替换和移除能力。 */
export type LinkReplaceInput = Omit<LinkInput, "action" | "offset" | "limit"> & {
  /** 正文链接写入操作。 */
  operation: "add" | "update" | "remove";
};

/** 链接工具返回的稳定结构。 */
export interface LinkPayload {
  /** 已注册内容资源 ID。 */
  id: number;
  /** 实际操作的资源名称。 */
  resource: PostResourceName;
  /** 实际执行的链接动作。 */
  action: "links.list" | "links.add" | "links.update" | "links.remove";
  /** 是否实际更新了资源正文。 */
  updated: boolean;
  /** 链接操作结果状态。 */
  status: "listed" | "updated" | "not_found" | "skipped_existing_link";
  /** 被匹配的文本。 */
  text?: string;
  /** 原链接或新增链接的目标地址。 */
  href?: string;
  /** 更新后的链接目标地址。 */
  newHref?: string;
  /** 更新后的锚文本。 */
  newText?: string;
  /** 实际修改的链接数量。 */
  replacements: number;
  /** 列表动作返回的全部链接。 */
  links?: ContentLinkEntry[];
  /** 筛选后的总链接数，仅列表分页模式返回。 */
  total?: number;
  /** 实际续读偏移，读取结束时为 null。 */
  nextOffset?: number | null;
}

/** 返回 post 类型资源的 WordPress REST route，并拒绝非 post 类型资源。 */
function getPostResourceRoute(resource: PostResourceName): string {
  const config = getResourceConfig(resource);
  if (config.type !== "post") {
    throw new Error(`Link tool requires a registered post resource: ${String(resource)}.`);
  }
  return config.route;
}

/** 列出、添加、更新或移除已注册内容资源正文中的链接。 */
export async function manageLink(client: WordPressClient, input: LinkInput): Promise<LinkPayload> {
  if (!["list", "add", "update", "remove"].includes(input.action)) {
    throw new TypeError("Link action must be list, add, update, or remove.");
  }
  for (const field of ["text", "href", "newText", "newHref"] as const) {
    if (input[field] !== undefined && typeof input[field] !== "string") {
      throw new TypeError(`Link ${field} must be a string.`);
    }
  }
  assertPositiveId(input.id, "Resource id");
  const route = getPostResourceRoute(input.resource);
  if ((input.offset !== undefined || input.limit !== undefined) && input.action !== "list")
    throw new TypeError("offset/limit are only supported for link list.");
  const offset = input.offset ?? 0;
  const limit = input.limit ?? Number.MAX_SAFE_INTEGER;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1)
    throw new TypeError("Invalid link offset/limit.");
  if (input.action === "add" && (!input.text || !input.href)) {
    throw new Error("Link add requires text and href.");
  }
  if ((input.action === "update" || input.action === "remove") && !input.href) {
    throw new Error(`Link ${input.action} requires href.`);
  }
  if (input.action === "update" && input.newHref === undefined && input.newText === undefined) {
    throw new Error("Link update requires newHref or newText.");
  }

  for (const href of [input.href, input.newHref].filter((value): value is string => value !== undefined)) {
    if (!isSafeLinkHref(href)) {
      throw new Error("Link href must be an HTTP(S) URL or a relative URL without control characters.");
    }
  }

  const entity = await client
    .request<WordPressResourceEntity>({
      method: "GET",
      path: `wp/v2/${route}/${input.id}`,
      query: { context: "edit", _fields: "id,content" },
    })
    .then((response) => response.data);
  const content = extractPostContent(entity);
  if (input.action === "list") {
    const links = listLinksInContent(content).filter(
      (link) =>
        (input.href === undefined || link.href === input.href) &&
        (input.text === undefined || link.text === input.text),
    );
    return {
      id: input.id,
      resource: input.resource,
      action: "links.list",
      updated: false,
      status: "listed",
      replacements: 0,
      links: links.slice(offset, offset + limit),
      total: links.length,
      nextOffset: offset + limit < links.length ? offset + limit : null,
    };
  }

  const result =
    input.action === "add"
      ? addLinkToContent(content, { text: input.text as string, href: input.href as string })
      : input.action === "update"
        ? updateLinkInContent(content, {
            href: input.href as string,
            text: input.text,
            newHref: input.newHref,
            newText: input.newText,
          })
        : removeLinkFromContent(content, { href: input.href as string, text: input.text });

  if (result.updated) {
    await client
      .request<unknown>({
        method: "POST",
        path: `wp/v2/${route}/${input.id}`,
        body: { content: result.content },
        query: { _fields: "id" },
      })
      .then((response) => response.data);
  }
  return {
    id: input.id,
    resource: input.resource,
    action: `links.${input.action}`,
    updated: result.updated,
    status: result.status,
    text: input.text,
    href: input.href,
    newHref: input.newHref,
    newText: input.newText,
    replacements: result.replacements,
  };
}

/** 查询已注册内容资源正文中的链接。 */
export async function queryLinks(client: WordPressClient, input: LinkQueryInput): Promise<LinkPayload> {
  return manageLink(client, { ...input, action: "list" });
}

/** 新增、替换或移除已注册内容资源正文中的链接。 */
export async function replaceLinks(client: WordPressClient, input: LinkReplaceInput): Promise<LinkPayload> {
  return manageLink(client, { ...input, action: input.operation });
}
