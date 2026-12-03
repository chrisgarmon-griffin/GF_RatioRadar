import { NextResponse } from "next/server";
import { makeLimiter } from "@/lib/lookup";
import { handleRpc, type RpcMessage } from "@/lib/mcp";

/**
 * Revestor MCP endpoint (PRIVATE DEMO). Streamable HTTP transport, stateless: every POST gets a plain JSON reply,
 * there are no sessions and no server-initiated stream.
 *
 * Access: if MCP_ACCESS_KEY is set, callers must send it as "Authorization: Bearer <key>" or "?key=<key>".
 * Leave it set on any deployment that is reachable outside Vercel Authentication.
 */
const limiter = makeLimiter(60, 60_000);

function allowed(req: Request): boolean {
  const key = process.env.MCP_ACCESS_KEY;
  if (!key) return true;
  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  return bearer === key || new URL(req.url).searchParams.get("key") === key;
}

export async function POST(req: Request) {
  if (!allowed(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!limiter(ip)) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  const body = (await req.json().catch(() => null)) as RpcMessage | RpcMessage[] | null;
  if (!body) return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  const origin = process.env.NEXT_PUBLIC_SITE_URL || new URL(req.url).origin;
  // Which assistant is calling, for per-assistant lead counts. Best effort from the user agent.
  const ua = (req.headers.get("user-agent") || "").toLowerCase();
  const client = ua.includes("claude") ? "claude" : ua.includes("openai") || ua.includes("chatgpt") ? "chatgpt" : ua.includes("google") || ua.includes("gemini") ? "gemini" : ua.includes("grok") || ua.includes("xai") ? "grok" : "other";
  if (Array.isArray(body)) {
    const replies = (await Promise.all(body.map((m) => handleRpc(m, origin, client)))).filter(Boolean);
    return replies.length ? NextResponse.json(replies) : new NextResponse(null, { status: 202 });
  }
  const reply = await handleRpc(body, origin, client);
  return reply ? NextResponse.json(reply) : new NextResponse(null, { status: 202 });
}

// No server-initiated stream and no sessions to end.
const notAllowed = () => new NextResponse(null, { status: 405, headers: { allow: "POST" } });
export const GET = notAllowed;
export const DELETE = notAllowed;
