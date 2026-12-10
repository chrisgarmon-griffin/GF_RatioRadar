# Revestor MCP connector (private demo)

A Model Context Protocol server so an investor's AI assistant (Claude, ChatGPT and others) can ask Revestor for DSCR answers. The assistant brings the property. Revestor supplies the math, the rent and rate estimates, and a link to a Griffin loan officer. No listing feed is involved.

Status: private demo on sample rent and rate. Not submitted to any connector directory. Not reviewed by compliance.

## Tools

| Tool | What it answers |
|---|---|
| `dscr_quote` | DSCR for one property, the payment breakdown, the down payment needed to reach 1.0, the rate a buydown would need to reach 1.0 at the chosen down payment (rounded down to 0.125%, a target and not pricing), and a 30-year, 40-year and interest-only comparison. Uses the listing's real taxes and HOA when given. |
| `zip_buy_box` | The highest price that still reaches 1.0 in a ZIP, by bedrooms and down payment. Demo data covers eight ZIPs. |
| `find_partner_listings` | Partner broker listings ranked by DSCR, with agent and brokerage credit. Demo listings are fictional. |
| `loan_officer_handoff` | A link to Griffin's form with the scenario and tracking tags attached. Collects nothing in chat. |

`dscr_quote` also takes `monthly_rent` when the investor states their own rent, and it replaces the estimate. When no rent
estimate exists for an address, the answer says so and asks for the rent instead of presenting a guess as real.

The handoff link opens `/check`, Revestor's scenario page. It shows the scenario again, lets the investor adjust it, and
holds the contact form and consent language. Each link carries a scenario id (`sid`) that is saved on the lead.

## Funnel tracking

`src/lib/events.ts` writes one JSON line per step to the server log (Vercel runtime logs): `mcp_tool` (tool, ZIP, price
band, which assistant), `handoff_created`, `handoff_opened`. The lead record carries the same `sid` and the `utm_medium=mcp`
tag. No names, emails, phones or street addresses are logged. This is enough to count a demo or a short test. A public
launch needs a durable store and a HubSpot lead-source value so leads can be joined to funded loans.

Every result carries the "estimate only, not a loan offer" disclosure, and a demo flag while `NEXT_PUBLIC_DEMO_MODE` is not `false`.

## Run it

Local, for Claude Code or Claude Desktop on your own machine:

```
claude mcp add revestor -- npx tsx /full/path/to/GF_RatioRadar/scripts/revestor-mcp.ts
```

Hosted, as a remote connector: `POST https://<host>/api/mcp` (Streamable HTTP, stateless JSON replies).
Set `MCP_ACCESS_KEY` and pass it as `Authorization: Bearer <key>` or `?key=<key>`.
Vercel previews sit behind Vercel Authentication, which an AI assistant cannot sign in to. The demo therefore uses two secrets
in the connector URL, set up on 2026-11-29:

```
https://<preview host>/api/mcp?x-vercel-protection-bypass=<bypass secret>&key=<MCP_ACCESS_KEY>
```

- `x-vercel-protection-bypass`: a Vercel "Protection Bypass for Automation" secret on the `ratio-radar` project. It lets a
  request past the team login. It works for every page of every protected deployment in the project, not only `/api/mcp`.
- `key`: `MCP_ACCESS_KEY`, set as a preview environment variable for this branch only.

Neither secret is stored in this repo. Revoke the bypass secret in Vercel (Project Settings, Deployment Protection) when the demo is over.

## Before any public launch

- Real rent (licensed source, with spend caps) and a real rate from BankingBridge. A public connector must not return sample values.
- Compliance review of the disclosure text and tool descriptions, and the NMLS number set in `NEXT_PUBLIC_NMLS`.
- The handoff link must point at a live form with reviewed consent language (`NEXT_PUBLIC_PREQUAL_URL`).
- Leads tagged `utm_medium=mcp` need to be traceable to funded loans.
- Read the current submission requirements for each assistant's connector directory. Not researched yet.
- Proper authentication and rate limiting for public traffic. The demo limiter is per server instance.

## Code

- `src/lib/mcp.ts`: tools and the JSON-RPC handler, independent of transport.
- `src/app/api/mcp/route.ts`: HTTP endpoint.
- `scripts/revestor-mcp.ts`: stdio entry point.
- `src/lib/mcp.test.ts`: protocol and tool tests.
