// Offline equivalent of `npx convex codegen` for CI / environments without a Convex
// deployment. `npx convex dev` regenerates the same files when connected.
const fs = require("fs");
const path = require("path");
const tpl = (f) => require(path.join(__dirname, "..", "node_modules/convex/dist/cjs/cli/codegen_templates", f));
const { apiCodegen } = tpl("api.js");
const { serverCodegen } = tpl("server.js");
// Same content `convex codegen` emits for a project with a schema.
const dataModelDTS = `/* eslint-disable */
/**
 * Generated data model types.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run \`npx convex dev\`.
 * @module
 */

import type { DataModelFromSchemaDefinition, DocumentByName, TableNamesInDataModel, SystemTableNames } from "convex/server";
import type { GenericId } from "convex/values";
import schema from "../schema.js";

export type TableNames = TableNamesInDataModel<DataModel>;
export type Doc<TableName extends TableNames> = DocumentByName<DataModel, TableName>;
export type Id<TableName extends TableNames | SystemTableNames> = GenericId<TableName>;
export type DataModel = DataModelFromSchemaDefinition<typeof schema>;
`;

const dir = path.join(__dirname, "..", "convex");
const skip = new Set(["schema.ts", "auth.config.ts", "convex.config.ts", "crons.ts"]);
const modules = [];
(function walk(rel) {
  for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const p = path.posix.join(rel, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "_generated" && entry.name !== "node_modules") walk(p);
    } else if (/\.(ts|js)$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name) && !skip.has(p)) {
      modules.push(p);
    }
  }
})("");
modules.sort();

const out = path.join(dir, "_generated");
fs.mkdirSync(out, { recursive: true });
const api = apiCodegen(modules, { useTypeScript: false });
const server = serverCodegen({ useTypeScript: false });
fs.writeFileSync(path.join(out, "api.d.ts"), api.DTS);
fs.writeFileSync(path.join(out, "api.js"), api.JS);
fs.writeFileSync(path.join(out, "server.d.ts"), server.DTS);
fs.writeFileSync(path.join(out, "server.js"), server.JS);
fs.writeFileSync(path.join(out, "dataModel.d.ts"), dataModelDTS);
console.log("generated", modules.length, "modules:", modules.join(", "));
