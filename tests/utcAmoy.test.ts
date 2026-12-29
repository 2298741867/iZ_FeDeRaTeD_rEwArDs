import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FOUNDER_AMOY_WALLET,
  UTC_AMOY_CHAIN_ID,
  UTC_AMOY_CONTRACT,
  UTC_AMOY_RPC_URLS,
  UTC_DECIMALS,
  amoyAddressExplorerUrl,
  amoyContractExplorerUrl,
  balanceOfCallData,
  fetchUtcBalance,
  formatUtcBalance,
  isValidWalletAddress,
  normalizeWalletAddress,
  parseEthCallBalance,
  type FetchLike,
} from '../src/lib/utcAmoy.ts';

describe('UTC on Polygon Amoy testnet constants', () => {
  it('pins the founder wallet, contract, chain, and decimals', () => {
    assert.equal(FOUNDER_AMOY_WALLET, '0xBd572EA949c281996629Bf9E2Cfb9ff659814306');
    assert.equal(UTC_AMOY_CONTRACT, '0x3Cd6536D0aa3757429C6d825804140F364a15164');
    assert.equal(UTC_AMOY_CHAIN_ID, 80002);
    assert.equal(UTC_DECIMALS, 18);
    assert.ok(isValidWalletAddress(FOUNDER_AMOY_WALLET));
    assert.ok(isValidWalletAddress(UTC_AMOY_CONTRACT));
  });

  it('tries the public Amoy RPC first, with fallbacks', () => {
    assert.equal(UTC_AMOY_RPC_URLS[0], 'https://rpc-amoy.polygon.technology');
    assert.ok(UTC_AMOY_RPC_URLS.length >= 3);
  });

  it('builds Amoy explorer links', () => {
    assert.equal(
      amoyAddressExplorerUrl(FOUNDER_AMOY_WALLET),
      `https://amoy.polygonscan.com/address/${FOUNDER_AMOY_WALLET}`,
    );
    assert.equal(
      amoyContractExplorerUrl(),
      `https://amoy.polygonscan.com/address/${UTC_AMOY_CONTRACT}`,
    );
  });
});

describe('wallet address validation', () => {
  it('accepts 0x plus 40 hex characters, any case, with stray spaces', () => {
    assert.equal(isValidWalletAddress(FOUNDER_AMOY_WALLET), true);
    assert.equal(isValidWalletAddress(FOUNDER_AMOY_WALLET.toLowerCase()), true);
    assert.equal(isValidWalletAddress(`  ${FOUNDER_AMOY_WALLET}  `), true);
    assert.equal(normalizeWalletAddress(`  ${FOUNDER_AMOY_WALLET}  `), FOUNDER_AMOY_WALLET);
  });

  it('rejects empty, short, long, non-hex, and prefix-less input', () => {
    for (const bad of [
      '',
      '   ',
      '0x1234',
      FOUNDER_AMOY_WALLET + 'ab',
      '0x' + 'g'.repeat(40),
      FOUNDER_AMOY_WALLET.slice(2),
      'not a wallet',
    ]) {
      assert.equal(isValidWalletAddress(bad), false, bad);
      assert.throws(() => normalizeWalletAddress(bad), /wallet address/);
    }
  });
});

describe('balanceOf calldata and result parsing', () => {
  it('encodes balanceOf(address) with a zero-padded address', () => {
    assert.equal(
      balanceOfCallData(FOUNDER_AMOY_WALLET),
      '0x70a08231000000000000000000000000bd572ea949c281996629bf9e2cfb9ff659814306',
    );
  });

  it('parses hex eth_call results and rejects unreadable ones', () => {
    assert.equal(parseEthCallBalance('0x0'), 0n);
    assert.equal(
      parseEthCallBalance('0x0000000000000000000000000000000000000000000099821d29a44f64810000'),
      724922250000000000000000n,
    );
    for (const bad of ['0x', '', 'hello', 42, null, undefined]) {
      assert.throws(() => parseEthCallBalance(bad), /could not read/);
    }
  });
});

describe('UTC balance formatting (18 decimals)', () => {
  it('formats whole, fractional, and grouped amounts', () => {
    assert.equal(formatUtcBalance(0n), '0');
    assert.equal(formatUtcBalance(10n ** 18n), '1');
    assert.equal(formatUtcBalance(724922250000000000000000n), '724,922.25');
    assert.equal(formatUtcBalance(1000000n * 10n ** 18n), '1,000,000');
    assert.equal(formatUtcBalance(123456789n * 10n ** 18n + 5n * 10n ** 17n), '123,456,789.5');
  });

  it('keeps full precision for tiny amounts and trims trailing zeros', () => {
    assert.equal(formatUtcBalance(1n), '0.000000000000000001');
    assert.equal(formatUtcBalance(1500000000000000000n), '1.5');
    assert.equal(formatUtcBalance(1000000000000000001n), '1.000000000000000001');
  });

  it('rejects negative balances', () => {
    assert.throws(() => formatUtcBalance(-1n), /negative/);
  });
});

describe('fetchUtcBalance (read-only eth_call with RPC fallbacks)', () => {
  const okResponse = (result: string) => ({
    ok: true,
    json: async () => ({ jsonrpc: '2.0', id: 1, result }),
  });

  it('reads balanceOf from the first RPC that answers', async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const fetchFn: FetchLike = async (url, init) => {
      calls.push({ url, body: init?.body ?? '' });
      return okResponse('0x0000000000000000000000000000000000000000000099821d29a44f64810000');
    };
    const balance = await fetchUtcBalance(FOUNDER_AMOY_WALLET, fetchFn);
    assert.equal(balance.formattedBalance, '724,922.25');
    assert.equal(balance.rawBalance, 724922250000000000000000n);
    assert.equal(balance.rpcUrl, UTC_AMOY_RPC_URLS[0]);
    assert.equal(calls.length, 1);
    const payload = JSON.parse(calls[0].body) as {
      method: string;
      params: Array<{ to: string; data: string } | string>;
    };
    assert.equal(payload.method, 'eth_call');
    assert.deepEqual(payload.params[0], {
      to: UTC_AMOY_CONTRACT,
      data: balanceOfCallData(FOUNDER_AMOY_WALLET),
    });
    assert.equal(payload.params[1], 'latest');
  });

  it('falls back to the next RPC when one fails, errors, or is unreadable', async () => {
    let attempt = 0;
    const fetchFn: FetchLike = async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('network down');
      if (attempt === 2) {
        return { ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32000 } }) };
      }
      return okResponse('0x0');
    };
    const balance = await fetchUtcBalance(FOUNDER_AMOY_WALLET, fetchFn);
    assert.equal(balance.formattedBalance, '0');
    assert.equal(balance.rpcUrl, UTC_AMOY_RPC_URLS[2]);
    assert.equal(attempt, 3);
  });

  it('gives a plain error when no RPC answers', async () => {
    const fetchFn: FetchLike = async () => {
      throw new Error('network down');
    };
    await assert.rejects(
      () => fetchUtcBalance(FOUNDER_AMOY_WALLET, fetchFn),
      /Could not reach the Polygon Amoy testnet/,
    );
  });

  it('rejects an invalid address without calling any RPC', async () => {
    let called = false;
    const fetchFn: FetchLike = async () => {
      called = true;
      return okResponse('0x0');
    };
    await assert.rejects(() => fetchUtcBalance('0x1234', fetchFn), /wallet address/);
    assert.equal(called, false);
  });
});
