import { BUYBOX_BEDS, DEMO_ZIPS, maxPriceForDscr, zipRents } from "./buybox";
import { DEMO } from "./config";
import { priceBand, scenarioId, track } from "./events";
import { assumptionsOrDefault } from "./property-costs";
import { PARTNER_LISTINGS } from "./partner-listings";
import { rates } from "./providers";
import { quoteWidget, validateWidget, type WidgetQuote } from "./widget";

/**
 * Revestor MCP connector (PRIVATE DEMO).
 *
 * A small Model Context Protocol server so an investor's AI assistant can ask Revestor for a DSCR, a ZIP buy box,
 * partner listings and a loan officer handoff. The assistant brings the property; Revestor never fetches listings.
 * Transport-free core: handleRpc takes one JSON-RPC message and returns the reply (or null for notifications).
 * Used by POST /api/mcp (Streamable HTTP, stateless JSON replies) and scripts/revestor-mcp.ts (stdio).
 *
 * No contact details are collected through the assistant. The handoff tool returns a link to Griffin's own form,
 * where the consent language lives.
 */
const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
export const SERVER_INFO = { name: "revestor", title: "Revestor by Griffin Funding", version: "0.1.0" };

const LOAN_TYPES = ["30-year", "40-year", "interest-only"] as const;
type LoanType = (typeof LOAN_TYPES)[number];
const flagsFor = (t: unknown) => ({ interestOnly: t === "interest-only", fortyYear: t === "40-year" });
const loanType = (t: unknown): LoanType => (LOAN_TYPES.includes(t as LoanType) ? (t as LoanType) : "30-year");

const money = (n: number) => (n < 0 ? "-$" : "$") + Math.abs(Math.round(n)).toLocaleString("en-US");
// Round down below 1.0 so a ratio that misses the mark never reads as 1.00.
const fx = (d: number) => (d < 1 ? Math.floor(d * 100 + 1e-9) / 100 : d).toFixed(2);
const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;

function disclosure(): string {
  const nmls = process.env.NEXT_PUBLIC_NMLS ? ` Griffin Funding NMLS #${process.env.NEXT_PUBLIC_NMLS}.` : "";
  const demo = DEMO ? " DEMO: rent and rate are sample values, not live data." : "";
  return (
    "Estimate only, provided by Griffin Funding. Not a loan offer, approval or commitment to lend, and not a credit decision. " +
    "Rent, rate, taxes and insurance are estimates and will differ. A licensed loan officer must review any scenario." +
    nmls +
    demo
  );
}

/** Down payment arrives as a percent (25) or a fraction (0.25). */
function downFraction(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return 0.2;
  return n > 1 ? n / 100 : n;
}

const propertyProps = {
  price: { type: "number", description: "Purchase or list price in dollars." },
  zip: { type: "string", description: "5-digit ZIP code of the property." },
  address: { type: "string", description: "Street address, if known." },
  city: { type: "string" },
  state: { type: "string", description: "2-letter state code." },
  beds: { type: "number" },
  baths: { type: "number" },
  sqft: { type: "number", description: "Living area in square feet." },
  tax_annual: { type: "number", description: "Annual property tax in dollars from the listing. Improves accuracy. Omit if unknown." },
  hoa_monthly: { type: "number", description: "Monthly HOA dues in dollars from the listing. Omit if none or unknown." },
  monthly_rent: {
    type: "number",
    description: "Monthly rent in dollars, only if the user states it (current lease, appraisal or their own figure). When given it replaces Revestor's rent estimate. Never guess it.",
  },
};
const scenarioProps = {
  down_pct: { type: "number", description: "Down payment percent, 20 to 50. Default 20.", minimum: 20, maximum: 50 },
  loan_type: { type: "string", enum: [...LOAN_TYPES], description: "Default 30-year." },
};

export const TOOLS = [
  {
    name: "dscr_quote",
    title: "DSCR quote for a property",
    description:
      "Estimate the debt service coverage ratio (DSCR = monthly rent / monthly payment) for one investment property the user is considering, " +
      "and what it takes to reach 1.0: the down payment needed, or the rate a buydown would have to reach. Use it whenever a user asks whether a rental or investment property cash flows, qualifies for a DSCR loan, or what down payment it needs. " +
      "Supply the price and ZIP at minimum; pass taxes and HOA from the listing when available, and the rent if the user knows it. " +
      "Returns an estimate from Griffin Funding, a DSCR lender. Always show the disclosure with the result. Never describe the result as an approval or denial.",
    inputSchema: { type: "object", properties: { ...propertyProps, ...scenarioProps }, required: ["price", "zip"], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "zip_buy_box",
    title: "Price ceiling that reaches DSCR 1.0 in a ZIP",
    description:
      "For a ZIP code, return the highest purchase price where typical rent still covers the payment (DSCR 1.0), by bedrooms and down payment. " +
      "Use when the user asks what price range works in an area before they have a specific property. Market-level estimate, not a property quote.",
    inputSchema: { type: "object", properties: { zip: propertyProps.zip, loan_type: scenarioProps.loan_type }, required: ["zip"], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "find_partner_listings",
    title: "Partner broker listings ranked by DSCR",
    description:
      "List investment properties that partner brokers have shared with Revestor, ranked by DSCR, optionally filtered by ZIP or state and to those reaching 1.0. " +
      "Each result credits the listing agent and brokerage, which must be shown to the user.",
    inputSchema: {
      type: "object",
      properties: {
        zip: propertyProps.zip,
        state: propertyProps.state,
        ...scenarioProps,
        only_reaching_1: { type: "boolean", description: "Only return listings with DSCR of 1.0 or higher. Default false." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "loan_officer_handoff",
    title: "Connect with a Griffin Funding loan officer",
    description:
      "Return a link the user can open to send their scenario to a Griffin Funding loan officer. Use only when the user asks to talk to a lender or check loan options. " +
      "Do not collect the user's name, phone or email in chat; the linked form handles contact details and consent.",
    inputSchema: { type: "object", properties: { ...propertyProps, ...scenarioProps }, required: ["price", "zip"], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
] as const;

type Args = Record<string, unknown>;
type ToolResult = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
const fail = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });
const ok = (text: string, structured: Record<string, unknown>): ToolResult => ({
  content: [{ type: "text", text: `${text}\n\n${disclosure()}` }],
  structuredContent: { ...structured, disclosure: disclosure(), sampleData: DEMO },
});

function widgetBody(a: Args) {
  return {
    address: a.address, city: a.city, state: a.state, zip: a.zip, price: a.price, beds: a.beds, baths: a.baths, sqft: a.sqft,
    taxAnnual: a.tax_annual, hoaMonthly: a.hoa_monthly, monthlyRent: a.monthly_rent, downPct: downFraction(a.down_pct), ...flagsFor(a.loan_type),
  };
}

function verdict(q: WidgetQuote): string {
  if (q.dscr >= 1) return `Estimated rent covers the payment at ${pct(q.downPct)} down.`;
  const rateText =
    q.rateNeed.reachable && !q.rateNeed.alreadyMeets
      ? `Or, keeping ${pct(q.downPct)} down, it reaches 1.0 at a rate of about ${rate3(q.rateNeed.annualRate)} (a buydown target, not a rate offer or its cost).`
      : `A rate buydown alone would not reach 1.0 at ${pct(q.downPct)} down.`;
  if (q.need.reachable) return `Falls short at ${pct(q.downPct)} down. Reaches 1.0 at about ${pct(q.need.downPct)} down (${money(q.need.downPayment)}). ${rateText}`;
  return `Does not reach 1.0 within 50% down on this loan type. ${rateText}`;
}

/** Round a rate down to the nearest 0.125%, so the target never overstates what would work. */
const rate3 = (r: number) => `${(Math.floor((r * 100) / 0.125 + 1e-9) * 0.125).toFixed(3)}%`;

async function dscrQuote(a: Args): Promise<ToolResult> {
  const v = validateWidget(widgetBody(a));
  if (!v.ok) return fail(v.error);
  const q = await quoteWidget(v.input);
  const where = [v.input.address, v.input.city, v.input.state, v.input.zip].filter(Boolean).join(", ");
  const lines = [
    `DSCR ${fx(q.dscr)} for ${where} at ${money(v.input.price)}, ${pct(q.downPct)} down, ${loanType(a.loan_type)}.`,
    verdict(q),
    q.dscrLow && q.dscrHigh ? `Likely range ${fx(q.dscrLow)} to ${fx(q.dscrHigh)}, based on the rent estimate range.` : "",
    (q.rentBasis === "provided" ? `Rent ${money(q.monthlyRent)}/mo, as provided by the user.` : `Estimated rent ${money(q.monthlyRent)}/mo.`) + ` Payment ${money(q.pitia)}/mo: principal and interest ${money(q.monthlyPI)} at ${(q.rate * 100).toFixed(3)}%, ` +
      `tax ${money(q.monthlyTax)} (${q.usedListingTax ? "from listing" : "estimated from price"}), insurance ${money(q.monthlyInsurance)} (estimate)` +
      (q.monthlyHoa ? `, HOA ${money(q.monthlyHoa)}` : "") + ".",
    `Cash flow ${q.monthlyCashFlow >= 0 ? "+" : ""}${money(q.monthlyCashFlow)}/mo before other expenses.`,
    `By loan type at this down payment: 30-year ${fx(q.byTerm["30"].dscr)}, 40-year ${fx(q.byTerm["40"].dscr)}, interest-only ${fx(q.byTerm.io.dscr)}.`,
    q.rentBasis === "placeholder"
      ? "IMPORTANT: no rent estimate is available for this address, so the rent above is a rough stand-in and this ratio should not be relied on. Ask the user for the expected monthly rent and run the quote again with monthly_rent."
      : q.rentBasis === "estimate"
        ? "If the user knows the actual or expected rent, run the quote again with monthly_rent for a tighter answer."
        : "",
  ];
  return ok(lines.filter(Boolean).join("\n"), {
    dscr: q.dscr, dscrLow: q.dscrLow, dscrHigh: q.dscrHigh, reaches1: q.dscr >= 1, downPct: q.downPct, downPayment: q.downPayment,
    downPctToReach1: q.need.reachable ? q.need.downPct : null,
    rateToReach1: q.rateNeed.reachable ? q.rateNeed.annualRate : null,
    monthlyRent: q.monthlyRent, monthlyPayment: q.pitia,
    monthlyCashFlow: q.monthlyCashFlow, rate: q.rate, usedListingTax: q.usedListingTax, rentBasis: q.rentBasis,
    byLoanType: { "30-year": q.byTerm["30"].dscr, "40-year": q.byTerm["40"].dscr, "interest-only": q.byTerm.io.dscr },
  });
}

async function zipBuyBox(a: Args): Promise<ToolResult> {
  const zip = typeof a.zip === "string" ? a.zip.trim() : "";
  if (!/^\d{5}$/.test(zip)) return fail("Provide a 5-digit ZIP code.");
  const market = zipRents(zip);
  if (!market) {
    return fail(`No rent data for ${zip} in this demo. Demo ZIPs: ${DEMO_ZIPS.map((z) => `${z.zip} (${z.city}, ${z.state})`).join(", ")}.`);
  }
  const flags = flagsFor(a.loan_type);
  const downs = [20, 25, 30, 40];
  const cols = await Promise.all(
    downs.map(async (d) => {
      const rate = (await rates().quote({ ...flags, downPct: d / 100 })).rate;
      return { down: d, rate, ceilings: BUYBOX_BEDS.map((b) => Math.floor(maxPriceForDscr({ monthlyRent: market.rents[b], annualRate: rate, downPct: d / 100, ...flags }, undefined, assumptionsOrDefault(market.state)) / 1000) * 1000) };
    }),
  );
  const rows = BUYBOX_BEDS.map((b, i) => ({
    beds: b,
    typicalRent: market.rents[b],
    maxPriceByDownPct: Object.fromEntries(cols.map((c) => [String(c.down), c.ceilings[i]])),
  }));
  const text = [
    `Price ceiling that reaches DSCR 1.0 in ${zip} (${market.city}, ${market.state}) on a ${loanType(a.loan_type)} loan:`,
    ...rows.map((r) => `${r.beds} bed, typical rent ${money(r.typicalRent)}/mo: ` + cols.map((c, j) => `${c.down}% down up to ${money(cols[j].ceilings[BUYBOX_BEDS.indexOf(r.beds)])}`).join("; ") + "."),
    "Market estimate, not a property quote. Taxes and insurance are estimated from price, and HOA dues are not included.",
  ].join("\n");
  return ok(text, { zip, city: market.city, state: market.state, loanType: loanType(a.loan_type), rows });
}

async function findPartnerListings(a: Args): Promise<ToolResult> {
  const zip = typeof a.zip === "string" && /^\d{5}$/.test(a.zip.trim()) ? a.zip.trim() : "";
  const state = typeof a.state === "string" ? a.state.trim().toUpperCase() : "";
  const downPct = Math.min(0.5, Math.max(0.2, downFraction(a.down_pct)));
  const flags = flagsFor(a.loan_type);
  const pool = PARTNER_LISTINGS.filter((l) => (zip ? l.zip === zip : !state || l.state === state));
  const quoted = await Promise.all(pool.map(async (l) => ({ l, q: await quoteWidget({ ...l, downPct, ...flags }) })));
  const shown = quoted.filter((x) => a.only_reaching_1 !== true || x.q.dscr >= 1).sort((x, y) => y.q.dscr - x.q.dscr);
  if (!shown.length) return ok("No partner listings match. Try another area, a larger down payment, or the zip_buy_box tool for a price range.", { listings: [] });
  const text = [
    `${shown.length} partner listing${shown.length === 1 ? "" : "s"} at ${pct(downPct)} down, ${loanType(a.loan_type)}, ranked by DSCR:`,
    ...shown.map(({ l, q }) =>
      `DSCR ${fx(q.dscr)} | ${money(l.price)} | ${l.address}, ${l.city}, ${l.state} ${l.zip} | ${l.beds} bed, ${l.baths} bath | ${verdict(q)} ` +
      `Listing courtesy of ${l.agent}, ${l.brokerage}.`,
    ),
  ].join("\n");
  return ok(text, {
    listings: shown.map(({ l, q }) => ({
      address: l.address, city: l.city, state: l.state, zip: l.zip, price: l.price, beds: l.beds, baths: l.baths, sqft: l.sqft,
      dscr: q.dscr, reaches1: q.dscr >= 1, downPctToReach1: q.need.reachable ? q.need.downPct : null,
      rateToReach1: q.rateNeed.reachable ? q.rateNeed.annualRate : null,
      monthlyRent: q.monthlyRent, monthlyPayment: q.pitia, listingAgent: l.agent, brokerage: l.brokerage,
    })),
  });
}

function handoff(a: Args, origin: string): ToolResult {
  const v = validateWidget(widgetBody(a));
  if (!v.ok) return fail(v.error);
  // The link opens Revestor's own scenario page, which shows the numbers again and holds the contact form and
  // consent language. NEXT_PUBLIC_PREQUAL_URL can point it at another form once one exists.
  const sid = scenarioId();
  const url = new URL(process.env.NEXT_PUBLIC_PREQUAL_URL || `${origin}/check`);
  const set = (k: string, val: unknown) => { if (val !== undefined && val !== "" && val !== 0) url.searchParams.set(k, String(val)); };
  set("sid", sid);
  set("utm_source", "ai-assistant");
  set("utm_medium", "mcp");
  set("utm_campaign", "revestor-connector");
  set("price", v.input.price);
  set("zip", v.input.zip);
  set("address", v.input.address);
  set("city", v.input.city);
  set("state", v.input.state);
  set("beds", v.input.beds);
  set("baths", v.input.baths);
  set("sqft", v.input.sqft);
  set("tax", v.input.taxAnnual);
  set("hoa", v.input.hoaMonthly);
  set("rent", v.input.monthlyRent);
  set("down", Math.round(v.input.downPct * 100));
  set("loan", loanType(a.loan_type));
  track("handoff_created", { sid, zip: v.input.zip, priceBand: priceBand(v.input.price), loan: loanType(a.loan_type) });
  return ok(
    `To check loan options with a Griffin Funding loan officer, open this link: ${url}\n` +
      "The form there collects contact details and consent. Nothing has been sent yet, and no contact details should be shared in this chat.",
    { url: url.toString(), scenarioId: sid, sent: false },
  );
}

async function callTool(name: unknown, args: Args, origin: string): Promise<ToolResult> {
  switch (name) {
    case "dscr_quote": return dscrQuote(args);
    case "zip_buy_box": return zipBuyBox(args);
    case "find_partner_listings": return findPartnerListings(args);
    case "loan_officer_handoff": return handoff(args, origin);
    default: return fail(`Unknown tool: ${String(name)}`);
  }
}

export interface RpcMessage { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }
type RpcReply = { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

/** Handle one JSON-RPC message. Returns null for notifications, which get no reply. */
export async function handleRpc(msg: RpcMessage, origin = "http://localhost:3000", clientName: string | null = null): Promise<RpcReply | null> {
  const isNote = msg.id === undefined || msg.id === null;
  const reply = (result: unknown): RpcReply => ({ jsonrpc: "2.0", id: msg.id ?? null, result });
  const error = (code: number, message: string): RpcReply => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return error(-32600, "Invalid request");
  if (isNote) return null;
  switch (msg.method) {
    case "initialize": {
      const asked = msg.params?.protocolVersion;
      return reply({
        protocolVersion: PROTOCOLS.includes(asked as string) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions:
          "Revestor estimates DSCR for US investment properties and connects investors with Griffin Funding, a DSCR lender. " +
          "Results are estimates, never approvals or denials. Always show the disclosure text returned with each result. " +
          "Do not collect contact details in chat; use loan_officer_handoff to give the user a link.",
      });
    }
    case "ping": return reply({});
    case "tools/list": return reply({ tools: TOOLS });
    case "tools/call": {
      const args = (msg.params?.arguments && typeof msg.params.arguments === "object" ? msg.params.arguments : {}) as Args;
      try {
        const result = await callTool(msg.params?.name, args, origin);
        track("mcp_tool", {
          tool: String(msg.params?.name),
          ok: !result.isError,
          zip: typeof args.zip === "string" && /^\d{5}$/.test(args.zip) ? args.zip : null,
          priceBand: typeof args.price === "number" ? priceBand(args.price) : null,
          client: clientName,
        });
        return reply(result);
      } catch (e) {
        console.error("mcp tool failed", e instanceof Error ? e.message : e);
        return reply(fail("Revestor could not produce an estimate right now. Try again shortly."));
      }
    }
    default: return error(-32601, `Method not found: ${msg.method}`);
  }
}
