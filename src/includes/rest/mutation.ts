import type { WordPressRegistry } from "../registry.js";
import { validateHierarchy } from "./hierarchy.js";
import { getResourceTargetConfig } from "./definitions.js";
import { type RestRequester } from "../../core/index.js";
import { assertPositiveId } from "../validation.js";
import {
  type WordPressResourceEntity,
  type ResourceCreateInput,
  type ResourceUpdateInput,
  type ResourceDeleteInput,
} from "./types.js";
import { resolveDeleteForce, buildResourceBody } from "./validation.js";

/** 创建单个资源。 */
export async function createResource(
  client: RestRequester,
  input: ResourceCreateInput,
  registry: WordPressRegistry,
): Promise<WordPressResourceEntity> {
  const config = getResourceTargetConfig(input.target, registry);
  const body = buildResourceBody(config, input.data, true);
  if (Object.keys(body).length === 0)
    throw new Error("At least one applicable resource field is required to create a resource.");
  await validateHierarchy(client, config, [{ parent: body.parent as number | undefined }]);
  return client
    .request<WordPressResourceEntity>({
      method: "POST",
      path: `wp/v2/${config.route}`,
      body,
    })
    .then((response) => response.data);
}

/** 更新单个资源。 */
export async function updateResource(
  client: RestRequester,
  input: ResourceUpdateInput,
  registry: WordPressRegistry,
): Promise<WordPressResourceEntity> {
  assertPositiveId(input.id, "Resource id");
  const config = getResourceTargetConfig(input.target, registry);
  const body = buildResourceBody(config, input.data);
  if (Object.keys(body).length === 0) throw new Error("No update fields were provided.");
  await validateHierarchy(client, config, [{ id: input.id, parent: body.parent as number | undefined }]);
  return client
    .request<WordPressResourceEntity>({
      method: "POST",
      path: `wp/v2/${config.route}/${input.id}`,
      body,
    })
    .then((response) => response.data);
}

/** 单条删除时按资源类型确定是否跳过回收站。 */
export async function deleteResource(
  client: RestRequester,
  input: ResourceDeleteInput,
  registry: WordPressRegistry,
): Promise<WordPressResourceEntity> {
  assertPositiveId(input.id, "Resource id");
  const config = getResourceTargetConfig(input.target, registry);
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
