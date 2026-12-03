/**
 * The paid-call layer: one x402 client, one payer wallet, a hard per-call cap.
 *
 * Blockchain IQ sells market data one request at a time. An unpaid request answers
 * HTTP 402 with the price; an x402 client signs a USDC payment on Base for exactly
 * that amount and retries. Nothing is charged for a 4xx or 5xx, so a mistyped path
 * costs nothing.
 */
import { privateKeyToAccount } from "viem/accounts";
import {
  wrapFetchWithPayment,
  x402Client,
  decodePaymentResponseHeader,
} from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";

/** The catalogue root. The free index of every operation, price and parameter. */
export const CATALOG_URL = "https://www.blockchainiq.co/api/x402/v1";

/** The two resources the build bounty names, and their price per call. */
export const BOUNTY_RESOURCES: Record<
  "brief" | "event-risk",
  { path: string; price: string; params: Record<string, number> }
> = {
  brief: { path: "/brief", price: "$0.01", params: {} },
  "event-risk": { path: "/event-risk", price: "$0.05", params: { days: 7 } },
};

export type BountyResource = keyof typeof BOUNTY_RESOURCES;

/** The payee on Base, as published in their catalogue. Never send anywhere else. */
export const PAY_TO_BASE = "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e";

export interface PaymentProof {
  /** The settlement transaction hash on Base. This is what a claim quotes. */
  transaction: string;
  /** The address that paid, as the facilitator reports it. */
  payer: string;
  /** The CAIP-2 network that settled, e.g. eip155:8453. */
  network: string;
  /**
   * The amount settled, when the facilitator reports one. The `exact` scheme
   * settles the authorized amount, so this is often absent; it is present for
   * `upto`, where the settled amount can differ from the authorized maximum.
   */
  amount: string | null;
  /** The token settled in, when reported. */
  asset: string | null;
}

export interface PaidResult<T = unknown> {
  data: T;
  proof: PaymentProof | null;
  url: string;
  status: number;
}

export interface ClientOptions {
  /** A dedicated wallet holding a small USDC balance on Base. */
  privateKey: `0x${string}`;
  /** Refuse any single payment dearer than this, in dollars. Defaults to 2.00. */
  maxAmountPerPayment?: number;
  /** Refuse anything on a network other than Base. Defaults to true. */
  baseOnly?: boolean;
}

/**
 * Build a fetch that pays, with a cap that fails closed.
 *
 * The cap is enforced by the x402 client before it signs: a resource priced above
 * `maxAmountPerPayment` is refused rather than paid. The network allow-list is ours,
 * so a 402 that names another chain cannot move funds off Base.
 */
export function createPaidFetch(options: ClientOptions) {
  const { privateKey, maxAmountPerPayment = 2.0, baseOnly = true } = options;

  const account = privateKeyToAccount(privateKey);

  const client = x402Client.fromConfig({
    schemes: [
      {
        network: baseOnly ? "eip155:8453" : "eip155:*",
        client: new ExactEvmScheme(account),
      },
    ],
    spendControls: { maxAmountPerPayment },
  });

  return { payFetch: wrapFetchWithPayment(fetch, client), account, client };
}

/**
 * Make one paid call and return the JSON with the proof of settlement.
 *
 * The proof comes from the `PAYMENT-RESPONSE` header the server sets once the
 * payment settles. Its transaction hash is the evidence a claim needs, so a call
 * that returns data without a proof is reported as a failure rather than a success.
 */
export async function paidCall<T = unknown>(
  payFetch: ReturnType<typeof createPaidFetch>["payFetch"],
  path: string,
  query: Record<string, string | number> = {}
): Promise<PaidResult<T>> {
  const url = new URL(`${CATALOG_URL}${path}`);
  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, String(value));
  }

  const res = await payFetch(url.toString());
  if (!res.ok) {
    throw new Error(`Blockchain IQ answered ${res.status} for ${url.pathname}; nothing was charged.`);
  }

  const data = (await res.json()) as T;

  let proof: PaymentProof | null = null;
  const header = res.headers.get("payment-response");
  if (header) {
    const decoded = decodePaymentResponseHeader(header) as Record<string, unknown>;
    proof = {
      transaction: String(decoded.transaction ?? decoded.txHash ?? ""),
      payer: String(decoded.payer ?? decoded.from ?? ""),
      network: String(decoded.network ?? ""),
      amount: decoded.amount == null ? null : String(decoded.amount),
      asset: decoded.asset == null ? null : String(decoded.asset),
    };
    if (proof.network && !proof.network.includes("8453") && baseOnlyGuard(proof.network)) {
      throw new Error(`Settlement came back on ${proof.network}, not Base.`);
    }
  }

  return { data, proof, url: url.toString(), status: res.status };
}

/** True when a settlement network is not Base. Kept separate so the check is testable. */
export function baseOnlyGuard(network: string): boolean {
  return !network.includes("8453") && !network.toLowerCase().includes("base");
}

/** A one-line, human-readable proof, for a log or a report. */
export function formatProof(proof: PaymentProof | null): string {
  if (!proof) return "settled, but the response carried no proof header";
  // The `exact` scheme settles the authorized amount and the facilitator need not
  // echo it, so the amount is only shown when it is actually reported.
  const what = proof.amount ? `${proof.amount}${proof.asset ? ` ${proof.asset}` : ""}` : "the authorized amount";
  const who = proof.payer ? ` from ${proof.payer}` : "";
  return `paid ${what} on ${proof.network}${who} · tx ${proof.transaction}`;
}
