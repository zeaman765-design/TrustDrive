// SPDX-License-Identifier: MIT
pragma solidity ^0.8.39;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title TrustDriveLicensing
 * @notice Prototype smart contract modeling Ethiopian driver licensing accountability
 *         and verification (training, examination, issuance, renewal, reapplication,
 *         cycle cancellation, status lifecycle, full historical lineage, and read-only
 *         public verification).
 * @dev Designed as a university prototype using simulated data.
 *      PRIVACY & PSEUDONYMITY DESIGN:
 *      - No direct personal information (names, national IDs, phone numbers, or physical
 *        addresses) is stored on-chain.
 *      - `applicantId` and `licenseId` MUST be generated off-chain as cryptographically
 *        random, high-entropy 256-bit pseudonymous identifiers using a cryptographically
 *        secure generator (e.g. Node.js `crypto.randomBytes(32)`, never `Math.random()`).
 *        They must NEVER be deterministic hashes of national IDs or other PII (e.g., avoid
 *        `keccak256(nationalId)`), which are vulnerable to preimage/dictionary correlation.
 *      - Real-world identity mappings are stored strictly off-chain in the backend database.
 *      - The free-text cancellation `reason` is publicly visible on-chain and MUST NOT
 *        contain personal information.
 *      - Solidity `private` visibility restricts contract-level inheritance/calls only; all
 *        blockchain storage slots and emitted events are publicly inspectable on-chain.
 */
contract TrustDriveLicensing is AccessControl {
    // -------------------------------------------------------------------------
    // Roles
    // -------------------------------------------------------------------------

    /// @notice Role for authorized driving schools that record training completion.
    bytes32 public constant DRIVING_SCHOOL_ROLE = keccak256("DRIVING_SCHOOL_ROLE");

    /// @notice Role for authorized examiners who record PASS/FAIL examination results.
    bytes32 public constant EXAMINER_ROLE = keccak256("EXAMINER_ROLE");

    /// @notice Role for the licensing authority that manages cycles, issuance, and license status.
    bytes32 public constant LICENSING_AUTHORITY_ROLE = keccak256("LICENSING_AUTHORITY_ROLE");

    /// @notice Role for authorized checkpoint verifiers who may optionally log verification checks.
    bytes32 public constant VERIFIER_ROLE = keccak256("VERIFIER_ROLE");

    // -------------------------------------------------------------------------
    // Constants
    // -------------------------------------------------------------------------

    /// @notice Minimum valid license category code (1 = Motorcycle, 2 = Auto/Taxi, etc.).
    uint8 public constant MIN_CATEGORY = 1;

    /// @notice Maximum valid license category code (6 = Special Machinery).
    uint8 public constant MAX_CATEGORY = 6;

    /// @notice Maximum cancellation reason length in bytes (not characters; non-Latin text uses several bytes each).
    uint256 public constant MAX_CANCELLATION_REASON_LENGTH = 256;

    // -------------------------------------------------------------------------
    // Enums & Structs
    // -------------------------------------------------------------------------

    /// @notice Explicit examination status for an applicant and license category.
    enum ExamStatus {
        NOT_TAKEN,
        FAILED,
        PASSED
    }

    /// @notice Stored administrative status of an issued license.
    enum LicenseStatus {
        NONE,
        ACTIVE,
        SUSPENDED,
        REVOKED
    }

    /// @notice Computed verification status of a license, including timestamp-based expiration.
    enum EffectiveStatus {
        NONE,
        ACTIVE,
        EXPIRED,
        SUSPENDED,
        REVOKED
    }

    /// @notice Mutually exclusive purpose of a qualification cycle.
    enum CycleType {
        NONE,
        INITIAL,
        RENEWAL,
        REAPPLICATION
    }

    struct TrainingRecord {
        bool completed;
        address school;
        uint64 completedAt;
    }

    struct ExamRecord {
        ExamStatus status;
        address examiner;
        uint64 recordedAt;
    }

    struct LicenseRecord {
        bytes32 applicantId;
        bytes32 previousLicenseId;
        address issuer;
        uint64 issuedAt;
        uint64 expiresAt;
        uint8 category;
        LicenseStatus status;
    }

    // -------------------------------------------------------------------------
    // State Storage
    // -------------------------------------------------------------------------

    /// @dev Current qualification cycle number for (applicantId, category). 0 means no cycle has been authorized.
    mapping(bytes32 applicantId => mapping(uint8 category => uint256)) private _currentCycle;

    /// @dev Explicit purpose of each qualification cycle.
    mapping(bytes32 applicantId => mapping(uint8 category => mapping(uint256 cycle => CycleType))) private _cycleType;

    /// @dev Tracks whether a license has already been issued in a given cycle.
    mapping(bytes32 applicantId => mapping(uint8 category => mapping(uint256 cycle => bool))) private _cycleHasIssuedLicense;

    /// @dev Tracks whether an unissued qualification cycle was explicitly cancelled by the authority.
    mapping(bytes32 applicantId => mapping(uint8 category => mapping(uint256 cycle => bool))) private _cycleCancelled;

    /// @dev Training completion records keyed by (applicantId, category, cycle).
    mapping(bytes32 applicantId => mapping(uint8 category => mapping(uint256 cycle => TrainingRecord))) private _trainingRecords;

    /// @dev Examination records keyed by (applicantId, category, cycle).
    mapping(bytes32 applicantId => mapping(uint8 category => mapping(uint256 cycle => ExamRecord))) private _examRecords;

    /// @dev Issued license records keyed by unique licenseId (preserved historically).
    mapping(bytes32 licenseId => LicenseRecord) private _licenses;

    /// @dev Explicitly tracks the latest issued licenseId for (applicantId, category).
    mapping(bytes32 applicantId => mapping(uint8 category => bytes32)) private _latestLicenseId;

    /// @dev Ordered chronological list of all issued licenseIds for (applicantId, category).
    mapping(bytes32 applicantId => mapping(uint8 category => bytes32[])) private _licenseHistory;

    /// @dev Direct backward link from a newly issued licenseId to the prior licenseId it replaced.
    mapping(bytes32 licenseId => bytes32) private _previousLicenseId;

    // -------------------------------------------------------------------------
    // Custom Errors
    // -------------------------------------------------------------------------

    error InvalidApplicantId();
    error InvalidLicenseId();
    error InvalidCategory(uint8 category);
    error InvalidCycle(uint256 cycle);
    error InvalidExamResult(ExamStatus result);
    error EmptyCancellationReason();
    error CancellationReasonTooLong(uint256 length, uint256 maxLength);
    error CycleNotStarted(bytes32 applicantId, uint8 category);
    error TrainingAlreadyCompleted(bytes32 applicantId, uint8 category);
    error TrainingNotCompleted(bytes32 applicantId, uint8 category);
    error ExamAlreadyPassed(bytes32 applicantId, uint8 category);
    error ExamNotPassed(bytes32 applicantId, uint8 category);
    error ApplicantAlreadyLicensed(bytes32 applicantId, uint8 category);
    error LicenseAlreadyExists(bytes32 licenseId);
    error LicenseNotFound(bytes32 licenseId);
    error InvalidExpirationTimestamp(uint64 expiresAt, uint256 currentTimestamp);
    error LicenseAlreadyRevoked(bytes32 licenseId);
    error LicenseExpired(bytes32 licenseId, uint64 expiresAt);
    error LicenseNotExpired(bytes32 licenseId, uint64 expiresAt);
    error InvalidStatusTransition(bytes32 licenseId, LicenseStatus currentStatus, LicenseStatus targetStatus);

    // Multi-license, lineage & cycle errors
    error CycleAlreadyIssued(bytes32 applicantId, uint8 category, uint256 cycle);
    error CycleAlreadyCancelled(bytes32 applicantId, uint8 category, uint256 cycle);
    error NoActiveCycleToCancel(bytes32 applicantId, uint8 category);
    error InvalidCycleType(bytes32 applicantId, uint8 category, uint256 cycle, CycleType expected, CycleType actual);
    error ActiveCycleInProgress(bytes32 applicantId, uint8 category, uint256 cycle);
    error NoPriorLicense(bytes32 applicantId, uint8 category);
    error LicenseSuspendedCannotRenew(bytes32 licenseId);
    error LicenseRevokedMustReapply(bytes32 licenseId);
    error LicenseNotRevokedForReapplication(bytes32 licenseId, LicenseStatus currentStatus);

    // -------------------------------------------------------------------------
    // Events
    // -------------------------------------------------------------------------

    event TrainingCompleted(
        bytes32 indexed applicantId,
        uint8 indexed category,
        uint256 cycle,
        address indexed school,
        uint64 completedAt
    );

    event ExamResultRecorded(
        bytes32 indexed applicantId,
        uint8 indexed category,
        uint256 cycle,
        ExamStatus result,
        address indexed examiner,
        uint64 recordedAt
    );

    event LicenseIssued(
        bytes32 indexed licenseId,
        bytes32 indexed applicantId,
        uint8 indexed category,
        uint256 cycle,
        bytes32 previousLicenseId,
        address issuer,
        uint64 issuedAt,
        uint64 expiresAt
    );

    event CycleStarted(
        bytes32 indexed applicantId,
        uint8 indexed category,
        uint256 indexed cycle,
        CycleType cycleType,
        bytes32 priorLicenseId,
        address startedBy,
        uint64 startedAt
    );

    event CycleCancelled(
        bytes32 indexed applicantId,
        uint8 indexed category,
        uint256 indexed cycle,
        CycleType previousCycleType,
        string reason,
        address cancelledBy,
        uint64 cancelledAt
    );

    event LicenseStatusChanged(
        bytes32 indexed licenseId,
        LicenseStatus previousStatus,
        LicenseStatus newStatus,
        address indexed updatedBy,
        uint64 updatedAt
    );

    event LicenseVerified(
        bytes32 indexed licenseId,
        address indexed verifier,
        bool isValid,
        EffectiveStatus effectiveStatus,
        uint64 verifiedAt
    );

    // -------------------------------------------------------------------------
    // Constructor
    // -------------------------------------------------------------------------

    constructor() {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
    }

    // -------------------------------------------------------------------------
    // Cycle Management (Initial Recovery, Renewal, Reapplication & Cancellation)
    // -------------------------------------------------------------------------

    /**
     * @notice Cancels an unissued qualification cycle so a stuck or erroneous cycle can be superseded
     *         without deleting historical training or examination records.
     * @dev Restricted to LICENSING_AUTHORITY_ROLE. Cannot cancel a cycle that has already issued
     *      a license, is already cancelled, or has not yet started. Does not start a new cycle:
     *      call the matching `start...Cycle` function afterwards.
     */
    function cancelQualificationCycle(
        bytes32 applicantId,
        uint8 category,
        string calldata reason
    ) external onlyRole(LICENSING_AUTHORITY_ROLE) {
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);
        bytes calldata reasonBytes = bytes(reason);
        if (reasonBytes.length == 0) revert EmptyCancellationReason();
        if (reasonBytes.length > MAX_CANCELLATION_REASON_LENGTH) {
            revert CancellationReasonTooLong(reasonBytes.length, MAX_CANCELLATION_REASON_LENGTH);
        }
        if (!_hasNonAsciiWhitespace(reasonBytes)) {
            revert EmptyCancellationReason();
        }

        uint256 cycle = _currentCycle[applicantId][category];
        if (cycle == 0) {
            revert NoActiveCycleToCancel(applicantId, category);
        }
        if (_cycleHasIssuedLicense[applicantId][category][cycle]) {
            revert CycleAlreadyIssued(applicantId, category, cycle);
        }
        if (_cycleCancelled[applicantId][category][cycle]) {
            revert CycleAlreadyCancelled(applicantId, category, cycle);
        }

        CycleType previousType = _cycleType[applicantId][category][cycle];
        _cycleCancelled[applicantId][category][cycle] = true;

        emit CycleCancelled(
            applicantId,
            category,
            cycle,
            previousType,
            reason,
            msg.sender,
            uint64(block.timestamp)
        );
    }

    /**
     * @notice Authorizes the first INITIAL qualification cycle, or a replacement after a cancelled one.
     *         Training and examination results cannot be recorded before this call.
     * @dev Only callable when the applicant has no prior issued license and either no cycle exists
     *      or the current initial cycle was explicitly cancelled.
     */
    function startInitialCycle(
        bytes32 applicantId,
        uint8 category
    ) external onlyRole(LICENSING_AUTHORITY_ROLE) {
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);

        if (_latestLicenseId[applicantId][category] != bytes32(0)) {
            revert ApplicantAlreadyLicensed(applicantId, category);
        }

        uint256 currentCycle = _currentCycle[applicantId][category];
        if (currentCycle != 0 && !_cycleCancelled[applicantId][category][currentCycle]) {
            revert ActiveCycleInProgress(applicantId, category, currentCycle);
        }

        uint256 nextCycle = currentCycle + 1;
        _currentCycle[applicantId][category] = nextCycle;
        _cycleType[applicantId][category][nextCycle] = CycleType.INITIAL;

        emit CycleStarted(
            applicantId,
            category,
            nextCycle,
            CycleType.INITIAL,
            bytes32(0),
            msg.sender,
            uint64(block.timestamp)
        );
    }

    /**
     * @notice Starts a new RENEWAL qualification cycle for an applicant whose latest license has expired.
     * @dev Requires the previous cycle to be finalized (either issued or cancelled). Blocked if the
     *      latest license is still active (not expired), SUSPENDED (even past expiresAt), or REVOKED.
     */
    function startRenewalCycle(
        bytes32 applicantId,
        uint8 category
    ) external onlyRole(LICENSING_AUTHORITY_ROLE) {
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);

        bytes32 latestId = _latestLicenseId[applicantId][category];
        if (latestId == bytes32(0)) revert NoPriorLicense(applicantId, category);

        uint256 currentCycle = _currentCycle[applicantId][category];
        if (
            !_cycleHasIssuedLicense[applicantId][category][currentCycle] &&
            !_cycleCancelled[applicantId][category][currentCycle]
        ) {
            revert ActiveCycleInProgress(applicantId, category, currentCycle);
        }

        LicenseRecord storage latest = _licenses[latestId];
        if (latest.status == LicenseStatus.SUSPENDED) {
            revert LicenseSuspendedCannotRenew(latestId);
        }
        if (latest.status == LicenseStatus.REVOKED) {
            revert LicenseRevokedMustReapply(latestId);
        }
        if (block.timestamp < latest.expiresAt) {
            revert LicenseNotExpired(latestId, latest.expiresAt);
        }

        uint256 nextCycle = currentCycle + 1;
        _currentCycle[applicantId][category] = nextCycle;
        _cycleType[applicantId][category][nextCycle] = CycleType.RENEWAL;

        emit CycleStarted(
            applicantId,
            category,
            nextCycle,
            CycleType.RENEWAL,
            latestId,
            msg.sender,
            uint64(block.timestamp)
        );
    }

    /**
     * @notice Records the licensing authority's explicit approval for an applicant with a REVOKED
     *         license to enter a new REAPPLICATION qualification cycle.
     * @dev Calling this function constitutes formal administrative approval to reapply; it does NOT
     *      grant a new license. The applicant must still complete fresh training, pass a new
     *      examination, and receive a separate license issuance transaction via `issueReappliedLicense`.
     *      Requires the previous cycle to be finalized (either issued or cancelled).
     */
    function startReapplicationCycle(
        bytes32 applicantId,
        uint8 category
    ) external onlyRole(LICENSING_AUTHORITY_ROLE) {
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);

        bytes32 latestId = _latestLicenseId[applicantId][category];
        if (latestId == bytes32(0)) revert NoPriorLicense(applicantId, category);

        uint256 currentCycle = _currentCycle[applicantId][category];
        if (
            !_cycleHasIssuedLicense[applicantId][category][currentCycle] &&
            !_cycleCancelled[applicantId][category][currentCycle]
        ) {
            revert ActiveCycleInProgress(applicantId, category, currentCycle);
        }

        LicenseRecord storage latest = _licenses[latestId];
        if (latest.status != LicenseStatus.REVOKED) {
            revert LicenseNotRevokedForReapplication(latestId, latest.status);
        }

        uint256 nextCycle = currentCycle + 1;
        _currentCycle[applicantId][category] = nextCycle;
        _cycleType[applicantId][category][nextCycle] = CycleType.REAPPLICATION;

        emit CycleStarted(
            applicantId,
            category,
            nextCycle,
            CycleType.REAPPLICATION,
            latestId,
            msg.sender,
            uint64(block.timestamp)
        );
    }

    // -------------------------------------------------------------------------
    // Training Management
    // -------------------------------------------------------------------------

    /**
     * @notice Records that an applicant has completed driving school training for the active cycle.
     */
    function recordTrainingCompletion(
        bytes32 applicantId,
        uint8 category
    ) external onlyRole(DRIVING_SCHOOL_ROLE) {
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);

        uint256 cycle = _requireStartedCycle(applicantId, category);
        if (_cycleCancelled[applicantId][category][cycle]) {
            revert CycleAlreadyCancelled(applicantId, category, cycle);
        }
        if (_cycleHasIssuedLicense[applicantId][category][cycle]) {
            revert CycleAlreadyIssued(applicantId, category, cycle);
        }

        TrainingRecord storage record = _trainingRecords[applicantId][category][cycle];
        if (record.completed) revert TrainingAlreadyCompleted(applicantId, category);

        uint64 timestamp = uint64(block.timestamp);
        record.completed = true;
        record.school = msg.sender;
        record.completedAt = timestamp;

        emit TrainingCompleted(applicantId, category, cycle, msg.sender, timestamp);
    }

    // -------------------------------------------------------------------------
    // Examination Management
    // -------------------------------------------------------------------------

    /**
     * @notice Records an examination result (FAILED or PASSED) for an applicant and category in the active cycle.
     * @dev Training must be completed in the current cycle first. A FAILED result may be retaken,
     *      but a PASSED result, cancelled cycle, or already-issued cycle cannot be modified.
     */
    function recordExamResult(
        bytes32 applicantId,
        uint8 category,
        ExamStatus result
    ) external onlyRole(EXAMINER_ROLE) {
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);
        if (result != ExamStatus.FAILED && result != ExamStatus.PASSED) {
            revert InvalidExamResult(result);
        }

        uint256 cycle = _requireStartedCycle(applicantId, category);
        if (_cycleCancelled[applicantId][category][cycle]) {
            revert CycleAlreadyCancelled(applicantId, category, cycle);
        }

        if (!_trainingRecords[applicantId][category][cycle].completed) {
            revert TrainingNotCompleted(applicantId, category);
        }
        if (_cycleHasIssuedLicense[applicantId][category][cycle]) {
            if (cycle == 1) {
                revert ApplicantAlreadyLicensed(applicantId, category);
            }
            revert CycleAlreadyIssued(applicantId, category, cycle);
        }

        ExamRecord storage record = _examRecords[applicantId][category][cycle];
        if (record.status == ExamStatus.PASSED) {
            revert ExamAlreadyPassed(applicantId, category);
        }

        uint64 timestamp = uint64(block.timestamp);
        record.status = result;
        record.examiner = msg.sender;
        record.recordedAt = timestamp;

        emit ExamResultRecorded(applicantId, category, cycle, result, msg.sender, timestamp);
    }

    // -------------------------------------------------------------------------
    // License Issuance (Initial, Renewal, Reapplication)
    // -------------------------------------------------------------------------

    /**
     * @notice Issues an initial driver license (CycleType.INITIAL only).
     */
    function issueLicense(
        bytes32 licenseId,
        bytes32 applicantId,
        uint64 expiresAt,
        uint8 category
    ) external onlyRole(LICENSING_AUTHORITY_ROLE) {
        if (licenseId == bytes32(0)) revert InvalidLicenseId();
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);

        uint256 cycle = _requireStartedCycle(applicantId, category);
        if (_cycleCancelled[applicantId][category][cycle]) {
            revert CycleAlreadyCancelled(applicantId, category, cycle);
        }

        CycleType activeType = _cycleType[applicantId][category][cycle];
        if (activeType != CycleType.INITIAL) {
            revert InvalidCycleType(applicantId, category, cycle, CycleType.INITIAL, activeType);
        }

        _executeIssuance(licenseId, applicantId, expiresAt, category, cycle, bytes32(0));
    }

    /**
     * @notice Issues a renewed driver license (CycleType.RENEWAL only) linked to the expired prior license.
     */
    function renewLicense(
        bytes32 licenseId,
        bytes32 applicantId,
        uint64 expiresAt,
        uint8 category
    ) external onlyRole(LICENSING_AUTHORITY_ROLE) {
        if (licenseId == bytes32(0)) revert InvalidLicenseId();
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);

        uint256 cycle = _requireStartedCycle(applicantId, category);
        if (_cycleCancelled[applicantId][category][cycle]) {
            revert CycleAlreadyCancelled(applicantId, category, cycle);
        }

        CycleType activeType = _cycleType[applicantId][category][cycle];
        if (activeType != CycleType.RENEWAL) {
            revert InvalidCycleType(applicantId, category, cycle, CycleType.RENEWAL, activeType);
        }

        bytes32 latestId = _latestLicenseId[applicantId][category];
        if (latestId == bytes32(0)) revert NoPriorLicense(applicantId, category);

        LicenseRecord storage latest = _licenses[latestId];
        if (latest.status == LicenseStatus.SUSPENDED) {
            revert LicenseSuspendedCannotRenew(latestId);
        }
        if (latest.status == LicenseStatus.REVOKED) {
            revert LicenseRevokedMustReapply(latestId);
        }
        if (block.timestamp < latest.expiresAt) {
            revert LicenseNotExpired(latestId, latest.expiresAt);
        }

        _executeIssuance(licenseId, applicantId, expiresAt, category, cycle, latestId);
    }

    /**
     * @notice Issues a new driver license following a revoked license reapplication (CycleType.REAPPLICATION only)
     *         linked to the revoked prior license.
     */
    function issueReappliedLicense(
        bytes32 licenseId,
        bytes32 applicantId,
        uint64 expiresAt,
        uint8 category
    ) external onlyRole(LICENSING_AUTHORITY_ROLE) {
        if (licenseId == bytes32(0)) revert InvalidLicenseId();
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);

        uint256 cycle = _requireStartedCycle(applicantId, category);
        if (_cycleCancelled[applicantId][category][cycle]) {
            revert CycleAlreadyCancelled(applicantId, category, cycle);
        }

        CycleType activeType = _cycleType[applicantId][category][cycle];
        if (activeType != CycleType.REAPPLICATION) {
            revert InvalidCycleType(applicantId, category, cycle, CycleType.REAPPLICATION, activeType);
        }

        bytes32 latestId = _latestLicenseId[applicantId][category];
        if (latestId == bytes32(0)) revert NoPriorLicense(applicantId, category);

        LicenseStatus latestStatus = _licenses[latestId].status;
        if (latestStatus != LicenseStatus.REVOKED) {
            revert LicenseNotRevokedForReapplication(latestId, latestStatus);
        }

        _executeIssuance(licenseId, applicantId, expiresAt, category, cycle, latestId);
    }

    // -------------------------------------------------------------------------
    // License Status Management
    // -------------------------------------------------------------------------

    /**
     * @notice Suspends an active, non-expired license.
     */
    function suspendLicense(bytes32 licenseId) external onlyRole(LICENSING_AUTHORITY_ROLE) {
        LicenseRecord storage license = _getExistingLicense(licenseId);

        if (license.status == LicenseStatus.REVOKED) {
            revert LicenseAlreadyRevoked(licenseId);
        }
        if (license.status != LicenseStatus.ACTIVE) {
            revert InvalidStatusTransition(licenseId, license.status, LicenseStatus.SUSPENDED);
        }
        if (block.timestamp >= license.expiresAt) {
            revert LicenseExpired(licenseId, license.expiresAt);
        }

        LicenseStatus previousStatus = license.status;
        license.status = LicenseStatus.SUSPENDED;

        emit LicenseStatusChanged(
            licenseId,
            previousStatus,
            LicenseStatus.SUSPENDED,
            msg.sender,
            uint64(block.timestamp)
        );
    }

    /**
     * @notice Reinstates a suspended license back to ACTIVE, provided it has not expired.
     * @dev Revoked licenses can never be reinstated.
     */
    function reinstateLicense(bytes32 licenseId) external onlyRole(LICENSING_AUTHORITY_ROLE) {
        LicenseRecord storage license = _getExistingLicense(licenseId);

        if (license.status == LicenseStatus.REVOKED) {
            revert LicenseAlreadyRevoked(licenseId);
        }
        if (license.status != LicenseStatus.SUSPENDED) {
            revert InvalidStatusTransition(licenseId, license.status, LicenseStatus.ACTIVE);
        }
        if (block.timestamp >= license.expiresAt) {
            revert LicenseExpired(licenseId, license.expiresAt);
        }

        LicenseStatus previousStatus = license.status;
        license.status = LicenseStatus.ACTIVE;

        emit LicenseStatusChanged(
            licenseId,
            previousStatus,
            LicenseStatus.ACTIVE,
            msg.sender,
            uint64(block.timestamp)
        );
    }

    /**
     * @notice Permanently revokes a license. A revoked license can never be reinstated.
     * @dev POLICY: expired licenses may deliberately be revoked, e.g. when fraud or a violation
     *      is discovered after expiry. This removes the renewal route: the holder must go through
     *      reapplication. It is also the only way forward for a license that expired while
     *      SUSPENDED, which can be neither reinstated nor renewed.
     */
    function revokeLicense(bytes32 licenseId) external onlyRole(LICENSING_AUTHORITY_ROLE) {
        LicenseRecord storage license = _getExistingLicense(licenseId);

        if (license.status == LicenseStatus.REVOKED) {
            revert LicenseAlreadyRevoked(licenseId);
        }

        LicenseStatus previousStatus = license.status;
        license.status = LicenseStatus.REVOKED;

        emit LicenseStatusChanged(
            licenseId,
            previousStatus,
            LicenseStatus.REVOKED,
            msg.sender,
            uint64(block.timestamp)
        );
    }

    // -------------------------------------------------------------------------
    // Verification & Read-Only Getters
    // -------------------------------------------------------------------------

    /**
     * @notice Public read-only RPC view call to verify any historical or current license
     *         (no transaction gas required when invoked off-chain via RPC; no PII exposed).
     * @dev Returns EffectiveStatus.NONE (does not revert) for an unknown licenseId.
     */
    function verifyLicense(
        bytes32 licenseId
    )
        external
        view
        returns (
            bool isValid,
            EffectiveStatus effectiveStatus,
            uint64 issuedAt,
            uint64 expiresAt,
            address issuer,
            uint8 category
        )
    {
        return _evaluateLicense(licenseId);
    }

    /**
     * @notice Optional on-chain verification logging for authorized checkpoint verifiers.
     * @dev Reverts with LicenseNotFound for unknown IDs so the audit trail only refers to
     *      licenses that exist.
     */
    function logVerification(bytes32 licenseId) external onlyRole(VERIFIER_ROLE) {
        _getExistingLicense(licenseId);
        (bool isValid, EffectiveStatus effectiveStatus, , , , ) = _evaluateLicense(licenseId);
        emit LicenseVerified(licenseId, msg.sender, isValid, effectiveStatus, uint64(block.timestamp));
    }

    /**
     * @notice Returns the explicitly tracked latest licenseId for an applicant and category.
     */
    function getLatestLicenseId(
        bytes32 applicantId,
        uint8 category
    ) external view returns (bytes32) {
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);
        return _latestLicenseId[applicantId][category];
    }

    /**
     * @notice Returns the complete chronological array of licenseIds issued to an applicant in a category.
     */
    function getLicenseHistory(
        bytes32 applicantId,
        uint8 category
    ) external view returns (bytes32[] memory) {
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);
        return _licenseHistory[applicantId][category];
    }

    /**
     * @notice Returns the immediate prior licenseId that led to `licenseId` (bytes32(0) for an initial license).
     */
    function getPreviousLicenseId(bytes32 licenseId) external view returns (bytes32) {
        if (licenseId == bytes32(0)) revert InvalidLicenseId();
        _getExistingLicense(licenseId);
        return _previousLicenseId[licenseId];
    }

    /**
     * @notice Returns the current cycle number, CycleType, issuance flag, and cancellation flag.
     */
    function getCurrentCycleInfo(
        bytes32 applicantId,
        uint8 category
    )
        external
        view
        returns (
            uint256 cycle,
            CycleType cycleType,
            bool hasIssuedLicense,
            bool isCancelled
        )
    {
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);

        uint256 activeCycle = _currentCycle[applicantId][category];
        if (activeCycle == 0) {
            return (0, CycleType.NONE, false, false);
        }
        return (
            activeCycle,
            _cycleType[applicantId][category][activeCycle],
            _cycleHasIssuedLicense[applicantId][category][activeCycle],
            _cycleCancelled[applicantId][category][activeCycle]
        );
    }

    /**
     * @notice Returns training completion details for the applicant's active cycle.
     */
    function getTrainingRecord(
        bytes32 applicantId,
        uint8 category
    ) external view returns (bool completed, address school, uint64 completedAt) {
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);

        uint256 cycle = _currentCycle[applicantId][category];
        TrainingRecord storage record = _trainingRecords[applicantId][category][cycle];
        return (record.completed, record.school, record.completedAt);
    }

    /**
     * @notice Returns examination details for the applicant's active cycle.
     */
    function getExamRecord(
        bytes32 applicantId,
        uint8 category
    ) external view returns (ExamStatus status, address examiner, uint64 recordedAt) {
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);

        uint256 cycle = _currentCycle[applicantId][category];
        ExamRecord storage record = _examRecords[applicantId][category][cycle];
        return (record.status, record.examiner, record.recordedAt);
    }

    /**
     * @notice Returns training completion details for a specific past or current cycle.
     * @dev Cycles are numbered from 1. Reverts with InvalidCycle for 0 or a future cycle.
     */
    function getTrainingRecordByCycle(
        bytes32 applicantId,
        uint8 category,
        uint256 cycle
    ) external view returns (bool completed, address school, uint64 completedAt) {
        _validateCycleQuery(applicantId, category, cycle);

        TrainingRecord storage record = _trainingRecords[applicantId][category][cycle];
        return (record.completed, record.school, record.completedAt);
    }

    /**
     * @notice Returns examination details for a specific past or current cycle.
     * @dev Cycles are numbered from 1. Reverts with InvalidCycle for 0 or a future cycle.
     *      Only the latest result within a cycle is stored; earlier failed attempts are
     *      available from ExamResultRecorded events.
     */
    function getExamRecordByCycle(
        bytes32 applicantId,
        uint8 category,
        uint256 cycle
    ) external view returns (ExamStatus status, address examiner, uint64 recordedAt) {
        _validateCycleQuery(applicantId, category, cycle);

        ExamRecord storage record = _examRecords[applicantId][category][cycle];
        return (record.status, record.examiner, record.recordedAt);
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    function _requireStartedCycle(bytes32 applicantId, uint8 category) internal view returns (uint256 cycle) {
        cycle = _currentCycle[applicantId][category];
        if (cycle == 0) revert CycleNotStarted(applicantId, category);
    }

    function _validateCycleQuery(bytes32 applicantId, uint8 category, uint256 cycle) internal view {
        if (applicantId == bytes32(0)) revert InvalidApplicantId();
        _validateCategory(category);
        if (cycle == 0 || cycle > _currentCycle[applicantId][category]) {
            revert InvalidCycle(cycle);
        }
    }

    function _executeIssuance(
        bytes32 licenseId,
        bytes32 applicantId,
        uint64 expiresAt,
        uint8 category,
        uint256 cycle,
        bytes32 priorLicenseId
    ) internal {
        if (expiresAt <= block.timestamp) {
            revert InvalidExpirationTimestamp(expiresAt, block.timestamp);
        }
        if (_licenses[licenseId].status != LicenseStatus.NONE) {
            revert LicenseAlreadyExists(licenseId);
        }
        if (_cycleCancelled[applicantId][category][cycle]) {
            revert CycleAlreadyCancelled(applicantId, category, cycle);
        }
        if (_cycleHasIssuedLicense[applicantId][category][cycle]) {
            if (cycle == 1) {
                revert ApplicantAlreadyLicensed(applicantId, category);
            }
            revert CycleAlreadyIssued(applicantId, category, cycle);
        }
        if (!_trainingRecords[applicantId][category][cycle].completed) {
            revert TrainingNotCompleted(applicantId, category);
        }
        if (_examRecords[applicantId][category][cycle].status != ExamStatus.PASSED) {
            revert ExamNotPassed(applicantId, category);
        }

        // Mark cycle issued, update latest pointer, and append lineage history before emitting events
        _cycleHasIssuedLicense[applicantId][category][cycle] = true;
        _latestLicenseId[applicantId][category] = licenseId;
        _previousLicenseId[licenseId] = priorLicenseId;
        _licenseHistory[applicantId][category].push(licenseId);

        uint64 timestamp = uint64(block.timestamp);
        _licenses[licenseId] = LicenseRecord({
            applicantId: applicantId,
            previousLicenseId: priorLicenseId,
            issuer: msg.sender,
            issuedAt: timestamp,
            expiresAt: expiresAt,
            category: category,
            status: LicenseStatus.ACTIVE
        });

        emit LicenseIssued(
            licenseId,
            applicantId,
            category,
            cycle,
            priorLicenseId,
            msg.sender,
            timestamp,
            expiresAt
        );
    }

    function _validateCategory(uint8 category) internal pure {
        if (category < MIN_CATEGORY || category > MAX_CATEGORY) {
            revert InvalidCategory(category);
        }
    }

    /// @dev Returns true if `data` contains at least one byte other than ASCII whitespace
    ///      (space 0x20, tab 0x09, LF 0x0A, VT 0x0B, FF 0x0C, CR 0x0D).
    function _hasNonAsciiWhitespace(bytes calldata data) internal pure returns (bool) {
        uint256 len = data.length;
        for (uint256 i = 0; i < len; ++i) {
            bytes1 b = data[i];
            if (
                b != 0x20 &&
                b != 0x09 &&
                b != 0x0A &&
                b != 0x0D &&
                b != 0x0C &&
                b != 0x0B
            ) {
                return true;
            }
        }
        return false;
    }

    function _getExistingLicense(bytes32 licenseId) internal view returns (LicenseRecord storage license) {
        license = _licenses[licenseId];
        if (license.status == LicenseStatus.NONE) {
            revert LicenseNotFound(licenseId);
        }
    }

    function _evaluateLicense(
        bytes32 licenseId
    )
        internal
        view
        returns (
            bool isValid,
            EffectiveStatus effectiveStatus,
            uint64 issuedAt,
            uint64 expiresAt,
            address issuer,
            uint8 category
        )
    {
        LicenseRecord storage license = _licenses[licenseId];

        if (license.status == LicenseStatus.NONE) {
            return (false, EffectiveStatus.NONE, 0, 0, address(0), 0);
        }

        issuedAt = license.issuedAt;
        expiresAt = license.expiresAt;
        issuer = license.issuer;
        category = license.category;

        if (license.status == LicenseStatus.REVOKED) {
            return (false, EffectiveStatus.REVOKED, issuedAt, expiresAt, issuer, category);
        }
        if (license.status == LicenseStatus.SUSPENDED) {
            return (false, EffectiveStatus.SUSPENDED, issuedAt, expiresAt, issuer, category);
        }
        if (block.timestamp >= expiresAt) {
            return (false, EffectiveStatus.EXPIRED, issuedAt, expiresAt, issuer, category);
        }

        return (true, EffectiveStatus.ACTIVE, issuedAt, expiresAt, issuer, category);
    }
}