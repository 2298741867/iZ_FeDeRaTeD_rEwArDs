/**
 * Read-only UTC balance checks on the Polygon Amoy TESTNET.
 *
 * UTC here is a testnet token (chain 80002). It is not on Polygon mainnet
 * and no dollar value is claimed for it. Checking a balance only sends the
 * public wallet address to a public RPC endpoint via `eth_call`
 * (`balanceOf`). It never asks for a private key or seed phrase, never
 * connects a wallet, and never signs or sends a transaction.
 */

/** Izzie's public founder / treasury wallet on Polygon Amoy testnet. */
export const FOUNDER_AMOY_WALLET = '0xBd572EA949c281996629Bf9E2Cfb9ff659814306';

/** UTC token contract on Polygon Amoy testnet. */
export const UTC_AMOY_CONTRACT = '0x3Cd6536D0aa3757429C6d825804140F364a15164';

export const UTC_AMOY_CHAIN_ID = 80002;
export const UTC_DECIMALS = 18;
export const UTC_AMOY_NETWORK_NAME = 'Polygon Amoy testnet';

/** Public Amoy RPC endpoints, tried in order until one answers. */
export const UTC_AMOY_RPC_URLS: readonly string[] = [
  'https://rpc-amoy.polygon.technology',
  'https://polygon-amoy-bor-rpc.publicnode.com',
  'https://rpc.ankr.com/polygon_amoy',
];

export const UTC_AMOY_EXPLORER = 'https://amoy.polygonscan.com';

/** ERC-20 `balanceOf(address)` function selector. */
const BALANCE_OF_SELECTOR = '0x70a08231';

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;

/** True only for a `0x` followed by exactly 40 hex characters. */
export function isValidWalletAddress(value: string): boolean {
  return ADDRESS_PATTERN.test(value.trim());
}

/**
 * Trim a pasted address and return it, or throw a plain-language error
 * explaining what a wallet address should look like.
 */
export function normalizeWalletAddress(value: string): string {
  const address = value.trim();
  if (!address) {
    throw new Error('Paste a wallet address first — it starts with 0x.');
  }
  if (!ADDRESS_PATTERN.test(address)) {
    throw new Error(
      'That does not look like a wallet address. It should be 0x followed by 40 letters and numbers (42 characters in all).',
    );
  }
  return address;
}

/** ABI calldata for `balanceOf(address)`. */
export function balanceOfCallData(address: string): string {
  const normalized = normalizeWalletAddress(address);
  return BALANCE_OF_SELECTOR + normalized.slice(2).toLowerCase().padStart(64, '0');
}

/**
 * Format a raw on-chain balance (smallest units) as a UTC amount with
 * thousands separators, e.g. 724922250000000000000000n -> "724,922.25".
 * Trailing fraction zeros are trimmed; the full precision is kept.
 */
export function formatUtcBalance(rawBalance: bigint, decimals: number = UTC_DECIMALS): string {
  if (rawBalance < 0n) {
    throw new Error('A UTC balance cannot be negative.');
  }
  const scale = 10n ** BigInt(decimals);
  const whole = rawBalance / scale;
  const fraction = rawBalance % scale;
  const wholeText = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (fraction === 0n) {
    return wholeText;
  }
  const fractionText = fraction
    .toString()
    .padStart(decimals, '0')
    .replace(/0+$/, '');
  return `${wholeText}.${fractionText}`;
}

/** Parse the hex result of an `eth_call` into a raw balance. */
export function parseEthCallBalance(result: unknown): bigint {
  if (typeof result !== 'string' || !/^0x[0-9a-fA-F]+$/.test(result)) {
    throw new Error('The testnet returned an answer we could not read. Please try again.');
  }
  return BigInt(result);
}

export function amoyAddressExplorerUrl(address: string): string {
  return `${UTC_AMOY_EXPLORER}/address/${normalizeWalletAddress(address)}`;
}

export function amoyContractExplorerUrl(): string {
  return `${UTC_AMOY_EXPLORER}/address/${UTC_AMOY_CONTRACT}`;
}

export interface UtcBalanceResult {
  address: string;
  rawBalance: bigint;
  /** Formatted UTC amount, e.g. "724,922.25". */
  formattedBalance: string;
  /** The public RPC endpoint that answered. */
  rpcUrl: string;
}

export type FetchLike = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

/**
 * Read the UTC balance of any wallet on Polygon Amoy testnet.
 * Read-only: one `eth_call` to `balanceOf`, no signing, no transaction.
 * Falls back through the public RPC list; throws a plain-language error
 * if the address is invalid or no endpoint answers.
 */
export async function fetchUtcBalance(
  address: string,
  fetchFn: FetchLike = globalThis.fetch as unknown as FetchLike,
  rpcUrls: readonly string[] = UTC_AMOY_RPC_URLS,
): Promise<UtcBalanceResult> {
  const normalized = normalizeWalletAddress(address);
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'eth_call',
    params: [{ to: UTC_AMOY_CONTRACT, data: balanceOfCallData(normalized) }, 'latest'],
  });

  for (const rpcUrl of rpcUrls) {
    try {
      const controller =
        typeof AbortController !== 'undefined' ? new AbortController() : undefined;
      const timeout = controller
        ? setTimeout(() => controller.abort(), 8000)
        : undefined;
      let response: { ok: boolean; json: () => Promise<unknown> };
      try {
        response = await fetchFn(rpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          signal: controller?.signal,
        });
      } finally {
        if (timeout !== undefined) clearTimeout(timeout);
      }
      if (!response.ok) continue;
      const payload = (await response.json()) as { result?: unknown; error?: unknown };
      if (!payload || payload.error || payload.result === undefined) continue;
      const rawBalance = parseEthCallBalance(payload.result);
      return {
        address: normalized,
        rawBalance,
        formattedBalance: formatUtcBalance(rawBalance),
        rpcUrl,
      };
    } catch {
      // Endpoint unreachable, timed out, or unreadable — try the next one.
      continue;
    }
  }

  throw new Error(
    'Could not reach the Polygon Amoy testnet right now. Please check your connection and try again in a moment.',
  );
}
