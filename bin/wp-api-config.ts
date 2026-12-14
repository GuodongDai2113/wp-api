#!/usr/bin/env node
import { startConfigServer } from "../app/server.js";
import { parseArgs } from "node:util";
import { resolve } from "node:path";

try {
  const { values } = parseArgs({
    options: {
      /** 指定账号存储目录，默认使用系统用户目录。 */
      "account-directory": { type: "string" },
    },
  });
  const service = await startConfigServer({
    accountDirectory: values["account-directory"] ? resolve(values["account-directory"]) : undefined,
    openBrowser: true,
  });
  process.stdout.write(`wp-api configuration UI: ${service.url}\n`);
  process.stdout.write("The service listens only on 127.0.0.1 and exits after 15 minutes of inactivity.\n");
  await service.finished;
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
