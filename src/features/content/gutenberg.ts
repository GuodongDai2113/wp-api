import {
  html as parse5Html,
  parse,
  parseFragment,
  serialize,
  type DefaultTreeAdapterTypes
} from "parse5";

/** HTML void 元素集合，用于识别不需要闭合标签的节点。 */
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr"
]);

/** 可直接映射为 Gutenberg 块的顶层 HTML 标签集合。 */
const BLOCK_TAGS = new Set([
  "blockquote",
  "div",
  "figure",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "img",
  "ol",
  "p",
  "pre",
  "table",
  "ul"
]);

/** 允许保留的文章 HTML 标签，与当前转换器支持的块级和行内内容范围一致。 */
const ALLOWED_HTML_TAGS = new Set([
  "a",
  "abbr",
  "b",
  "blockquote",
  "br",
  "caption",
  "cite",
  "code",
  "dd",
  "del",
  "div",
  "dl",
  "dt",
  "em",
  "figcaption",
  "figure",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "ins",
  "kbd",
  "li",
  "mark",
  "ol",
  "p",
  "pre",
  "q",
  "s",
  "samp",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "u",
  "ul",
  "var"
]);

/** 必须连同子节点一起删除的活动内容、嵌入内容和表单标签。 */
const DROP_WITH_CONTENT_TAGS = new Set([
  "applet",
  "base",
  "button",
  "embed",
  "form",
  "iframe",
  "input",
  "link",
  "math",
  "meta",
  "noscript",
  "object",
  "option",
  "script",
  "select",
  "style",
  "svg",
  "template",
  "textarea"
]);

/** 所有允许标签都可以保留的通用、非活动 HTML 属性。 */
const GLOBAL_ALLOWED_ATTRIBUTES = new Set([
  "align",
  "class",
  "dir",
  "id",
  "lang",
  "role",
  "title"
]);

/** 各标签额外允许保留的语义属性。 */
const TAG_ALLOWED_ATTRIBUTES: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  a: new Set(["download", "href", "hreflang", "rel", "target", "type"]),
  blockquote: new Set(["cite"]),
  del: new Set(["cite", "datetime"]),
  img: new Set(["alt", "decoding", "fetchpriority", "height", "loading", "sizes", "src", "srcset", "width"]),
  ins: new Set(["cite", "datetime"]),
  li: new Set(["value"]),
  ol: new Set(["reversed", "start", "type"]),
  q: new Set(["cite"]),
  table: new Set(["summary"]),
  td: new Set(["colspan", "headers", "rowspan"]),
  th: new Set(["abbr", "colspan", "headers", "rowspan", "scope"]),
  time: new Set(["datetime"])
});

/** WordPress `wp_allowed_protocols()` 默认允许在 HTML 属性中使用的 URL 协议。 */
const ALLOWED_URL_PROTOCOLS = new Set([
  "fax",
  "feed",
  "ftp",
  "ftps",
  "gopher",
  "http",
  "https",
  "irc",
  "irc6",
  "ircs",
  "mailto",
  "mms",
  "news",
  "nntp",
  "rtsp",
  "sms",
  "svn",
  "tel",
  "telnet",
  "urn",
  "webcal",
  "xmpp"
]);

/** 需要执行 URL 协议校验的标签属性组合。 */
const URL_ATTRIBUTES = new Set(["a.href", "blockquote.cite", "del.cite", "img.src", "ins.cite", "q.cite"]);

/** 判断 parse5 子节点是否是 HTML 元素。 */
function isElementNode(node: DefaultTreeAdapterTypes.ChildNode): node is DefaultTreeAdapterTypes.Element {
  return "tagName" in node;
}

/** 判断 parse5 子节点是否是纯文本节点。 */
function isTextNode(node: DefaultTreeAdapterTypes.ChildNode): node is DefaultTreeAdapterTypes.TextNode {
  return node.nodeName === "#text";
}

/** 在 parse5 节点树中递归查找第一个指定标签元素。 */
function findElementByTag(
  parent: DefaultTreeAdapterTypes.ParentNode,
  tagName: string
): DefaultTreeAdapterTypes.Element | undefined {
  for (const child of parent.childNodes) {
    if (!isElementNode(child)) {
      continue;
    }
    if (child.tagName === tagName) {
      return child;
    }
    const nested = findElementByTag(child, tagName);
    if (nested) {
      return nested;
    }
  }
  return undefined;
}

/** 判断属性名是否属于显式允许的通用属性、标签属性或 ARIA 属性。 */
function isAllowedAttribute(tagName: string, attributeName: string): boolean {
  return GLOBAL_ALLOWED_ATTRIBUTES.has(attributeName)
    || TAG_ALLOWED_ATTRIBUTES[tagName]?.has(attributeName) === true
    || /^aria-[a-z0-9_-]+$/.test(attributeName);
}

/** 判断 URL 是否使用 WordPress 允许的协议，或属于相对 URL、锚点和查询字符串。 */
function isAllowedUrl(value: string): boolean {
  const normalized = value.trim().replace(/[\u0000-\u0020\u007f-\u009f]/g, "");
  if (!normalized) {
    return true;
  }
  const scheme = normalized.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
  return scheme === undefined || ALLOWED_URL_PROTOCOLS.has(scheme);
}

/** 判断响应式图片 srcset 中的每个候选 URL 是否都使用允许协议。 */
function isAllowedSrcset(value: string): boolean {
  return value.split(",").every((candidate) => {
    const url = candidate.trim().split(/\s+/, 1)[0] ?? "";
    return url.length > 0 && isAllowedUrl(url);
  });
}

/** 按标签和协议允许列表过滤单个 HTML 元素的属性。 */
function sanitizeElementAttributes(element: DefaultTreeAdapterTypes.Element): void {
  element.attrs = element.attrs.filter((attribute) => {
    const attributeName = attribute.name.toLowerCase();
    if (!isAllowedAttribute(element.tagName, attributeName)) {
      return false;
    }
    if (attributeName === "srcset") {
      return isAllowedSrcset(attribute.value);
    }
    if (URL_ATTRIBUTES.has(`${element.tagName}.${attributeName}`)) {
      return isAllowedUrl(attribute.value);
    }
    return true;
  });
}

/** 递归清理子节点：保留允许元素，展开普通未知元素，并删除活动内容及注释。 */
function sanitizeChildNodes(parent: DefaultTreeAdapterTypes.ParentNode): void {
  const sanitizedChildren: DefaultTreeAdapterTypes.ChildNode[] = [];

  for (const child of parent.childNodes) {
    if (isTextNode(child)) {
      child.parentNode = parent;
      sanitizedChildren.push(child);
      continue;
    }
    if (!isElementNode(child)) {
      continue;
    }

    const tagName = child.tagName.toLowerCase();
    const isHtmlElement = child.namespaceURI === parse5Html.NS.HTML;
    if (!isHtmlElement || DROP_WITH_CONTENT_TAGS.has(tagName)) {
      continue;
    }

    sanitizeChildNodes(child);
    if (ALLOWED_HTML_TAGS.has(tagName)) {
      sanitizeElementAttributes(child);
      child.parentNode = parent;
      sanitizedChildren.push(child);
      continue;
    }

    for (const grandchild of child.childNodes) {
      if ("parentNode" in grandchild) {
        grandchild.parentNode = parent;
      }
      sanitizedChildren.push(grandchild);
    }
  }

  parent.childNodes = sanitizedChildren;
}

/** 使用 HTML5 解析器和明确允许列表清理待转换的文章 HTML。 */
function sanitizeHtmlFragment(source: string): string {
  if (/<(?:!doctype|html|head|body)\b/i.test(source)) {
    const document = parse(source);
    const body = findElementByTag(document, "body");
    if (body) {
      sanitizeChildNodes(body);
      return serialize(body).trim();
    }
    sanitizeChildNodes(document);
    return serialize(document).trim();
  }

  const fragment = parseFragment(source);
  sanitizeChildNodes(fragment);
  return serialize(fragment).trim();
}

/** HTML 顶层节点的最小表示，用于在不引入 DOM 依赖的情况下转换内容。 */
interface HtmlNode {
  /** 节点标签名；纯文本节点使用空字符串。 */
  tag: string;
  /** 节点原始 HTML 或文本内容。 */
  raw: string;
  /** 节点是否为纯文本或行内内容合并后的文本节点。 */
  text: boolean;
}

/** Gutenberg 列表块的 JSON 属性集合。 */
interface ListBlockAttributes {
  /** 有序列表标记；只有 ol 需要设置。 */
  ordered?: boolean;
  /** 有序列表起始序号。 */
  start?: number;
  /** 有序列表编号类型。 */
  type?: string;
  /** 有序列表是否倒序。 */
  reversed?: boolean;
}

/** 将普通文章 HTML 字符串转换为 WordPress Gutenberg 区块标记。 */
export function convertHtmlToGutenberg(html: string): string {
  if (typeof html !== "string" || !html.trim()) {
    return "";
  }

  const bodyHtml = sanitizeHtmlFragment(html);
  const nodes = readTopLevelNodes(bodyHtml);
  return nodes
    .map(convertNodeToBlock)
    .filter(Boolean)
    .join("\n\n");
}

/** 读取 HTML 片段中的顶层节点，避免把块级结构错误包进段落。 */
function readTopLevelNodes(html: string): HtmlNode[] {
  const nodes: HtmlNode[] = [];
  let index = 0;

  while (index < html.length) {
    const whitespace = html.slice(index).match(/^\s+/);
    if (whitespace?.[0]) {
      index += whitespace[0].length;
      continue;
    }

    if (html.startsWith("<!--", index)) {
      const end = html.indexOf("-->", index + 4);
      index = end === -1 ? html.length : end + 3;
      continue;
    }

    if (html[index] !== "<") {
      const nextTag = html.indexOf("<", index);
      const end = nextTag === -1 ? html.length : nextTag;
      const raw = html.slice(index, end).trim();
      if (raw) {
        nodes.push({ tag: "", raw, text: true });
      }
      index = end;
      continue;
    }

    const openMatch = html.slice(index).match(/^<([a-zA-Z][\w:-]*)([^>]*)>/);
    if (!openMatch?.[0] || !openMatch[1]) {
      index += 1;
      continue;
    }

    const tag = openMatch[1].toLowerCase();
    const openTagLength = openMatch[0].length;
    if (VOID_TAGS.has(tag) || /\/\s*>$/.test(openMatch[0])) {
      nodes.push({ tag, raw: openMatch[0], text: false });
      index += openTagLength;
      continue;
    }

    const closeEnd = findClosingTagEnd(html, tag, index + openTagLength);
    if (closeEnd === -1) {
      nodes.push({ tag, raw: openMatch[0], text: false });
      index += openTagLength;
      continue;
    }

    nodes.push({ tag, raw: html.slice(index, closeEnd), text: false });
    index = closeEnd;
  }

  return mergeInlineTextNodes(nodes);
}

/** 查找指定开始标签对应的闭合标签结束位置。 */
function findClosingTagEnd(html: string, tag: string, fromIndex: number): number {
  const pattern = new RegExp(`<\\/?${escapeRegExp(tag)}\\b[^>]*>`, "gi");
  pattern.lastIndex = fromIndex;
  let depth = 1;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(html)) !== null) {
    const token = match[0];
    if (/^<\//.test(token)) {
      depth -= 1;
      if (depth === 0) {
        return pattern.lastIndex;
      }
    } else if (!/\/\s*>$/.test(token)) {
      depth += 1;
    }
  }

  return -1;
}

/** 将连续的顶层行内内容合并成一个文本节点，便于转换为段落。 */
function mergeInlineTextNodes(nodes: HtmlNode[]): HtmlNode[] {
  const merged: HtmlNode[] = [];
  let inlineBuffer: string[] = [];

  for (const node of nodes) {
    if (node.text || (node.tag && !BLOCK_TAGS.has(node.tag))) {
      inlineBuffer.push(node.raw);
      continue;
    }

    if (inlineBuffer.length) {
      merged.push({ tag: "", raw: inlineBuffer.join(" ").trim(), text: true });
      inlineBuffer = [];
    }

    merged.push(node);
  }

  if (inlineBuffer.length) {
    merged.push({ tag: "", raw: inlineBuffer.join(" ").trim(), text: true });
  }

  return merged;
}

/** 将单个顶层 HTML 节点转换为对应的 Gutenberg 区块。 */
function convertNodeToBlock(node: HtmlNode): string {
  if (node.text) {
    return paragraphBlock(`<p>${node.raw}</p>`);
  }

  if (/^h[1-6]$/.test(node.tag)) {
    return headingBlock(node.raw, node.tag);
  }
  if (node.tag === "p") {
    return convertParagraph(node.raw);
  }
  if (node.tag === "ul" || node.tag === "ol") {
    return listBlock(node.raw);
  }
  if (node.tag === "img") {
    return imageBlock(node.raw);
  }
  if (node.tag === "figure") {
    return figureBlock(node.raw);
  }
  if (node.tag === "blockquote") {
    return quoteBlock(node.raw);
  }
  if (node.tag === "pre") {
    return codeBlock(node.raw);
  }
  if (node.tag === "hr") {
    return separatorBlock();
  }
  if (node.tag === "table") {
    return tableBlock(node.raw);
  }
  if (node.tag === "div") {
    return groupBlock(node.raw);
  }

  return paragraphBlock(`<p>${node.raw}</p>`);
}

/** 将段落 HTML 转换为 Gutenberg 段落区块，纯分隔线段落会转为 separator。 */
function convertParagraph(raw: string): string {
  const plain = stripTags(raw).replace(/\s+/g, "").trim();
  if (/^-{3,}$/.test(plain)) {
    return separatorBlock();
  }
  return paragraphBlock(raw);
}

/** 生成 Gutenberg 段落区块。 */
function paragraphBlock(paragraphHtml: string): string {
  return `<!-- wp:paragraph -->\n${paragraphHtml.trim()}\n<!-- /wp:paragraph -->`;
}

/** 生成 Gutenberg 标题区块，并确保标题标签包含 WordPress 标题类名。 */
function headingBlock(raw: string, tag: string): string {
  const level = Number(tag.slice(1));
  const html = ensureClass(raw, tag, "wp-block-heading");
  return `<!-- wp:heading {"level":${level}} -->\n${html.trim()}\n<!-- /wp:heading -->`;
}

/** 生成 Gutenberg 列表区块，并为每个顶层 li 添加 list-item 注释。 */
function listBlock(raw: string): string {
  const match = raw.match(/^<(ul|ol)\b([^>]*)>([\s\S]*)<\/\1>$/i);
  if (!match?.[1]) {
    return `<!-- wp:list -->\n${raw.trim()}\n<!-- /wp:list -->`;
  }

  const tag = match[1].toLowerCase();
  const attrs = match[2] ?? "";
  const inner = match[3] ?? "";
  const blockAttrs = buildListBlockAttributes(tag, attrs);
  const blockAttrText = Object.keys(blockAttrs).length ? ` ${JSON.stringify(blockAttrs)}` : "";
  const listAttrs = appendClassAttribute(attrs, "wp-block-list");
  const listItems = convertListItems(inner);

  return `<!-- wp:list${blockAttrText} -->\n<${tag}${listAttrs}>${listItems}</${tag}>\n<!-- /wp:list -->`;
}

/** 根据列表标签和 HTML 属性生成 Gutenberg list 区块属性。 */
function buildListBlockAttributes(tag: string, attrs: string): ListBlockAttributes {
  const blockAttrs: ListBlockAttributes = {};
  if (tag === "ol") {
    blockAttrs.ordered = true;
  }

  const start = getAttributeValue(attrs, "start");
  if (start && Number.isInteger(Number(start))) {
    blockAttrs.start = Number(start);
  }

  const type = getAttributeValue(attrs, "type");
  if (type) {
    blockAttrs.type = type;
  }

  if (hasBooleanAttribute(attrs, "reversed")) {
    blockAttrs.reversed = true;
  }

  return blockAttrs;
}

/** 将列表内部的顶层 li 转换为 Gutenberg list-item 区块。 */
function convertListItems(inner: string): string {
  const items = readTopLevelListItems(inner);
  if (!items.length) {
    return inner.trim();
  }

  return items
    .map((item) => `<!-- wp:list-item -->${convertListItem(item)}<!-- /wp:list-item -->`)
    .join("");
}

/** 读取列表内部的顶层 li 节点。 */
function readTopLevelListItems(inner: string): string[] {
  const items: string[] = [];
  let index = 0;

  while (index < inner.length) {
    const whitespace = inner.slice(index).match(/^\s+/);
    if (whitespace?.[0]) {
      index += whitespace[0].length;
      continue;
    }

    const openMatch = inner.slice(index).match(/^<li\b[^>]*>/i);
    if (!openMatch?.[0]) {
      const nextItem = inner.slice(index + 1).search(/<li\b/i);
      if (nextItem === -1) {
        break;
      }
      index += nextItem + 1;
      continue;
    }

    const closeEnd = findClosingTagEnd(inner, "li", index + openMatch[0].length);
    if (closeEnd === -1) {
      break;
    }

    items.push(inner.slice(index, closeEnd).trim());
    index = closeEnd;
  }

  return items;
}

/** 转换单个 li 内部的嵌套列表，并保留 li 自身属性。 */
function convertListItem(itemHtml: string): string {
  const match = itemHtml.match(/^<li\b([^>]*)>([\s\S]*)<\/li>$/i);
  if (!match) {
    return itemHtml.trim();
  }

  const attrs = match[1] ?? "";
  const inner = convertNestedListsInListItem(match[2] ?? "");
  return `<li${attrs}>${inner}</li>`;
}

/** 将 li 内部出现的直接嵌套 ul 或 ol 转换为 Gutenberg list 区块。 */
function convertNestedListsInListItem(inner: string): string {
  const nodes = readTopLevelNodes(inner);
  if (!nodes.length) {
    return inner.trim();
  }

  return nodes
    .map((node) => {
      if (node.tag === "ul" || node.tag === "ol") {
        return listBlock(node.raw);
      }
      return node.raw.trim();
    })
    .join("");
}

/** 生成 Gutenberg 图片区块。 */
function imageBlock(raw: string): string {
  const imageHtml = normalizeVoidElement(raw, "img");
  return [
    '<!-- wp:image {"sizeSlug":"large","linkDestination":"none"} -->',
    `<figure class="wp-block-image size-large">${imageHtml}</figure>`,
    "<!-- /wp:image -->"
  ].join("\n");
}

/** 将 figure 转换为图片区块；没有图片时退回为 group 区块。 */
function figureBlock(raw: string): string {
  if (/<img\b/i.test(raw)) {
    const figureHtml = ensureClass(raw, "figure", "wp-block-image size-large");
    return `<!-- wp:image {"sizeSlug":"large","linkDestination":"none"} -->\n${figureHtml.trim()}\n<!-- /wp:image -->`;
  }
  return groupBlock(raw);
}

/** 生成 Gutenberg 引用区块。 */
function quoteBlock(raw: string): string {
  const html = ensureClass(raw, "blockquote", "wp-block-quote");
  return `<!-- wp:quote -->\n${html.trim()}\n<!-- /wp:quote -->`;
}

/** 生成 Gutenberg 代码区块。 */
function codeBlock(raw: string): string {
  const inner = extractInnerHtml(raw, "pre");
  const codeHtml = /^<code\b/i.test(inner.trim()) ? inner.trim() : `<code>${inner.trim()}</code>`;
  return `<!-- wp:code -->\n<pre class="wp-block-code">${codeHtml}</pre>\n<!-- /wp:code -->`;
}

/** 生成 Gutenberg 分隔线区块。 */
function separatorBlock(): string {
  return '<!-- wp:separator -->\n<hr class="wp-block-separator has-alpha-channel-opacity"/>\n<!-- /wp:separator -->';
}

/** 生成 Gutenberg 表格区块。 */
function tableBlock(raw: string): string {
  const tableHtml = ensureClass(raw, "table", "has-fixed-layout");
  return `<!-- wp:table -->\n<figure class="wp-block-table">${tableHtml.trim()}</figure>\n<!-- /wp:table -->`;
}

/** 生成 Gutenberg group 区块，并递归转换 div 内部内容。 */
function groupBlock(raw: string): string {
  const inner = extractInnerHtml(raw, "div");
  const convertedInner = convertHtmlToGutenberg(inner);
  const content = convertedInner || inner.trim();
  return `<!-- wp:group -->\n<div class="wp-block-group">${content}</div>\n<!-- /wp:group -->`;
}

/** 给指定标签追加类名，保留标签上已有的其它属性。 */
function ensureClass(raw: string, tag: string, className: string): string {
  const openTag = new RegExp(`^<${escapeRegExp(tag)}\\b([^>]*)>`, "i");
  return raw.replace(openTag, (match: string, attrs: string) => {
    const classMatch = attrs.match(/\sclass=(["'])(.*?)\1/i);
    if (classMatch?.[0] && classMatch[2] !== undefined) {
      const classes = classMatch[2].split(/\s+/).filter(Boolean);
      for (const singleClass of className.split(/\s+/).filter(Boolean).reverse()) {
        if (!classes.includes(singleClass)) {
          classes.unshift(singleClass);
        }
      }
      return match.replace(classMatch[0], ` class="${classes.join(" ")}"`);
    }
    return `<${tag} class="${className}"${attrs}>`;
  });
}

/** 给标签属性字符串追加 class，保留已有 class 与其它属性。 */
function appendClassAttribute(attrs: string, className: string): string {
  const source = attrs || "";
  const classMatch = source.match(/\sclass=(["'])(.*?)\1/i);
  if (!classMatch?.[0] || classMatch[2] === undefined) {
    const trimmed = source.trim();
    return trimmed ? ` class="${className}" ${trimmed}` : ` class="${className}"`;
  }

  const classes = classMatch[2].split(/\s+/).filter(Boolean);
  if (!classes.includes(className)) {
    classes.unshift(className);
  }
  return source.replace(classMatch[0], ` class="${classes.join(" ")}"`);
}

/** 从标签属性字符串中读取指定属性值。 */
function getAttributeValue(attrs: string, name: string): string {
  const pattern = new RegExp(`\\s${escapeRegExp(name)}=(["'])(.*?)\\1`, "i");
  const match = (attrs || "").match(pattern);
  return match?.[2] ?? "";
}

/** 判断标签属性字符串中是否包含布尔属性。 */
function hasBooleanAttribute(attrs: string, name: string): boolean {
  return new RegExp(`(?:^|\\s)${escapeRegExp(name)}(?:\\s|$|=)`, "i").test(attrs || "");
}

/** 提取成对标签内部的 HTML。 */
function extractInnerHtml(raw: string, tag: string): string {
  const pattern = new RegExp(`^<${escapeRegExp(tag)}\\b[^>]*>([\\s\\S]*)<\\/${escapeRegExp(tag)}>$`, "i");
  const match = raw.match(pattern);
  return match?.[1] ?? "";
}

/** 将 void 元素规范化为自闭合 HTML，避免输出裸露的未闭合标签。 */
function normalizeVoidElement(raw: string, tag: string): string {
  const match = raw.match(new RegExp(`^<${escapeRegExp(tag)}\\b([^>]*)\\/?\\s*>$`, "i"));
  if (!match) {
    return raw.trim();
  }
  const attrs = (match[1] ?? "").replace(/\s+\/$/, "").trim();
  return attrs ? `<${tag} ${attrs}/>` : `<${tag}/>`;
}

/** 移除 HTML 标签，用于识别特殊纯文本段落。 */
function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}

/** 转义字符串中的正则特殊字符。 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/** 将 HTML 内容转换为 Gutenberg 区块标记。 */
