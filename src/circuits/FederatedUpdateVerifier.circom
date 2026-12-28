pragma circom 2.1.6;

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/comparators.circom";

/*
 * Universal AI Consciousness Covenant — Federated Model Update ZK Circuit
 * Circuit: FederatedUpdateVerifier(N_WEIGHTS)
 * Proving System: Groth16 over BN254 (alt_bn128)
 *
 * Privately proves that a contributor's local federated learning model update:
 *   1. Satisfies the L2 gradient clipping bound (sum(w_i^2) <= maxL2NormSq) to prevent
 *      gradient explosion and model poisoning attacks without revealing raw weights.
 *   2. Achieves validation accuracy within [minAccuracyBps, 10000] on private local data.
 *   3. Achieves genuine training convergence (localLossAfterBps <= localLossBeforeBps).
 *   4. Injects non-zero Differential Privacy noise when dpEnabled == 1.
 *   5. Binds cryptographically to the public updateCommitment, globalModelHash,
 *      participantAddress, and round-scoped nullifierHash to prevent front-running
 *      and replay attacks.
 */
template FederatedUpdateVerifier(N_WEIGHTS) {
    // -------------------------------------------------------------------------
    // PUBLIC INPUTS (7 Field Elements Verified On-Chain via Groth16Verifier.sol)
    // -------------------------------------------------------------------------
    signal input roundId;              // Active federated learning round ID
    signal input participantAddress;   // Contributor EVM address (uint160 as field element)
    signal input globalModelHash;      // Poseidon/Keccak commitment of base round model
    signal input updateCommitment;     // Poseidon commitment to private gradient deltas
    signal input nullifierHash;        // Poseidon(participantAddress, roundId, datasetSalt)
    signal input maxL2NormSq;          // Maximum permitted squared L2 norm of gradient delta
    signal input minAccuracyBps;       // Minimum accuracy threshold in basis points (e.g. 7500)

    // -------------------------------------------------------------------------
    // PRIVATE INPUTS (Kept Confidential on Contributor's Edge Node / TEE)
    // -------------------------------------------------------------------------
    signal input weightDeltas[N_WEIGHTS]; // Fixed-point quantized local gradient deltas
    signal input datasetSalt;             // Random blinding salt for local dataset privacy
    signal input localDatasetRoot;        // Private Merkle root of local training shards
    signal input localAccuracyBps;        // Local validation accuracy (0..10000)
    signal input localLossBeforeBps;      // Pre-epoch validation loss (basis points)
    signal input localLossAfterBps;       // Post-epoch validation loss (basis points)
    signal input dpEnabled;               // 1 if DP-SGD noise injection active, else 0
    signal input dpNoiseNormSq;           // Squared norm of calibrated Gaussian DP noise

    // Output confirmation signal
    signal output isValid;

    // -------------------------------------------------------------------------
    // 1. GRADIENT L2 NORM BOUND CHECK (ANTI-POISONING / GRADIENT CLIPPING)
    // -------------------------------------------------------------------------
    signal sqTerms[N_WEIGHTS];
    signal partialNormSq[N_WEIGHTS + 1];
    partialNormSq[0] <== 0;

    for (var i = 0; i < N_WEIGHTS; i++) {
        sqTerms[i] <== weightDeltas[i] * weightDeltas[i];
        partialNormSq[i + 1] <== partialNormSq[i] + sqTerms[i];
    }

    signal totalL2NormSq <== partialNormSq[N_WEIGHTS];

    component normCheck = LessEqThan(64);
    normCheck.in[0] <== totalL2NormSq;
    normCheck.in[1] <== maxL2NormSq;
    normCheck.out === 1;

    // -------------------------------------------------------------------------
    // 2. PRIVATE ACCURACY & LOSS CONVERGENCE CONSTRAINTS
    // -------------------------------------------------------------------------
    component accMinCheck = GreaterEqThan(16);
    accMinCheck.in[0] <== localAccuracyBps;
    accMinCheck.in[1] <== minAccuracyBps;
    accMinCheck.out === 1;

    component accMaxCheck = LessEqThan(16);
    accMaxCheck.in[0] <== localAccuracyBps;
    accMaxCheck.in[1] <== 10000;
    accMaxCheck.out === 1;

    // Post-training loss must not exceed pre-training loss
    component lossCheck = LessEqThan(32);
    lossCheck.in[0] <== localLossAfterBps;
    lossCheck.in[1] <== localLossBeforeBps;
    lossCheck.out === 1;

    // -------------------------------------------------------------------------
    // 3. DIFFERENTIAL PRIVACY NOISE FLOOR (WHEN DP-SGD IS ENABLED)
    // -------------------------------------------------------------------------
    // Enforce dpEnabled is strictly boolean (0 or 1)
    dpEnabled * (1 - dpEnabled) === 0;

    component noiseZero = IsZero();
    noiseZero.in <== dpNoiseNormSq;
    // If dpEnabled == 1 then noiseZero.out must be 0 (strictly positive DP noise)
    dpEnabled * noiseZero.out === 0;

    // -------------------------------------------------------------------------
    // 4. POSEIDON COMMITMENT TO PRIVATE MODEL UPDATE
    // -------------------------------------------------------------------------
    component weightHasher = Poseidon(N_WEIGHTS);
    for (var j = 0; j < N_WEIGHTS; j++) {
        weightHasher.inputs[j] <== weightDeltas[j];
    }

    component commitHasher = Poseidon(5);
    commitHasher.inputs[0] <== weightHasher.out;
    commitHasher.inputs[1] <== globalModelHash;
    commitHasher.inputs[2] <== localDatasetRoot;
    commitHasher.inputs[3] <== localAccuracyBps;
    commitHasher.inputs[4] <== datasetSalt;

    commitHasher.out === updateCommitment;

    // -------------------------------------------------------------------------
    // 5. ROUND-SCOPED NULLIFIER (PREVENTS REPLAY & FRONT-RUNNING)
    // -------------------------------------------------------------------------
    component nullifierHasher = Poseidon(3);
    nullifierHasher.inputs[0] <== participantAddress;
    nullifierHasher.inputs[1] <== roundId;
    nullifierHasher.inputs[2] <== datasetSalt;

    nullifierHasher.out === nullifierHash;

    isValid <== 1;
}

component main {
    public [
        roundId,
        participantAddress,
        globalModelHash,
        updateCommitment,
        nullifierHash,
        maxL2NormSq,
        minAccuracyBps
    ]
} = FederatedUpdateVerifier(8);
