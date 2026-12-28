// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SlhDsaSha2} from "pq-verifiers/slh-dsa/SlhDsaSha2.sol";

/// @title Checks SLH-DSA-SHA2-128s (FIPS 205) signatures made by a Withy recovery key
/// @notice Its own contract so that the web page can test a recovery key against the exact code the
///         vaults use, before anything is locked. No state, no owner.
contract RecoveryVerifier {
    bytes public constant CONTEXT = "withy/recovery/v1";

    /// @return True only for a valid signature over the 32 bytes of `digest`. Never reverts on a bad one.
    function verify(bytes32 recoveryKey, bytes32 digest, bytes calldata signature) external view returns (bool) {
        // The library reads calldata, so the message and context take one more call to get there.
        return this.verifyRaw(recoveryKey, abi.encodePacked(digest), CONTEXT, signature);
    }

    function verifyRaw(bytes32 recoveryKey, bytes calldata message, bytes calldata context, bytes calldata signature)
        external
        view
        returns (bool)
    {
        return SlhDsaSha2.verify(SlhDsaSha2.sha2_128s(), recoveryKey, message, context, signature);
    }
}
