import {
  html as parse5Html,
  parse,
  parseFragment,
  serialize,
  serializeOuter,
  type DefaultTreeAdapterTypes,
} from "parse5";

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
  "ul",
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
  "var",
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
  "textarea",
]);

/** 所有允许标签都可以保留的通用、非活动 HTML 属性。 */
const GLOBAL_ALLOWED_ATTRIBUTES = new Set(["align", "class", "dir", "id", "lang", "role", "title"]);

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
  time: new Set(["datetime"]),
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
  "xmpp",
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
  tagName: string,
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
  return (
    GLOBAL_ALLOWED_ATTRIBUTES.has(attributeName) ||
    TAG_ALLOWED_ATTRIBUTES[tagName]?.has(attributeName) === true ||
    /^aria-[a-z0-9_-]+$/.test(attributeName)
  );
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

/** 清理一次节点树，后续分块直接使用解析器识别的元素和属性边界。 */
export function convertHtmlToGutenberg(html: string): string {
  if (typeof html !== "string" || !html.trim()) return "";
  const root = /<(?:!doctype|html|head|body)\b/i.test(html)
    ? findElementByTag(parse(html), "body")
    : parseFragment(html);
  if (!root) return "";
  sanitizeChildNodes(root);
  return convertChildren(root);
}

/** 合并连续行内节点，只移除段落外侧的排版空白。 */
function convertChildren(parent: DefaultTreeAdapterTypes.ParentNode): string {
  const blocks: string[] = [];
  let inline = "";
  /** 遇到块级元素或正文结束时写出积累的行内内容。 */
  function flushParagraph() {
    const text = inline.trim();
    if (text) blocks.push(block("paragraph", "<p>" + text + "</p>"));
    inline = "";
  }
  for (const child of parent.childNodes) {
    if (isElementNode(child) && BLOCK_TAGS.has(child.tagName)) {
      flushParagraph();
      blocks.push(convertBlock(child));
    } else inline += serializeOuter(child);
  }
  flushParagraph();
  return blocks.join("\n\n");
}

/** 将已序列化的正文和内部生成的区块属性包装为成对注释。 */
function block(name: string, content: string, attributes?: object): string {
  const data = attributes && Object.keys(attributes).length ? " " + JSON.stringify(attributes) : "";
  return "<!-- wp:" + name + data + " -->\n" + content + "\n<!-- /wp:" + name + " -->";
}

/** 在清理后的元素上补齐所需类名，已有属性交给解析器转义。 */
function addClass(node: DefaultTreeAdapterTypes.Element, classes: string): void {
  const attr = node.attrs.find((item) => item.name === "class");
  if (!attr) node.attrs.unshift({ name: "class", value: classes });
  else attr.value = [...new Set([...classes.split(" "), ...attr.value.split(/\s+/).filter(Boolean)])].join(" ");
}

/** 保留原元素的属性，仅替换为已经转换好的内部区块。 */
function wrap(node: DefaultTreeAdapterTypes.Element, inner: string): string {
  const shell = serializeOuter({ ...node, childNodes: [] });
  const end = shell.lastIndexOf("</");
  return shell.slice(0, end) + inner + shell.slice(end);
}

/** 根据解析后的元素类型生成区块，不再用正则表达式重新拆分 HTML。 */
function convertBlock(node: DefaultTreeAdapterTypes.Element): string {
  const tag = node.tagName;
  if (/^h[1-6]$/.test(tag)) {
    addClass(node, "wp-block-heading");
    return block("heading", serializeOuter(node), { level: Number(tag.slice(1)) });
  }
  switch (tag) {
    case "p":
      // 只有纯文本分隔线可以替换整个段落，避免连同图片和链接一起删除。
      if (node.childNodes.every(isTextNode) && /^-{3,}$/.test(serialize(node).replace(/\s/g, "")))
        return separatorBlock();
      return block("paragraph", serializeOuter(node));
    case "hr":
      return separatorBlock();
    case "ol":
    case "ul":
      return listBlock(node);
    case "img":
    case "figure": {
      if (tag === "figure" && !findElementByTag(node, "img")) return groupBlock(node);
      const classes = "wp-block-image size-large";
      if (tag === "figure") addClass(node, classes);
      const image =
        tag === "img"
          ? '<figure class="' + classes + '">' + serializeOuter(node).replace(/>$/, "/>") + "</figure>"
          : serializeOuter(node);
      return block("image", image, { sizeSlug: "large", linkDestination: "none" });
    }
    case "blockquote":
      addClass(node, "wp-block-quote");
      return block("quote", serializeOuter(node));
    case "pre": {
      const inner = serialize(node);
      const code = /^<code\b/i.test(inner.trim()) ? inner.trim() : "<code>" + inner + "</code>";
      return block("code", '<pre class="wp-block-code">' + code + "</pre>");
    }
    case "table":
      addClass(node, "has-fixed-layout");
      return block("table", '<figure class="wp-block-table">' + serializeOuter(node) + "</figure>");
    default:
      return groupBlock(node);
  }
}

/** 将普通容器或无图的 figure 中的节点递归转换为分组内容。 */
function groupBlock(node: DefaultTreeAdapterTypes.Element): string {
  return block("group", '<div class="wp-block-group">' + convertChildren(node) + "</div>");
}

/** 生成 Gutenberg 分隔线区块。 */
function separatorBlock(): string {
  return block("separator", '<hr class="wp-block-separator has-alpha-channel-opacity"/>');
}

/** 只把有序列表的有效编号属性写入区块注释。 */
function listBlock(node: DefaultTreeAdapterTypes.Element): string {
  const attrs: ListBlockAttributes = {};
  if (node.tagName === "ol") {
    attrs.ordered = true;
    for (const { name, value } of node.attrs) {
      if (name === "start" && /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value))) attrs.start = Number(value);
      if (name === "type" && /^[1AaIi]$/.test(value)) attrs.type = value;
      if (name === "reversed") attrs.reversed = true;
    }
  }
  addClass(node, "wp-block-list");
  const items = node.childNodes
    .map((child) => {
      if (isElementNode(child) && child.tagName === "li") return listItem(child);
      return isTextNode(child) && !child.value.trim() ? "" : serializeOuter(child);
    })
    .join("");
  return block("list", wrap(node, items), attrs);
}

/** 只递归转换列表项的直接子列表，其余节点保留原有间隔。 */
function listItem(node: DefaultTreeAdapterTypes.Element): string {
  const inner = node.childNodes
    .map((child) =>
      isElementNode(child) && (child.tagName === "ol" || child.tagName === "ul")
        ? listBlock(child)
        : serializeOuter(child),
    )
    .join("");
  return "<!-- wp:list-item -->" + wrap(node, inner) + "<!-- /wp:list-item -->";
}
