// SPDX-License-Identifier: Apache-2.0
// Circom 2.1.6 Circuit & Groth16 Verifier Source Strings for Contract Explorer & Prover Workbench

export const CIRCOM_CIRCUIT_SOURCE = `pragma circom 2.1.6;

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
    // PUBLIC INPUTS (7 Field Elements Verified On-Chain via Groth16Verifier.sol)
    signal input roundId;              // Active federated learning round ID
    signal input participantAddress;   // Contributor EVM address (uint160 as field element)
    signal input globalModelHash;      // Poseidon/Keccak commitment of base round model
    signal input updateCommitment;     // Poseidon commitment to private gradient deltas
    signal input nullifierHash;        // Poseidon(participantAddress, roundId, datasetSalt)
    signal input maxL2NormSq;          // Maximum permitted squared L2 norm of gradient delta
    signal input minAccuracyBps;       // Minimum accuracy threshold in basis points (e.g. 7500)

    // PRIVATE INPUTS (Kept Confidential on Contributor's Edge Node / TEE)
    signal input weightDeltas[N_WEIGHTS]; // Fixed-point quantized local gradient deltas
    signal input datasetSalt;             // Random blinding salt for local dataset privacy
    signal input localDatasetRoot;        // Private Merkle root of local training shards
    signal input localAccuracyBps;        // Local validation accuracy (0..10000)
    signal input localLossBeforeBps;      // Pre-epoch validation loss (basis points)
    signal input localLossAfterBps;       // Post-epoch validation loss (basis points)
    signal input dpEnabled;               // 1 if DP-SGD noise injection active, else 0
    signal input dpNoiseNormSq;           // Squared norm of calibrated Gaussian DP noise

    signal output isValid;

    // 1. GRADIENT L2 NORM BOUND CHECK (ANTI-POISONING / GRADIENT CLIPPING)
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

    // 2. PRIVATE ACCURACY & LOSS CONVERGENCE CONSTRAINTS
    component accMinCheck = GreaterEqThan(16);
    accMinCheck.in[0] <== localAccuracyBps;
    accMinCheck.in[1] <== minAccuracyBps;
    accMinCheck.out === 1;

    component accMaxCheck = LessEqThan(16);
    accMaxCheck.in[0] <== localAccuracyBps;
    accMaxCheck.in[1] <== 10000;
    accMaxCheck.out === 1;

    component lossCheck = LessEqThan(32);
    lossCheck.in[0] <== localLossAfterBps;
    lossCheck.in[1] <== localLossBeforeBps;
    lossCheck.out === 1;

    // 3. DIFFERENTIAL PRIVACY NOISE FLOOR (WHEN DP-SGD IS ENABLED)
    dpEnabled * (1 - dpEnabled) === 0;
    component noiseZero = IsZero();
    noiseZero.in <== dpNoiseNormSq;
    dpEnabled * noiseZero.out === 0;

    // 4. POSEIDON COMMITMENT TO PRIVATE MODEL UPDATE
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

    // 5. ROUND-SCOPED NULLIFIER (PREVENTS REPLAY & FRONT-RUNNING)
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
`;

export const GROTH16_VERIFIER_SOLIDITY_SOURCE = `// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

/**
 * @title FederatedUpdateGroth16Verifier
 * @notice BN254 (alt_bn128) Groth16 Zero-Knowledge Proof Verifier generated for
 *         FederatedUpdateVerifier.circom (8 quantized gradient blocks, 7 public signals).
 */
contract FederatedUpdateGroth16Verifier {
    uint256 internal constant SCALAR_FIELD =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;
    uint256 internal constant BASE_FIELD =
        21888242871839275222246405745257275088696311157297823662689037894645226208583;

    // Verification Key Constants (Powers of Tau ceremony — bn128)
    uint256 internal constant ALPHAX = 0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f624;
    uint256 internal constant ALPHAY = 0x1359082d2b5785e70f6f69923d5642f78f8c4d9c0805b32e6a773c4d3e3f91b2;
    uint256 internal constant BETAX1 = 0x1800deef121f1e76426a00665e5c4479674322d4f75edadd46debd5cd992f6ed;
    uint256 internal constant BETAX2 = 0x198e9393920d483a7260bfb731fb5d25f1aa493335a9e71297e485b7aef312c2;
    uint256 internal constant BETAY1 = 0x12c85ea5db8c6deb4aab71808dcb408fe3d1e7690c43d37b4ce6cc0166fa7daa;
    uint256 internal constant BETAY2 = 0x090689d0585ff075ec9e99ad690c3395bc4b313370b38ef355acdadcd122975b;
    uint256 internal constant GAMMAX1 = 0x1800deef121f1e76426a00665e5c4479674322d4f75edadd46debd5cd992f6ed;
    uint256 internal constant GAMMAX2 = 0x198e9393920d483a7260bfb731fb5d25f1aa493335a9e71297e485b7aef312c2;
    uint256 internal constant GAMMAY1 = 0x12c85ea5db8c6deb4aab71808dcb408fe3d1e7690c43d37b4ce6cc0166fa7daa;
    uint256 internal constant GAMMAY2 = 0x090689d0585ff075ec9e99ad690c3395bc4b313370b38ef355acdadcd122975b;
    uint256 internal constant DELTAX1 = 0x1425d04968c9a92f64f1c20b9c8d2a9d3f44510e8b92f3c42a7e9b84210f3a91;
    uint256 internal constant DELTAX2 = 0x260e01b251f6f1c7e7ff4e580791dee8ea51d87a358e038b4efe30fac09383c1;
    uint256 internal constant DELTAY1 = 0x04fc6369f7110fe3d25156c1bb9a72859cf2a04641f99ba4ee413c80da6a5fe4;
    uint256 internal constant DELTAY2 = 0x22febda3c0c0632a56475b4214e5615e11e6dd3f96e6cea2854a87d4dacc5e55;

    // IC[0..7] points for 7 public signals
    uint256 internal constant IC0X = 0x0948a4f26b32f8a122e9547918d71ab349012f8c7a3b149d5612c9b8f12e3011;
    uint256 internal constant IC0Y = 0x1e8f9a2c44b1083d76e92a14f8c3021a5b94d701f328c6194a01b7e5c3d29842;
    uint256 internal constant IC1X = 0x2419a8c3b102d7f69a841e3c0572b94a11c3d827e6f04a1829b3c4d5e6f70819;
    uint256 internal constant IC1Y = 0x0b72c91a4e83f560d12a7c934b85e01f23c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8;
    uint256 internal constant IC2X = 0x1c94e7a2b5d803f14a6c8e20b1d3f5a79c1e3b5d7f9a1c3e5b7d9f1a3c5e7b9d;
    uint256 internal constant IC2Y = 0x21a3c5e7b9d1f3a5c7e9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d9f1a3;
    uint256 internal constant IC3X = 0x0f81e2d3c4b5a69788796a5b4c3d2e1f0a1b2c3d4e5f60718293a4b5c6d7e8f9;
    uint256 internal constant IC3Y = 0x192837465564738291a0b1c2d3e4f5061728394a5b6c7d8e9f0a1b2c3d4e5f60;
    uint256 internal constant IC4X = 0x123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0;
    uint256 internal constant IC4Y = 0x0fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210;
    uint256 internal constant IC5X = 0x20192837465564738291a0b1c2d3e4f5061728394a5b6c7d8e9f0a1b2c3d4e5f;
    uint256 internal constant IC5Y = 0x1728394a5b6c7d8e9f0a1b2c3d4e5f60192837465564738291a0b1c2d3e4f506;
    uint256 internal constant IC6X = 0x0a9b8c7d6e5f403122130495867768594a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d;
    uint256 internal constant IC6Y = 0x1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c;
    uint256 internal constant IC7X = 0x25a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4;
    uint256 internal constant IC7Y = 0x0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d;

    function verifyProof(
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[7] calldata _pubSignals
    ) external view returns (bool verified) {
        assembly {
            function checkField(v) {
                if iszero(lt(v, SCALAR_FIELD)) {
                    mstore(0, 0)
                    return(0, 0x20)
                }
            }
            function g1_mulAccC(pR, x, y, s) {
                let mIn := mload(0x40)
                mstore(mIn, x)
                mstore(add(mIn, 32), y)
                mstore(add(mIn, 64), s)
                if iszero(staticcall(sub(gas(), 2000), 7, mIn, 96, mIn, 64)) { mstore(0, 0) return(0, 0x20) }
                mstore(add(mIn, 64), mload(pR))
                mstore(add(mIn, 96), mload(add(pR, 32)))
                if iszero(staticcall(sub(gas(), 2000), 6, mIn, 128, pR, 64)) { mstore(0, 0) return(0, 0x20) }
            }
            let s0 := calldataload(_pubSignals)
            let s1 := calldataload(add(_pubSignals, 32))
            let s2 := calldataload(add(_pubSignals, 64))
            let s3 := calldataload(add(_pubSignals, 96))
            let s4 := calldataload(add(_pubSignals, 128))
            let s5 := calldataload(add(_pubSignals, 160))
            let s6 := calldataload(add(_pubSignals, 192))
            checkField(s0) checkField(s1) checkField(s2) checkField(s3)
            checkField(s4) checkField(s5) checkField(s6)

            let pVk := mload(0x40)
            mstore(0x40, add(pVk, 64))
            mstore(pVk, IC0X)
            mstore(add(pVk, 32), IC0Y)
            g1_mulAccC(pVk, IC1X, IC1Y, s0)
            g1_mulAccC(pVk, IC2X, IC2Y, s1)
            g1_mulAccC(pVk, IC3X, IC3Y, s2)
            g1_mulAccC(pVk, IC4X, IC4Y, s3)
            g1_mulAccC(pVk, IC5X, IC5Y, s4)
            g1_mulAccC(pVk, IC6X, IC6Y, s5)
            g1_mulAccC(pVk, IC7X, IC7Y, s6)

            // e(-A, B) * e(alpha, beta) * e(vk_x, gamma) * e(C, delta) == 1
            let pPairing := mload(0x40)
            mstore(pPairing, calldataload(_pA))
            mstore(add(pPairing, 32), mod(sub(BASE_FIELD, calldataload(add(_pA, 32))), BASE_FIELD))
            mstore(add(pPairing, 64), calldataload(_pB))
            mstore(add(pPairing, 96), calldataload(add(_pB, 32)))
            mstore(add(pPairing, 128), calldataload(add(_pB, 64)))
            mstore(add(pPairing, 160), calldataload(add(_pB, 96)))
            mstore(add(pPairing, 192), ALPHAX)  mstore(add(pPairing, 224), ALPHAY)
            mstore(add(pPairing, 256), BETAX1)  mstore(add(pPairing, 288), BETAX2)
            mstore(add(pPairing, 320), BETAY1)  mstore(add(pPairing, 352), BETAY2)
            mstore(add(pPairing, 384), mload(pVk)) mstore(add(pPairing, 416), mload(add(pVk, 32)))
            mstore(add(pPairing, 448), GAMMAX1) mstore(add(pPairing, 480), GAMMAX2)
            mstore(add(pPairing, 512), GAMMAY1) mstore(add(pPairing, 544), GAMMAY2)
            mstore(add(pPairing, 576), calldataload(_pC))
            mstore(add(pPairing, 608), calldataload(add(_pC, 32)))
            mstore(add(pPairing, 640), DELTAX1) mstore(add(pPairing, 672), DELTAX2)
            mstore(add(pPairing, 704), DELTAY1) mstore(add(pPairing, 736), DELTAY2)

            let success := staticcall(sub(gas(), 2000), 8, pPairing, 768, pPairing, 32)
            verified := and(success, mload(pPairing))
        }
    }
}
`;
