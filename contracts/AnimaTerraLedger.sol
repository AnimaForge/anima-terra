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

    uint256 public projectCount;
    mapping(uint256 => Project) public projects;

    event ProjectCreated(
        uint256 indexed id,
        string name,
        address indexed huvudman,
        address entreprenor,
        address provtagare
    );

    error EmptyName();
    error ZeroAddress();
    error DuplicateRole();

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
}
