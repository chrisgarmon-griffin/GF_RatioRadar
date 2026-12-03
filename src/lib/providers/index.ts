import { fixtureListings, fixtureRate, fixtureRent } from "./fixtures";
import { createHouseCanaryRent } from "./housecanary";
import { createRentCastRent } from "./rentcast";
import type { ListingProvider, RateProvider, RentProvider } from "./types";

/**
 * Provider registry. Live providers are chosen by env and never fall back to fixtures: a misconfigured
 * live provider throws so the API returns an error instead of showing sample numbers as real ones.
 */
function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required for this provider`);
  return v;
}

let rentSingleton: RentProvider | undefined;
let rentcastSingleton: RentProvider | undefined;

export const listings = (): ListingProvider => {
  const p = process.env.LISTINGS_PROVIDER;
  if (!p || p === "fixture") return fixtureListings;
  throw new Error(`listings provider "${p}" is not implemented yet`);
};

/**
 * scope "lookup" (the check-an-address tool) can use live rent while search still runs on sample listings:
 * LOOKUP_RENT_PROVIDER overrides RENT_PROVIDER there. It is an explicit opt-in with its own rate limit and
 * daily cap, so the demo-mode guard below applies to the search scope only.
 */
export const rents = (scope: "search" | "lookup" = "search"): RentProvider => {
  const lookup = scope === "lookup" && process.env.LOOKUP_RENT_PROVIDER;
  const p = lookup || process.env.RENT_PROVIDER;
  if (!p || p === "fixture") return fixtureRent;
  if (p === "rentcast") {
    if (!lookup && process.env.NEXT_PUBLIC_DEMO_MODE !== "false")
      throw new Error("Live rent lookups are disabled in demo mode");
    return (rentcastSingleton ??= createRentCastRent({ apiKey: need("RENTCAST_API_KEY") }));
  }
  if (p === "housecanary") {
    if (!lookup && process.env.NEXT_PUBLIC_DEMO_MODE !== "false")
      throw new Error("Live rent lookups are disabled in demo mode");
    return (rentSingleton ??= createHouseCanaryRent({
      key: need("HOUSECANARY_API_KEY"),
      secret: need("HOUSECANARY_API_SECRET"),
    }));
  }
  throw new Error(`rent provider "${p}" is not implemented`);
};

export const rates = (): RateProvider => {
  const p = process.env.RATE_PROVIDER;
  if (!p || p === "fixture") return fixtureRate;
  if (p === "bankingbridge") {
    throw new Error(
      "BankingBridge prototype is not a live pricing integration. Account-specific DSCR mapping and rate-card selection must be verified first.",
    );
  }
  throw new Error(`rate provider "${p}" is not implemented`);
};

export * from "./types";
