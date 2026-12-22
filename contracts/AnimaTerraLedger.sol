// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title AnimaTerraLedger
/// @author Josef Högberg
/// @notice Field record for fungal remediation trials with three separated roles.
/// @dev Project names and units are public. Callers supply the hashes of supporting documents.
contract AnimaTerraLedger {
    enum Verdict {
        Open,
        Uppfyllt,
        EjUppfyllt,
        OgiltigKontroll,
        Ofullstandig
    }

    struct Project {
        string name;
        address huvudman;
        address entreprenor;
        address provtagare;
        Verdict verdict;
    }

    struct Goal {
        bool locked;
        uint256 maxValue;
        uint256 minControlValue;
        string unit;
        uint8 treatedPoints;
        uint8 controlPoints;
        uint8 referencePoints;
        uint64 lastDay;
        bytes32 planHash;
    }

    struct Treatment {
        bytes32 lotHash;
        uint64 recordedAt;
    }

    struct Sample {
        uint256 value;
        bytes32 evidenceHash;
        uint64 recordedAt;
    }

    uint8 public constant MAX_POINTS = 50;

    uint256 public projectCount;
    mapping(uint256 => Project) public projects;
    mapping(uint256 => Goal) public goals;
    mapping(uint256 => Treatment) public treatments;
    mapping(uint256 => mapping(uint8 => Sample)) public latestSamples;

    event ProjectCreated(
        uint256 indexed id,
        string name,
        address indexed huvudman,
        address entreprenor,
        address provtagare
    );

    event GoalLocked(
        uint256 indexed id,
        uint256 maxValue,
        uint256 minControlValue,
        string unit,
        uint8 treatedPoints,
        uint8 controlPoints,
        uint8 referencePoints,
        uint64 lastDay,
        bytes32 planHash
    );

    event TreatmentRecorded(uint256 indexed id, bytes32 lotHash, uint64 recordedAt);

    event SampleRecorded(
        uint256 indexed id,
        uint8 indexed point,
        uint256 value,
        bytes32 evidenceHash,
        uint64 recordedAt
    );

    event TrialClosed(
        uint256 indexed id,
        Verdict verdict,
        address indexed closedBy,
        uint64 closedAt
    );

    event ProjectAborted(uint256 indexed id, bytes32 reasonHash, uint64 abortedAt);

    error EmptyName();
    error ZeroAddress();
    error DuplicateRole();
    error ProjectNotFound();
    error NotHuvudman();
    error NotEntreprenor();
    error NotProvtagare();
    error ProjectClosed();
    error GoalAlreadyLocked();
    error GoalNotLocked();
    error TrialEnded();
    error TrialNotEnded();
    error TreatmentAlreadyRecorded();
    error EmptyUnit();
    error InvalidThreshold();
    error InvalidPointCount();
    error TooManyPoints();
    error InvalidPoint();
    error InvalidLastDay();
    error EmptyHash();
    error EmptyBatch();
    error LengthMismatch();

    /// @notice Registers a new trial with msg.sender as huvudman and three distinct role addresses.
    function createProject(
        string calldata name,
        address entreprenor,
        address provtagare
    ) external returns (uint256 id) {
        if (bytes(name).length == 0) revert EmptyName();
        if (entreprenor == address(0) || provtagare == address(0)) revert ZeroAddress();
        if (
            msg.sender == entreprenor ||
            msg.sender == provtagare ||
            entreprenor == provtagare
        ) revert DuplicateRole();

        id = ++projectCount;
        projects[id] = Project({
            name: name,
            huvudman: msg.sender,
            entreprenor: entreprenor,
            provtagare: provtagare,
            verdict: Verdict.Open
        });

        emit ProjectCreated(id, name, msg.sender, entreprenor, provtagare);
    }

    /// @notice Locks the measurable goal, point counts, closing timestamp, and plan hash once.
    /// @dev Points are numbered treated first, then control, then reference (3/3/6 = 0..2, 3..5, 6..11).
    function lockGoal(
        uint256 id,
        uint256 maxValue,
        uint256 minControlValue,
        string calldata unit,
        uint8 treatedPoints,
        uint8 controlPoints,
        uint8 referencePoints,
        uint64 lastDay,
        bytes32 planHash
    ) external {
        Project storage project = projects[id];
        if (project.huvudman == address(0)) revert ProjectNotFound();
        if (msg.sender != project.huvudman) revert NotHuvudman();
        if (project.verdict != Verdict.Open) revert ProjectClosed();
        if (goals[id].locked) revert GoalAlreadyLocked();
        if (bytes(unit).length == 0) revert EmptyUnit();
        if (minControlValue <= maxValue) revert InvalidThreshold();
        if (treatedPoints == 0 || controlPoints == 0) revert InvalidPointCount();

        // Widen to uint16 before summing so sums above 255 revert with TooManyPoints instead of an arithmetic panic.
        uint16 totalPoints = uint16(treatedPoints) + uint16(controlPoints) + uint16(referencePoints);
        if (totalPoints > MAX_POINTS) revert TooManyPoints();
        if (lastDay <= block.timestamp) revert InvalidLastDay();
        if (planHash == bytes32(0)) revert EmptyHash();

        goals[id] = Goal({
            locked: true,
            maxValue: maxValue,
            minControlValue: minControlValue,
            unit: unit,
            treatedPoints: treatedPoints,
            controlPoints: controlPoints,
            referencePoints: referencePoints,
            lastDay: lastDay,
            planHash: planHash
        });

        emit GoalLocked(
            id,
            maxValue,
            minControlValue,
            unit,
            treatedPoints,
            controlPoints,
            referencePoints,
            lastDay,
            planHash
        );
    }

    /// @notice Records the fungal lot hash once, callable only by entreprenor while the trial is open.
    function recordTreatment(uint256 id, bytes32 lotHash) external {
        Project storage project = projects[id];
        if (project.huvudman == address(0)) revert ProjectNotFound();
        if (msg.sender != project.entreprenor) revert NotEntreprenor();
        if (project.verdict != Verdict.Open) revert ProjectClosed();

        Goal storage goal = goals[id];
        if (!goal.locked) revert GoalNotLocked();
        if (block.timestamp > goal.lastDay) revert TrialEnded();
        if (treatments[id].lotHash != bytes32(0)) revert TreatmentAlreadyRecorded();
        if (lotHash == bytes32(0)) revert EmptyHash();

        uint64 recordedAt = uint64(block.timestamp);
        treatments[id] = Treatment({lotHash: lotHash, recordedAt: recordedAt});

        emit TreatmentRecorded(id, lotHash, recordedAt);
    }

    /// @notice Records one sample reading for provtagare, updating latestSamples while keeping history in events.
    function recordSample(
        uint256 id,
        uint8 point,
        uint256 value,
        bytes32 evidenceHash
    ) external {
        uint8 totalPoints = _requireSamplingOpen(id);
        _writeSample(id, totalPoints, point, value, evidenceHash);
    }

    /// @notice Records multiple sample readings in one transaction using the same per-point checks.
    function recordSamples(
        uint256 id,
        uint8[] calldata points,
        uint256[] calldata values,
        bytes32[] calldata evidenceHashes
    ) external {
        uint8 totalPoints = _requireSamplingOpen(id);

        uint256 count = points.length;
        if (count == 0) revert EmptyBatch();
        if (count != values.length || count != evidenceHashes.length) revert LengthMismatch();
        if (count > MAX_POINTS) revert TooManyPoints();

        for (uint256 i = 0; i < count; i++) {
            _writeSample(id, totalPoints, points[i], values[i], evidenceHashes[i]);
        }
    }

    function _requireSamplingOpen(uint256 id) private view returns (uint8 totalPoints) {
        Project storage project = projects[id];
        if (project.huvudman == address(0)) revert ProjectNotFound();
        if (msg.sender != project.provtagare) revert NotProvtagare();
        if (project.verdict != Verdict.Open) revert ProjectClosed();

        Goal storage goal = goals[id];
        if (!goal.locked) revert GoalNotLocked();
        if (block.timestamp > goal.lastDay) revert TrialEnded();

        // lockGoal caps total points at MAX_POINTS (50), so this sum fits in uint8.
        totalPoints = goal.treatedPoints + goal.controlPoints + goal.referencePoints;
    }

    function _writeSample(
        uint256 id,
        uint8 totalPoints,
        uint8 point,
        uint256 value,
        bytes32 evidenceHash
    ) private {
        if (point >= totalPoints) revert InvalidPoint();
        if (evidenceHash == bytes32(0)) revert EmptyHash();

        uint64 recordedAt = uint64(block.timestamp);
        latestSamples[id][point] = Sample({
            value: value,
            evidenceHash: evidenceHash,
            recordedAt: recordedAt
        });

        emit SampleRecorded(id, point, value, evidenceHash, recordedAt);
    }

    /// @notice Closes a trial after lastDay, computes its verdict from latestSamples, and locks further writes.
    /// @dev Verdict order: missing treatment or unsampled point -> Ofullstandig;
    /// control below minControlValue -> OgiltigKontroll; treated above maxValue -> EjUppfyllt; else Uppfyllt.
    function close(uint256 id) external returns (Verdict verdict) {
        Project storage project = projects[id];
        if (project.huvudman == address(0)) revert ProjectNotFound();
        if (project.verdict != Verdict.Open) revert ProjectClosed();

        Goal storage goal = goals[id];
        if (!goal.locked) revert GoalNotLocked();
        if (block.timestamp <= goal.lastDay) revert TrialNotEnded();

        verdict = _computeVerdict(id, goal);
        project.verdict = verdict;

        emit TrialClosed(id, verdict, msg.sender, uint64(block.timestamp));
    }

    /// @notice Stops an open trial early as Ofullstandig with an off-chain reason hash, callable only by huvudman.
    function abortProject(uint256 id, bytes32 reasonHash) external {
        Project storage project = projects[id];
        if (project.huvudman == address(0)) revert ProjectNotFound();
        if (msg.sender != project.huvudman) revert NotHuvudman();
        if (project.verdict != Verdict.Open) revert ProjectClosed();
        if (reasonHash == bytes32(0)) revert EmptyHash();
        if (goals[id].locked && block.timestamp > goals[id].lastDay) revert TrialEnded();

        project.verdict = Verdict.Ofullstandig;

        emit ProjectAborted(id, reasonHash, uint64(block.timestamp));
    }

    function _computeVerdict(uint256 id, Goal storage goal) private view returns (Verdict) {
        if (treatments[id].lotHash == bytes32(0)) {
            return Verdict.Ofullstandig;
        }

        uint8 treatedEnd = goal.treatedPoints;
        uint8 controlEnd = treatedEnd + goal.controlPoints;
        uint8 totalPoints = controlEnd + goal.referencePoints;

        for (uint8 i = 0; i < totalPoints; i++) {
            if (latestSamples[id][i].evidenceHash == bytes32(0)) {
                return Verdict.Ofullstandig;
            }
        }

        for (uint8 i = treatedEnd; i < controlEnd; i++) {
            if (latestSamples[id][i].value < goal.minControlValue) {
                return Verdict.OgiltigKontroll;
            }
        }

        for (uint8 i = 0; i < treatedEnd; i++) {
            if (latestSamples[id][i].value > goal.maxValue) {
                return Verdict.EjUppfyllt;
            }
        }

        return Verdict.Uppfyllt;
    }
}
