// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IMLDSAVerifier, ML_DSA_65} from "mldsa-solidity/IMLDSAVerifier.sol";
import {RecoveryVerifier} from "./RecoveryVerifier.sol";
import {KnotMessage} from "./KnotMessage.sol";

/// @title One tied basket
/// @notice Tokens leave only through `untie`, which needs two things at once: the owner's wallet and an
///         ML-DSA-65 signature of the main key. The recovery key (SLH-DSA-SHA2-128s) can replace both
///         after a wait of three days. During that wait `untie` keeps working, so an owner whose
///         recovery key was stolen can still take everything out. There is no admin, upgrade or pause.
/// @dev Deployed once by KnotFactory and used through minimal clones. The recovery key itself cannot be
///      replaced. If it leaks, untie and tie again with new keys.
contract KnotVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant RECOVERY_DELAY = 3 days;

    address public immutable factory;
    IMLDSAVerifier public immutable mldsa;
    RecoveryVerifier public immutable slhdsa;

    address public owner;
    /// @notice keccak256 of the main public key.
    bytes32 public keyHash;
    /// @notice The recovery public key itself (PK.seed || PK.root).
    bytes32 public recoveryKey;

    /// @notice Two separate counters. With a shared one, the holder of a stolen recovery key could
    ///         cancel every `untie` of the owner by starting one recovery after another.
    uint256 public untieNonce;
    uint256 public recoveryNonce;

    struct Recovery {
        bytes32 newKeyHash;
        address newOwner;
        uint64 readyAt; // zero: no recovery is waiting
    }

    Recovery public pending;

    event Untied(address indexed token, address indexed to, uint256 amount, uint256 nonce);
    event RecoveryStarted(bytes32 newKeyHash, address indexed newOwner, uint256 readyAt, uint256 nonce);
    event RecoveryFinished(bytes32 newKeyHash, address indexed newOwner);

    error NotFactory();
    error AlreadySet();
    error NotOwner();
    error BadRecipient();
    error BadKey();
    error BadSignature();
    error DeadlinePassed();
    error ZeroAmount();
    error NoRecovery();
    error TooEarly(uint256 readyAt);

    constructor(IMLDSAVerifier mldsa_, RecoveryVerifier slhdsa_) {
        factory = msg.sender;
        mldsa = mldsa_;
        slhdsa = slhdsa_;
    }

    /// @dev Called by the factory in the transaction that creates the clone. The factory never calls it
    ///      on the original contract, which therefore stays without an owner.
    function initialize(address owner_, bytes32 keyHash_, bytes32 recoveryKey_) external {
        if (msg.sender != factory) revert NotFactory();
        if (owner != address(0)) revert AlreadySet();
        owner = owner_;
        keyHash = keyHash_;
        recoveryKey = recoveryKey_;
    }

    /// @notice Sends `amount` of `token` to `to`. Any token can be named, so that others sent here by
    ///         mistake can leave as well.
    /// @param publicKey The full ML-DSA-65 main key (1,952 bytes).
    /// @param signature Over `untieDigest` with the current `untieNonce` (3,309 bytes).
    function untie(
        address token,
        address to,
        uint256 amount,
        uint256 deadline,
        bytes calldata publicKey,
        bytes calldata signature
    ) external nonReentrant {
        if (msg.sender != owner) revert NotOwner();
        if (block.timestamp > deadline) revert DeadlinePassed();
        if (amount == 0) revert ZeroAmount();
        if (to == address(0) || to == address(this)) revert BadRecipient();
        if (keccak256(publicKey) != keyHash) revert BadKey();

        uint256 nonce = untieNonce;
        bytes32 digest = untieDigest(token, to, amount, nonce, deadline);
        if (!mldsa.verify(ML_DSA_65, publicKey, abi.encodePacked(digest), signature)) revert BadSignature();

        untieNonce = nonce + 1;
        emit Untied(token, to, amount, nonce);
        IERC20(token).safeTransfer(to, amount);
    }

    /// @notice Starts replacing the main key and the owner. Anyone may send it, since the signature of
    ///         the recovery key decides. A newer recovery replaces a waiting one and restarts the wait.
    function startRecovery(bytes32 newKeyHash, address newOwner, uint256 deadline, bytes calldata signature)
        external
        nonReentrant
    {
        if (block.timestamp > deadline) revert DeadlinePassed();
        if (newKeyHash == 0) revert BadKey();
        if (newOwner == address(0) || newOwner == address(this)) revert BadRecipient();

        uint256 nonce = recoveryNonce;
        bytes32 digest = recoveryDigest(newKeyHash, newOwner, nonce, deadline);
        if (!slhdsa.verify(recoveryKey, digest, signature)) revert BadSignature();

        recoveryNonce = nonce + 1;
        uint64 readyAt = uint64(block.timestamp + RECOVERY_DELAY);
        pending = Recovery(newKeyHash, newOwner, readyAt);
        emit RecoveryStarted(newKeyHash, newOwner, readyAt, nonce);
    }

    /// @notice Puts a recovery into effect once its wait is over. Anyone may send it.
    function finishRecovery() external nonReentrant {
        Recovery memory r = pending;
        if (r.readyAt == 0) revert NoRecovery();
        if (block.timestamp < r.readyAt) revert TooEarly(r.readyAt);
        delete pending;
        keyHash = r.newKeyHash;
        owner = r.newOwner;
        emit RecoveryFinished(r.newKeyHash, r.newOwner);
    }

    /// @notice The 32 bytes the main key signs for `untie`.
    function untieDigest(address token, address to, uint256 amount, uint256 nonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return KnotMessage.untie(KnotMessage.domain(block.chainid, address(this)), token, to, amount, nonce, deadline);
    }

    /// @notice The 32 bytes the recovery key signs for `startRecovery`.
    function recoveryDigest(bytes32 newKeyHash, address newOwner, uint256 nonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return KnotMessage.recover(
            KnotMessage.domain(block.chainid, address(this)), newKeyHash, newOwner, nonce, deadline
        );
    }
}
