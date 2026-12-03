import { describe, expect, it, vi } from "vitest";
import { priceBand, scenarioId, track } from "./events";

describe("funnel events", () => {
  it("bands prices so exact figures are not logged", () => {
    expect(priceBand(349000)).toBe("300k-400k");
    expect(priceBand(99000)).toBe("0k-100k");
    expect(priceBand(2_500_000)).toBe("1000k+");
    expect(priceBand(0)).toBe("unknown");
  });
  it("writes one JSON line per event and never throws", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    track("mcp_tool", { tool: "dscr_quote", zip: "93706" });
    expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({ evt: "mcp_tool", tool: "dscr_quote", zip: "93706" });
    log.mockImplementation(() => { throw new Error("x"); });
    expect(() => track("widget_quote")).not.toThrow();
    log.mockRestore();
  });
  it("makes scenario ids in the shape the scenario page accepts", () => {
    const a = scenarioId(), b = scenarioId();
    expect(a).toMatch(/^s_[a-z0-9]{6,20}$/);
    expect(a).not.toBe(b);
  });
});
