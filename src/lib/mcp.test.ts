import { describe, expect, it } from "vitest";
import { handleRpc, TOOLS } from "./mcp";

const call = async (name: string, args: object) => {
  const r = await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, "https://revestor.example");
  // Tool results are loosely typed JSON; the assertions below pin the fields that matter.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return r!.result as { content: { text: string }[]; structuredContent?: Record<string, any>; isError?: boolean };
};

describe("MCP protocol", () => {
  it("initializes, echoing a supported protocol version", async () => {
    const r = await handleRpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
    expect(r!.result).toMatchObject({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "revestor" } });
    const other = await handleRpc({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } });
    expect((other!.result as { protocolVersion: string }).protocolVersion).toBe("2025-06-18");
  });
  it("lists tools with input schemas and gives no reply to notifications", async () => {
    const r = await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const tools = (r!.result as { tools: typeof TOOLS }).tools;
    expect(tools.map((t) => t.name)).toEqual(["dscr_quote", "zip_buy_box", "find_partner_listings", "loan_officer_handoff"]);
    expect(tools.every((t) => t.inputSchema.type === "object" && t.description.length > 40)).toBe(true);
    expect(await handleRpc({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
  });
  it("answers ping and rejects unknown methods and malformed messages", async () => {
    expect((await handleRpc({ jsonrpc: "2.0", id: 1, method: "ping" }))!.result).toEqual({});
    expect((await handleRpc({ jsonrpc: "2.0", id: 1, method: "nope" }))!.error!.code).toBe(-32601);
    expect((await handleRpc({ id: 1, method: "ping" }))!.error!.code).toBe(-32600);
  });
});

describe("MCP tools", () => {
  const fresno = { price: 349000, zip: "93706", address: "1204 Alder St", city: "Fresno", state: "CA", beds: 3, baths: 2, sqft: 1420, tax_annual: 3640 };
  it("dscr_quote returns the ratio, the breakdown and the disclosure", async () => {
    const r = await call("dscr_quote", fresno);
    expect(r.isError).toBeUndefined();
    expect(r.content[0].text).toMatch(/^DSCR 1\.0\d for 1204 Alder St/);
    expect(r.content[0].text).toContain("Not a loan offer");
    expect(r.structuredContent).toMatchObject({ reaches1: true, usedListingTax: true, downPct: 0.2 });
    expect(r.structuredContent!.byLoanType["interest-only"]).toBeGreaterThan(r.structuredContent!.dscr);
  });
  it("dscr_quote accepts percent or fraction down and a loan type, and reports the down payment to reach 1.0", async () => {
    const sd = { price: 685000, zip: "92109", address: "88 Marina Way #4", tax_annual: 8220, hoa_monthly: 310 };
    const at20 = await call("dscr_quote", sd);
    expect(at20.structuredContent).toMatchObject({ reaches1: false });
    expect(at20.structuredContent!.downPctToReach1).toBeGreaterThan(0.2);
    expect(at20.content[0].text).toContain("Falls short");
    // Rate buydown target: below the example rate, and the ratio at that rate is at least 1.0.
    const r = at20.structuredContent!.rateToReach1;
    expect(r).toBeGreaterThan(0);
    expect(r).toBeLessThan(0.0799);
    expect(at20.content[0].text).toMatch(/reaches 1\.0 at a rate of about \d+\.\d{3}%/);
    expect(at20.content[0].text).toContain("not a rate offer");
    const a = await call("dscr_quote", { ...sd, down_pct: 30, loan_type: "interest-only" });
    const b = await call("dscr_quote", { ...sd, down_pct: 0.3, loan_type: "interest-only" });
    expect(a.structuredContent!.dscr).toBeCloseTo(b.structuredContent!.dscr, 9);
    expect(a.structuredContent!.dscr).toBeGreaterThan(at20.structuredContent!.dscr);
  });
  it("dscr_quote reports bad input as a tool error, not a protocol error", async () => {
    expect((await call("dscr_quote", { zip: "93706" })).isError).toBe(true);
    expect((await call("dscr_quote", { price: 349000, zip: "9" })).isError).toBe(true);
    expect((await call("nope", {})).isError).toBe(true);
  });
  it("zip_buy_box returns ceilings that rise with down payment, and names the demo ZIPs otherwise", async () => {
    const r = await call("zip_buy_box", { zip: "93706" });
    const row = r.structuredContent!.rows.find((x: { beds: number }) => x.beds === 3);
    expect(row.maxPriceByDownPct["25"]).toBeGreaterThan(row.maxPriceByDownPct["20"]);
    expect(r.content[0].text).toContain("Market estimate");
    const none = await call("zip_buy_box", { zip: "10001" });
    expect(none.isError).toBe(true);
    expect(none.content[0].text).toContain("93706");
  });
  it("find_partner_listings ranks by DSCR, filters, and credits the broker", async () => {
    const all = await call("find_partner_listings", {});
    const d = all.structuredContent!.listings.map((l: { dscr: number }) => l.dscr);
    expect(d.length).toBe(8);
    expect([...d].sort((x, y) => y - x)).toEqual(d);
    expect(all.content[0].text).toContain("Listing courtesy of");
    const fit = await call("find_partner_listings", { state: "tx", only_reaching_1: true });
    expect(fit.structuredContent!.listings.every((l: { state: string; reaches1: boolean }) => l.state === "TX" && l.reaches1)).toBe(true);
  });
  it("loan_officer_handoff returns a tagged link and collects nothing", async () => {
    const r = await call("loan_officer_handoff", { ...fresno, down_pct: 25, loan_type: "40-year" });
    const url = new URL(r.structuredContent!.url);
    expect(url.origin + url.pathname).toBe("https://revestor.example/check");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ utm_medium: "mcp", price: "349000", zip: "93706", down: "25", loan: "40-year", tax: "3640" });
    expect(url.searchParams.get("sid")).toMatch(/^s_[a-z0-9]{6,20}$/);
    expect(r.structuredContent!.scenarioId).toBe(url.searchParams.get("sid"));
    expect(r.structuredContent!.sent).toBe(false);
  });
  it("dscr_quote uses the user's rent when given and says so", async () => {
    const est = await call("dscr_quote", fresno);
    const own = await call("dscr_quote", { ...fresno, monthly_rent: 2000 });
    expect(own.structuredContent).toMatchObject({ rentBasis: "provided", monthlyRent: 2000 });
    expect(own.structuredContent!.dscr).toBeLessThan(est.structuredContent!.dscr);
    expect(own.content[0].text).toContain("as provided by the user");
    expect(est.structuredContent!.rentBasis).toBe("estimate");
  });
  it("dscr_quote flags an address with no rent estimate instead of presenting a guess as real", async () => {
    const r = await call("dscr_quote", { price: 400000, zip: "10001", address: "1 Unknown St" });
    expect(r.structuredContent!.rentBasis).toBe("placeholder");
    expect(r.content[0].text).toContain("should not be relied on");
    const zipOnly = await call("dscr_quote", { price: 300000, zip: "77036", beds: 4 });
    expect(zipOnly.structuredContent!.rentBasis).toBe("estimate");
  });
});
