#!/usr/bin/env node
// necronet-mcp: speaks MCP over stdio. stdout belongs to the protocol; logs go to stderr.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.ts";
import { loadSdk } from "./sdk.ts";

try {
  await loadSdk(); // fail loudly at startup rather than on the first tool call
} catch (err) {
  console.error(`necronet-mcp: ${(err as Error).message}`);
  process.exit(1);
}

const server = createServer();
await server.connect(new StdioServerTransport());
console.error("necronet-mcp: listening on stdio");
