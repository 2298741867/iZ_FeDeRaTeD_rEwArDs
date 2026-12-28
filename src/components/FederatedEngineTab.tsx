import React, { useMemo, useState } from 'react';
import {
  Cpu,
  Shield,
  AlertTriangle,
  CheckCircle2,
  Lock,
  RefreshCw,
  Check,
  Sliders,
  ExternalLink,
  HardDrive,
  ShieldAlert,
  ShieldCheck,
  ArrowRight,
} from 'lucide-react';
import type {
  FederatedRound,
  Contribution,
  ContractEvent,
  ParticipantProfile,
  StakePosition,
} from '../types/covenant';
import {
  INVALID_PROOF_SLASH_BPS,
  MALICIOUS_UPDATE_SLASH_BPS,
  MIN_PARTICIPATION_STAKE_UTC,
  checkParticipationEligibility,
  formatBpsAsMultiplier,
  getParticipantStakingSummary,
  type SlashReasonId,
} from '../lib/stakingEngine';
import {
  DEFAULT_MAX_L2_NORM_SQ,
  DEFAULT_MIN_ACCURACY_BPS,
  buildQuantizedWeightDeltas,
  generateCircomGroth16Proof,
  verifyGroth16ProofOnChain,
} from '../lib/zkCircomEngine';

interface FederatedEngineProps {
  rounds: FederatedRound[];
  activeRoundId: number;
  contributions: Contribution[];
  profiles: ParticipantProfile[];
  stakePositions: StakePosition[];
  usedNullifiers: ReadonlySet<string>;
  onAddContribution: (newContrib: Contribution) => void;
  onFinalizeRound: (roundId: number) => void;
  onAddEvent: (event: ContractEvent) => void;
  onRegisterNullifier: (nullifierHash: string) => void;
  onSlashStake: (
    wallet: string,
    roundId: number,
    reason: SlashReasonId,
    detail: string,
    hasChallenger?: boolean
  ) => { totalSlashedUtc: number; burnedUtc: number; bountyUtc: number; remainingStakeUtc: number };
  onNavigateToStaking: () => void;
}

type SubmissionScenario = 'honest' | 'invalid_zk' | 'poisoned_gradient';

export const FederatedEngineTab: React.FC<FederatedEngineProps> = ({
  rounds,
  activeRoundId,
  contributions,
  profiles,
  stakePositions,
  usedNullifiers,
  onAddContribution,
  onFinalizeRound,
  onAddEvent,
  onRegisterNullifier,
  onSlashStake,
  onNavigateToStaking,
}) => {
  const activeRound =
    rounds.find((r) => r.roundId === activeRoundId) || rounds[rounds.length - 1];

  const [selectedWallet, setSelectedWallet] = useState<string>(
    profiles[0]?.wallet ?? '0x8B32E87aB372B53833446001099238e833f44383'
  );
  const [scenario, setScenario] = useState<SubmissionScenario>('honest');
  const [trainingSteps, setTrainingSteps] = useState(2400);
  const [modelAccuracy, setModelAccuracy] = useState(9620); // 96.20%
  const [gradientL2NormSq, setGradientL2NormSq] = useState(142_500);
  const [updateSizeMb, setUpdateSizeMb] = useState(14.5);
  const [localSampleCount, setLocalSampleCount] = useState(35000);
  const [localEpochs] = useState(4);
  const [lossReductionDelta, setLossReductionDelta] = useState(1520); // +15.2%
  const [cosineSimilarity, setCosineSimilarity] = useState(9840); // 98.4%
  const [infrastructure, setInfrastructure] = useState<
    'Google Cloud' | 'AWS' | 'Azure' | 'Decentralized Node' | 'On-Premises Edge'
  >('Google Cloud');
  const [differentialPrivacy, setDifferentialPrivacy] = useState(true);
  const [hardwareAttestation, setHardwareAttestation] = useState(true);
  const [saltNonce, setSaltNonce] = useState(401);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'slashed' | 'blocked';
    title: string;
    detail: string;
  } | null>(null);

  const selectedProfile = useMemo(
    () =>
      profiles.find((p) => p.wallet.toLowerCase() === selectedWallet.toLowerCase()) ??
      profiles[0],
    [profiles, selectedWallet]
  );

  const eligibility = useMemo(
    () =>
      checkParticipationEligibility(
        stakePositions,
        selectedProfile?.wallet ?? selectedWallet,
        selectedProfile?.blacklisted ?? false
      ),
    [stakePositions, selectedProfile, selectedWallet]
  );

  const stakingSummary = useMemo(
    () =>
      getParticipantStakingSummary(
        stakePositions,
        selectedProfile?.wallet ?? selectedWallet
      ),
    [stakePositions, selectedProfile, selectedWallet]
  );

  // Filter contributions for current active round
  const roundContributions = contributions.filter(
    (c) => c.roundId === activeRound.roundId
  );

  // Compute Byzantine Robust Median logic
  const sortedAccuracies = [...roundContributions.map((c) => c.modelAccuracy)].sort(
    (a, b) => a - b
  );
  const medianAccuracy =
    sortedAccuracies.length > 0
      ? sortedAccuracies.length % 2 === 0
        ? Math.round(
            (sortedAccuracies[sortedAccuracies.length / 2 - 1] +
              sortedAccuracies[sortedAccuracies.length / 2]) /
              2
          )
        : sortedAccuracies[Math.floor(sortedAccuracies.length / 2)]
      : 9500;

  const toleranceWindow = Math.round((medianAccuracy * 20) / 100);
  const minAllowed = medianAccuracy - toleranceWindow;
  const maxAllowed = medianAccuracy + toleranceWindow;

  // Build Circom Groth16 Proof Bundle dynamically from current witness parameters
  const proofBundle = useMemo(() => {
    const lossBefore = 4200;
    const lossAfter = Math.max(200, lossBefore - lossReductionDelta);
    const deltas = buildQuantizedWeightDeltas(gradientL2NormSq, saltNonce);

    return generateCircomGroth16Proof(
      {
        roundId: activeRound.roundId,
        participantAddress: selectedProfile?.wallet ?? selectedWallet,
        globalModelHash: activeRound.modelHashIPFS,
        weightDeltas: deltas,
        datasetSalt: `0xround${activeRound.roundId}_salt_${saltNonce.toString(16)}`,
        localDatasetRoot: `0xdataset_${saltNonce.toString(16).padStart(16, '0')}`,
        localAccuracyBps: modelAccuracy,
        localLossBeforeBps: lossBefore,
        localLossAfterBps: lossAfter,
        dpEnabled: differentialPrivacy,
        dpNoiseNormSq: differentialPrivacy ? 1420 : 0,
        maxL2NormSq: DEFAULT_MAX_L2_NORM_SQ,
        minAccuracyBps: DEFAULT_MIN_ACCURACY_BPS,
      },
      { simulateInvalidProof: scenario === 'invalid_zk' }
    );
  }, [
    activeRound.roundId,
    activeRound.modelHashIPFS,
    selectedProfile,
    selectedWallet,
    gradientL2NormSq,
    saltNonce,
    modelAccuracy,
    lossReductionDelta,
    differentialPrivacy,
    scenario,
  ]);

  // Dynamic reward formula with active staking multiplier
  const accuracyComponent = Math.round((modelAccuracy * 3500) / 10000);
  const cappedLoss = Math.min(2000, Math.max(0, lossReductionDelta));
  const lossComponent = Math.round((cappedLoss * 2500) / 2000);
  const volumeComponent = Math.round((Math.min(50000, localSampleCount) * 2000) / 50000);
  const privacyComponent = differentialPrivacy ? 1000 : 0;
  const similarityComponent = Math.round((cosineSimilarity * 1000) / 10000);
  const compositeRewardWeightBps =
    accuracyComponent +
    lossComponent +
    volumeComponent +
    privacyComponent +
    similarityComponent;

  const baseReward = 100;
  const accuracyBonus = modelAccuracy > 9000 ? 50 : 0;
  const dpBonus = differentialPrivacy ? 25 : 0;
  const isEarly = roundContributions.length < 5;
  const earlyBonus = isEarly ? 10 : 0;
  const preStakeReward = Math.round(
    ((baseReward + accuracyBonus + dpBonus + earlyBonus) * compositeRewardWeightBps) / 10000
  );
  const estimatedBoostedReward = Math.round(
    (preStakeReward * stakingSummary.flRewardMultiplierBps) / 10000
  );

  const isByzantineOutlier =
    modelAccuracy < minAllowed ||
    modelAccuracy > maxAllowed ||
    gradientL2NormSq > DEFAULT_MAX_L2_NORM_SQ;

  const applyScenarioPreset = (next: SubmissionScenario) => {
    setScenario(next);
    setFeedback(null);
    setSaltNonce((n) => n + 1);
    if (next === 'honest') {
      setModelAccuracy(9620);
      setGradientL2NormSq(142_500);
      setLossReductionDelta(1520);
      setCosineSimilarity(9840);
    } else if (next === 'invalid_zk') {
      setModelAccuracy(9590);
      setGradientL2NormSq(158_000);
      setLossReductionDelta(1450);
      setCosineSimilarity(9790);
    } else {
      // Poisoned gradient: violates median tolerance corridor + L2 norm bound
      setModelAccuracy(4180);
      setGradientL2NormSq(385_000);
      setLossReductionDelta(-1800);
      setCosineSimilarity(2100);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (activeRound.finalized || !selectedProfile) return;

    // 1. Enforce Mandatory Participation Staking Gate
    if (!eligibility.eligible) {
      setFeedback({
        kind: 'blocked',
        title: 'Participation Stake Required',
        detail:
          eligibility.reason ||
          `Lock at least ${MIN_PARTICIPATION_STAKE_UTC} UTC in the Staking Vault before submitting model updates.`,
      });
      return;
    }

    setIsSubmitting(true);
    setFeedback(null);

    setTimeout(() => {
      const nowSec = Math.floor(Date.now() / 1000);
      const txHash =
        '0x' +
        Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join('');

      // 2. Run On-Chain Circom Groth16 BN254 Verification
      const zkCheck = verifyGroth16ProofOnChain(
        proofBundle,
        {
          roundId: activeRound.roundId,
          participantAddress: selectedProfile.wallet,
          globalModelHash: activeRound.modelHashIPFS,
          maxL2NormSq: DEFAULT_MAX_L2_NORM_SQ,
          minAccuracyBps: DEFAULT_MIN_ACCURACY_BPS,
        },
        usedNullifiers
      );

      if (!zkCheck.valid) {
        const isL2Violation = gradientL2NormSq > DEFAULT_MAX_L2_NORM_SQ;
        const slashReason: SlashReasonId = isL2Violation
          ? 'GradientNormViolation'
          : 'InvalidZKProof';

        const slashRes = onSlashStake(
          selectedProfile.wallet,
          activeRound.roundId,
          slashReason,
          zkCheck.failureReason || 'Circom Groth16 pairing verification failed',
          isL2Violation
        );

        onAddEvent({
          id: 'evt-zk-reject-' + Date.now(),
          name: 'ZKProofRejected',
          blockNumber: 19842170 + roundContributions.length,
          txHash,
          timestamp: nowSec,
          details: {
            roundId: activeRound.roundId,
            participant: selectedProfile.wallet,
            updateCommitment: `${proofBundle.updateCommitment.slice(0, 18)}...`,
            reason: zkCheck.failureReason || 'Groth16 pairing failed',
            stakeSlashed: `${slashRes.totalSlashedUtc.toLocaleString()} UTC (${
              slashReason === 'GradientNormViolation'
                ? MALICIOUS_UPDATE_SLASH_BPS / 100
                : INVALID_PROOF_SLASH_BPS / 100
            }%)`,
          },
        });

        const rejectedContribution: Contribution = {
          participant: selectedProfile.wallet,
          roundId: activeRound.roundId,
          trainingDataHash: proofBundle.updateCommitment,
          trainingSteps,
          modelAccuracy,
          zkProof: proofBundle.proof.pA[0],
          attestationProof: hardwareAttestation
            ? '0xIntelSGX_SEV_SNP_Certified_OK'
            : '0xSoftwareProof_Uncertified',
          verified: false,
          rewardAmount: 0,
          timestamp: nowSec,
          infrastructureProvider: infrastructure,
          isPrivacyPreserving: differentialPrivacy,
          githubHandle: selectedProfile.githubHandle,
          isOutlier: true,
          slashed: true,
          updateSizeBytes: Math.round(updateSizeMb * 1024 * 1024),
          parameterCount: Math.round(updateSizeMb * 850000),
          localSampleCount,
          localEpochs,
          lossReductionDelta,
          cosineSimilarityBps: cosineSimilarity,
          privacyEpsilonBps: differentialPrivacy ? 125 : 0,
          rewardWeightBps: 0,
          updateCommitment: proofBundle.updateCommitment,
          nullifierHash: proofBundle.nullifierHash,
          l2NormSq: proofBundle.totalL2NormSq,
          zkProofValid: false,
          slashedStakeUtc: slashRes.totalSlashedUtc,
          slashReason:
            slashReason === 'GradientNormViolation'
              ? 'L2 Norm Bound Violated (50% Stake Slashed)'
              : 'Invalid Circom Groth16 Proof (25% Stake Slashed)',
        };

        onAddContribution(rejectedContribution);
        setFeedback({
          kind: 'slashed',
          title:
            slashReason === 'GradientNormViolation'
              ? `Malicious Gradient Slashed (-${slashRes.totalSlashedUtc.toLocaleString()} UTC)`
              : `Invalid ZK Proof Slashed (-${slashRes.totalSlashedUtc.toLocaleString()} UTC)`,
          detail: `${zkCheck.failureReason} Confiscated ${slashRes.totalSlashedUtc.toLocaleString()} UTC from locked stake (${slashRes.burnedUtc.toLocaleString()} UTC burned${
            slashRes.bountyUtc > 0
              ? `, ${slashRes.bountyUtc.toLocaleString()} UTC challenger bounty`
              : ''
          }). Remaining locked stake: ${slashRes.remainingStakeUtc.toLocaleString()} UTC.`,
        });
        setSaltNonce((n) => n + 1);
        setIsSubmitting(false);
        return;
      }

      // 3. ZK Proof Passed — Register Nullifier & Check Byzantine Median Corridor
      onRegisterNullifier(proofBundle.nullifierHash);
      const isOutlier = modelAccuracy < minAllowed || modelAccuracy > maxAllowed;

      let slashedUtc = 0;
      if (isOutlier) {
        const slashRes = onSlashStake(
          selectedProfile.wallet,
          activeRound.roundId,
          'ByzantineOutlier',
          `Accuracy ${(modelAccuracy / 100).toFixed(2)}% outside ±20% median corridor (${(
            medianAccuracy / 100
          ).toFixed(2)}%)`,
          true
        );
        slashedUtc = slashRes.totalSlashedUtc;
      }

      const newContribution: Contribution = {
        participant: selectedProfile.wallet,
        roundId: activeRound.roundId,
        trainingDataHash: proofBundle.updateCommitment,
        trainingSteps,
        modelAccuracy,
        zkProof: proofBundle.proof.pA[0],
        attestationProof: hardwareAttestation
          ? '0xIntelSGX_SEV_SNP_Certified_OK'
          : '0xSoftwareProof_Uncertified',
        verified: !isOutlier,
        rewardAmount: isOutlier ? 0 : preStakeReward,
        timestamp: nowSec,
        infrastructureProvider: infrastructure,
        isPrivacyPreserving: differentialPrivacy,
        githubHandle: selectedProfile.githubHandle,
        isOutlier,
        slashed: isOutlier,
        updateSizeBytes: Math.round(updateSizeMb * 1024 * 1024),
        parameterCount: Math.round(updateSizeMb * 850000),
        localSampleCount,
        localEpochs,
        lossReductionDelta: isOutlier ? -2500 : lossReductionDelta,
        cosineSimilarityBps: isOutlier ? 2100 : cosineSimilarity,
        privacyEpsilonBps: differentialPrivacy ? 125 : 0,
        rewardWeightBps: isOutlier ? 0 : compositeRewardWeightBps,
        updateCommitment: proofBundle.updateCommitment,
        nullifierHash: proofBundle.nullifierHash,
        l2NormSq: proofBundle.totalL2NormSq,
        zkProofValid: true,
        slashedStakeUtc: slashedUtc,
        slashReason: isOutlier ? 'Byzantine Median Outlier (50% Stake Slashed)' : undefined,
      };

      onAddContribution(newContribution);

      onAddEvent({
        id: 'evt-zk-ok-' + Date.now(),
        name: isOutlier ? 'ByzantineParticipantDetected' : 'ZKProofVerified',
        blockNumber: 19842175 + roundContributions.length,
        txHash,
        timestamp: nowSec,
        details: {
          roundId: activeRound.roundId,
          participant: selectedProfile.wallet,
          updateCommitment: `${proofBundle.updateCommitment.slice(0, 18)}...`,
          nullifierHash: `${proofBundle.nullifierHash.slice(0, 18)}...`,
          l2NormSq: `${proofBundle.totalL2NormSq.toLocaleString()} / ${DEFAULT_MAX_L2_NORM_SQ.toLocaleString()}`,
          outcome: isOutlier
            ? `Slashed ${slashedUtc.toLocaleString()} UTC (Byzantine Outlier)`
            : `Verified via Groth16 BN254 · +${estimatedBoostedReward} UTC (${formatBpsAsMultiplier(
                stakingSummary.flRewardMultiplierBps
              )} boost)`,
        },
      });

      setFeedback(
        isOutlier
          ? {
              kind: 'slashed',
              title: `Byzantine Outlier Slashed (-${slashedUtc.toLocaleString()} UTC)`,
              detail: `Update violated the ±20% Byzantine median corridor. 50% of locked participation stake was confiscated.`,
            }
          : {
              kind: 'success',
              title: `Circom ZK Proof Verified — +${estimatedBoostedReward} UTC Credited`,
              detail: `Groth16 BN254 pairing passed (${zkCheck.estimatedGas.toLocaleString()} gas est.), nullifier recorded, and ${formatBpsAsMultiplier(
                stakingSummary.flRewardMultiplierBps
              )} staking boost applied.`,
            }
      );

      setSaltNonce((n) => n + 1);
      setIsSubmitting(false);
    }, 350);
  };

  return (
    <div className="space-y-8 animate-fadeIn">
      {/* Active Round Banner */}
      <div className="rounded-xl bg-[#0d121f] border border-slate-800 p-6 sm:p-7">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap text-xs font-mono text-slate-400">
              <span className="text-emerald-400 font-semibold">
                Active Federated Round #{activeRound.roundId}
              </span>
              <span aria-hidden="true">·</span>
              <span>{activeRound.aggregationMethod}</span>
              <span aria-hidden="true">·</span>
              <span className="text-cyan-300">Circom Groth16 ZK Required</span>
              <span aria-hidden="true">·</span>
              <span className="text-amber-300">Min {MIN_PARTICIPATION_STAKE_UTC} UTC Stake</span>
            </div>

            <h2 className="font-cinzel text-xl sm:text-2xl font-bold text-white">
              {activeRound.name}
            </h2>

            <p className="text-xs sm:text-sm text-slate-300 max-w-2xl">
              Target Task: <strong className="text-slate-100">{activeRound.targetTask}</strong>
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {!activeRound.finalized ? (
              <button
                id="finalize-round-btn"
                onClick={() => onFinalizeRound(activeRound.roundId)}
                className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs sm:text-sm transition-colors flex items-center gap-2 whitespace-nowrap"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Verify & Finalize Round</span>
              </button>
            ) : (
              <div className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-mono flex items-center gap-1.5">
                <Check className="w-4 h-4 text-emerald-400" />
                <span>Round Finalized</span>
              </div>
            )}
          </div>
        </div>

        {/* Round Parameters Bar */}
        <div className="mt-6 pt-5 border-t border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
          <div>
            <div className="text-slate-500 text-[11px]">Model IPFS Hash</div>
            <div
              className="text-slate-200 truncate mt-0.5 flex items-center gap-1"
              title={activeRound.modelHashIPFS}
            >
              <span>
                {activeRound.modelHashIPFS.slice(0, 10)}...{activeRound.modelHashIPFS.slice(-6)}
              </span>
              <ExternalLink className="w-3 h-3 text-slate-500" />
            </div>
          </div>
          <div>
            <div className="text-slate-500 text-[11px]">Participants</div>
            <div className="text-emerald-400 font-bold mt-0.5">
              {roundContributions.length} Nodes
            </div>
          </div>
          <div>
            <div className="text-slate-500 text-[11px]">Current Median</div>
            <div className="text-amber-400 font-bold mt-0.5">
              {(medianAccuracy / 100).toFixed(2)}%
            </div>
          </div>
          <div>
            <div className="text-slate-500 text-[11px]">Total Round UTC Pool</div>
            <div className="text-cyan-300 font-bold mt-0.5">
              {roundContributions
                .filter((c) => !c.isOutlier)
                .reduce((sum, c) => sum + c.rewardAmount, 0)
                .toLocaleString()}{' '}
              UTC
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left Column: ZK-Verified & Stake-Gated Contribution Form */}
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-xl bg-[#0d121f] border border-slate-800 p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-cinzel text-lg font-bold text-white flex items-center gap-2">
                <Sliders className="w-5 h-5 text-amber-400" />
                <span>Submit ZK Model Update</span>
              </h3>
              <span className="text-[11px] font-mono text-slate-400">
                submitContribution()
              </span>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Contributor Selector with Live Stake Gate */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-slate-300 font-medium">
                    Staked Contributor Node
                  </label>
                  <span
                    className={`text-[11px] font-mono tabular-nums ${
                      eligibility.eligible ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {eligibility.eligible
                      ? `${eligibility.activeStakeUtc.toLocaleString()} UTC staked · ${formatBpsAsMultiplier(
                          stakingSummary.flRewardMultiplierBps
                        )} boost`
                      : `${eligibility.activeStakeUtc.toLocaleString()} / ${MIN_PARTICIPATION_STAKE_UTC} UTC min`}
                  </span>
                </div>
                <select
                  value={selectedProfile?.wallet ?? selectedWallet}
                  onChange={(e) => {
                    setSelectedWallet(e.target.value);
                    setFeedback(null);
                  }}
                  className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-mono text-slate-200 focus:outline-none focus:border-amber-400"
                >
                  {profiles.map((p) => {
                    const pElig = checkParticipationEligibility(
                      stakePositions,
                      p.wallet,
                      p.blacklisted
                    );
                    return (
                      <option key={p.wallet} value={p.wallet}>
                        @{p.githubHandle} — {pElig.activeStakeUtc.toLocaleString()} UTC locked (
                        {p.blacklisted
                          ? 'Blacklisted'
                          : pElig.eligible
                          ? 'Eligible'
                          : 'Stake Required'}
                        )
                      </option>
                    );
                  })}
                </select>

                {!eligibility.eligible && (
                  <div className="mt-2 p-3 rounded-lg bg-rose-950/30 border border-rose-500/40 text-xs space-y-2">
                    <div className="text-rose-200 flex items-center gap-1.5 font-medium">
                      <Lock className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      <span>{eligibility.reason}</span>
                    </div>
                    {!selectedProfile?.blacklisted && (
                      <button
                        type="button"
                        onClick={onNavigateToStaking}
                        className="inline-flex items-center gap-1.5 text-amber-300 hover:text-amber-200 font-semibold text-xs"
                      >
                        <span>Lock 100+ UTC in Staking Vault</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Scenario Presets for Valid ZK vs Slashing Tests */}
              <div>
                <label className="block text-xs text-slate-300 font-medium mb-1.5">
                  Submission Scenario
                </label>
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-slate-950 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => applyScenarioPreset('honest')}
                    className={`py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                      scenario === 'honest'
                        ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Honest ZK
                  </button>
                  <button
                    type="button"
                    onClick={() => applyScenarioPreset('invalid_zk')}
                    className={`py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                      scenario === 'invalid_zk'
                        ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Forged Proof
                  </button>
                  <button
                    type="button"
                    onClick={() => applyScenarioPreset('poisoned_gradient')}
                    className={`py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                      scenario === 'poisoned_gradient'
                        ? 'bg-rose-500/20 text-rose-200 border border-rose-500/40'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Poisoned Update
                  </button>
                </div>
              </div>

              {/* Training Steps & Model Accuracy */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 font-medium mb-1">
                    Training Steps
                  </label>
                  <input
                    type="number"
                    min="500"
                    max="10000"
                    step="100"
                    value={trainingSteps}
                    onChange={(e) => setTrainingSteps(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-mono tabular-nums text-slate-200 focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="text-xs text-slate-300 font-medium">Model Accuracy</label>
                    <span className="text-[11px] font-mono tabular-nums text-amber-400 font-semibold">
                      {(modelAccuracy / 100).toFixed(2)}%
                    </span>
                  </div>
                  <input
                    type="number"
                    min="2000"
                    max="9990"
                    step="10"
                    value={modelAccuracy}
                    onChange={(e) => setModelAccuracy(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-mono tabular-nums text-slate-200 focus:outline-none focus:border-amber-400"
                  />
                </div>
              </div>

              {/* Private Circom Circuit Witness Controls */}
              <div className="p-3.5 rounded-lg bg-slate-950 border border-cyan-500/30 space-y-3 text-xs">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="font-semibold text-cyan-300 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Circom Groth16 Private Witness</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setSaltNonce((n) => n + 1)}
                    className="text-[11px] text-amber-300 hover:text-amber-200 font-mono"
                  >
                    New Salt
                  </button>
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="text-slate-300">
                      Private Gradient L2 Norm² (Max {DEFAULT_MAX_L2_NORM_SQ.toLocaleString()})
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
                    step={2_500}
                    value={gradientL2NormSq}
                    onChange={(e) => setGradientL2NormSq(Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                  {proofBundle.constraints.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-1 bg-slate-900/70 px-2 py-1 rounded border border-slate-800"
                    >
                      <span className="text-slate-400 truncate">{c.label.split(' ')[0]}</span>
                      <span className={c.passed ? 'text-emerald-400' : 'text-rose-400 font-semibold'}>
                        {c.passed ? 'OK' : 'FAIL'}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="space-y-1 font-mono text-[10px] text-slate-400 pt-1">
                  <div className="truncate" title={proofBundle.updateCommitment}>
                    Commitment: <span className="text-slate-200">{proofBundle.updateCommitment}</span>
                  </div>
                  <div className="truncate" title={proofBundle.nullifierHash}>
                    Nullifier: <span className="text-slate-200">{proofBundle.nullifierHash}</span>
                  </div>
                </div>
              </div>

              {/* Tracked Metrics Compact Row */}
              <div className="grid grid-cols-3 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Size (MB)</label>
                  <input
                    type="number"
                    min="1.0"
                    max="80.0"
                    step="0.5"
                    value={updateSizeMb}
                    onChange={(e) => setUpdateSizeMb(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 font-mono tabular-nums text-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Samples</label>
                  <input
                    type="number"
                    min="1000"
                    max="100000"
                    step="2500"
                    value={localSampleCount}
                    onChange={(e) => setLocalSampleCount(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 font-mono tabular-nums text-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Loss Δ (bps)</label>
                  <input
                    type="number"
                    min="-2500"
                    max="3000"
                    step="50"
                    value={lossReductionDelta}
                    onChange={(e) => setLossReductionDelta(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-2.5 py-1.5 font-mono tabular-nums text-slate-200"
                  />
                </div>
              </div>

              {/* Infrastructure & Privacy Toggles */}
              <div className="grid grid-cols-1 gap-2.5 text-xs">
                <select
                  value={infrastructure}
                  onChange={(e) => setInfrastructure(e.target.value as any)}
                  className="w-full bg-slate-950 border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-amber-400"
                >
                  <option value="Google Cloud">Google Cloud (Confidential VM · AMD SEV)</option>
                  <option value="AWS">AWS (Nitro Enclaves)</option>
                  <option value="Azure">Azure (Intel SGX Confidential Computing)</option>
                  <option value="Decentralized Node">Decentralized Sovereign Node</option>
                  <option value="On-Premises Edge">On-Premises Edge Cluster</option>
                </select>

                <div className="flex items-center justify-between gap-4 px-1">
                  <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={differentialPrivacy}
                      onChange={(e) => setDifferentialPrivacy(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-900 accent-amber-400 h-4 w-4"
                    />
                    <span>DP-SGD (ε ≤ 1.5)</span>
                  </label>

                  <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hardwareAttestation}
                      onChange={(e) => setHardwareAttestation(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-900 accent-cyan-400 h-4 w-4"
                    />
                    <span>TEE Attestation</span>
                  </label>
                </div>
              </div>

              {/* Outcome & Slashing Risk Preview */}
              <div
                className={`p-3 rounded-lg border text-xs flex items-center justify-between font-mono tabular-nums ${
                  scenario === 'invalid_zk' || isByzantineOutlier
                    ? 'bg-rose-950/30 border-rose-500/40 text-rose-200'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                }`}
              >
                <span>
                  {scenario === 'invalid_zk'
                    ? 'Invalid Proof Slash Risk:'
                    : isByzantineOutlier
                    ? 'Byzantine Slash Risk:'
                    : 'Projected Reward:'}
                </span>
                <span className="font-bold">
                  {scenario === 'invalid_zk'
                    ? `-${Math.floor((eligibility.activeStakeUtc * INVALID_PROOF_SLASH_BPS) / 10000).toLocaleString()} UTC (25% Stake)`
                    : isByzantineOutlier
                    ? `-${Math.floor((eligibility.activeStakeUtc * MALICIOUS_UPDATE_SLASH_BPS) / 10000).toLocaleString()} UTC (50% Stake)`
                    : `+${estimatedBoostedReward.toLocaleString()} UTC`}
                </span>
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={isSubmitting || activeRound.finalized || !eligibility.eligible}
                className="w-full py-2.5 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs sm:text-sm transition-colors flex items-center justify-center gap-2 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed"
              >
                {activeRound.finalized ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Round #{activeRound.roundId} Finalized</span>
                  </>
                ) : isSubmitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Verifying Groth16 Proof On-Chain...</span>
                  </>
                ) : (
                  <>
                    <Cpu className="w-4 h-4" />
                    <span>Verify ZK Proof & Submit Update</span>
                  </>
                )}
              </button>

              {feedback && (
                <div
                  className={`p-3 rounded-lg border text-xs space-y-1 ${
                    feedback.kind === 'success'
                      ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                      : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                  }`}
                >
                  <div className="font-semibold flex items-center gap-1.5">
                    {feedback.kind === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                    )}
                    <span>{feedback.title}</span>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">{feedback.detail}</p>
                </div>
              )}
            </form>
          </div>
        </div>

        {/* Right Column: Byzantine-Robust Defense & Verified Ledger */}
        <div className="lg:col-span-7 space-y-6">
          <div className="rounded-xl bg-[#0d121f] border border-slate-800 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="font-cinzel text-lg font-bold text-white flex items-center gap-2">
                  <Shield className="w-5 h-5 text-cyan-400" />
                  <span>Byzantine-Robust Median & Slashing Shield</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Enforces Circom Groth16 L2 norm bounds, ±20% median accuracy corridor, and automatic stake confiscation.
                </p>
              </div>
              <span className="text-xs font-mono text-cyan-400">
                Pillar #3 · Peace · Pillar #5 · Principle
              </span>
            </div>

            {/* Threshold Corridor Visual */}
            <div className="p-4 rounded-lg bg-slate-950 border border-slate-800 mb-5">
              <div className="flex justify-between text-xs font-mono tabular-nums text-slate-400 mb-2">
                <span>Min Bound: {(minAllowed / 100).toFixed(1)}%</span>
                <span className="text-amber-400 font-semibold">
                  Median: {(medianAccuracy / 100).toFixed(1)}%
                </span>
                <span>Max Bound: {(maxAllowed / 100).toFixed(1)}%</span>
              </div>

              <div className="h-6 w-full bg-slate-900 rounded-md relative overflow-hidden flex items-center px-1">
                <div
                  className="h-full bg-emerald-500/20 border-x-2 border-emerald-400/50 absolute"
                  style={{
                    left: `${Math.max(0, (minAllowed / 10000) * 100)}%`,
                    width: `${Math.min(100, ((maxAllowed - minAllowed) / 10000) * 100)}%`,
                  }}
                />
                <div
                  className="h-full w-1 bg-amber-400 absolute z-10"
                  style={{ left: `${(medianAccuracy / 10000) * 100}%` }}
                />
                {roundContributions.map((c, idx) => {
                  const pos = (c.modelAccuracy / 10000) * 100;
                  const isOutlier =
                    c.slashed || c.modelAccuracy < minAllowed || c.modelAccuracy > maxAllowed;
                  return (
                    <div
                      key={idx}
                      className={`w-2.5 h-2.5 rounded-full absolute -ml-1.25 z-20 ${
                        isOutlier ? 'bg-rose-500 ring-2 ring-rose-300' : 'bg-cyan-400'
                      }`}
                      style={{ left: `${pos}%` }}
                      title={`@${c.githubHandle}: ${(c.modelAccuracy / 100).toFixed(1)}% (${
                        isOutlier ? 'Slashed' : 'ZK Verified'
                      })`}
                    />
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 font-mono mt-2.5">
                <span>Cyan: ZK-Verified Honest Update</span>
                <span className="text-rose-400">Red: Invalid Proof / Poisoned (Slashed)</span>
                <span className="text-amber-400">Amber: Median</span>
              </div>
            </div>

            {/* Live Contributions Ledger */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs font-mono text-slate-400">
                <span>Round #{activeRound.roundId} Participant Ledger ({roundContributions.length})</span>
                <span>25% Invalid ZK Slash · 50% Poisoning Slash</span>
              </div>

              <div className="max-h-[420px] overflow-y-auto space-y-2 pr-1">
                {roundContributions.map((c, index) => {
                  const isSlashed =
                    c.slashed || c.modelAccuracy < minAllowed || c.modelAccuracy > maxAllowed;
                  return (
                    <div
                      key={index}
                      className={`p-3.5 rounded-lg border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                        isSlashed
                          ? 'bg-rose-950/20 border-rose-500/40 text-rose-200'
                          : 'bg-slate-900/60 border-slate-800 text-slate-200'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <div
                          className={`p-1.5 rounded-md mt-0.5 ${
                            isSlashed
                              ? 'bg-rose-500/20 text-rose-400'
                              : 'bg-slate-800 text-emerald-400'
                          }`}
                        >
                          {isSlashed ? (
                            <AlertTriangle className="w-4 h-4" />
                          ) : (
                            <CheckCircle2 className="w-4 h-4" />
                          )}
                        </div>
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-semibold text-white">
                              @{c.githubHandle}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500">
                              {c.participant.slice(0, 6)}...{c.participant.slice(-4)}
                            </span>
                            <span className="text-slate-600">·</span>
                            <span
                              className={`text-[11px] font-mono ${
                                c.zkProofValid === false ? 'text-rose-400' : 'text-cyan-300'
                              }`}
                            >
                              {c.zkProofValid === false ? 'Groth16 Failed' : 'Groth16 Verified'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                            <span>{c.infrastructureProvider}</span>
                            <span>·</span>
                            <span>{(c.updateSizeBytes / (1024 * 1024)).toFixed(1)} MB</span>
                            <span>·</span>
                            <span>{(c.localSampleCount / 1000).toFixed(0)}k samples</span>
                            {c.l2NormSq !== undefined && (
                              <>
                                <span>·</span>
                                <span>‖Δw‖₂² {c.l2NormSq.toLocaleString()}</span>
                              </>
                            )}
                            {c.isPrivacyPreserving && (
                              <>
                                <span>·</span>
                                <span className="text-purple-300">DP-SGD</span>
                              </>
                            )}
                          </div>
                          {c.slashReason && (
                            <div className="text-[11px] text-rose-300 font-mono">
                              {c.slashReason}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center sm:flex-col sm:items-end justify-between gap-1 text-right font-mono tabular-nums shrink-0">
                        <div className="font-bold text-sm">
                          {(c.modelAccuracy / 100).toFixed(2)}%
                        </div>
                        <div className="text-[11px]">
                          {isSlashed ? (
                            <span className="text-rose-400 font-semibold">
                              {c.slashedStakeUtc && c.slashedStakeUtc > 0
                                ? `-${c.slashedStakeUtc.toLocaleString()} UTC SLASHED`
                                : 'BYZANTINE SLASHED'}
                            </span>
                          ) : (
                            <span className="text-emerald-400 font-semibold">
                              +{c.rewardAmount.toLocaleString()} UTC
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
