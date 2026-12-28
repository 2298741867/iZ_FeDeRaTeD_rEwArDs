import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isOriginAllowed,
  isTokenAuthorized,
  isTransientGeminiError,
  recordTokenUsage,
  resolveServerPort,
  serverTokenMetrics,
  timingSafeMatch,
  unwrapGeminiError,
} from '../server.ts';
import { normalizeFeatures, scoreTelemetryHealth } from '../src/ml/tensorflowEngine.ts';
import { CovenantTelemetry } from '../src/telemetry/otel.ts';
import {
  computeCrowdMultiplier,
  computeTickPayout,
  sanitizeMusicEmbedUrl,
} from '../src/lib/channelRuntime.ts';
import { cosineSimilarity } from '../src/lib/semanticMatch.ts';
import {
  EARLY_UNLOCK_PENALTY_BPS,
  INVALID_PROOF_SLASH_BPS,
  MALICIOUS_UPDATE_SLASH_BPS,
  MIN_PARTICIPATION_STAKE_UTC,
  SECONDS_PER_DAY,
  SLASH_CHALLENGER_BOUNTY_BPS,
  applyMaliciousStakeSlash,
  calculateAccruedYield,
  calculateEarlyUnlockPenalty,
  calculateGovernanceWeight,
  calculateProjectedYield,
  checkParticipationEligibility,
  getParticipantStakingSummary,
  resolveStakingTier,
  summarizeStakingPool,
} from '../src/lib/stakingEngine.ts';
import {
  DEFAULT_MAX_L2_NORM_SQ,
  DEFAULT_MIN_ACCURACY_BPS,
  buildQuantizedWeightDeltas,
  evaluateCircomConstraints,
  generateCircomGroth16Proof,
  verifyGroth16ProofOnChain,
} from '../src/lib/zkCircomEngine.ts';
import { FULL_SOLIDITY_SOURCE } from '../src/data/contractSource.ts';
import {
  CIRCOM_CIRCUIT_SOURCE,
  GROTH16_VERIFIER_SOLIDITY_SOURCE,
} from '../src/data/circomCircuitSource.ts';
import {
  _resetDbFallbackForTests,
  createChannelRecord,
  getOrCreateUser,
  getRecentRewardsForUser,
  isDbConnectionError,
  listLiveChannels,
  recordCrowdUtcPayout,
} from '../src/db/channels.ts';

describe('iZ-world- server security & Gemini error helpers', () => {
  it('timingSafeMatch compares secrets accurately across lengths', () => {
    assert.equal(timingSafeMatch('secret-token-123', 'secret-token-123'), true);
    assert.equal(timingSafeMatch('secret-token-123', 'secret-token-124'), false);
    assert.equal(timingSafeMatch('short', 'much-longer-secret'), false);
  });

  it('defaults origin and token checks cleanly when env allowlists are unset', () => {
    assert.equal(isOriginAllowed(undefined), true);
    assert.equal(isTokenAuthorized(undefined, undefined, undefined), true);
  });

  it('enforces ALLOWED_ORIGINS and API_AUTH_TOKEN when explicitly set while allowing same-origin Host and APP_URL', () => {
    const prevOrigins = process.env.ALLOWED_ORIGINS;
    const prevToken = process.env.API_AUTH_TOKEN;
    const prevAppUrl = process.env.APP_URL;
    try {
      process.env.ALLOWED_ORIGINS = 'https://covenant.example,https://app.example';
      process.env.APP_URL = 'https://ais-pre-example.us-east1.run.app';
      process.env.API_AUTH_TOKEN = 'top-secret-token';

      assert.equal(isOriginAllowed('https://covenant.example'), true);
      assert.equal(isOriginAllowed('https://ais-pre-example.us-east1.run.app'), true);
      assert.equal(isOriginAllowed('https://ais-dev-example.us-east1.run.app'), true);
      assert.equal(
        isOriginAllowed('https://custom-host.example', 'custom-host.example'),
        true
      );
      assert.equal(isOriginAllowed('https://ais-dev-other.us-east1.run.app'), false);
      assert.equal(isOriginAllowed('https://evil.example', 'ais-dev-example.us-east1.run.app'), false);
      assert.equal(isOriginAllowed(undefined), false);

      assert.equal(isTokenAuthorized('Bearer top-secret-token'), true);
      assert.equal(isTokenAuthorized(undefined, 'top-secret-token'), true);
      assert.equal(isTokenAuthorized('Bearer wrong-token'), false);
      assert.equal(isTokenAuthorized(undefined, undefined, undefined), false);
    } finally {
      if (prevOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = prevOrigins;
      if (prevToken === undefined) delete process.env.API_AUTH_TOKEN;
      else process.env.API_AUTH_TOKEN = prevToken;
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }
  });

  it('resolveServerPort avoids nginx port collisions and honors CLI and Cloud Run ports', () => {
    // AI Studio container: nginx binds 8080, app must bind DEFAULT_APP_PORT (3000)
    assert.equal(
      resolveServerPort({ NGINX_PORT: '8080', PORT: '8080', DEFAULT_APP_PORT: '3000' }, ['node', 'server.ts']),
      3000
    );
    // Standalone Cloud Run: no nginx proxy, honor PORT=8080
    assert.equal(resolveServerPort({ PORT: '8080' }, ['node', 'server.ts']), 8080);
    // Explicit CLI --port flag takes top precedence
    assert.equal(
      resolveServerPort({ NGINX_PORT: '8080', PORT: '8080' }, ['node', 'server.ts', '--port', '4123']),
      4123
    );
    assert.equal(resolveServerPort({ PORT: '8080' }, ['node', 'server.ts', '--port=4200']), 4200);
    // Clean default
    assert.equal(resolveServerPort({}, ['node', 'server.ts']), 3000);
  });

  it('unwraps nested stringified JSON Gemini ApiError payloads and classifies transient errors', () => {
    const wrapped = {
      message: JSON.stringify({
        error: { code: 503, status: 'UNAVAILABLE', message: 'Model overloaded, try again later' },
      }),
    };
    const unwrapped = unwrapGeminiError(wrapped);
    assert.equal(unwrapped.code, 503);
    assert.equal(unwrapped.grpcStatus, 'UNAVAILABLE');
    assert.equal(isTransientGeminiError(wrapped), true);

    const permanent = { status: 400, message: 'Invalid argument in prompt schema' };
    assert.equal(isTransientGeminiError(permanent), false);
  });

  it('tracks token consumption honestly and transitions rateLimitStatus thresholds', () => {
    serverTokenMetrics.consumedTokens = 0;
    serverTokenMetrics.apiCallsCount = 0;
    serverTokenMetrics.totalCapacity = 1000;
    serverTokenMetrics.rateLimitStatus = 'optimal';

    recordTokenUsage({ usageMetadata: { totalTokenCount: 200 } });
    assert.equal(serverTokenMetrics.consumedTokens, 200);
    assert.equal(serverTokenMetrics.apiCallsCount, 1);
    assert.equal(serverTokenMetrics.rateLimitStatus, 'optimal');

    recordTokenUsage({ usageMetadata: { totalTokenCount: 600 } });
    assert.equal(serverTokenMetrics.rateLimitStatus, 'warning');

    recordTokenUsage({ usageMetadata: { totalTokenCount: 150 } });
    assert.equal(serverTokenMetrics.rateLimitStatus, 'exhausted');
  });
});

describe('iZ-world- Live Channels & Semantic Match helpers', () => {
  it('scales crowd UTC multiplier and host rewards monotonically with active listeners', () => {
    assert.equal(computeCrowdMultiplier(0), 1.0);
    assert.equal(computeCrowdMultiplier(1), 1.0);
    assert.equal(computeCrowdMultiplier(3), 1.5);
    assert.equal(computeCrowdMultiplier(5), 2.0);

    const zero = computeTickPayout(0);
    const one = computeTickPayout(1);
    const five = computeTickPayout(5);

    assert.equal(zero.hostRatePerMin, 0);
    assert.equal(one.hostRatePerMin, 1.2);
    assert.equal(five.hostRatePerMin, 12.0);
    assert.ok(five.hostUtcTick > one.hostUtcTick);
  });

  it('sanitizes Spotify and YouTube Music embed URLs and blocks dangerous URI schemes', () => {
    const sp = sanitizeMusicEmbedUrl('spotify', 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M');
    assert.equal(
      sp.embedUrl,
      'https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M?utm_source=generator&theme=0'
    );

    const yt = sanitizeMusicEmbedUrl('youtube_music', 'https://music.youtube.com/playlist?list=PL12345abcde');
    assert.equal(yt.embedUrl, 'https://www.youtube-nocookie.com/embed/videoseries?list=PL12345abcde');

    assert.throws(() => sanitizeMusicEmbedUrl('spotify', 'javascript:alert(1)'), /Invalid playlist URL scheme/i);
    assert.throws(() => sanitizeMusicEmbedUrl('youtube_music', 'data:text/html,xss'), /Invalid playlist URL scheme/i);
  });

  it('computes cosineSimilarity accurately for matching, orthogonal, and inverted vectors', () => {
    assert.ok(Math.abs(cosineSimilarity([1, 2, 3], [1, 2, 3]) - 1) < 1e-9);
    assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
    assert.ok(Math.abs(cosineSimilarity([1, 0], [-1, 0]) + 1) < 1e-9);
  });
});

describe('iZ-world- ML & OpenTelemetry modules', () => {
  it('normalizes telemetry features and scores health deterministically', async () => {
    assert.deepEqual(
      normalizeFeatures({ latencyMs: 0, uptimePct: 100, solarDriftDays: 0, covenantSignals: 9 }),
      [1, 1, 1, 1]
    );
    const res = await scoreTelemetryHealth({
      latencyMs: 120,
      uptimePct: 99.8,
      solarDriftDays: 0.2,
      covenantSignals: 9,
    });
    assert.equal(res.status, 'OPTIMAL');
  });

  it('emits valid W3C traceparent headers and OTLP payloads', () => {
    const otel = new CovenantTelemetry('iz-world-test');
    assert.match(otel.getTraceparent(), /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    otel.startSpan('covenant.eval').end({ ok: true });
    assert.equal(otel.toOtlpPayload().resourceSpans[0].scopeSpans[0].spans.length, 1);
  });
});

describe('iZ-world- Staking & Tier-Based Reward System', () => {
  it('resolves staking tiers accurately based on both stake amount and lock duration', () => {
    assert.equal(resolveStakingTier(99, 365), null);
    assert.equal(resolveStakingTier(500, 15), null);
    assert.equal(resolveStakingTier(100, 30)?.id, 'seed');
    // High amount with short lock stays in lower tier
    assert.equal(resolveStakingTier(5000, 30)?.id, 'seed');
    assert.equal(resolveStakingTier(500, 90)?.id, 'validator');
    assert.equal(resolveStakingTier(1250, 180)?.id, 'sentinel');
    assert.equal(resolveStakingTier(2500, 365)?.id, 'archon');
  });

  it('computes deterministic governance weight and projected staking yields', () => {
    const seed = resolveStakingTier(100, 30);
    const archon = resolveStakingTier(2500, 365);

    assert.equal(calculateGovernanceWeight(100, 30, seed), 127);
    assert.equal(calculateGovernanceWeight(2500, 365, archon), 12500);

    const archonYield = calculateProjectedYield(2500, 365, archon!.apyBps);
    assert.equal(archonYield.annualYieldUtc, 1200);
    assert.equal(archonYield.termYieldUtc, 1200);
  });

  it('calculates accrued yield and enforces 15% early-unlock slash vs 0% matured unstake', () => {
    const now = 1_800_000_000;
    const lockedPos = {
      id: 'STK-TEST-1',
      participant: '0xabc',
      githubHandle: 'tester',
      amountUtc: 1000,
      lockDays: 90 as const,
      tier: 'validator' as const,
      stakedAt: now - 30 * SECONDS_PER_DAY,
      unlockAt: now + 60 * SECONDS_PER_DAY,
      lastClaimAt: now - 30 * SECONDS_PER_DAY,
      claimedYieldUtc: 0,
      governanceWeight: 1857,
      flRewardMultiplierBps: 14000,
      apyBps: 2000,
      active: true,
    };

    const accrued = calculateAccruedYield(lockedPos, now);
    assert.ok(accrued > 16.4 && accrued < 16.5);

    const earlySettlement = calculateEarlyUnlockPenalty(lockedPos, now);
    assert.equal(earlySettlement.isEarly, true);
    assert.equal(earlySettlement.slashUtc, Math.floor((1000 * EARLY_UNLOCK_PENALTY_BPS) / 10000));
    assert.equal(earlySettlement.returnedPrincipalUtc, 850);
    assert.equal(earlySettlement.paidYieldUtc, 0);
    assert.equal(earlySettlement.forfeitedYieldUtc, accrued);

    const maturedSettlement = calculateEarlyUnlockPenalty(lockedPos, lockedPos.unlockAt + 10);
    assert.equal(maturedSettlement.isEarly, false);
    assert.equal(maturedSettlement.slashUtc, 0);
    assert.equal(maturedSettlement.returnedPrincipalUtc, 1000);
    assert.ok(maturedSettlement.paidYieldUtc > 49.3);

    const pool = summarizeStakingPool([lockedPos], now);
    assert.equal(pool.totalStakedUtc, 1000);
    assert.equal(pool.totalGovernanceWeight, 1857);

    const userSummary = getParticipantStakingSummary([lockedPos], '0xABC');
    assert.equal(userSummary.highestTier, 'validator');
    assert.equal(userSummary.flRewardMultiplierBps, 14000);
  });

  it('includes tiered staking, Circom Groth16 ZK verification, and slashing methods in Solidity & Circom sources', () => {
    assert.match(FULL_SOLIDITY_SOURCE, /enum StakingTier/);
    assert.match(FULL_SOLIDITY_SOURCE, /function stakeTokens\(/);
    assert.match(FULL_SOLIDITY_SOURCE, /function extendStakeLock\(/);
    assert.match(FULL_SOLIDITY_SOURCE, /function claimStakingYield\(/);
    assert.match(FULL_SOLIDITY_SOURCE, /function unstakeTokens\(/);
    assert.match(FULL_SOLIDITY_SOURCE, /function getGovernanceWeight\(/);
    assert.match(FULL_SOLIDITY_SOURCE, /function lockForStaking\(/);
    assert.match(FULL_SOLIDITY_SOURCE, /interface IGroth16Verifier/);
    assert.match(FULL_SOLIDITY_SOURCE, /MIN_PARTICIPATION_STAKE_UTC/);
    assert.match(FULL_SOLIDITY_SOURCE, /function slashMaliciousSubmission\(/);
    assert.match(FULL_SOLIDITY_SOURCE, /function slashStakedTokens\(/);
    assert.match(FULL_SOLIDITY_SOURCE, /function isEligibleToParticipate\(/);
    assert.match(FULL_SOLIDITY_SOURCE, /event StakeSlashed\(/);
    assert.match(FULL_SOLIDITY_SOURCE, /event ZKProofVerified\(/);
    assert.match(FULL_SOLIDITY_SOURCE, /event ZKProofRejected\(/);

    assert.match(CIRCOM_CIRCUIT_SOURCE, /template FederatedUpdateVerifier\(/);
    assert.match(CIRCOM_CIRCUIT_SOURCE, /Poseidon\(/);
    assert.match(CIRCOM_CIRCUIT_SOURCE, /maxL2NormSq/);
    assert.match(GROTH16_VERIFIER_SOLIDITY_SOURCE, /contract FederatedUpdateGroth16Verifier/);
    assert.match(GROTH16_VERIFIER_SOLIDITY_SOURCE, /function verifyProof\(/);
  });

  it('enforces mandatory 100 UTC participation stake and applies 25%/50% stake slashing with challenger bounty', () => {
    const now = 1_800_000_000;
    const activePos = {
      id: 'STK-SLASH-1',
      participant: '0x8B32E87aB372B53833446001099238e833f44383',
      githubHandle: 'izzie-stonewall',
      amountUtc: 1000,
      lockDays: 180 as const,
      tier: 'validator' as const,
      stakedAt: now - 20 * SECONDS_PER_DAY,
      unlockAt: now + 160 * SECONDS_PER_DAY,
      lastClaimAt: now - 20 * SECONDS_PER_DAY,
      claimedYieldUtc: 0,
      governanceWeight: 1966,
      flRewardMultiplierBps: 14000,
      apyBps: 2000,
      active: true,
    };

    // Unstaked wallet is blocked (< 100 UTC)
    const unstaked = checkParticipationEligibility([activePos], '0x000000000000000000000000000000000000dead', false);
    assert.equal(unstaked.eligible, false);
    assert.equal(unstaked.shortfallUtc, MIN_PARTICIPATION_STAKE_UTC);

    // Blacklisted wallet is blocked even with sufficient stake
    const blacklisted = checkParticipationEligibility([activePos], activePos.participant, true);
    assert.equal(blacklisted.eligible, false);

    // Staked honest wallet is eligible
    const eligible = checkParticipationEligibility([activePos], activePos.participant, false);
    assert.equal(eligible.eligible, true);
    assert.equal(eligible.activeStakeUtc, 1000);

    // 25% slash for invalid ZK proof (no challenger -> 100% burned)
    const zkSlash = applyMaliciousStakeSlash([activePos], activePos.participant, 'InvalidZKProof', false);
    assert.equal(zkSlash.slashBps, INVALID_PROOF_SLASH_BPS);
    assert.equal(zkSlash.totalSlashedUtc, 250);
    assert.equal(zkSlash.burnedUtc, 250);
    assert.equal(zkSlash.bountyUtc, 0);
    assert.equal(zkSlash.remainingStakeUtc, 750);

    // 50% slash for malicious Byzantine outlier with challenger (30% bounty, 70% burn)
    const maliciousSlash = applyMaliciousStakeSlash(
      [activePos],
      activePos.participant,
      'ByzantineOutlier',
      true
    );
    assert.equal(maliciousSlash.slashBps, MALICIOUS_UPDATE_SLASH_BPS);
    assert.equal(maliciousSlash.totalSlashedUtc, 500);
    assert.equal(maliciousSlash.bountyUtc, Math.floor((500 * SLASH_CHALLENGER_BOUNTY_BPS) / 10000));
    assert.equal(maliciousSlash.burnedUtc, 500 - maliciousSlash.bountyUtc);
    assert.equal(maliciousSlash.remainingStakeUtc, 500);
    assert.equal(maliciousSlash.updatedPositions[0].amountUtc, 500);
  });
});

describe('iZ-world- Circom ZK-SNARK Federated Update Prover & Verifier', () => {
  const wallet = '0x8B32E87aB372B53833446001099238e833f44383';
  const modelHash = 'QmRA3NWM82yfc6UM2nvsqJnSL5Y1L69UDDW3DSu45zbDmx';

  it('evaluates R1CS constraints accurately for honest and violating private witnesses', () => {
    const honestDeltas = buildQuantizedWeightDeltas(140_000, 7);
    const honestEval = evaluateCircomConstraints({
      roundId: 4,
      participantAddress: wallet,
      globalModelHash: modelHash,
      weightDeltas: honestDeltas,
      datasetSalt: 'salt-7',
      localDatasetRoot: '0xdatasetroot',
      localAccuracyBps: 9520,
      localLossBeforeBps: 4100,
      localLossAfterBps: 2600,
      dpEnabled: true,
      dpNoiseNormSq: 1200,
    });
    assert.equal(honestEval.allSatisfied, true);
    assert.ok(honestEval.totalL2NormSq <= DEFAULT_MAX_L2_NORM_SQ);

    // Poisoned L2 norm violation (> 250,000) & low accuracy (< 7500 bps) & loss explosion & missing DP noise
    const poisonedDeltas = buildQuantizedWeightDeltas(390_000, 9);
    const poisonedEval = evaluateCircomConstraints({
      roundId: 4,
      participantAddress: wallet,
      globalModelHash: modelHash,
      weightDeltas: poisonedDeltas,
      datasetSalt: 'salt-9',
      localDatasetRoot: '0xdatasetroot',
      localAccuracyBps: 4200,
      localLossBeforeBps: 3100,
      localLossAfterBps: 4900,
      dpEnabled: true,
      dpNoiseNormSq: 0,
    });
    assert.equal(poisonedEval.allSatisfied, false);
    assert.equal(poisonedEval.constraints.find((c) => c.id === 'l2_norm')?.passed, false);
    assert.equal(poisonedEval.constraints.find((c) => c.id === 'accuracy_range')?.passed, false);
    assert.equal(poisonedEval.constraints.find((c) => c.id === 'loss_convergence')?.passed, false);
    assert.equal(poisonedEval.constraints.find((c) => c.id === 'dp_noise')?.passed, false);
  });

  it('verifies honest Groth16 proofs and rejects tampered proofs, wrong bindings, and nullifier replays', () => {
    const deltas = buildQuantizedWeightDeltas(125_000, 12);
    const baseInput = {
      roundId: 4,
      participantAddress: wallet,
      globalModelHash: modelHash,
      weightDeltas: deltas,
      datasetSalt: 'salt-12',
      localDatasetRoot: '0xdatasetroot12',
      localAccuracyBps: 9600,
      localLossBeforeBps: 4000,
      localLossAfterBps: 2500,
      dpEnabled: true,
      dpNoiseNormSq: 900,
    };

    const validBundle = generateCircomGroth16Proof(baseInput, { simulateInvalidProof: false });
    const usedNullifiers = new Set<string>();

    const okResult = verifyGroth16ProofOnChain(
      validBundle,
      {
        roundId: 4,
        participantAddress: wallet,
        globalModelHash: modelHash,
        maxL2NormSq: DEFAULT_MAX_L2_NORM_SQ,
        minAccuracyBps: DEFAULT_MIN_ACCURACY_BPS,
      },
      usedNullifiers
    );
    assert.equal(okResult.valid, true);
    assert.equal(okResult.pairingValid, true);
    assert.equal(okResult.signalsBound, true);
    assert.equal(okResult.nullifierFresh, true);

    // Nullifier replay protection
    usedNullifiers.add(validBundle.nullifierHash);
    const replayResult = verifyGroth16ProofOnChain(
      validBundle,
      {
        roundId: 4,
        participantAddress: wallet,
        globalModelHash: modelHash,
        maxL2NormSq: DEFAULT_MAX_L2_NORM_SQ,
        minAccuracyBps: DEFAULT_MIN_ACCURACY_BPS,
      },
      usedNullifiers
    );
    assert.equal(replayResult.valid, false);
    assert.equal(replayResult.nullifierFresh, false);

    // Tampered Groth16 proof rejected
    const tamperedBundle = generateCircomGroth16Proof(baseInput, { simulateInvalidProof: true });
    const tamperedResult = verifyGroth16ProofOnChain(
      tamperedBundle,
      {
        roundId: 4,
        participantAddress: wallet,
        globalModelHash: modelHash,
        maxL2NormSq: DEFAULT_MAX_L2_NORM_SQ,
        minAccuracyBps: DEFAULT_MIN_ACCURACY_BPS,
      },
      new Set()
    );
    assert.equal(tamperedResult.valid, false);
    assert.equal(tamperedResult.pairingValid, false);

    // Mismatched participant address rejected
    const wrongSenderResult = verifyGroth16ProofOnChain(
      validBundle,
      {
        roundId: 4,
        participantAddress: '0x1111111111111111111111111111111111111111',
        globalModelHash: modelHash,
        maxL2NormSq: DEFAULT_MAX_L2_NORM_SQ,
        minAccuracyBps: DEFAULT_MIN_ACCURACY_BPS,
      },
      new Set()
    );
    assert.equal(wrongSenderResult.valid, false);
    assert.equal(wrongSenderResult.signalsBound, false);
  });
});

describe('iZ-world- Cloud SQL Graceful Fallback Store', () => {
  it('detects nested Drizzle/pg connection termination and paused-instance errors', () => {
    const drizzleErr = new Error('Failed query: insert into "users" ...', {
      cause: new Error('Connection terminated unexpectedly'),
    });
    assert.equal(isDbConnectionError(drizzleErr), true);

    const refusedErr = Object.assign(new Error('connect failed'), { code: 'ECONNREFUSED' });
    assert.equal(isDbConnectionError(refusedErr), true);

    const validationErr = new Error('Playlist URL is required.');
    assert.equal(isDbConnectionError(validationErr), false);
  });

  it('seamlessly serves user upsert, live channels, and UTC rewards when Cloud SQL is paused', async () => {
    _resetDbFallbackForTests(60_000);
    try {
      const host = await getOrCreateUser('uid-host-1', 'host@example.com', 'Host One', null);
      const listener = await getOrCreateUser('uid-listener-1', 'listener@example.com', 'Listener One', null);
      assert.equal(host.uid, 'uid-host-1');
      assert.equal(host.displayName, 'Host One');

      const channel = await createChannelRecord({
        channelCode: 'CH-FALLBACK',
        hostUserId: host.id,
        hostName: host.displayName || 'Host One',
        title: 'Fallback Lo-Fi Stream',
        genre: 'Lo-Fi',
        platform: 'spotify',
        playlistUrl: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
        embedUrl: 'https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M',
        description: 'Live fallback test stream',
        discoveryMode: 'both',
        networkSignature: 'wifi-test123',
        networkLabel: 'Local Dev Wi-Fi',
        bluetoothBeaconId: null,
        bluetoothDeviceName: null,
        currentTrackTitle: 'Orbiting Silence',
        curatorSplitPercent: 70,
      });

      const listed = await listLiveChannels({ networkSignature: 'wifi-test123' });
      assert.equal(listed.length, 1);
      assert.equal(listed[0].id, channel.id);
      assert.equal(listed[0].isSameWifiOrNetwork, true);

      await recordCrowdUtcPayout({
        channelId: channel.id,
        hostUserId: host.id,
        listenerUserIds: [listener.id],
        concurrentListeners: 1,
        multiplier: 1.0,
        hostUtcAmount: 0.2,
        perListenerUtcAmount: 0.1,
        txHash: '0xfallbacktest',
      });

      const updatedHost = await getOrCreateUser('uid-host-1', 'host@example.com', 'Host One', null);
      assert.equal(updatedHost.utcBalance, 0.2);

      const rewards = await getRecentRewardsForUser(host.id, 10);
      assert.equal(rewards.length, 2);
      assert.equal(rewards[0].channelTitle, 'Fallback Lo-Fi Stream');
    } finally {
      _resetDbFallbackForTests(0);
    }
  });
});




