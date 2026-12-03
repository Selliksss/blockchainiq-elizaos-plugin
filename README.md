# @blockchainiq/plugin-blockchainiq-x402

An [elizaOS](https://elizaos.ai) plugin that lets an agent buy Blockchain IQ crypto
market data **one call at a time**, paying per request in **USDC on Base** over the
[x402](https://www.blockchainiq.co/glossary/x402) standard. No account, no API key,
no subscription.

## Why this exists

Blockchain IQ sells crypto data and research to software agents. An unpaid request
answers `HTTP 402` with the price; an x402 client signs a USDC payment for exactly
that amount and retries. This plugin wires that into elizaOS, so an agent can reach
the data the same way it reaches any other action.

It covers the two resources named in their build bounty:

| Resource | Price | What it returns |
|---|---|---|
| `brief` | $0.01 | BTC, ETH, SOL and XRP prices with 24h, 7d and 30d moves, events in the next 48 hours, short risk flags. No parameters. |
| `event-risk` | $0.05 | US data releases, central bank decisions, Treasury auctions and dated crypto milestones, 7 days ahead by default. |

## Install

```bash
npm install
npm run build
```

## Use

```ts
import { AgentRuntime } from "@elizaos/core";
import blockchainIqPlugin from "@blockchainiq/plugin-blockchainiq-x402";

const runtime = new AgentRuntime({
  character,
  plugins: [blockchainIqPlugin],
});
```

Set two variables:

| Variable | Meaning |
|---|---|
| `BLOCKCHAINIQ_PRIVATE_KEY` | The private key of a **dedicated** Base wallet holding a small USDC balance. This wallet pays, so keep it small. |
| `BLOCKCHAINIQ_MAX_USDC_PER_CALL` | Optional. Refuse any single payment dearer than this, in dollars. Defaults to `2.00`. |

Then ask the agent for market data, and it calls the action:

```
user:  What is bitcoin doing right now?
agent: [BUY_BLOCKCHAINIQ_MARKET_DATA]  → buys brief for $0.01
```

## The safeguards, and why each one is there

**The cap is enforced before the signature.** `maxAmountPerPayment` is passed to the
x402 client, so a resource priced above it is refused rather than paid. The agent
cannot spend more than the cap on one call, whatever the server asks for.

**Base only.** The scheme is pinned to `eip155:8453`, so a `402` naming another chain
cannot move funds elsewhere. Settlement is checked again after the fact: a payment
that comes back on a different network is reported as a failure.

**Errors are never charged.** A `4xx` or `5xx` costs nothing, so a mistyped path is
free. The action reports the status rather than pretending a call succeeded.

**The proof is read from the response, not assumed.** The settlement transaction hash
comes from the `PAYMENT-RESPONSE` header the server sets once the payment settles. A
call that returns data without a proof is reported with `proof: null`, not counted as
a clean success.

**The payer key is validated at first use.** A missing or malformed key throws with a
message that says what to set, instead of failing somewhere inside the payment path.

## What a paid call looks like on the wire

From a live `402` on `/api/x402/v1/brief`:

```json
{
  "x402Version": 2,
  "accepts": [
    {
      "scheme": "exact",
      "network": "eip155:8453",
      "amount": "10000",
      "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      "payTo": "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e",
      "maxTimeoutSeconds": 300,
      "extra": { "name": "USD Coin", "version": "2" }
    }
  ]
}
```

`amount` is in USDC base units, so `10000` is one cent.

## Layout

```
src/x402.ts    the paid fetch, the cap, the network pin, the proof reader
src/index.ts   the elizaOS action and plugin
```

## Verify it without spending anything

```bash
# the free catalogue: every resource, price and parameter
curl -s https://www.blockchainiq.co/api/x402/v1 | head

# the free sample: live data, unpaid
curl -s https://www.blockchainiq.co/api/x402/v1/sample | head

# a paid resource, unpaid: expect 402 with a PAYMENT-REQUIRED header
curl -sD - -o /dev/null https://www.blockchainiq.co/api/x402/v1/brief
```

## License

MIT
