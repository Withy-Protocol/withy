// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IMLDSAVerifier} from "mldsa-solidity/IMLDSAVerifier.sol";
import {RecoveryVerifier} from "./RecoveryVerifier.sol";
import {KnotVault} from "./KnotVault.sol";

/// @title Creates one vault per knot
/// @notice No owner and no settings. The verifiers are fixed at deployment for every vault.
contract KnotFactory {
    using SafeERC20 for IERC20;

    /// @notice The code every vault runs. It holds nothing and has no owner itself.
    KnotVault public immutable implementation;

    event Tied(
        address indexed owner,
        address indexed vault,
        address indexed token,
        uint256 amount,
        bytes32 keyHash,
        bytes32 recoveryKey
    );

    error BadConfig();
    error ZeroAmount();
    error EmptyKey();
    error VaultExists(address vault);

    constructor(IMLDSAVerifier mldsa, RecoveryVerifier slhdsa) {
        if (address(mldsa).code.length == 0 || address(slhdsa).code.length == 0) revert BadConfig();
        implementation = new KnotVault(mldsa, slhdsa);
    }

    /// @notice Creates a vault owned by the caller and moves `amount` of `token` into it, in one
    ///         transaction. The same caller and keys give the same vault, so this works once for them.
    ///         To add more later, send tokens straight to the vault.
    /// @param keyHash keccak256 of the ML-DSA-65 main public key.
    /// @param recoveryKey The 32-byte SLH-DSA-SHA2-128s recovery public key.
    function tie(address token, uint256 amount, bytes32 keyHash, bytes32 recoveryKey)
        external
        returns (address vault)
    {
        if (amount == 0) revert ZeroAmount();
        if (keyHash == 0 || recoveryKey == 0) revert EmptyKey();
        vault = vaultOf(msg.sender, keyHash, recoveryKey);
        if (vault.code.length != 0) revert VaultExists(vault);

        Clones.cloneDeterministic(address(implementation), _salt(msg.sender, keyHash, recoveryKey));
        KnotVault(vault).initialize(msg.sender, keyHash, recoveryKey);
        emit Tied(msg.sender, vault, token, amount, keyHash, recoveryKey);
        IERC20(token).safeTransferFrom(msg.sender, vault, amount);
    }

    /// @notice The address `tie` gives these inputs, whether the vault exists yet or not.
    function vaultOf(address owner, bytes32 keyHash, bytes32 recoveryKey) public view returns (address) {
        return Clones.predictDeterministicAddress(address(implementation), _salt(owner, keyHash, recoveryKey));
    }

    function _salt(address owner, bytes32 keyHash, bytes32 recoveryKey) private pure returns (bytes32) {
        return keccak256(abi.encode(owner, keyHash, recoveryKey));
    }
}
