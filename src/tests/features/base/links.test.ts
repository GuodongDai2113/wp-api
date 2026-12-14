import test from "node:test";
import assert from "node:assert/strict";
import { queryLinks, replaceLinks } from "../../../features/base/links/service.js";
import { mockClient, jsonResponse, requestBody } from "../helpers.js";

test("Link queries and replacements read raw content and save changes in a separate request", async () => {
  const mock = mockClient((request) =>
    request.init.method === "GET"
      ? jsonResponse({ id: 1, content: { raw: '<p><a href="https://old.test">Link</a></p>' } })
      : jsonResponse({ id: 1 }),
  );
  const links = await queryLinks(mock.client, { resource: "posts", id: 1 });
  assert.equal(links.links?.length, 1);
  assert.equal(links.total, 1);
  assert.equal(links.nextOffset, null);
  await replaceLinks(mock.client, {
    resource: "posts",
    id: 1,
    operation: "update",
    href: "https://old.test",
    newHref: "https://new.test",
  });
  assert.equal(mock.requests[1].url.searchParams.get("context"), "edit");
  assert.match(String(requestBody(mock.requests[2]).content), /https:\/\/new.test/);
});
