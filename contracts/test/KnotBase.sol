// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IMLDSAVerifier} from "mldsa-solidity/IMLDSAVerifier.sol";
import {MLDSAVerifier} from "mldsa-solidity/MLDSAVerifier.sol";
import {MLDSAKeyFactory} from "mldsa-solidity/MLDSAKeyFactory.sol";
import {RecoveryVerifier} from "../src/RecoveryVerifier.sol";
import {KnotFactory} from "../src/KnotFactory.sol";
import {KnotVault} from "../src/KnotVault.sol";

/// Real verifiers and signatures made by tools/pq/make-knot-vectors.mjs. The factory is deployed from a
/// fixed address, because the signatures are bound to the vault address that follows from it.
abstract contract KnotBase is Test {
    string j;
    KnotFactory factory;
    KnotVault vault;
    IMLDSAVerifier mldsa;
    RecoveryVerifier slhdsa;

    address owner;
    address newOwner;
    address thief;
    address to;
    address token;
    address stray;
    uint256 amount;
    uint256 deadline;
    bytes mainKey;
    bytes nextKey;
    bytes32 recoveryKey;

    function _addr(string memory k) internal view returns (address) {
        return vm.parseJsonAddress(j, k);
    }

    function _bytes(string memory k) internal view returns (bytes memory) {
        return vm.parseJsonBytes(j, k);
    }

    function _loadAndDeploy() internal {
        j = vm.readFile("test/fixtures/knot.json");
        (owner, newOwner, thief, to) = (_addr(".owner"), _addr(".newOwner"), _addr(".thief"), _addr(".to"));
        (token, stray) = (_addr(".token"), _addr(".stray"));
        amount = vm.parseJsonUint(j, ".amount");
        deadline = vm.parseJsonUint(j, ".deadline");
        (mainKey, nextKey) = (_bytes(".mainKey"), _bytes(".nextKey"));
        recoveryKey = bytes32(_bytes(".recoveryKey"));

        mldsa = new MLDSAVerifier(address(new MLDSAKeyFactory()));
        slhdsa = new RecoveryVerifier();
        vm.prank(_addr(".deployer"));
        factory = new KnotFactory(mldsa, slhdsa);
        vault = KnotVault(factory.vaultOf(owner, keccak256(mainKey), recoveryKey));
        assertEq(address(factory), _addr(".factory"), "JavaScript expects another factory address");
        assertEq(address(vault), _addr(".vault"), "JavaScript expects another vault address");
    }
}
