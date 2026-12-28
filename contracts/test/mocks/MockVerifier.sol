// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Accepts exactly what was marked as signed. For tests that need signatures over changing data.
contract MockVerifier {
    mapping(bytes32 key => mapping(bytes32 digest => bool)) public signed;

    function sign(bytes32 key, bytes32 digest) external {
        signed[key][digest] = true;
    }

    function verify(uint8, bytes calldata key, bytes calldata message, bytes calldata) external view returns (bool) {
        return signed[keccak256(key)][bytes32(message)];
    }

    function verify(bytes32 key, bytes32 digest, bytes calldata) external view returns (bool) {
        return signed[key][digest];
    }
}
