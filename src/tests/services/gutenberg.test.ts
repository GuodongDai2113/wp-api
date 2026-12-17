import assert from "node:assert/strict";
import test from "node:test";

import { contentUtils, resources } from "../../services/index.js";
import { site, body } from "./helpers.js";

const { convertHtmlToGutenberg: convert } = contentUtils;

test("仅将纯文本横线转换为分隔线，保留同段落中的图片", () => {
  assert.match(convert("<p>--- </p>"), /<!-- wp:separator -->/);
  assert.ok(convert('<p><img src="/a.png">---</p>').includes('<img src="/a.png">---'));
});

test("单条写入拒绝字符串形式的转换开关，避免误转换正文", async (t) => {
  const wp = resources.createWordPress(site(t).client);
  await assert.rejects(
    wp.write("post", "post", {
      operation: "create",
      // 模拟未经 TypeScript 校验的外部调用。
      data: { content: "<p>原文</p>", gutenberg: "false" as unknown as boolean },
    }),
    /gutenberg must be a boolean/,
  );
});

test("无图片的 figure 保留表格和说明文字", () => {
  const result = convert("<figure><table><tr><td>数据</td></tr></table><figcaption>图注</figcaption></figure>");
  assert.match(result, /<!-- wp:table -->/);
  assert.match(result, /<td>数据<\/td>/);
  assert.match(result, /图注/);
});

test("文章写入时图片属性内的大于号不截断标签，也不生成额外段落", async (t) => {
  const { client, calls } = site(t, { id: 7 });
  await resources.createWordPress(client).write("post", "post", {
    operation: "create",
    data: { content: '<img alt="a > b" src="/a.png">', gutenberg: true },
  });
  const content = String(body(calls[0]).content);
  assert.match(content, /<img alt="a (?:>|&gt;) b" src="\/a.png"\/>/);
  assert.doesNotMatch(content, /wp:paragraph/);
});

test("行内标签保留原有空白，不给中文或标点添加空格", () => {
  assert.match(
    convert("你好<strong>世界</strong>！ a  <em>b</em> c"),
    /<p>你好<strong>世界<\/strong>！ a {2}<em>b<\/em> c<\/p>/,
  );
});

test("代码块保留缩进、转义字符和末尾换行", () => {
  assert.ok(convert("<pre>  a &lt; b\n</pre>").includes("<code>  a &lt; b\n</code>"));
});

test("嵌套列表保留列表属性、项目编号和行内内容", () => {
  const result = convert('<ol start="3" type="A" reversed><li value="5">甲<b>乙</b><ul><li>子项</li></ul></li></ol>');
  assert.ok(result.includes('<!-- wp:list {"ordered":true,"start":3,"type":"A","reversed":true} -->'));
  assert.ok(result.includes('<li value="5">甲<b>乙</b><!-- wp:list -->'));
  assert.equal(result.match(/<!-- wp:list-item -->/g)?.length, 2);
});

test("嵌套分组只转换正文并清除活动内容和原有注释", () => {
  const result = convert(
    '<html><head><title>页头</title></head><body><div><!-- 原注释 --><script>活动内容</script><h2 class="标题" onclick="事件">正文</h2></div></body></html>',
  );
  assert.ok(result.includes('<h2 class="wp-block-heading 标题">正文</h2>'));
  assert.doesNotMatch(result, /页头|原注释|活动内容|事件/);
});
