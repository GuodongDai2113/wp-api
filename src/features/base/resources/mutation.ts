import { validateHierarchy } from "./hierarchy.js";
import { getResourceTargetConfig } from "./definitions.js";
import { type WordPressClient } from "../../../core/index.js";
import { assertPositiveId } from "../../support/validation.js";
import {
  type WordPressResourceEntity,
  type ResourceCreateInput,
  type ResourceUpdateInput,
  type ResourceDeleteInput,
} from "./types.js";
import { resolveDeleteForce, buildResourceBody } from "./validation.js";

/** 创建单个资源。 */
export async function createResource(
  client: WordPressClient,
  input: ResourceCreateInput,
): Promise<WordPressResourceEntity> {
  const body = await buildResourceBody(input.target, input.data, true);
  if (Object.keys(body).length === 0)
    throw new Error("At least one applicable resource field is required to create a resource.");
  await validateHierarchy(client, input.target, [{ parent: input.data.parent }]);
  return client
    .request<WordPressResourceEntity>({
      method: "POST",
      path: `wp/v2/${getResourceTargetConfig(input.target).route}`,
      body,
    })
    .then((response) => response.data);
}

/** 更新单个资源。 */
export async function updateResource(
  client: WordPressClient,
  input: ResourceUpdateInput,
): Promise<WordPressResourceEntity> {
  assertPositiveId(input.id, "Resource id");
  const body = await buildResourceBody(input.target, input.data);
  if (Object.keys(body).length === 0) throw new Error("No update fields were provided.");
  await validateHierarchy(client, input.target, [{ id: input.id, parent: input.data.parent }]);
  return client
    .request<WordPressResourceEntity>({
      method: "POST",
      path: `wp/v2/${getResourceTargetConfig(input.target).route}/${input.id}`,
      body,
    })
    .then((response) => response.data);
}

/** 单条删除时按资源类型确定是否跳过回收站。 */
export async function deleteResource(
  client: WordPressClient,
  input: ResourceDeleteInput,
): Promise<WordPressResourceEntity> {
  assertPositiveId(input.id, "Resource id");
  const config = getResourceTargetConfig(input.target);
  const force = resolveDeleteForce(config, input.force);
  return client
    .request<WordPressResourceEntity>({
      method: "DELETE",
      path: `wp/v2/${config.route}/${input.id}`,
      query: {
        force,
      },
    })
    .then((response) => response.data);
}
