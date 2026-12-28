// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IMLDSAVerifier} from "mldsa-solidity/IMLDSAVerifier.sol";
import {RecoveryVerifier} from "../src/RecoveryVerifier.sol";
import {KnotFactory} from "../src/KnotFactory.sol";
import {KnotVault} from "../src/KnotVault.sol";
import {MockStock} from "./mocks/MockStock.sol";
import {MockVerifier} from "./mocks/MockVerifier.sol";

contract KnotReentrancyTest is Test {
    /// The tied token is also the owner of its vault, and calls back with a signature that is valid.
    function test_callbackCannotTakeTwice() public {
        MockVerifier m = new MockVerifier();
        KnotFactory f = new KnotFactory(IMLDSAVerifier(address(m)), RecoveryVerifier(address(m)));
        MockStock evil = new MockStock("EVIL");
        evil.mint(address(evil), 10);
        vm.startPrank(address(evil));
        evil.approve(address(f), 10);
        KnotVault v = KnotVault(f.tie(address(evil), 10, keccak256("k"), bytes32(uint256(1))));
        vm.stopPrank();
        m.sign(keccak256("k"), v.untieDigest(address(evil), address(7), 3, 0, block.timestamp));
        m.sign(keccak256("k"), v.untieDigest(address(evil), address(7), 3, 1, block.timestamp));

        evil.setHook(
            address(v), abi.encodeCall(v.untie, (address(evil), address(7), 3, block.timestamp, bytes("k"), ""))
        );
        vm.prank(address(evil));
        v.untie(address(evil), address(7), 3, block.timestamp, "k", "");
        assertEq(evil.balanceOf(address(7)), 3);
        assertEq(v.untieNonce(), 1);
        assertFalse(evil.hookSucceeded());
        assertEq(bytes4(evil.hookResult()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
    }
}
