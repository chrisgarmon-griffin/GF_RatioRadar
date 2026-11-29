import type { Metadata } from "next";
import Script from "next/script";
import { priceBand, track } from "@/lib/events";

export const metadata: Metadata = {
  title: "Your DSCR scenario | Revestor",
  robots: { index: false, follow: false },
};

/**
 * Where the connector's loan officer link lands (PRIVATE DEMO). It shows the investor's scenario again, lets them
 * adjust it, and holds the contact form and consent language. No contact details are taken in the AI chat itself.
 * Everything comes from the link's query string, which the investor's assistant filled in from their own question.
 */
type Params = Record<string, string | undefined>;

const CSS = `
.ck{--ink:#10213a;--muted:#516175;--line:#dce4ed;--paper:#f5f8fc;--blue:#061b57;--lime:#a5cf00;
  --serif:'Revestor Serif',Georgia,serif;--mono:'Revestor Mono',ui-monospace,monospace;
  background:var(--paper);min-height:100vh;color:var(--ink);font:15px/1.6 'Revestor Sans',system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.ck *{box-sizing:border-box}
.ck .top{background:var(--blue);color:#fff;padding:14px 20px;display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap}
.ck .brand{font:500 21px/1 var(--serif);letter-spacing:-.03em}.ck .brand i{font-style:normal;color:var(--lime)}
.ck .by{font:500 10px/1.3 var(--mono);letter-spacing:.06em;text-transform:uppercase;opacity:.72}
.ck .wrap{max-width:1040px;margin:0 auto;padding:36px 20px 64px;display:grid;grid-template-columns:minmax(0,5fr) minmax(0,5fr);gap:40px;align-items:start}
.ck .eyebrow{font:500 11px/1.3 var(--mono);letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin:0 0 12px}
.ck h1{font:500 clamp(28px,4vw,42px)/1.1 var(--serif);letter-spacing:-.035em;margin:0;text-wrap:balance}
.ck .lede{color:var(--muted);font-size:16px;margin:14px 0 24px;max-width:48ch}
.ck dl{margin:0;border:1px solid var(--line);border-radius:16px;background:#fff;overflow:hidden}
.ck dl div{display:grid;grid-template-columns:120px minmax(0,1fr);gap:12px;padding:10px 16px;border-top:1px solid var(--line);font-size:14px}
.ck dl div:first-child{border-top:0}.ck dt{color:var(--muted);font-weight:600}.ck dd{margin:0}
.ck .mono{font-family:var(--mono);font-variant-numeric:tabular-nums}
.ck h2{font:500 20px/1.2 var(--serif);letter-spacing:-.03em;margin:28px 0 10px}
.ck ol{margin:0;padding-left:20px;display:grid;gap:6px;color:var(--muted);font-size:14px}
.ck .fine{font-size:11.5px;color:var(--muted);margin:22px 0 0;max-width:60ch}
.ck .bad{background:#fff;border:1px dashed var(--line);border-radius:20px;padding:32px;grid-column:1/-1}
.ck a{color:var(--blue);text-decoration:underline;text-underline-offset:3px}
@media (max-width:820px){.ck .wrap{grid-template-columns:minmax(0,1fr);gap:28px}}
`;

const num = (v: string | undefined) => (v !== undefined && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);
const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
const LOANS = ["30-year", "40-year", "interest-only"];

export default async function Check({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const price = num(sp.price);
  const zip = /^\d{5}$/.test(sp.zip ?? "") ? sp.zip! : undefined;
  const clean = (v: string | undefined, max: number) => (v ?? "").trim().slice(0, max);
  const address = clean(sp.address, 120), city = clean(sp.city, 80), state = clean(sp.state, 2).toUpperCase();
  const down = Math.min(50, Math.max(20, Math.round(num(sp.down) ?? 20)));
  const loan = LOANS.includes(sp.loan ?? "") ? sp.loan! : "30-year";
  const tax = num(sp.tax), hoa = num(sp.hoa), rent = num(sp.rent);
  const sid = /^s_[a-z0-9]{6,20}$/.test(sp.sid ?? "") ? sp.sid! : undefined;
  const valid = price !== undefined && price >= 20_000 && zip !== undefined;
  if (valid) track("handoff_opened", { sid: sid ?? null, zip, priceBand: priceBand(price), source: sp.utm_medium === "mcp" ? "mcp" : "direct" });
  const where = [address, city, state, zip].filter(Boolean).join(", ");

  return (
    <div className="ck">
      <style>{CSS}</style>
      <div className="top">
        <span className="brand">RE<i>vestor</i></span>
        <span className="by">Powered by Griffin Funding</span>
      </div>
      <div className="wrap">
        {!valid ? (
          <div className="bad">
            <h1>This link is missing the property details.</h1>
            <p className="lede">It needs at least a price and a ZIP code. Ask your assistant for a new link, or <a href="/">start a search on Revestor</a>.</p>
          </div>
        ) : (
          <>
            <section>
              <p className="eyebrow">Your scenario</p>
              <h1>Check loan options for this property.</h1>
              <p className="lede">Here is the scenario from your chat. Adjust the down payment or loan type, then send it to a Griffin Funding loan officer.</p>
              <dl>
                <div><dt>Property</dt><dd>{where}</dd></div>
                <div><dt>Price</dt><dd className="mono">{money(price)}</dd></div>
                <div><dt>Down payment</dt><dd className="mono">{down}% · {money((price * down) / 100)}</dd></div>
                <div><dt>Loan type</dt><dd>{loan}</dd></div>
                {tax ? <div><dt>Annual taxes</dt><dd className="mono">{money(tax)}</dd></div> : null}
                {hoa ? <div><dt>HOA dues</dt><dd className="mono">{money(hoa)}/mo</dd></div> : null}
                {rent ? <div><dt>Your rent</dt><dd className="mono">{money(rent)}/mo</dd></div> : null}
              </dl>
              <h2>What happens next</h2>
              <ol>
                <li>You send the scenario with your contact details.</li>
                <li>A licensed loan officer reviews it and confirms the rent against a lease or appraisal.</li>
                <li>They come back with the loan options that fit.</li>
              </ol>
              <p className="fine">
                Nothing was sent from your chat. Estimate only, provided by Griffin Funding. Not a loan offer, approval or commitment to lend.
              </p>
            </section>
            <aside>
              <div
                data-revestor-widget=""
                data-address={address} data-city={city} data-state={state} data-zip={zip}
                data-price={price} data-beds={num(sp.beds) ?? ""} data-baths={num(sp.baths) ?? ""} data-sqft={num(sp.sqft) ?? ""}
                data-tax-annual={tax ?? ""} data-hoa-monthly={hoa ?? ""} data-rent={rent ?? ""}
                data-down={down} data-term={loan} data-sid={sid ?? ""}
              />
            </aside>
          </>
        )}
      </div>
      <Script src="/revestor-widget.js" strategy="afterInteractive" />
    </div>
  );
}
