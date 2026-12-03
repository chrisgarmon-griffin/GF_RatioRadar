/**
 * Revestor MCP connector over stdio (PRIVATE DEMO), for Claude Desktop or Claude Code on your own machine.
 *
 *   npx tsx scripts/revestor-mcp.ts
 *
 * Claude Code:    claude mcp add revestor -- npx tsx /full/path/to/GF_RatioRadar/scripts/revestor-mcp.ts
 * Claude Desktop: add to claude_desktop_config.json under "mcpServers":
 *   "revestor": { "command": "npx", "args": ["tsx", "/full/path/to/GF_RatioRadar/scripts/revestor-mcp.ts"] }
 *
 * Messages are newline-delimited JSON-RPC on stdin and stdout. Logs go to stderr only.
 */
import { createInterface } from "node:readline";
import { handleRpc } from "../src/lib/mcp";

const origin = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
const rl = createInterface({ input: process.stdin });

rl.on("line", async (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
    return;
  }
  const reply = await handleRpc(msg, origin);
  if (reply) process.stdout.write(JSON.stringify(reply) + "\n");
});
