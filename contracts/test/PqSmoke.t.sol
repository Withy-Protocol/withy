// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {IMLDSAVerifier, ML_DSA_65} from "mldsa-solidity/IMLDSAVerifier.sol";
import {MLDSAVerifier} from "mldsa-solidity/MLDSAVerifier.sol";
import {MLDSAKeyFactory} from "mldsa-solidity/MLDSAKeyFactory.sol";
import {SlhDsaSha2} from "pq-verifiers/slh-dsa/SlhDsaSha2.sol";
import {KnotMessage} from "../src/KnotMessage.sol";

/// The library is internal and reads calldata, so it needs a contract around it.
contract RecoveryCheck {
    function verify(bytes32 pk, bytes calldata message, bytes calldata ctx, bytes calldata sig)
        external
        view
        returns (bool)
    {
        return SlhDsaSha2.verify(SlhDsaSha2.sha2_128s(), pk, message, ctx, sig);
    }
}

/// Proves the core of `tie`: signatures made in JavaScript are accepted on chain, and only for
/// the exact message, key and context they were made for.
contract PqSmokeTest is Test {
    IMLDSAVerifier mldsa;
    MLDSAKeyFactory factory;
    RecoveryCheck slh;
    string j;
    bytes32 dom;

    function setUp() public {
        factory = new MLDSAKeyFactory();
        mldsa = new MLDSAVerifier(address(factory));
        slh = new RecoveryCheck();
        j = vm.readFile("test/fixtures/pq.json");
        dom = KnotMessage.domain(vm.parseJsonUint(j, ".chainId"), vm.parseJsonAddress(j, ".vault"));
    }

    function _untie(address to, uint256 nonce) internal view returns (bytes memory) {
        return abi.encodePacked(
            KnotMessage.untie(
                dom,
                vm.parseJsonAddress(j, ".token"),
                to,
                vm.parseJsonUint(j, ".amount"),
                nonce,
                vm.parseJsonUint(j, ".deadline")
            )
        );
    }

    function _ok(bytes memory pk, bytes memory message, bytes memory sig) internal view returns (bool) {
        return mldsa.verify(ML_DSA_65, pk, message, sig);
    }

    function test_browserAndContractBuildTheSameMessage() public view {
        address to = vm.parseJsonAddress(j, ".to");
        assertEq(bytes32(_untie(to, 0)), vm.parseJsonBytes32(j, ".untieDigest"));
        assertEq(
            KnotMessage.recover(
                dom,
                vm.parseJsonBytes32(j, ".newKeyHash"),
                vm.parseJsonAddress(j, ".newOwner"),
                0,
                vm.parseJsonUint(j, ".deadline")
            ),
            vm.parseJsonBytes32(j, ".recoverDigest")
        );
    }

    function test_mainKeyOpens() public view {
        bytes memory pk = vm.parseJsonBytes(j, ".mainKey");
        bytes memory sig = vm.parseJsonBytes(j, ".untieSig");
        bytes memory m = _untie(vm.parseJsonAddress(j, ".to"), 0);
        uint256 g = gasleft();
        bool ok = _ok(pk, m, sig);
        console2.log("ML-DSA-65 verify gas, key not registered:", g - gasleft());
        assertTrue(ok);
    }

    function test_mainKeyRejectsAnythingElse() public view {
        bytes memory pk = vm.parseJsonBytes(j, ".mainKey");
        bytes memory sig = vm.parseJsonBytes(j, ".untieSig");
        address to = vm.parseJsonAddress(j, ".to");
        assertFalse(_ok(pk, _untie(address(0xBAD), 0), sig), "other recipient");
        assertFalse(_ok(pk, _untie(to, 1), sig), "other nonce");
        assertFalse(_ok(vm.parseJsonBytes(j, ".wrongKey"), _untie(to, 0), sig), "other key");
        sig[100] ^= 0x01;
        assertFalse(_ok(pk, _untie(to, 0), sig), "changed signature");
    }

    function test_mainKeyRegisteredIsCheaper() public {
        bytes memory pk = vm.parseJsonBytes(j, ".mainKey");
        uint256 g = gasleft();
        factory.registerA(ML_DSA_65, pk);
        factory.registerT(ML_DSA_65, pk);
        console2.log("Register key gas (one time):", g - gasleft());
        bytes memory sig = vm.parseJsonBytes(j, ".untieSig");
        bytes memory m = _untie(vm.parseJsonAddress(j, ".to"), 0);
        g = gasleft();
        bool ok = _ok(pk, m, sig);
        console2.log("ML-DSA-65 verify gas, key registered:", g - gasleft());
        assertTrue(ok);
    }

    function test_recoveryKey() public view {
        bytes32 pk = bytes32(vm.parseJsonBytes(j, ".recoveryKey"));
        bytes memory m = abi.encodePacked(vm.parseJsonBytes32(j, ".recoverDigest"));
        bytes memory ctx = vm.parseJsonBytes(j, ".context");
        bytes memory sig = vm.parseJsonBytes(j, ".recoverSig");
        uint256 g = gasleft();
        bool ok = slh.verify(pk, m, ctx, sig);
        console2.log("SLH-DSA-SHA2-128s verify gas:", g - gasleft());
        assertTrue(ok);
        assertFalse(slh.verify(pk, m, "other/app", sig), "other context");
        sig[5000] ^= 0x01;
        assertFalse(slh.verify(pk, m, ctx, sig), "changed signature");
    }
}
