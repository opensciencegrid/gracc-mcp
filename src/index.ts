import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { loadConfig } from "./config/env.js";
import { createGraccMcpServer } from "./mcp/server.js";
import { TopologyStore } from "./topology/store.js";

const main = async () => {
  const config = loadConfig();
  const topology = config.topology.enabled ? new TopologyStore(config) : undefined;
  topology?.start();

  const server = createGraccMcpServer(config, undefined, topology);
  const transport = new StdioServerTransport();
  await server.connect(transport);
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
