// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IMLDSAVerifier} from "mldsa-solidity/IMLDSAVerifier.sol";
import {RecoveryVerifier} from "../src/RecoveryVerifier.sol";
import {KnotFactory} from "../src/KnotFactory.sol";
import {KnotVault} from "../src/KnotVault.sol";
import {MockStock} from "./mocks/MockStock.sol";
import {MockVerifier} from "./mocks/MockVerifier.sol";

/// Random people try random calls with random keys, some of them really signed. A small model written
/// apart from the contract says what should have worked, and every call is compared with it.
contract KnotHandler is Test {
    MockVerifier m = new MockVerifier();
    KnotFactory f = new KnotFactory(IMLDSAVerifier(address(m)), RecoveryVerifier(address(m)));
    MockStock[2] s;
    KnotVault public v;
    bytes32 constant RECOVERY = keccak256("recovery");

    // The model.
    uint256 who; // index of the owner
    uint256 key; // index of the main key
    uint256 nonce;
    uint256 recNonce;
    bool waiting;
    uint256 nextWho;
    uint256 nextKey;
    uint256 readyAt;
    uint256[2] held;

    uint256 public untied;
    uint256 public finished;

    constructor() {
        s[0] = new MockStock("A");
        s[1] = new MockStock("B");
        s[0].mint(_user(0), 1e24);
        held[0] = 1e24;
        vm.startPrank(_user(0));
        s[0].approve(address(f), 1e24);
        v = KnotVault(f.tie(address(s[0]), 1e24, keccak256(_key(0)), RECOVERY));
        vm.stopPrank();
    }

    function _user(uint256 i) internal pure returns (address) {
        return address(uint160(0xA11CE + i % 3));
    }

    function _key(uint256 i) internal pure returns (bytes memory) {
        return abi.encodePacked("key", i % 3);
    }

    /// `luck` picks the right caller, key and number most of the time, so that both outcomes happen.
    function untie(uint256 luck, uint256 caller, uint256 k, uint256 t, uint256 amount, uint256 n) external {
        caller = luck & 3 != 0 ? who : caller % 3;
        k = luck & 12 != 0 ? key : k % 3;
        n = luck & 48 != 0 ? nonce : bound(n, 0, nonce + 2);
        bool signed = luck & 192 != 0;
        t %= 2;
        amount = bound(amount, 1, luck & 256 != 0 ? 1e22 : 1e25);
        address to = address(0xD357);

        bytes32 d = v.untieDigest(address(s[t]), to, amount, n, block.timestamp);
        if (signed) m.sign(keccak256(_key(k)), d);
        // An earlier call may have signed the same thing, so ask what counts for the current number.
        bytes32 current = v.untieDigest(address(s[t]), to, amount, nonce, block.timestamp);
        bool valid = m.signed(keccak256(_key(k)), current);

        bool expected = caller == who && k == key && valid && amount <= held[t];
        vm.prank(_user(caller));
        try v.untie(address(s[t]), to, amount, block.timestamp, _key(k), "") {
            assertTrue(expected, "tokens left without both wallet and key");
            held[t] -= amount;
            nonce++;
            untied++;
        } catch {
            assertFalse(expected, "the rightful owner was refused");
        }
    }

    function startRecovery(uint256 luck, uint256 caller, uint256 w, uint256 k, uint256 n) external {
        n = luck & 3 != 0 ? recNonce : bound(n, 0, recNonce + 2);
        (w, k) = (w % 3, k % 3);
        bytes32 h = keccak256(_key(k));
        if (luck & 12 != 0) m.sign(RECOVERY, v.recoveryDigest(h, _user(w), n, block.timestamp));
        bool expected = m.signed(RECOVERY, v.recoveryDigest(h, _user(w), recNonce, block.timestamp));
        vm.prank(_user(caller));
        try v.startRecovery(h, _user(w), block.timestamp, "") {
            assertTrue(expected, "recovery without the recovery key");
            (waiting, nextWho, nextKey, readyAt) = (true, w, k, block.timestamp + 3 days);
            recNonce++;
        } catch {
            assertFalse(expected, "a valid recovery was refused");
        }
    }

    function finishRecovery(uint256 caller) external {
        bool expected = waiting && block.timestamp >= readyAt;
        vm.prank(_user(caller));
        try v.finishRecovery() {
            assertTrue(expected, "recovery finished too early");
            (who, key, waiting) = (nextWho, nextKey, false);
            finished++;
        } catch {
            assertFalse(expected, "a finished wait was refused");
        }
    }

    function takeOver(uint256 caller, bytes32 a, bytes32 b) external {
        vm.prank(_user(caller));
        try v.initialize(_user(caller), a, b) {
            fail();
        } catch {}
    }

    function wait_(uint256 t) external {
        vm.warp(vm.getBlockTimestamp() + bound(t, 1, 2 days));
    }

    function deposit(uint256 t, uint256 amount) external {
        amount = bound(amount, 0, 1e22);
        s[t % 2].mint(address(v), amount);
        held[t % 2] += amount;
    }

    function check() external view {
        assertEq(s[0].balanceOf(address(v)), held[0], "tokens moved outside the rules");
        assertEq(s[1].balanceOf(address(v)), held[1], "tokens moved outside the rules");
        assertEq(v.owner(), _user(who));
        assertEq(v.keyHash(), keccak256(_key(key)));
        assertEq(v.recoveryKey(), RECOVERY);
        assertEq(v.untieNonce(), nonce);
        assertEq(v.recoveryNonce(), recNonce);
    }
}

/// forge-config: default.invariant.runs = 128
/// forge-config: default.invariant.depth = 200
/// forge-config: default.invariant.fail-on-revert = true
contract KnotInvariant is Test {
    KnotHandler h;

    function setUp() public {
        vm.warp(1_798_000_000);
        h = new KnotHandler();
        targetContract(address(h));
        bytes4[] memory f = new bytes4[](6);
        f[0] = h.untie.selector;
        f[1] = h.startRecovery.selector;
        f[2] = h.finishRecovery.selector;
        f[3] = h.takeOver.selector;
        f[4] = h.wait_.selector;
        f[5] = h.deposit.selector;
        targetSelector(FuzzSelector({addr: address(h), selectors: f}));
    }

    function invariant_onlyTheTwoConditionsOrAFinishedRecovery() public view {
        h.check();
    }

    /// Guards against a test that passes because nothing ever succeeds.
    function afterInvariant() public view {
        assertGt(h.untied(), 0, "no untie succeeded in this run");
    }
}
