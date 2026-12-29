import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Eye, Search, Shield, Wallet } from 'lucide-react';
import {
  FOUNDER_AMOY_WALLET,
  UTC_AMOY_CHAIN_ID,
  UTC_AMOY_CONTRACT,
  UTC_AMOY_NETWORK_NAME,
  UTC_DECIMALS,
  amoyAddressExplorerUrl,
  amoyContractExplorerUrl,
  fetchUtcBalance,
  type UtcBalanceResult,
} from '../lib/utcAmoy';

/**
 * Founder / treasury wallet + read-only UTC balance search on the
 * Polygon Amoy TESTNET. Checking a balance never connects a wallet,
 * never asks for keys, and never signs or sends a transaction.
 */
export const UtcAmoyBalanceChecker: React.FC = () => {
  const [addressInput, setAddressInput] = useState(FOUNDER_AMOY_WALLET);
  const [result, setResult] = useState<UtcBalanceResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const checkedOnLoad = useRef(false);

  const handleCopy = async (text: string, keyId: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(keyId);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setError('Copy did not work in this browser — you can select the address and copy it by hand.');
    }
  };

  const checkBalance = useCallback(async (address: string) => {
    setIsChecking(true);
    setError(null);
    try {
      const balance = await fetchUtcBalance(address);
      setResult(balance);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setIsChecking(false);
    }
  }, []);

  // Show Izzie's minted testnet balance right away, read live from Amoy.
  useEffect(() => {
    if (checkedOnLoad.current) return;
    checkedOnLoad.current = true;
    void checkBalance(FOUNDER_AMOY_WALLET);
  }, [checkBalance]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void checkBalance(addressInput);
  };

  const handleCheckFounder = () => {
    setAddressInput(FOUNDER_AMOY_WALLET);
    void checkBalance(FOUNDER_AMOY_WALLET);
  };

  return (
    <section
      aria-label="Check minted UTC on Polygon Amoy testnet"
      className="rounded-2xl bg-gradient-to-r from-emerald-950/40 via-slate-950/30 to-[#0b101d] border border-emerald-500/30 p-6 shadow-xl relative overflow-hidden"
    >
      <div className="absolute top-0 right-0 w-80 h-80 bg-emerald-600/5 rounded-full blur-3xl pointer-events-none" />

      <div className="relative z-10 space-y-5">
        <div className="space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5 text-emerald-400" />
              <span>{UTC_AMOY_NETWORK_NAME}</span>
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-mono bg-amber-500/15 text-amber-300 border border-amber-500/30">
              Testnet only — not mainnet, no dollar value claimed
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-mono bg-slate-500/15 text-slate-300 border border-slate-500/30 flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5 text-slate-400" />
              <span>Read-only — no wallet connection, no signing</span>
            </span>
          </div>

          <h3 className="font-cinzel text-lg sm:text-xl font-bold text-white tracking-wide">
            Check minted UTC
          </h3>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-3xl">
            UTC was minted on the Polygon Amoy testnet (chain {UTC_AMOY_CHAIN_ID}). Paste any
            wallet address to see its minted UTC balance, read live from the testnet. This only
            looks — it never asks for a private key or seed phrase and never sends a transaction.
            Never type a private key or seed phrase into any website, including this one.
          </p>
        </div>

        {/* Founder / treasury wallet */}
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <Shield className="w-4 h-4 text-emerald-400" />
            <span className="text-xs font-mono font-bold text-emerald-300 uppercase tracking-wider">
              Izzie's founder / treasury wallet — {UTC_AMOY_NETWORK_NAME}
            </span>
          </div>
          <div className="flex items-start gap-2 flex-wrap">
            <code className="text-xs sm:text-sm font-mono text-slate-100 break-all flex-1 min-w-[240px]">
              {FOUNDER_AMOY_WALLET}
            </code>
            <button
              type="button"
              onClick={() => void handleCopy(FOUNDER_AMOY_WALLET, 'founder-wallet')}
              title="Copy Izzie's Amoy wallet address"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 transition-colors"
            >
              {copiedKey === 'founder-wallet' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedKey === 'founder-wallet' ? 'Copied' : 'Copy'}</span>
            </button>
            <a
              href={amoyAddressExplorerUrl(FOUNDER_AMOY_WALLET)}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 transition-colors"
            >
              <span>View on Amoy explorer</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
          <div className="flex items-start gap-2 flex-wrap pt-2 border-t border-slate-800/80">
            <span className="text-[11px] font-mono text-slate-400 uppercase tracking-wider pt-1">
              UTC contract ({UTC_DECIMALS} decimals)
            </span>
            <code className="text-xs font-mono text-slate-300 break-all flex-1 min-w-[240px] pt-0.5">
              {UTC_AMOY_CONTRACT}
            </code>
            <button
              type="button"
              onClick={() => void handleCopy(UTC_AMOY_CONTRACT, 'utc-contract')}
              title="Copy the UTC contract address"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 transition-colors"
            >
              {copiedKey === 'utc-contract' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedKey === 'utc-contract' ? 'Copied' : 'Copy'}</span>
            </button>
            <a
              href={amoyContractExplorerUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 transition-colors"
            >
              <span>Token contract</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {/* Wallet search bar */}
        <form onSubmit={handleSubmit} className="space-y-2">
          <label
            htmlFor="utc-amoy-wallet-search"
            className="block text-[11px] font-mono text-slate-400 uppercase tracking-wider"
          >
            Search a wallet for minted UTC (testnet)
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="utc-amoy-wallet-search"
              type="text"
              inputMode="text"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="Paste a wallet address (0x...)"
              value={addressInput}
              onChange={(e) => setAddressInput(e.target.value)}
              className="flex-1 bg-slate-950 border border-slate-700/80 rounded-lg px-3 py-2 text-xs sm:text-sm text-slate-100 font-mono focus:outline-none focus:border-emerald-400"
            />
            <button
              type="submit"
              disabled={isChecking}
              className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold bg-emerald-500 text-black hover:bg-emerald-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Search className="w-4 h-4" />
              <span>{isChecking ? 'Checking testnet…' : 'Check UTC balance'}</span>
            </button>
            <button
              type="button"
              onClick={handleCheckFounder}
              disabled={isChecking}
              className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Wallet className="w-4 h-4 text-emerald-400" />
              <span>Check Izzie's wallet</span>
            </button>
          </div>
        </form>

        {error && (
          <p
            role="alert"
            className="text-xs sm:text-sm text-rose-300 bg-rose-950/40 border border-rose-500/30 rounded-lg px-3 py-2"
          >
            {error}
          </p>
        )}

        {result && !error && (
          <div className="bg-slate-900/90 border border-emerald-500/30 rounded-xl p-4 space-y-2">
            <div className="text-[11px] font-mono text-slate-400 uppercase tracking-wider">
              Minted UTC on {UTC_AMOY_NETWORK_NAME} for
            </div>
            <code className="block text-xs font-mono text-slate-300 break-all">{result.address}</code>
            <div className="text-2xl sm:text-3xl font-bold text-emerald-400 font-mono">
              {result.formattedBalance} UTC
            </div>
            <p className="text-[11px] text-slate-500">
              Testnet balance read live from the chain — not mainnet, and no dollar value is
              claimed. Everything on this page stays free either way.
            </p>
            <div className="flex items-center gap-3 flex-wrap text-xs">
              <a
                href={amoyAddressExplorerUrl(result.address)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 text-emerald-300 hover:text-emerald-200"
              >
                <span>This wallet on the Amoy explorer</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <a
                href={amoyContractExplorerUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 text-emerald-300 hover:text-emerald-200"
              >
                <span>UTC token contract</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
