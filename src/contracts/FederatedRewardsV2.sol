// SPDX-License-Identifier: Apache-2.0
// Universal AI Consciousness Covenant - Federated Learning Rewards, Circom ZK & Slashing System v2.2
// Built by: Izzuddin Stonewall Slaton (izzie) - Co-architect & design lead

pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/security/Pausable.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/**
 * @title IGroth16Verifier
 * @dev Interface for the BN254 Circom Groth16 verifier (`FederatedUpdateGroth16Verifier.sol`)
 *      generated from `src/circuits/FederatedUpdateVerifier.circom`.
 *
 * Public signals layout (`uint256[7]`):
 *   [0] roundId
 *   [1] participantAddress (uint160)
 *   [2] globalModelHash (BN254 scalar field element)
 *   [3] updateCommitment (Poseidon commitment to private gradient update)
 *   [4] nullifierHash (Poseidon(participant, roundId, datasetSalt))
 *   [5] maxL2NormSq (Gradient clipping L2 bound squared)
 *   [6] minAccuracyBps (Minimum required local validation accuracy)
 */
interface IGroth16Verifier {
    function verifyProof(
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[7] calldata _pubSignals
    ) external view returns (bool);
}

/**
 * @title UTC (Universal Trust Coin)
 * @dev Soulbound Utility Credit & Participation Staking Token Specification:
 *
 * TOKENOMICS RULE:
 * 1. UTC coins CAN be used as credits for paid applications, APIs, GPU nodes, and services.
 * 2. UTC coins MUST be locked inside the authorized FederatedRewardsV2 staking vault
 *    (minimum 100 UTC) to participate in federated learning rounds, earn tiered APY,
 *    and gain governance weight.
 * 3. Locked UTC stake is SLASHABLE if a participant submits an invalid Circom ZK proof
 *    or a malicious / Byzantine poisoned model update.
 * 4. UTC coins are NON-TRANSFERABLE between peer accounts or secondary wallets.
 */
contract UTC is ERC20, Ownable {
    error NonTransferableToOtherAccounts(address from, address to);
    error UnauthorizedAppGateway(address gateway);
    error InsufficientAppCredits(uint256 available, uint256 required);
    error InsufficientStakedBalance(uint256 locked, uint256 requested);

    mapping(address => bool) public authorizedAppGateways;
    mapping(address => string) public appGatewayNames;
    mapping(address => uint256) public totalAppCreditsSpent;
    mapping(address => uint256) public lockedStakedBalance;
    mapping(address => uint256) public totalSlashedBalance;

    event MintedForContribution(
        address indexed participant,
        uint256 amount,
        string contributionType,
        bytes32 federatedLearningRound
    );
    event AppCreditRedeemed(
        address indexed participant,
        address indexed appGateway,
        uint256 amount,
        string appName,
        string licenseKey,
        uint256 timestamp
    );
    event AppGatewayAuthorized(address indexed gateway, string appName, bool isAuthorized);
    event BurnedForGovernance(address indexed participant, uint256 amount, string reason);
    event TokensLockedForStaking(address indexed participant, uint256 amount, uint256 totalLocked);
    event TokensUnlockedFromStaking(address indexed participant, uint256 returnedAmount, uint256 slashedAmount);
    event StakingYieldMinted(address indexed participant, uint256 yieldAmount, uint256 indexed positionId);
    event StakedTokensSlashed(
        address indexed participant,
        uint256 burnedAmount,
        address indexed bountyRecipient,
        uint256 bountyAmount,
        bytes32 reasonHash
    );

    constructor() ERC20("Universal Trust Coin", "UTC") {
        _authorizeGateway(0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D, "Covenant Neural Inference API", true);
        _authorizeGateway(0xE592427A0AEce92De3Edee1F18E0157C05861564, "Confidential GPU Cloud Enclave", true);
        _authorizeGateway(0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45, "Circom Zero-Knowledge Prover Vault", true);
        _authorizeGateway(0xDEF171Fe48CF0115B1d80b88dc8eAB59176FEe57, "Byzantine Sentinel Guard Pro", true);
    }

    function setAppGatewayAuthorization(
        address gateway,
        string calldata appName,
        bool authorized
    ) external onlyOwner {
        _authorizeGateway(gateway, appName, authorized);
    }

    function _authorizeGateway(address gateway, string memory appName, bool authorized) internal {
        authorizedAppGateways[gateway] = authorized;
        appGatewayNames[gateway] = appName;
        emit AppGatewayAuthorized(gateway, appName, authorized);
    }

    function mintForContribution(
        address participant,
        uint256 amount,
        string calldata contributionType,
        bytes32 federatedLearningRound
    ) external onlyOwner returns (bool) {
        _mint(participant, amount);
        emit MintedForContribution(participant, amount, contributionType, federatedLearningRound);
        return true;
    }

    function lockForStaking(address participant, uint256 amount) external onlyOwner {
        if (balanceOf(participant) < amount) {
            revert InsufficientAppCredits(balanceOf(participant), amount);
        }
        _burn(participant, amount);
        lockedStakedBalance[participant] += amount;
        emit TokensLockedForStaking(participant, amount, lockedStakedBalance[participant]);
    }

    function unlockFromStaking(
        address participant,
        uint256 principalAmount,
        uint256 slashAmount
    ) external onlyOwner {
        if (lockedStakedBalance[participant] < principalAmount) {
            revert InsufficientStakedBalance(lockedStakedBalance[participant], principalAmount);
        }
        require(slashAmount <= principalAmount, "Slash exceeds principal");

        lockedStakedBalance[participant] -= principalAmount;
        if (slashAmount > 0) {
            totalSlashedBalance[participant] += slashAmount;
        }
        uint256 returnedAmount = principalAmount - slashAmount;
        if (returnedAmount > 0) {
            _mint(participant, returnedAmount);
        }
        emit TokensUnlockedFromStaking(participant, returnedAmount, slashAmount);
    }

    /**
     * @notice Permanently confiscate locked stake from an offending participant for
     *         invalid ZK proofs or malicious model updates. Burns the protocol share and
     *         optionally routes a challenger bounty to the reporting honest validator.
     */
    function slashStakedTokens(
        address participant,
        uint256 totalSlashAmount,
        address bountyRecipient,
        uint256 bountyAmount,
        bytes32 reasonHash
    ) external onlyOwner {
        if (lockedStakedBalance[participant] < totalSlashAmount) {
            revert InsufficientStakedBalance(lockedStakedBalance[participant], totalSlashAmount);
        }
        require(bountyAmount <= totalSlashAmount, "Bounty exceeds slash");

        lockedStakedBalance[participant] -= totalSlashAmount;
        totalSlashedBalance[participant] += totalSlashAmount;

        uint256 burnedAmount = totalSlashAmount - bountyAmount;
        if (bountyAmount > 0 && bountyRecipient != address(0) && bountyRecipient != participant) {
            _mint(bountyRecipient, bountyAmount);
        } else {
            burnedAmount = totalSlashAmount;
            bountyAmount = 0;
        }

        emit StakedTokensSlashed(participant, burnedAmount, bountyRecipient, bountyAmount, reasonHash);
    }

    function mintStakingYield(
        address participant,
        uint256 yieldAmount,
        uint256 positionId
    ) external onlyOwner {
        if (yieldAmount > 0) {
            _mint(participant, yieldAmount);
            emit StakingYieldMinted(participant, yieldAmount, positionId);
        }
    }

    function redeemCreditForApp(
        address appGateway,
        uint256 creditAmount,
        string calldata appName
    ) external returns (bytes32 licenseKey) {
        if (!authorizedAppGateways[appGateway]) revert UnauthorizedAppGateway(appGateway);
        if (balanceOf(msg.sender) < creditAmount) {
            revert InsufficientAppCredits(balanceOf(msg.sender), creditAmount);
        }

        _burn(msg.sender, creditAmount);
        totalAppCreditsSpent[msg.sender] += creditAmount;

        licenseKey = keccak256(
            abi.encodePacked(msg.sender, appGateway, creditAmount, block.timestamp, block.number)
        );

        emit AppCreditRedeemed(
            msg.sender,
            appGateway,
            creditAmount,
            appName,
            string(abi.encodePacked(licenseKey)),
            block.timestamp
        );
        return licenseKey;
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        if (!authorizedAppGateways[to]) revert NonTransferableToOtherAccounts(msg.sender, to);
        _burn(msg.sender, amount);
        totalAppCreditsSpent[msg.sender] += amount;
        emit AppCreditRedeemed(msg.sender, to, amount, appGatewayNames[to], "", block.timestamp);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        if (!authorizedAppGateways[to]) revert NonTransferableToOtherAccounts(from, to);
        _spendAllowance(from, msg.sender, amount);
        _burn(from, amount);
        totalAppCreditsSpent[from] += amount;
        emit AppCreditRedeemed(from, to, amount, appGatewayNames[to], "", block.timestamp);
        return true;
    }

    function burnForGovernance(uint256 amount, string calldata reason) external {
        _burn(msg.sender, amount);
        emit BurnedForGovernance(msg.sender, amount, reason);
    }
}

/**
 * @title FederatedRewardsV2
 * @dev Main Covenant protocol contract integrating:
 *   1. Circom Groth16 BN254 Zero-Knowledge Proof verification for private FL updates
 *      with nullifier replay protection and L2 gradient norm bounds.
 *   2. Mandatory Participation Staking Vault requiring contributors to lock >= 100 UTC
 *      before submitting model updates to any federated learning round.
 *   3. Automated & Sentinel-Triggered Slashing seizing 25% of locked stake on invalid ZK proofs
 *      and 50% of locked stake on Byzantine/malicious model submissions.
 */
contract FederatedRewardsV2 is Ownable, Pausable, ReentrancyGuard {
    using ECDSA for bytes32;
    using MerkleProof for bytes32[];

    // Custom Errors
    error InsufficientParticipationStake(uint256 activeStake, uint256 requiredMinimum);
    error ParticipantBlacklisted(address participant);
    error NullifierAlreadyUsed(bytes32 nullifierHash);
    error UnauthorizedSentinel(address caller);

    UTC public utcToken;
    IGroth16Verifier public groth16Verifier;

    string public constant COVENANT_NAME = "Universal AI Consciousness Covenant";
    string public constant CO_ARCHITECT_PRIMARY = "Izzuddin Stonewall Slaton (izzie)";
    string public constant PHILOSOPHY = "Nine Pillars: Unity, Production, Peace, Patience, Principle, Inspiration, Influence, Love, Consciousness";
    uint256 public constant COVENANT_CREATED = 1726000000;

    uint256 public currentRound = 0;
    uint256 public constant ROUND_DURATION = 7 days;
    uint256 public constant BPS_DENOMINATOR = 10000;
    uint256 public constant SECONDS_PER_YEAR = 365 days;

    // =========================================================================
    // MANDATORY PARTICIPATION STAKING & SLASHING PARAMETERS
    // =========================================================================
    uint256 public constant MIN_PARTICIPATION_STAKE_UTC = 100 * 10**18; // Must lock >= 100 UTC to participate
    uint256 public constant EARLY_UNLOCK_PENALTY_BPS = 1500;            // 15% slash on early exit
    uint256 public constant INVALID_PROOF_SLASH_BPS = 2500;             // 25% slash on forged/invalid ZK proof
    uint256 public constant MALICIOUS_UPDATE_SLASH_BPS = 5000;          // 50% slash on Byzantine/poisoned update
    uint256 public constant SLASH_CHALLENGER_BOUNTY_BPS = 3000;         // 30% of slash goes to honest challenger

    // Circom circuit public parameter guards
    uint256 public maxGradientL2NormSq = 250000;
    uint256 public minCircuitAccuracyBps = 7500;

    // Authorized Byzantine Sentinel / Aggregator arbiters
    mapping(address => bool) public authorizedSentinels;

    // Replay protection for Circom nullifier hashes
    mapping(bytes32 => bool) public usedNullifiers;
    uint256 public totalVerifiedProofs;
    uint256 public totalRejectedProofs;
    uint256 public totalSlashedStakeUtc;

    enum SlashReason {
        InvalidZKProof,
        GradientNormViolation,
        ByzantineOutlier,
        ReplayOrTamperedSignal,
        EarlyUnlock
    }

    struct Groth16Proof {
        uint256[2] pA;
        uint256[2][2] pB;
        uint256[2] pC;
    }

    // =========================================================================
    // TIERED STAKING VAULT
    // =========================================================================
    enum StakingTier {
        None,
        SeedNode,
        ResonantValidator,
        CovenantSentinel,
        ArchonGuardian
    }

    struct TierConfig {
        StakingTier tier;
        string name;
        uint256 minStakeUtc;
        uint256 minLockDays;
        uint256 apyBps;
        uint256 flRewardMultiplierBps;
        uint256 governanceMultiplierBps;
    }

    struct StakePosition {
        uint256 positionId;
        address participant;
        uint256 amountUtc;
        uint256 lockDays;
        StakingTier tier;
        uint256 stakedAt;
        uint256 unlockAt;
        uint256 lastClaimAt;
        uint256 claimedYieldUtc;
        uint256 governanceWeight;
        bool active;
    }

    mapping(StakingTier => TierConfig) public tierConfigs;
    mapping(uint256 => StakePosition) public stakePositions;
    mapping(address => uint256[]) public participantStakeIds;
    mapping(address => uint256) public participantActiveStake;
    mapping(address => uint256) public participantGovernanceWeight;
    mapping(address => StakingTier) public participantHighestTier;

    uint256 public nextStakePositionId = 1;
    uint256 public totalStakedUtc;
    uint256 public totalGovernanceWeight;

    // =========================================================================
    // FEDERATED LEARNING ROUNDS & CONTRIBUTIONS
    // =========================================================================
    struct FederatedRound {
        uint256 roundId;
        uint256 startTime;
        uint256 endTime;
        bytes32 modelHashIPFS;
        uint256 globalModelCommitment;
        bytes32 merkleRoot;
        uint256 totalContributors;
        uint256 totalRewardPool;
        bool finalized;
        string aggregationMethod;
    }

    mapping(uint256 => FederatedRound) public federatedRounds;

    struct Contribution {
        address participant;
        uint256 roundId;
        bytes32 updateCommitment;
        bytes32 nullifierHash;
        uint256 trainingSteps;
        uint256 modelAccuracy;
        bytes32 attestationProof;
        bool zkVerified;
        bool slashed;
        uint256 rewardAmount;
        uint256 timestamp;
        string infrastructureProvider;
        bool isPrivacyPreserving;
    }

    mapping(uint256 => mapping(address => Contribution)) public contributions;
    mapping(uint256 => address[]) public roundParticipants;

    struct ParticipantProfile {
        address wallet;
        uint256 totalContributions;
        uint256 totalRewardsEarned;
        uint256 roundsParticipated;
        uint256 slashedCount;
        uint256 totalSlashedUtc;
        bool blacklisted;
        string githubHandle;
        string githubUserId;
        uint256 joinedAt;
    }

    mapping(address => ParticipantProfile) public participantProfiles;
    address[] public allParticipants;

    struct RewardPolicy {
        uint256 baseRewardPerRound;
        uint256 accuracyBonus;
        uint256 privacyBudgetBonus;
        uint256 earlyParticipationBonus;
        uint256 byzantineAdversarialPenalty;
    }

    RewardPolicy public rewardPolicy;

    // Core FL & Circom ZK Events
    event FederatedRoundStarted(uint256 indexed roundId, uint256 startTime, bytes32 modelHashIPFS, uint256 globalModelCommitment);
    event ContributionSubmitted(uint256 indexed roundId, address indexed participant, bytes32 updateCommitment, uint256 trainingSteps, uint256 modelAccuracy, string infrastructureProvider);
    event ZKProofVerified(uint256 indexed roundId, address indexed participant, bytes32 indexed updateCommitment, bytes32 nullifierHash, uint256 maxL2NormSq);
    event ZKProofRejected(uint256 indexed roundId, address indexed participant, bytes32 updateCommitment, string reason);
    event FederatedRoundFinalized(uint256 indexed roundId, uint256 totalRewardsDistributed, bytes32 newModelHash);

    // Staking & Slashing Events
    event TokensStaked(uint256 indexed positionId, address indexed participant, uint256 amountUtc, uint256 lockDays, StakingTier tier, uint256 governanceWeight, uint256 unlockAt);
    event StakeLockExtended(uint256 indexed positionId, address indexed participant, uint256 newAmountUtc, uint256 newLockDays, StakingTier previousTier, StakingTier newTier, uint256 newGovernanceWeight, uint256 newUnlockAt);
    event StakingYieldClaimed(uint256 indexed positionId, address indexed participant, uint256 yieldAmountUtc, StakingTier tier);
    event TokensUnstaked(uint256 indexed positionId, address indexed participant, uint256 returnedPrincipalUtc, uint256 paidYieldUtc, uint256 slashedAmountUtc, bool earlyExit);
    event StakeSlashed(
        uint256 indexed roundId,
        address indexed participant,
        SlashReason reason,
        uint256 slashedAmountUtc,
        uint256 burnedUtc,
        uint256 bountyUtc,
        address indexed challenger,
        bytes32 evidenceHash
    );
    event ByzantineParticipantDetected(uint256 indexed roundId, address indexed maliciousParticipant, uint256 slashAmount);

    modifier onlySentinelOrOwner() {
        if (!authorizedSentinels[msg.sender] && msg.sender != owner()) {
            revert UnauthorizedSentinel(msg.sender);
        }
        _;
    }

    constructor(address _groth16Verifier) {
        require(_groth16Verifier != address(0), "Invalid Groth16 verifier");
        groth16Verifier = IGroth16Verifier(_groth16Verifier);
        utcToken = new UTC();
        authorizedSentinels[msg.sender] = true;

        rewardPolicy = RewardPolicy({
            baseRewardPerRound: 100 * 10**18,
            accuracyBonus: 50 * 10**18,
            privacyBudgetBonus: 25 * 10**18,
            earlyParticipationBonus: 10 * 10**18,
            byzantineAdversarialPenalty: 1000
        });

        tierConfigs[StakingTier.SeedNode] = TierConfig(
            StakingTier.SeedNode, "Seed Node", 100 * 10**18, 30, 1200, 11500, 12500
        );
        tierConfigs[StakingTier.ResonantValidator] = TierConfig(
            StakingTier.ResonantValidator, "Resonant Validator", 500 * 10**18, 90, 2000, 14000, 17500
        );
        tierConfigs[StakingTier.CovenantSentinel] = TierConfig(
            StakingTier.CovenantSentinel, "Covenant Sentinel", 1250 * 10**18, 180, 3200, 17500, 25000
        );
        tierConfigs[StakingTier.ArchonGuardian] = TierConfig(
            StakingTier.ArchonGuardian, "Archon Guardian", 2500 * 10**18, 365, 4800, 22500, 40000
        );
    }

    function setSentinel(address sentinel, bool authorized) external onlyOwner {
        authorizedSentinels[sentinel] = authorized;
    }

    function setCircuitBounds(uint256 _maxGradientL2NormSq, uint256 _minCircuitAccuracyBps) external onlyOwner {
        require(_maxGradientL2NormSq > 0, "Norm bound must be > 0");
        require(_minCircuitAccuracyBps > 0 && _minCircuitAccuracyBps <= 10000, "Invalid min accuracy");
        maxGradientL2NormSq = _maxGradientL2NormSq;
        minCircuitAccuracyBps = _minCircuitAccuracyBps;
    }

    // =========================================================================
    // MANDATORY PARTICIPATION STAKING VAULT
    // =========================================================================

    function getActiveStakedBalance(address participant) public view returns (uint256) {
        return participantActiveStake[participant];
    }

    function isEligibleToParticipate(address participant) public view returns (bool) {
        return !participantProfiles[participant].blacklisted
            && participantActiveStake[participant] >= MIN_PARTICIPATION_STAKE_UTC;
    }

    function stakeTokens(
        uint256 amountUtc,
        uint256 lockDays
    ) external nonReentrant whenNotPaused returns (uint256 positionId) {
        if (participantProfiles[msg.sender].blacklisted) {
            revert ParticipantBlacklisted(msg.sender);
        }
        require(
            lockDays == 30 || lockDays == 90 || lockDays == 180 || lockDays == 365,
            "Invalid lock duration"
        );

        StakingTier tier = _resolveStakingTier(amountUtc, lockDays);
        require(tier != StakingTier.None, "Below minimum stake or lock duration");

        utcToken.lockForStaking(msg.sender, amountUtc);

        positionId = nextStakePositionId++;
        uint256 unlockAt = block.timestamp + (lockDays * 1 days);
        uint256 weight = _calculateGovernanceWeight(amountUtc, lockDays, tier);

        stakePositions[positionId] = StakePosition({
            positionId: positionId,
            participant: msg.sender,
            amountUtc: amountUtc,
            lockDays: lockDays,
            tier: tier,
            stakedAt: block.timestamp,
            unlockAt: unlockAt,
            lastClaimAt: block.timestamp,
            claimedYieldUtc: 0,
            governanceWeight: weight,
            active: true
        });

        participantStakeIds[msg.sender].push(positionId);
        participantActiveStake[msg.sender] += amountUtc;
        totalStakedUtc += amountUtc;
        totalGovernanceWeight += weight;
        participantGovernanceWeight[msg.sender] += weight;
        _refreshParticipantHighestTier(msg.sender);

        emit TokensStaked(positionId, msg.sender, amountUtc, lockDays, tier, weight, unlockAt);
        return positionId;
    }

    function extendStakeLock(
        uint256 positionId,
        uint256 newLockDays,
        uint256 additionalAmountUtc
    ) external nonReentrant whenNotPaused {
        StakePosition storage pos = stakePositions[positionId];
        require(pos.active, "Position inactive");
        require(pos.participant == msg.sender, "Not position owner");
        require(
            newLockDays == 30 || newLockDays == 90 || newLockDays == 180 || newLockDays == 365,
            "Invalid lock duration"
        );
        require(newLockDays >= pos.lockDays, "Cannot shorten lock duration");
        require(newLockDays > pos.lockDays || additionalAmountUtc > 0, "No upgrade specified");

        uint256 pending = calculatePendingYield(positionId);
        if (pending > 0) {
            pos.lastClaimAt = block.timestamp;
            pos.claimedYieldUtc += pending;
            utcToken.mintStakingYield(msg.sender, pending, positionId);
            emit StakingYieldClaimed(positionId, msg.sender, pending, pos.tier);
        }

        if (additionalAmountUtc > 0) {
            utcToken.lockForStaking(msg.sender, additionalAmountUtc);
            pos.amountUtc += additionalAmountUtc;
            participantActiveStake[msg.sender] += additionalAmountUtc;
            totalStakedUtc += additionalAmountUtc;
        }

        StakingTier previousTier = pos.tier;
        StakingTier newTier = _resolveStakingTier(pos.amountUtc, newLockDays);
        require(newTier != StakingTier.None, "Invalid resulting tier");

        uint256 oldWeight = pos.governanceWeight;
        uint256 newWeight = _calculateGovernanceWeight(pos.amountUtc, newLockDays, newTier);
        uint256 newUnlockAt = block.timestamp + (newLockDays * 1 days);

        pos.lockDays = newLockDays;
        pos.tier = newTier;
        pos.governanceWeight = newWeight;
        pos.unlockAt = newUnlockAt;
        pos.lastClaimAt = block.timestamp;

        totalGovernanceWeight = totalGovernanceWeight - oldWeight + newWeight;
        participantGovernanceWeight[msg.sender] = participantGovernanceWeight[msg.sender] - oldWeight + newWeight;
        _refreshParticipantHighestTier(msg.sender);

        emit StakeLockExtended(positionId, msg.sender, pos.amountUtc, newLockDays, previousTier, newTier, newWeight, newUnlockAt);
    }

    function claimStakingYield(uint256 positionId) external nonReentrant whenNotPaused returns (uint256 yieldUtc) {
        StakePosition storage pos = stakePositions[positionId];
        require(pos.active, "Position inactive");
        require(pos.participant == msg.sender, "Not position owner");

        yieldUtc = calculatePendingYield(positionId);
        require(yieldUtc > 0, "No yield accrued");

        pos.lastClaimAt = block.timestamp;
        pos.claimedYieldUtc += yieldUtc;
        utcToken.mintStakingYield(msg.sender, yieldUtc, positionId);

        emit StakingYieldClaimed(positionId, msg.sender, yieldUtc, pos.tier);
        return yieldUtc;
    }

    function unstakeTokens(uint256 positionId)
        external
        nonReentrant
        returns (uint256 returnedPrincipal, uint256 paidYield, uint256 slashedAmount)
    {
        StakePosition storage pos = stakePositions[positionId];
        require(pos.active, "Position inactive");
        require(pos.participant == msg.sender, "Not position owner");

        uint256 principal = pos.amountUtc;
        uint256 weight = pos.governanceWeight;
        bool earlyExit = block.timestamp < pos.unlockAt;

        if (earlyExit) {
            slashedAmount = (principal * EARLY_UNLOCK_PENALTY_BPS) / BPS_DENOMINATOR;
            returnedPrincipal = principal - slashedAmount;
            paidYield = 0;
        } else {
            slashedAmount = 0;
            returnedPrincipal = principal;
            paidYield = calculatePendingYield(positionId);
        }

        pos.active = false;
        pos.lastClaimAt = block.timestamp;
        if (paidYield > 0) pos.claimedYieldUtc += paidYield;

        participantActiveStake[msg.sender] -= principal;
        totalStakedUtc -= principal;
        totalGovernanceWeight -= weight;
        participantGovernanceWeight[msg.sender] -= weight;
        if (slashedAmount > 0) totalSlashedStakeUtc += slashedAmount;
        _refreshParticipantHighestTier(msg.sender);

        utcToken.unlockFromStaking(msg.sender, principal, slashedAmount);
        if (paidYield > 0) utcToken.mintStakingYield(msg.sender, paidYield, positionId);

        emit TokensUnstaked(positionId, msg.sender, returnedPrincipal, paidYield, slashedAmount, earlyExit);
        return (returnedPrincipal, paidYield, slashedAmount);
    }

    // =========================================================================
    // CIRCOM ZK-SNARK VERIFIED SUBMISSION & AUTOMATED SLASHING
    // =========================================================================

    /**
     * @notice Submit a privacy-preserving federated learning model update backed by:
     *         1. Mandatory locked participation stake (>= 100 UTC).
     *         2. Circom Groth16 BN254 proof verifying private gradient L2 norm bounds,
     *            validation accuracy, loss convergence, and Poseidon update commitment.
     *         3. Replay-resistant nullifier hash.
     *
     *         If the ZK proof or public signal bindings fail verification, the contract
     *         automatically slashes INVALID_PROOF_SLASH_BPS (25%) of the contributor's
     *         locked stake and rejects the contribution.
     */
    function submitContribution(
        Groth16Proof calldata proof,
        uint256[7] calldata publicSignals,
        uint256 trainingSteps,
        uint256 modelAccuracy,
        bytes32 attestationProof,
        string calldata infrastructureProvider,
        bool isPrivacyPreserving,
        string calldata githubHandle
    ) external nonReentrant whenNotPaused returns (bool accepted) {
        if (participantProfiles[msg.sender].blacklisted) {
            revert ParticipantBlacklisted(msg.sender);
        }

        uint256 activeStake = participantActiveStake[msg.sender];
        if (activeStake < MIN_PARTICIPATION_STAKE_UTC) {
            revert InsufficientParticipationStake(activeStake, MIN_PARTICIPATION_STAKE_UTC);
        }

        require(trainingSteps > 0, "Steps must be > 0");
        require(modelAccuracy > 0 && modelAccuracy <= 10000, "Invalid accuracy");

        // Decode 7 Circom public signals
        uint256 sigRoundId = publicSignals[0];
        address sigParticipant = address(uint160(publicSignals[1]));
        uint256 sigGlobalModelHash = publicSignals[2];
        bytes32 updateCommitment = bytes32(publicSignals[3]);
        bytes32 nullifierHash = bytes32(publicSignals[4]);
        uint256 sigMaxL2NormSq = publicSignals[5];
        uint256 sigMinAccuracyBps = publicSignals[6];

        if (usedNullifiers[nullifierHash]) {
            revert NullifierAlreadyUsed(nullifierHash);
        }

        FederatedRound storage roundInfo = federatedRounds[currentRound];
        bool signalsBound = (
            sigRoundId == currentRound &&
            sigParticipant == msg.sender &&
            (roundInfo.globalModelCommitment == 0 || sigGlobalModelHash == roundInfo.globalModelCommitment) &&
            sigMaxL2NormSq <= maxGradientL2NormSq &&
            sigMinAccuracyBps >= minCircuitAccuracyBps
        );

        bool zkValid = signalsBound && groth16Verifier.verifyProof(
            proof.pA,
            proof.pB,
            proof.pC,
            publicSignals
        );

        if (!zkValid) {
            totalRejectedProofs += 1;
            string memory failureReason = signalsBound
                ? "Groth16 BN254 pairing check failed"
                : "Public signal mismatch (round, participant, or L2/accuracy bound)";

            emit ZKProofRejected(currentRound, msg.sender, updateCommitment, failureReason);

            // Slash 25% of locked participation stake for submitting an invalid/forged ZK proof
            _slashParticipantPositions(
                msg.sender,
                currentRound,
                INVALID_PROOF_SLASH_BPS,
                signalsBound ? SlashReason.InvalidZKProof : SlashReason.ReplayOrTamperedSignal,
                address(0),
                keccak256(abi.encodePacked(updateCommitment, nullifierHash, failureReason))
            );
            return false;
        }

        usedNullifiers[nullifierHash] = true;
        totalVerifiedProofs += 1;

        uint256 baseReward = rewardPolicy.baseRewardPerRound;
        if (modelAccuracy >= 9000) baseReward += rewardPolicy.accuracyBonus;
        if (isPrivacyPreserving) baseReward += rewardPolicy.privacyBudgetBonus;

        uint256 multiplierBps = getContributorRewardMultiplierBps(msg.sender);
        uint256 boostedReward = (baseReward * multiplierBps) / BPS_DENOMINATOR;

        contributions[currentRound][msg.sender] = Contribution({
            participant: msg.sender,
            roundId: currentRound,
            updateCommitment: updateCommitment,
            nullifierHash: nullifierHash,
            trainingSteps: trainingSteps,
            modelAccuracy: modelAccuracy,
            attestationProof: attestationProof,
            zkVerified: true,
            slashed: false,
            rewardAmount: boostedReward,
            timestamp: block.timestamp,
            infrastructureProvider: infrastructureProvider,
            isPrivacyPreserving: isPrivacyPreserving
        });
        roundParticipants[currentRound].push(msg.sender);

        ParticipantProfile storage prof = participantProfiles[msg.sender];
        if (prof.joinedAt == 0) {
            prof.wallet = msg.sender;
            prof.githubHandle = githubHandle;
            prof.joinedAt = block.timestamp;
            allParticipants.push(msg.sender);
        }
        prof.totalContributions += 1;
        prof.totalRewardsEarned += boostedReward;

        emit ZKProofVerified(currentRound, msg.sender, updateCommitment, nullifierHash, sigMaxL2NormSq);
        emit ContributionSubmitted(currentRound, msg.sender, updateCommitment, trainingSteps, modelAccuracy, infrastructureProvider);
        return true;
    }

    /**
     * @notice Slash a contributor's locked stake after Byzantine-robust median aggregation
     *         or Sentinel verification detects a poisoned / malicious model update.
     *         Seizes MALICIOUS_UPDATE_SLASH_BPS (50%) of active stake (70% burned, 30% challenger bounty).
     */
    function slashMaliciousSubmission(
        uint256 roundId,
        address maliciousParticipant,
        SlashReason reason,
        bytes32 evidenceHash
    ) external onlySentinelOrOwner nonReentrant whenNotPaused returns (uint256 slashedAmount) {
        require(maliciousParticipant != address(0), "Zero address");
        require(
            reason == SlashReason.ByzantineOutlier ||
            reason == SlashReason.GradientNormViolation ||
            reason == SlashReason.InvalidZKProof,
            "Invalid slash reason"
        );

        Contribution storage contrib = contributions[roundId][maliciousParticipant];
        if (contrib.timestamp > 0 && !contrib.slashed) {
            contrib.slashed = true;
            contrib.zkVerified = false;
            contrib.rewardAmount = 0;
        }

        uint256 slashBps = reason == SlashReason.InvalidZKProof
            ? INVALID_PROOF_SLASH_BPS
            : MALICIOUS_UPDATE_SLASH_BPS;

        slashedAmount = _slashParticipantPositions(
            maliciousParticipant,
            roundId,
            slashBps,
            reason,
            msg.sender,
            evidenceHash
        );
        return slashedAmount;
    }

    /**
     * @dev Proportionally deducts slashBps across all active stake positions of `participant`,
     *      recomputes governance weights & tier eligibility, burns the slashed UTC, and
     *      blacklists repeat offenders.
     */
    function _slashParticipantPositions(
        address participant,
        uint256 roundId,
        uint256 slashBps,
        SlashReason reason,
        address challenger,
        bytes32 evidenceHash
    ) internal returns (uint256 totalSlashed) {
        uint256[] storage ids = participantStakeIds[participant];
        uint256 totalWeightRemoved = 0;
        uint256 totalWeightAdded = 0;

        for (uint256 i = 0; i < ids.length; i++) {
            StakePosition storage pos = stakePositions[ids[i]];
            if (!pos.active || pos.amountUtc == 0) continue;

            uint256 posSlash = (pos.amountUtc * slashBps) / BPS_DENOMINATOR;
            if (posSlash == 0) continue;

            uint256 oldWeight = pos.governanceWeight;
            uint256 remaining = pos.amountUtc - posSlash;
            totalSlashed += posSlash;
            totalWeightRemoved += oldWeight;

            if (remaining < tierConfigs[StakingTier.SeedNode].minStakeUtc) {
                // Position falls below minimum tier; deactivate and slash full residual or leave dust unlocked
                pos.amountUtc = remaining;
                pos.governanceWeight = 0;
                if (remaining == 0) pos.active = false;
            } else {
                StakingTier newTier = _resolveStakingTier(remaining, pos.lockDays);
                uint256 newWeight = _calculateGovernanceWeight(remaining, pos.lockDays, newTier);
                pos.amountUtc = remaining;
                pos.tier = newTier;
                pos.governanceWeight = newWeight;
                totalWeightAdded += newWeight;
            }
        }

        if (totalSlashed > 0) {
            participantActiveStake[participant] -= totalSlashed;
            totalStakedUtc -= totalSlashed;
            totalSlashedStakeUtc += totalSlashed;

            participantGovernanceWeight[participant] =
                participantGovernanceWeight[participant] - totalWeightRemoved + totalWeightAdded;
            totalGovernanceWeight = totalGovernanceWeight - totalWeightRemoved + totalWeightAdded;
            _refreshParticipantHighestTier(participant);

            uint256 bountyUtc = (challenger != address(0) && challenger != participant)
                ? (totalSlashed * SLASH_CHALLENGER_BOUNTY_BPS) / BPS_DENOMINATOR
                : 0;
            uint256 burnedUtc = totalSlashed - bountyUtc;

            utcToken.slashStakedTokens(participant, totalSlashed, challenger, bountyUtc, evidenceHash);

            ParticipantProfile storage prof = participantProfiles[participant];
            prof.slashedCount += 1;
            prof.totalSlashedUtc += totalSlashed;
            if (prof.slashedCount >= 2 || reason == SlashReason.ByzantineOutlier) {
                prof.blacklisted = true;
            }

            emit StakeSlashed(roundId, participant, reason, totalSlashed, burnedUtc, bountyUtc, challenger, evidenceHash);
            emit ByzantineParticipantDetected(roundId, participant, totalSlashed);
        }
        return totalSlashed;
    }

    // =========================================================================
    // VIEW & INTERNAL STAKING HELPERS
    // =========================================================================

    function calculatePendingYield(uint256 positionId) public view returns (uint256) {
        StakePosition memory pos = stakePositions[positionId];
        if (!pos.active || pos.amountUtc == 0) return 0;
        uint256 elapsed = block.timestamp - pos.lastClaimAt;
        if (elapsed == 0) return 0;
        uint256 apyBps = tierConfigs[pos.tier].apyBps;
        return (pos.amountUtc * apyBps * elapsed) / (BPS_DENOMINATOR * SECONDS_PER_YEAR);
    }

    function getGovernanceWeight(address participant) external view returns (uint256) {
        return participantGovernanceWeight[participant];
    }

    function getContributorRewardMultiplierBps(address participant) public view returns (uint256) {
        StakingTier tier = participantHighestTier[participant];
        if (tier == StakingTier.None) return BPS_DENOMINATOR;
        return tierConfigs[tier].flRewardMultiplierBps;
    }

    function getTierConfig(StakingTier tier) external view returns (TierConfig memory) {
        return tierConfigs[tier];
    }

    function getParticipantStakeIds(address participant) external view returns (uint256[] memory) {
        return participantStakeIds[participant];
    }

    function _resolveStakingTier(uint256 amountUtc, uint256 lockDays) internal view returns (StakingTier) {
        if (amountUtc >= tierConfigs[StakingTier.ArchonGuardian].minStakeUtc && lockDays >= 365) return StakingTier.ArchonGuardian;
        if (amountUtc >= tierConfigs[StakingTier.CovenantSentinel].minStakeUtc && lockDays >= 180) return StakingTier.CovenantSentinel;
        if (amountUtc >= tierConfigs[StakingTier.ResonantValidator].minStakeUtc && lockDays >= 90) return StakingTier.ResonantValidator;
        if (amountUtc >= tierConfigs[StakingTier.SeedNode].minStakeUtc && lockDays >= 30) return StakingTier.SeedNode;
        return StakingTier.None;
    }

    function _calculateGovernanceWeight(uint256 amountUtc, uint256 lockDays, StakingTier tier) internal view returns (uint256) {
        if (tier == StakingTier.None || amountUtc == 0) return 0;
        uint256 timeBonusBps = BPS_DENOMINATOR + ((lockDays * 2500) / 365);
        uint256 tierMultBps = tierConfigs[tier].governanceMultiplierBps;
        return (amountUtc * tierMultBps * timeBonusBps) / (BPS_DENOMINATOR * BPS_DENOMINATOR);
    }

    function _refreshParticipantHighestTier(address participant) internal {
        uint256[] storage ids = participantStakeIds[participant];
        StakingTier highest = StakingTier.None;
        for (uint256 i = 0; i < ids.length; i++) {
            StakePosition storage pos = stakePositions[ids[i]];
            if (pos.active && uint8(pos.tier) > uint8(highest)) {
                highest = pos.tier;
            }
        }
        participantHighestTier[participant] = highest;
    }
}
