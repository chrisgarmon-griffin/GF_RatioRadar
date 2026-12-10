import { computeDscr, DEFAULT_ASSUMPTIONS, requiredDownPayment, requiredRate, type Assumptions, type DownPaymentNeed, type RateNeed } from "./dscr";
import { zipRents, type BuyBoxBeds } from "./buybox";
import { sampleRentFor } from "./partner-listings";
import { assumptionsOrDefault } from "./property-costs";
import { rates, rents } from "./providers";

/**
 * Quote for the embeddable broker widget (PRIVATE DEMO).
 * The host listing page supplies the property facts. Real annual taxes and HOA dues, when the page has them,
 * replace the purchase-price placeholders, which is the main accuracy gain over the search cards.
 * No MLS data is fetched or stored here: the widget only receives what the embedding page passes in.
 */
export interface WidgetInput {
  address: string;
  city: string;
  state: string;
  zip: string;
  price: number;
  beds: number;
  baths: number;
  sqft: number;
  /** Annual property tax in dollars, from the listing. Optional. */
  taxAnnual?: number;
  /** Monthly HOA dues in dollars, from the listing. Optional. */
  hoaMonthly?: number;
  /**
   * Monthly rent the user already knows (a lease or an appraisal). When given it replaces the estimate.
   * Only accept this from the investor themselves (connector, scenario page), never from a third-party listing page.
   */
  monthlyRent?: number;
  downPct: number;
  interestOnly: boolean;
  fortyYear: boolean;
}

/** The widget and connector cap suggestions at 50% down, whatever the search engine allows. */
const WIDGET_ASSUMPTIONS: Assumptions = { ...DEFAULT_ASSUMPTIONS, maxDownPct: 0.5 };

export type WidgetValidation = { ok: true; input: WidgetInput } | { ok: false; error: string };

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);

export function validateWidget(body: unknown): WidgetValidation {
  if (!body || typeof body !== "object") return { ok: false, error: "Invalid request" };
  const b = body as Record<string, unknown>;
  const price = num(b.price);
  if (!(price >= 20_000 && price <= 20_000_000)) return { ok: false, error: "Listing price is missing or out of range" };
  const zip = str(b.zip, 10);
  if (!/^\d{5}$/.test(zip)) return { ok: false, error: "ZIP code is missing" };
  const downPct = Number.isNaN(num(b.downPct)) ? DEFAULT_ASSUMPTIONS.minDownPct : num(b.downPct);
  if (!(downPct >= WIDGET_ASSUMPTIONS.minDownPct && downPct <= WIDGET_ASSUMPTIONS.maxDownPct)) {
    return { ok: false, error: "Down payment must be between 20% and 50%" };
  }
  const interestOnly = b.interestOnly === true;
  const fortyYear = b.fortyYear === true && !interestOnly;
  const opt = (v: unknown, max: number) => {
    const n = num(v);
    return n > 0 && n <= max ? n : undefined;
  };
  const nonNeg = (v: unknown) => {
    const n = num(v);
    return n > 0 ? n : 0;
  };
  return {
    ok: true,
    input: {
      address: str(b.address, 120),
      city: str(b.city, 80),
      state: str(b.state, 2).toUpperCase(),
      zip,
      price,
      beds: nonNeg(b.beds),
      baths: nonNeg(b.baths),
      sqft: nonNeg(b.sqft),
      taxAnnual: opt(b.taxAnnual, price * 0.1),
      hoaMonthly: opt(b.hoaMonthly, 5_000),
      monthlyRent: (() => {
        const r = num(b.monthlyRent);
        return r >= 200 && r <= 50_000 ? Math.round(r) : undefined;
      })(),
      downPct,
      interestOnly,
      fortyYear,
    },
  };
}

export type WidgetTerm = "30" | "40" | "io";

export interface WidgetQuote {
  dscr: number;
  dscrLow?: number;
  dscrHigh?: number;
  monthlyRent: number;
  rentSource: string;
  /** Where the rent came from: the user's own figure, a rent estimate, or a rough stand-in that should not be relied on. */
  rentBasis: "provided" | "estimate" | "placeholder";
  rate: number;
  rateSource: string;
  monthlyPI: number;
  monthlyTax: number;
  monthlyInsurance: number;
  monthlyHoa: number;
  pitia: number;
  downPct: number;
  downPayment: number;
  need: DownPaymentNeed;
  /**
   * Highest rate that reaches 1.0 at the chosen down payment and loan type. A buydown target for a loan officer to
   * discuss, not available pricing or the cost of a buydown.
   */
  rateNeed: RateNeed;
  /** Estimated rent minus the total payment. */
  monthlyCashFlow: number;
  /** DSCR and rate for each loan type at the same down payment, so the widget can compare without three round trips. */
  byTerm: Record<WidgetTerm, { dscr: number; rate: number }>;
  /** True when the listing's own tax figure was used instead of the purchase-price placeholder. */
  usedListingTax: boolean;
}

// Uses the search-scope rent provider, which stays on sample data, so the demo cannot run up paid rent calls.
export async function quoteWidget(i: WidgetInput): Promise<WidgetQuote> {
  const loanAmount = Math.round(i.price * (1 - i.downPct));
  const flags: Record<WidgetTerm, { interestOnly: boolean; fortyYear: boolean }> = {
    "30": { interestOnly: false, fortyYear: false },
    "40": { interestOnly: false, fortyYear: true },
    io: { interestOnly: true, fortyYear: false },
  };
  const terms = Object.keys(flags) as WidgetTerm[];
  const [providerRent, ...quotes] = await Promise.all([
    rents().estimate({
      id: "widget", address: i.address, city: i.city, state: i.state, zip: i.zip, price: i.price,
      beds: i.beds, baths: i.baths, sqft: i.sqft, propertyType: "SFR", daysOnMarket: 0, photoUrl: null, source: "widget",
    }),
    ...terms.map((t) => rates().quote({ ...flags[t], downPct: i.downPct, loanAmount })),
  ]);
  // Rent, in order of trust: the user's own figure, then the rent provider. While the provider is sample data,
  // demo listings use their own sample rent and other addresses fall back to the ZIP benchmark for their bedroom
  // count. Anything left is a rough stand-in and is flagged as a placeholder so callers can say so.
  let rent = providerRent;
  let rentBasis: WidgetQuote["rentBasis"] = "estimate";
  if (i.monthlyRent) {
    rent = { monthlyRent: i.monthlyRent, source: "provided by user" };
    rentBasis = "provided";
  } else if (providerRent.source === "fixture") {
    const beds = ([2, 3, 4].includes(i.beds) ? i.beds : 3) as BuyBoxBeds;
    const sample = sampleRentFor(i.address, i.zip) ?? zipRents(i.zip)?.rents[beds];
    if (sample) rent = { ...providerRent, monthlyRent: sample, low: Math.round(sample * 0.92), high: Math.round(sample * 1.08) };
    else rentBasis = "placeholder";
  }
  // Tax and insurance estimates follow the main site: reviewed state rates where they exist, else the placeholder.
  const stateA = assumptionsOrDefault(i.state);
  const taxAnnual = i.taxAnnual ?? i.price * stateA.taxRate;
  const hoa = i.hoaMonthly ?? 0;
  // HOA is a fixed monthly cost like tax, so fold it into the price-based rate the engine already handles.
  const a: Assumptions = { ...WIDGET_ASSUMPTIONS, insuranceRate: stateA.insuranceRate, taxRate: (taxAnnual + hoa * 12) / i.price };
  const selected: WidgetTerm = i.interestOnly ? "io" : i.fortyYear ? "40" : "30";
  const rateFor = (t: WidgetTerm) => quotes[terms.indexOf(t)];
  const run = (t: WidgetTerm, monthlyRent: number) =>
    computeDscr({ price: i.price, annualRate: rateFor(t).rate, ...flags[t], monthlyRent, downPct: i.downPct }, a);
  const mid = run(selected, rent.monthlyRent);
  const rate = rateFor(selected);
  return {
    dscr: mid.dscr,
    dscrLow: rent.low ? run(selected, rent.low).dscr : undefined,
    dscrHigh: rent.high ? run(selected, rent.high).dscr : undefined,
    monthlyRent: rent.monthlyRent,
    rentSource: rent.source,
    rentBasis,
    rate: rate.rate,
    rateSource: rate.source,
    monthlyPI: mid.monthlyPI,
    monthlyTax: taxAnnual / 12,
    monthlyInsurance: (i.price * stateA.insuranceRate) / 12,
    monthlyHoa: hoa,
    pitia: mid.pitia,
    downPct: i.downPct,
    downPayment: mid.downPayment,
    need: requiredDownPayment(
      { price: i.price, annualRate: rate.rate, ...flags[selected], monthlyRent: rent.monthlyRent },
      undefined,
      a,
    ),
    rateNeed: requiredRate(
      { price: i.price, annualRate: rate.rate, ...flags[selected], monthlyRent: rent.monthlyRent, downPct: i.downPct },
      undefined,
      a,
    ),
    monthlyCashFlow: rent.monthlyRent - mid.pitia,
    byTerm: Object.fromEntries(
      terms.map((t) => [t, { dscr: run(t, rent.monthlyRent).dscr, rate: rateFor(t).rate }]),
    ) as WidgetQuote["byTerm"],
    usedListingTax: i.taxAnnual !== undefined,
  };
}
