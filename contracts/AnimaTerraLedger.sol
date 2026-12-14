// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title AnimaTerraLedger
/// @notice Field record for fungal remediation trials with separated roles.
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

    uint8 public constant MAX_POINTS = 50;

    uint256 public projectCount;
    mapping(uint256 => Project) public projects;
    mapping(uint256 => Goal) public goals;
    mapping(uint256 => Treatment) public treatments;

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

    error EmptyName();
    error ZeroAddress();
    error DuplicateRole();
    error ProjectNotFound();
    error NotHuvudman();
    error NotEntreprenor();
    error ProjectClosed();
    error GoalAlreadyLocked();
    error GoalNotLocked();
    error TrialEnded();
    error TreatmentAlreadyRecorded();
    error EmptyUnit();
    error InvalidThreshold();
    error InvalidPointCount();
    error TooManyPoints();
    error InvalidLastDay();
    error EmptyHash();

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

        // Widen to uint16 before summing so uint8 overflow cannot bypass TooManyPoints.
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
}
