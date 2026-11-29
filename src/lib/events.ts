/**
 * Funnel events for the connector and widget, written as one JSON line each to the server log.
 * On Vercel these show up in the runtime logs, which is enough to count a demo or a short test.
 * No personal data: never pass a name, email, phone or street address here. ZIP and price band only.
 * Before a public launch, send these to a durable store so they can be joined to funded loans.
 */
export type FunnelEvent = "mcp_tool" | "handoff_created" | "handoff_opened" | "widget_quote";

export function priceBand(price: number): string {
  if (!(price > 0)) return "unknown";
  const k = Math.floor(price / 100_000) * 100;
  return k >= 1000 ? "1000k+" : `${k}k-${k + 100}k`;
}

export function track(event: FunnelEvent, data: Record<string, string | number | boolean | null | undefined> = {}): void {
  try {
    console.log(JSON.stringify({ evt: event, at: new Date().toISOString(), ...data }));
  } catch {
    // Logging must never break a request.
  }
}

/** Short id that ties a handoff link to the lead it produces. Not derived from anything personal. */
export function scenarioId(): string {
  return "s_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
