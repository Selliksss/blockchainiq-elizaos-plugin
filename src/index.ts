/**
 * elizaOS plugin: buy Blockchain IQ crypto market data one call at a time over x402.
 *
 * The plugin gives an elizaOS agent two things it otherwise has to hand-roll: a
 * client that pays per request in USDC on Base, and an action that names the two
 * resources the build bounty asks for. The payer is a dedicated wallet, and every
 * payment is capped before it is signed.
 */
import type { Action, IAgentRuntime, Memory, Plugin, State } from "@elizaos/core";
import {
  BOUNTY_RESOURCES,
  createPaidFetch,
  formatProof,
  paidCall,
  type BountyResource,
  type PaymentProof,
} from "./x402.js";

/** Read the payer key and the cap from the environment, once, with a clear failure. */
function readConfig(runtime?: IAgentRuntime) {
  const settings = (runtime as unknown as { getSetting?: (k: string) => string | null } | undefined) ?? {};
  const fromRuntime = (key: string) => {
    try {
      return settings.getSetting?.(key) ?? null;
    } catch {
      return null;
    }
  };

  const privateKey = (fromRuntime("BLOCKCHAINIQ_PRIVATE_KEY") ??
    process.env.BLOCKCHAINIQ_PRIVATE_KEY ??
    process.env.AGENT_PRIVATE_KEY) as `0x${string}` | undefined;

  if (!privateKey || !/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
    throw new Error(
      "No payer wallet. Set BLOCKCHAINIQ_PRIVATE_KEY to the private key of a dedicated " +
        "Base wallet holding a small USDC balance. This wallet pays, so keep it small."
    );
  }

  const capRaw = fromRuntime("BLOCKCHAINIQ_MAX_USDC_PER_CALL") ?? process.env.BLOCKCHAINIQ_MAX_USDC_PER_CALL;
  const maxAmountPerPayment = capRaw ? Number(capRaw) : 2.0;
  if (!Number.isFinite(maxAmountPerPayment) || maxAmountPerPayment <= 0) {
    throw new Error(`BLOCKCHAINIQ_MAX_USDC_PER_CALL must be a positive number, got ${capRaw}`);
  }

  return { privateKey, maxAmountPerPayment };
}

/** One paid fetch per runtime, built on first use. */
const clients = new WeakMap<IAgentRuntime, ReturnType<typeof createPaidFetch>>();
function clientFor(runtime: IAgentRuntime) {
  const existing = clients.get(runtime);
  if (existing) return existing;
  const built = createPaidFetch(readConfig(runtime));
  clients.set(runtime, built);
  return built;
}

interface BuyParams {
  resource?: BountyResource;
  days?: number;
}

const buyMarketData: Action = {
  name: "BUY_BLOCKCHAINIQ_MARKET_DATA",
  similes: ["BUY_MARKET_DATA", "PAY_FOR_CRYPTO_DATA", "X402_FETCH"],
  description:
    "Buy one Blockchain IQ crypto market data resource, paying per call in USDC on Base " +
    "over the x402 standard. The two bounty resources are 'brief' ($0.01, prices and moves " +
    "for BTC, ETH, SOL and XRP plus events in the next 48 hours) and 'event-risk' ($0.05, " +
    "scheduled market-moving events for the next 7 days). Use it when the agent needs " +
    "current market data it does not already hold. Errors are never charged.",
  validate: async (_runtime: IAgentRuntime, message: Memory) => {
    const text = (message.content?.text ?? "").toLowerCase();
    return /\b(brief|event[- ]?risk|market data|crypto data|x402)\b/.test(text);
  },
  handler: async (runtime: IAgentRuntime, message: Memory, _state?: State, options?: unknown) => {
    const params = ((options as { parameters?: BuyParams } | undefined)?.parameters ?? {}) as BuyParams;

    let resource: BountyResource | undefined = params.resource;
    if (!resource) {
      const text = (message.content?.text ?? "").toLowerCase();
      if (text.includes("event") || text.includes("risk")) resource = "event-risk";
      else if (text.includes("brief") || text.includes("market")) resource = "brief";
    }
    if (!resource || !(resource in BOUNTY_RESOURCES)) {
      return {
        success: false,
        text:
          "Which resource? Use 'brief' for prices and moves ($0.01) or 'event-risk' for " +
          "scheduled events ($0.05).",
      };
    }

    const spec = BOUNTY_RESOURCES[resource];
    const query: Record<string, string | number> =
      resource === "event-risk" ? { days: params.days ?? spec.params.days ?? 7 } : {};

    let proof: PaymentProof | null = null;
    try {
      const { payFetch } = clientFor(runtime);
      const result = await paidCall<Record<string, unknown>>(payFetch, spec.path, query);
      proof = result.proof;

      return {
        success: true,
        text: `${resource} bought for ${spec.price}. ${formatProof(proof)}`,
        data: { resource, ...result.data },
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        text: `The paid call to ${resource} did not go through: ${reason}`,
        data: { resource, proof },
      };
    }
  },
  examples: [
    [
      {
        name: "{{user1}}",
        content: { text: "What is bitcoin doing right now, and is there anything on the calendar?" },
      },
      {
        name: "{{agent}}",
        content: {
          text: "I will buy the market brief, which costs a cent.",
          action: "BUY_BLOCKCHAINIQ_MARKET_DATA",
        },
      },
    ],
    [
      {
        name: "{{user1}}",
        content: { text: "Any market-moving events in the next week?" },
      },
      {
        name: "{{agent}}",
        content: {
          text: "I will buy the event-risk feed for seven days.",
          action: "BUY_BLOCKCHAINIQ_MARKET_DATA",
        },
      },
    ],
  ],
};

export const blockchainIqPlugin: Plugin = {
  name: "blockchainiq-x402",
  description:
    "Buy Blockchain IQ crypto market data per call over the x402 standard, paid in USDC on Base.",
  actions: [buyMarketData],
};

export default blockchainIqPlugin;

export * from "./x402.js";
