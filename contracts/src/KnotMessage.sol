// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title The exact messages a Withy vault key signs
/// @notice EIP-712 digests bound to one chain and one vault. tools/pq/make-vectors.mjs builds the
///         same bytes in JavaScript, and PqSmoke.t.sol checks that both sides agree.
library KnotMessage {
    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 internal constant UNTIE_TYPEHASH =
        keccak256("Untie(address token,address to,uint256 amount,uint256 nonce,uint256 deadline)");
    bytes32 internal constant RECOVER_TYPEHASH =
        keccak256("Recover(bytes32 newKeyHash,address newOwner,uint256 nonce,uint256 deadline)");

    function domain(uint256 chainId, address vault) internal pure returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("Withy Knot"), keccak256("1"), chainId, vault));
    }

    function untie(bytes32 domain_, address token, address to, uint256 amount, uint256 nonce, uint256 deadline)
        internal
        pure
        returns (bytes32)
    {
        bytes32 s = keccak256(abi.encode(UNTIE_TYPEHASH, token, to, amount, nonce, deadline));
        return keccak256(abi.encodePacked(hex"1901", domain_, s));
    }

    function recover(bytes32 domain_, bytes32 newKeyHash, address newOwner, uint256 nonce, uint256 deadline)
        internal
        pure
        returns (bytes32)
    {
        bytes32 s = keccak256(abi.encode(RECOVER_TYPEHASH, newKeyHash, newOwner, nonce, deadline));
        return keccak256(abi.encodePacked(hex"1901", domain_, s));
    }
}
