import type { WordPressResourceEntity } from "../resources/service.js";

/** 从 WordPress 文章对象中提取可编辑原始正文，缺失时拒绝使用渲染结果代替。 */
export function extractPostContent(post: WordPressResourceEntity): string {
  if (typeof post?.content?.raw === "string") {
    return post.content.raw;
  }

  throw new Error("Editable raw post content is unavailable; rendered content will not be written back.");
}

/** 判断链接地址是否为不含控制字符的 HTTP(S) 或相对地址。 */
export function isSafeLinkHref(href: string): boolean {
  if (href.trim() !== href || /[\u0000-\u001f\u007f]/.test(href)) {
    return false;
  }

  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(href);
  return !schemeMatch || schemeMatch[1].toLowerCase() === "http" || schemeMatch[1].toLowerCase() === "https";
}
