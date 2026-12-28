import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import {
  CIRCOM_CIRCUIT_SOURCE,
  GROTH16_VERIFIER_SOLIDITY_SOURCE,
} from '../data/circomCircuitSource';
import {
  CIRCUIT_CONSTRAINT_COUNT,
  DEFAULT_MAX_L2_NORM_SQ,
  DEFAULT_MIN_ACCURACY_BPS,
  buildQuantizedWeightDeltas,
  generateCircomGroth16Proof,
  verifyGroth16ProofOnChain,
  type OnChainZkVerificationResult,
} from '../lib/zkCircomEngine';

export interface ZkCircomVerifierPanelProps {
  usedNullifiersCount: number;
  totalVerifiedProofs: number;
  totalRejectedProofs: number;
}

export const ZkCircomVerifierPanel: React.FC<ZkCircomVerifierPanelProps> = ({
  usedNullifiersCount,
  totalVerifiedProofs,
  totalRejectedProofs,
}) => {
  const [activeFile, setActiveFile] = useState<'circom' | 'verifier'>('circom');
  const [codeSearch, setCodeSearch] = useState('');
  const [copied, setCopied] = useState(false);

  // Interactive Circom Prover Sandbox state
  const [targetL2NormSq, setTargetL2NormSq] = useState<number>(142_000);
  const [localAccuracyBps, setLocalAccuracyBps] = useState<number>(9580);
  const [lossBeforeBps, setLossBeforeBps] = useState<number>(4200);
  const [lossAfterBps, setLossAfterBps] = useState<number>(2750);
  const [dpEnabled, setDpEnabled] = useState<boolean>(true);
  const [simulateTamper, setSimulateTamper] = useState<boolean>(false);
  const [saltNonce, setSaltNonce] = useState<number>(1024);
  const [verifyOutput, setVerifyOutput] = useState<OnChainZkVerificationResult | null>(null);

  const sampleParticipant = '0x8B32E87aB372B53833446001099238e833f44383';
  const sampleGlobalModelHash = 'QmRA3NWM82yfc6UM2nvsqJnSL5Y1L69UDDW3DSu45zbDmx';

  const proofBundle = useMemo(() => {
    const deltas = buildQuantizedWeightDeltas(targetL2NormSq, saltNonce);
    return generateCircomGroth16Proof(
      {
        roundId: 4,
        participantAddress: sampleParticipant,
        globalModelHash: sampleGlobalModelHash,
        weightDeltas: deltas,
        datasetSalt: `0xsalt_${saltNonce.toString(16)}`,
        localDatasetRoot: '0x99ab31c4e08f2d11b7a625c91029384756102938475610293847561029384756',
        localAccuracyBps,
        localLossBeforeBps: lossBeforeBps,
        localLossAfterBps: lossAfterBps,
        dpEnabled,
        dpNoiseNormSq: dpEnabled ? 1280 : 0,
        maxL2NormSq: DEFAULT_MAX_L2_NORM_SQ,
        minAccuracyBps: DEFAULT_MIN_ACCURACY_BPS,
      },
      { simulateInvalidProof: simulateTamper }
    );
  }, [targetL2NormSq, localAccuracyBps, lossBeforeBps, lossAfterBps, dpEnabled, simulateTamper, saltNonce]);

  const activeSource =
    activeFile === 'circom' ? CIRCOM_CIRCUIT_SOURCE : GROTH16_VERIFIER_SOLIDITY_SOURCE;
  const activeFilename =
    activeFile === 'circom'
      ? 'src/circuits/FederatedUpdateVerifier.circom'
      : 'src/contracts/FederatedUpdateGroth16Verifier.sol';
  const sourceLines = activeSource.split('\n');

  const handleCopy = () => {
    navigator.clipboard.writeText(activeSource);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRunVerification = () => {
    const result = verifyGroth16ProofOnChain(
      proofBundle,
      {
        roundId: 4,
        participantAddress: sampleParticipant,
        globalModelHash: sampleGlobalModelHash,
        maxL2NormSq: DEFAULT_MAX_L2_NORM_SQ,
        minAccuracyBps: DEFAULT_MIN_ACCURACY_BPS,
      },
      new Set<string>()
    );
    setVerifyOutput(result);
  };

  const publicSignalLabels = [
    '[0] roundId',
    '[1] participantAddress (uint160)',
    '[2] globalModelHash',
    '[3] updateCommitment (Poseidon)',
    '[4] nullifierHash (Poseidon)',
    '[5] maxL2NormSq',
    '[6] minAccuracyBps',
  ];

  return (
    <div className="space-y-6">
      {/* 4-Column Circuit Architecture KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-xl bg-[#0d121f] border border-slate-800">
          <div className="text-xs text-slate-400 mb-1.5">Proving System & Curve</div>
          <div className="text-xl font-bold font-mono text-white">Groth16 · BN254</div>
          <p className="text-xs text-slate-500 mt-1">
            Circom 2.1.6 · alt_bn128 precompiles
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0d121f] border border-slate-800">
          <div className="text-xs text-slate-400 mb-1.5">R1CS Constraints</div>
          <div className="text-xl font-bold font-mono tabular-nums text-cyan-300">
            {CIRCUIT_CONSTRAINT_COUNT.toLocaleString()}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            8 weight blocks · 7 public signals
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0d121f] border border-slate-800">
          <div className="text-xs text-slate-400 mb-1.5">On-Chain Proof Verifications</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-400">
            {totalVerifiedProofs} verified · {totalRejectedProofs} slashed
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {usedNullifiersCount} nullifiers recorded
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0d121f] border border-slate-800">
          <div className="text-xs text-slate-400 mb-1.5">Invalid Proof Slash Rate</div>
          <div className="text-xl font-bold font-mono tabular-nums text-rose-400">25.0% Stake</div>
          <p className="text-xs text-slate-500 mt-1">
            50.0% slash on Byzantine poisoning
          </p>
        </div>
      </div>

      {/* Interactive Circom Witness & Groth16 Verifier Sandbox */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 rounded-xl bg-[#0d121f] border border-slate-800 p-6 space-y-5">
          <div>
            <h3 className="font-cinzel text-lg font-bold text-white flex items-center gap-2">
              <Sliders className="w-4 h-4 text-cyan-400" />
              <span>Private Witness Prover Sandbox</span>
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Test Circom circuit constraints locally without exposing raw gradient deltas or training datasets on-chain.
            </p>
          </div>

          <div className="space-y-4 text-xs">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-slate-300 font-medium">
                  Private Gradient L2 Norm² (Bound ≤ {DEFAULT_MAX_L2_NORM_SQ.toLocaleString()})
                </label>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    proofBundle.totalL2NormSq <= DEFAULT_MAX_L2_NORM_SQ
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }`}
                >
                  {proofBundle.totalL2NormSq.toLocaleString()}
                </span>
              </div>
              <input
                type="range"
                min={20_000}
                max={420_000}
                step={5_000}
                value={targetL2NormSq}
                onChange={(e) => {
                  setTargetL2NormSq(Number(e.target.value));
                  setVerifyOutput(null);
                }}
                className="w-full accent-cyan-400"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-slate-300 font-medium">Accuracy (bps)</label>
                  <span className="font-mono tabular-nums text-amber-300">
                    {(localAccuracyBps / 100).toFixed(2)}%
                  </span>
                </div>
                <input
                  type="number"
                  min={4000}
                  max={10000}
                  step={50}
                  value={localAccuracyBps}
                  onChange={(e) => {
                    setLocalAccuracyBps(Number(e.target.value));
                    setVerifyOutput(null);
                  }}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-200 focus:outline-none focus:border-cyan-400"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-slate-300 font-medium">Post-SGD Loss</label>
                  <span className="font-mono tabular-nums text-slate-300">
                    {(lossAfterBps / 100).toFixed(2)}% vs {(lossBeforeBps / 100).toFixed(2)}%
                  </span>
                </div>
                <input
                  type="number"
                  min={500}
                  max={7000}
                  step={100}
                  value={lossAfterBps}
                  onChange={(e) => {
                    setLossAfterBps(Number(e.target.value));
                    setVerifyOutput(null);
                  }}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-200 focus:outline-none focus:border-cyan-400"
                />
              </div>
            </div>

            <div className="space-y-2.5 pt-1 border-t border-slate-800/80">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-slate-300">Differential Privacy Noise Floor (DP-SGD)</span>
                <input
                  type="checkbox"
                  checked={dpEnabled}
                  onChange={(e) => {
                    setDpEnabled(e.target.checked);
                    setVerifyOutput(null);
                  }}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-900 accent-cyan-400"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-rose-300">Tamper Proof Coordinates (Test Slashing)</span>
                <input
                  type="checkbox"
                  checked={simulateTamper}
                  onChange={(e) => {
                    setSimulateTamper(e.target.checked);
                    setVerifyOutput(null);
                  }}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-900 accent-rose-500"
                />
              </label>
            </div>

            {/* R1CS Constraints Readout */}
            <div className="p-3.5 rounded-lg bg-slate-950 border border-slate-800 space-y-2">
              <div className="text-[11px] font-mono text-slate-400">
                Circom R1CS Constraint Checks
              </div>
              {proofBundle.constraints.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2 text-xs">
                  <span className={c.passed ? 'text-slate-200' : 'text-rose-300 font-medium'}>
                    {c.label}
                  </span>
                  <span
                    className={`font-mono tabular-nums text-[11px] ${
                      c.passed ? 'text-emerald-400' : 'text-rose-400 font-semibold'
                    }`}
                  >
                    {c.passed ? 'PASS' : 'FAIL'} · {c.detail}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRunVerification}
                className="flex-1 py-2.5 px-4 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Verify Proof On-Chain</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSaltNonce((n) => n + 1);
                  setVerifyOutput(null);
                }}
                className="py-2.5 px-3.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-medium text-xs transition-colors whitespace-nowrap"
              >
                Rotate Salt
              </button>
            </div>

            {verifyOutput && (
              <div
                className={`p-3.5 rounded-lg border text-xs space-y-1 ${
                  verifyOutput.valid
                    ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                    : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                }`}
              >
                <div className="font-semibold flex items-center gap-1.5">
                  {verifyOutput.valid ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                  )}
                  <span>
                    {verifyOutput.valid
                      ? 'Groth16 BN254 Pairing Verified — Update Accepted'
                      : 'Groth16 Verification Failed — 25% Stake Slashing Triggered'}
                  </span>
                </div>
                <p className="text-[11px] font-mono tabular-nums text-slate-300">
                  {verifyOutput.valid
                    ? `Estimated EVM verification gas: ${verifyOutput.estimatedGas.toLocaleString()} gas · Nullifier locked`
                    : verifyOutput.failureReason}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Public Signals & Groth16 Calldata Preview */}
        <div className="lg:col-span-7 rounded-xl bg-[#0d121f] border border-slate-800 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-cinzel text-lg font-bold text-white flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-400" />
                <span>Public Signals & Groth16 Proof Calldata</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Only these 7 public signals and BN254 curve points touch the blockchain; private gradients never leave the contributor node.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-400">
              verifyProof(_pA, _pB, _pC, _pubSignals[7])
            </span>
          </div>

          <div className="space-y-2 font-mono text-xs bg-slate-950 border border-slate-800 rounded-lg p-4">
            <div className="text-amber-300 font-semibold mb-2">
              Public Signals (uint256[7])
            </div>
            {proofBundle.publicSignals.map((sig, idx) => (
              <div
                key={idx}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-1 border-b border-slate-800/60 last:border-b-0"
              >
                <span className="text-slate-400 shrink-0">{publicSignalLabels[idx]}</span>
                <span className="text-slate-200 truncate max-w-md" title={sig}>
                  {sig}
                </span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 font-mono text-[11px]">
            <div className="p-3.5 rounded-lg bg-slate-950 border border-slate-800 space-y-1">
              <div className="text-cyan-300 font-semibold">Proof Point pA (G1)</div>
              <div className="text-slate-300 truncate" title={proofBundle.proof.pA[0]}>
                x: {proofBundle.proof.pA[0]}
              </div>
              <div className="text-slate-300 truncate" title={proofBundle.proof.pA[1]}>
                y: {proofBundle.proof.pA[1]}
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-slate-950 border border-slate-800 space-y-1">
              <div className="text-indigo-300 font-semibold">Proof Point pC (G1)</div>
              <div className="text-slate-300 truncate" title={proofBundle.proof.pC[0]}>
                x: {proofBundle.proof.pC[0]}
              </div>
              <div className="text-slate-300 truncate" title={proofBundle.proof.pC[1]}>
                y: {proofBundle.proof.pC[1]}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Circom Circuit & Solidity Verifier Source Viewer */}
      <div className="rounded-xl bg-[#080b12] border border-slate-800 overflow-hidden">
        <div className="p-3.5 bg-[#0d121f] border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveFile('circom')}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                activeFile === 'circom'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>FederatedUpdateVerifier.circom</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveFile('verifier')}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                activeFile === 'verifier'
                  ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>FederatedUpdateGroth16Verifier.sol</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative w-52">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
              <input
                type="text"
                value={codeSearch}
                onChange={(e) => setCodeSearch(e.target.value)}
                placeholder="Search circuit..."
                className="w-full bg-slate-900 border border-slate-700/80 rounded-lg pl-8 pr-2.5 py-1 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-cyan-400 font-mono"
              />
            </div>

            <button
              type="button"
              onClick={handleCopy}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-mono flex items-center gap-1.5 border border-slate-700 whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>

        <div className="px-4 py-2 bg-slate-950/70 border-b border-slate-800/70 text-[11px] font-mono text-slate-400 flex items-center justify-between">
          <span>{activeFilename}</span>
          <span>{sourceLines.length} lines</span>
        </div>

        <div className="max-h-[460px] overflow-y-auto font-mono text-xs p-4 leading-relaxed select-text">
          {sourceLines.map((line, idx) => {
            const isMatch =
              codeSearch.trim() && line.toLowerCase().includes(codeSearch.toLowerCase());
            return (
              <div
                key={idx}
                className={`flex items-start hover:bg-slate-900/60 py-0.5 px-1 rounded ${
                  isMatch ? 'bg-amber-500/20 text-amber-200' : ''
                }`}
              >
                <span className="w-10 text-slate-600 select-none text-right pr-3 shrink-0 font-mono text-[11px] tabular-nums">
                  {idx + 1}
                </span>
                <span className="text-slate-300 whitespace-pre overflow-x-auto">{line}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
