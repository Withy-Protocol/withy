// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console2} from "forge-std/Test.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {IMLDSAVerifier} from "mldsa-solidity/IMLDSAVerifier.sol";
import {RecoveryVerifier} from "../src/RecoveryVerifier.sol";
import {KnotFactory} from "../src/KnotFactory.sol";
import {KnotVault} from "../src/KnotVault.sol";
import {KnotBase} from "./KnotBase.sol";
import {MockStock} from "./mocks/MockStock.sol";

abstract contract KnotSetup is KnotBase {
    MockStock basket;

    function setUp() public {
        vm.chainId(4663);
        vm.warp(1_798_000_000);
        _loadAndDeploy();
        deployCodeTo("MockStock.sol:MockStock", abi.encode("BASKET"), token);
        deployCodeTo("MockStock.sol:MockStock", abi.encode("STRAY"), stray);
        basket = MockStock(token);
        basket.mint(owner, 10 * amount);
        vm.startPrank(owner);
        basket.approve(address(factory), type(uint256).max);
        factory.tie(token, 2 * amount, keccak256(mainKey), recoveryKey);
        vm.stopPrank();
    }
}

contract KnotTest is KnotSetup {
    function _untie(address who, bytes memory key, bytes memory sig, bytes4 err) internal {
        uint256 before = basket.balanceOf(address(vault));
        uint256 nonce = vault.untieNonce();
        if (err != 0) vm.expectRevert(err);
        vm.prank(who);
        vault.untie(token, to, amount, deadline, key, sig);
        assertEq(basket.balanceOf(address(vault)), err == 0 ? before - amount : before);
        assertEq(vault.untieNonce(), err == 0 ? nonce + 1 : nonce);
    }

    function _startRecovery(string memory sig) internal {
        vm.prank(address(0x5E17)); // anyone may send it
        vault.startRecovery(keccak256(nextKey), newOwner, deadline, _bytes(sig));
    }

    function _badRecovery(bytes32 key, address who, uint256 until, bytes memory sig, bytes4 err) internal {
        uint256 nonce = vault.recoveryNonce();
        vm.expectRevert(err);
        vault.startRecovery(key, who, until, sig);
        (,, uint64 readyAt) = vault.pending();
        assertEq(readyAt, 0);
        assertEq(vault.recoveryNonce(), nonce);
    }

    // -------------------------------------------------------------------- tie

    function test_tieFillsAVaultOwnedByTheCaller() public view {
        assertEq(vault.owner(), owner);
        assertEq(vault.keyHash(), keccak256(mainKey));
        assertEq(vault.recoveryKey(), recoveryKey);
        assertEq(basket.balanceOf(address(vault)), 2 * amount);
        assertEq(basket.balanceOf(address(factory)), 0);
    }

    function test_tieRejectsZeroAndEmptyKeys() public {
        vm.startPrank(owner);
        vm.expectRevert(KnotFactory.ZeroAmount.selector);
        factory.tie(token, 0, bytes32(uint256(1)), recoveryKey);
        vm.expectRevert(KnotFactory.EmptyKey.selector);
        factory.tie(token, 1, 0, recoveryKey);
        vm.expectRevert(KnotFactory.EmptyKey.selector);
        factory.tie(token, 1, bytes32(uint256(1)), 0);
    }

    function test_tieTwiceWithTheSameKeysIsRejected() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(KnotFactory.VaultExists.selector, address(vault)));
        factory.tie(token, 1, keccak256(mainKey), recoveryKey);
        assertEq(basket.balanceOf(address(vault)), 2 * amount);
    }

    function test_failedDepositLeavesNoVault() public {
        address broke = makeAddr("broke");
        address v = factory.vaultOf(broke, keccak256(mainKey), recoveryKey);
        vm.startPrank(broke);
        basket.approve(address(factory), 1);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, broke, 0, 1));
        factory.tie(token, 1, keccak256(mainKey), recoveryKey);
        assertEq(v.code.length, 0);
    }

    /// Somebody who sees the transaction and copies the keys gets their own vault, not this one.
    function test_copyingTheKeysGivesAnotherVault() public {
        basket.mint(thief, 1);
        vm.startPrank(thief);
        basket.approve(address(factory), 1);
        address v = factory.tie(token, 1, keccak256(mainKey), recoveryKey);
        assertTrue(v != address(vault));
        assertEq(KnotVault(v).owner(), thief);
        assertEq(vault.owner(), owner);
    }

    function test_nobodyCanSetUpAVaultAgain() public {
        address[3] memory who = [owner, thief, address(this)];
        for (uint256 i; i < 3; ++i) {
            vm.startPrank(who[i]);
            vm.expectRevert(KnotVault.NotFactory.selector);
            vault.initialize(who[i], bytes32(uint256(1)), bytes32(uint256(1)));
            KnotVault original = factory.implementation();
            vm.expectRevert(KnotVault.NotFactory.selector);
            original.initialize(who[i], bytes32(uint256(1)), bytes32(uint256(1)));
            vm.stopPrank();
        }
        vm.prank(address(factory));
        vm.expectRevert(KnotVault.AlreadySet.selector);
        vault.initialize(thief, bytes32(uint256(1)), bytes32(uint256(1)));
        assertEq(factory.implementation().owner(), address(0));
    }

    function test_factoryRejectsMissingVerifiers() public {
        vm.expectRevert(KnotFactory.BadConfig.selector);
        new KnotFactory(IMLDSAVerifier(address(1)), slhdsa);
        vm.expectRevert(KnotFactory.BadConfig.selector);
        new KnotFactory(mldsa, RecoveryVerifier(address(1)));
    }

    // ------------------------------------------------------------------ untie

    function test_walletAndKeyTogetherOpen() public {
        _untie(owner, mainKey, _bytes(".untie0"), 0);
        _untie(owner, mainKey, _bytes(".untie1"), 0);
        assertEq(basket.balanceOf(to), 2 * amount);
    }

    function test_walletWithoutKeyIsRejected() public {
        bytes memory thiefKey = _bytes(".thiefKey");
        _untie(owner, mainKey, "", KnotVault.BadSignature.selector);
        _untie(owner, mainKey, new bytes(3309), KnotVault.BadSignature.selector);
        // A valid signature of another key, shown with that key and with the right one.
        _untie(owner, thiefKey, _bytes(".thiefUntie0"), KnotVault.BadKey.selector);
        _untie(owner, mainKey, _bytes(".thiefUntie0"), KnotVault.BadSignature.selector);
        _untie(owner, "", _bytes(".untie0"), KnotVault.BadKey.selector);
    }

    function test_keyWithoutWalletIsRejected() public {
        _untie(thief, mainKey, _bytes(".untie0"), KnotVault.NotOwner.selector);
        _untie(newOwner, mainKey, _bytes(".untie0"), KnotVault.NotOwner.selector);
        _untie(address(factory), mainKey, _bytes(".untie0"), KnotVault.NotOwner.selector);
    }

    function test_oldOrFutureSignatureIsRejected() public {
        _untie(owner, mainKey, _bytes(".untie1"), KnotVault.BadSignature.selector);
        _untie(owner, mainKey, _bytes(".untie0"), 0);
        _untie(owner, mainKey, _bytes(".untie0"), KnotVault.BadSignature.selector);
    }

    function test_deadline() public {
        vm.warp(deadline + 1);
        _untie(owner, mainKey, _bytes(".untie0"), KnotVault.DeadlinePassed.selector);
        vm.warp(deadline);
        _untie(owner, mainKey, _bytes(".untie0"), 0);
    }

    function test_signatureForAnotherChainIsRejected() public {
        vm.chainId(46630);
        _untie(owner, mainKey, _bytes(".untie0"), KnotVault.BadSignature.selector);
        _badRecovery(keccak256(nextKey), newOwner, deadline, _bytes(".recover0"), KnotVault.BadSignature.selector);
    }

    function test_signatureForAnotherVaultIsRejected() public {
        // Same owner and main key, other recovery key: a second vault.
        vm.prank(owner);
        address second = factory.tie(token, amount, keccak256(mainKey), bytes32(uint256(recoveryKey) ^ 1));
        bytes memory sig = _bytes(".untie0");
        vm.prank(owner);
        vm.expectRevert(KnotVault.BadSignature.selector);
        KnotVault(second).untie(token, to, amount, deadline, mainKey, sig);

        // Same recovery key, other owner.
        basket.mint(thief, 1);
        vm.startPrank(thief);
        basket.approve(address(factory), 1);
        address third = factory.tie(token, 1, keccak256(mainKey), recoveryKey);
        bytes memory rec = _bytes(".recover0");
        vm.expectRevert(KnotVault.BadSignature.selector);
        KnotVault(third).startRecovery(keccak256(nextKey), newOwner, deadline, rec);
    }

    function test_untieRejectsZeroAndBadRecipients() public {
        bytes memory sig = _bytes(".untie0");
        vm.startPrank(owner);
        vm.expectRevert(KnotVault.ZeroAmount.selector);
        vault.untie(token, to, 0, deadline, mainKey, sig);
        vm.expectRevert(KnotVault.BadRecipient.selector);
        vault.untie(token, address(0), amount, deadline, mainKey, sig);
        vm.expectRevert(KnotVault.BadRecipient.selector);
        vault.untie(token, address(vault), amount, deadline, mainKey, sig);
    }

    /// A transfer that fails must not use up the signature.
    function test_failedTransferChangesNothing() public {
        basket.setPaused(true);
        _untie(owner, mainKey, _bytes(".untie0"), MockStock.Paused.selector);
        basket.setPaused(false);
        _untie(owner, mainKey, _bytes(".untie0"), 0);
    }

    function test_otherTokensCanLeaveToo() public {
        MockStock(stray).mint(address(vault), amount);
        bytes memory sig = _bytes(".untieStray0");
        _untie(owner, mainKey, sig, KnotVault.BadSignature.selector); // not valid for the basket
        vm.prank(owner);
        vault.untie(stray, to, amount, deadline, mainKey, sig);
        assertEq(MockStock(stray).balanceOf(to), amount);
        assertEq(basket.balanceOf(address(vault)), 2 * amount);
    }

    function testFuzz_anyChangedDetailIsRejected(address token_, address to_, uint256 amount_, uint256 deadline_)
        public
    {
        bytes memory sig = _bytes(".untie0");
        vm.assume(to_ != address(0) && to_ != address(vault) && amount_ != 0);
        deadline_ = bound(deadline_, block.timestamp, type(uint256).max);
        address[4] memory a = [token_, token, token, token];
        address[4] memory b = [to, to_, to, to];
        uint256[4] memory c = [amount, amount, amount_, amount];
        uint256[4] memory d = [deadline, deadline, deadline, deadline_];
        vm.startPrank(owner);
        for (uint256 i; i < 4; ++i) {
            if (a[i] == token && b[i] == to && c[i] == amount && d[i] == deadline) continue;
            vm.expectRevert(KnotVault.BadSignature.selector);
            vault.untie(a[i], b[i], c[i], d[i], mainKey, sig);
        }
    }

    function testFuzz_anyFlippedBitIsRejected(uint256 bit) public {
        bytes memory sig = _bytes(".untie0");
        uint256 k = bound(bit, 0, sig.length * 8 - 1);
        sig[k / 8] ^= bytes1(uint8(1 << (k % 8)));
        _untie(owner, mainKey, sig, KnotVault.BadSignature.selector);

        bytes memory key = _bytes(".mainKey");
        k = bound(bit, 0, key.length * 8 - 1);
        key[k / 8] ^= bytes1(uint8(1 << (k % 8)));
        _untie(owner, key, _bytes(".untie0"), KnotVault.BadKey.selector);

        bytes memory rec = _bytes(".recover0");
        k = bound(bit, 0, rec.length * 8 - 1);
        rec[k / 8] ^= bytes1(uint8(1 << (k % 8)));
        _badRecovery(keccak256(nextKey), newOwner, deadline, rec, KnotVault.BadSignature.selector);
    }

    // --------------------------------------------------------------- recovery

    function test_recoveryReplacesKeyAndWalletAfterThreeDays() public {
        _startRecovery(".recover0");
        uint256 readyAt = vm.getBlockTimestamp() + 3 days;
        vm.warp(readyAt - 1);
        vm.expectRevert(abi.encodeWithSelector(KnotVault.TooEarly.selector, readyAt));
        vault.finishRecovery();
        assertEq(vault.owner(), owner);

        vm.warp(readyAt);
        vm.prank(address(0x5E17)); // anyone may send this too
        vault.finishRecovery();
        assertEq(vault.owner(), newOwner);
        assertEq(vault.keyHash(), keccak256(nextKey));
        vm.expectRevert(KnotVault.NoRecovery.selector);
        vault.finishRecovery();

        // Old wallet, old key, and every mix of old and new are out.
        _untie(owner, mainKey, _bytes(".untie0"), KnotVault.NotOwner.selector);
        _untie(owner, nextKey, _bytes(".nextUntie0"), KnotVault.NotOwner.selector);
        _untie(newOwner, mainKey, _bytes(".untie0"), KnotVault.BadKey.selector);
        _untie(newOwner, nextKey, _bytes(".untie0"), KnotVault.BadSignature.selector);
        _untie(newOwner, nextKey, _bytes(".nextUntie0"), 0);
    }

    /// The recovery key was stolen: the owner can empty the vault during the wait.
    function test_untieWorksWhileARecoveryWaits() public {
        vm.prank(thief);
        vault.startRecovery(keccak256(_bytes(".thiefKey")), thief, deadline, _bytes(".thiefRecover0"));
        _untie(thief, _bytes(".thiefKey"), _bytes(".thiefUntie0"), KnotVault.NotOwner.selector);
        vm.warp(vm.getBlockTimestamp() + 2 days);
        // Starting another one does not cancel the signature the owner already made.
        _startRecovery(".recover1");
        _untie(owner, mainKey, _bytes(".untie0"), 0);
        _untie(owner, mainKey, _bytes(".untie1"), 0);
        assertEq(basket.balanceOf(address(vault)), 0);
    }

    function test_newerRecoveryReplacesTheOldOneAndRestartsTheWait() public {
        vault.startRecovery(keccak256(_bytes(".thiefKey")), thief, deadline, _bytes(".thiefRecover0"));
        vm.warp(vm.getBlockTimestamp() + 3 days - 1);
        _startRecovery(".recover1");
        vm.warp(vm.getBlockTimestamp() + 1);
        vm.expectPartialRevert(KnotVault.TooEarly.selector);
        vault.finishRecovery();
        vm.warp(vm.getBlockTimestamp() + 3 days);
        vault.finishRecovery();
        assertEq(vault.owner(), newOwner);
    }

    function test_recoverySignatureWorksOnce() public {
        _startRecovery(".recover0");
        vm.warp(vm.getBlockTimestamp() + 3 days);
        vault.finishRecovery();
        _badRecovery(keccak256(nextKey), newOwner, deadline, _bytes(".recover0"), KnotVault.BadSignature.selector);
    }

    function test_badRecoveriesAreRejected() public {
        bytes memory sig = _bytes(".recover0");
        bytes32 key = keccak256(nextKey);
        bytes4 bad = KnotVault.BadSignature.selector;
        _badRecovery(key, thief, deadline, sig, bad); // other wallet
        _badRecovery(keccak256(mainKey), newOwner, deadline, sig, bad); // other key
        _badRecovery(key, newOwner, deadline - 1, sig, bad); // other deadline
        _badRecovery(key, newOwner, deadline, _bytes(".recover1"), bad); // later number
        _badRecovery(key, newOwner, deadline, _bytes(".recoverNoContext0"), bad); // other context
        _badRecovery(key, newOwner, deadline, _bytes(".untie0"), bad); // the main key cannot do it
        _badRecovery(key, newOwner, deadline, "", bad);
        _badRecovery(0, newOwner, deadline, sig, KnotVault.BadKey.selector);
        _badRecovery(key, address(0), deadline, sig, KnotVault.BadRecipient.selector);
        _badRecovery(key, address(vault), deadline, sig, KnotVault.BadRecipient.selector);
        vm.expectRevert(KnotVault.NoRecovery.selector);
        vault.finishRecovery();
        vm.warp(deadline + 1);
        _badRecovery(key, newOwner, deadline, sig, KnotVault.DeadlinePassed.selector);
    }

    /// The check the web page runs before `tie`, against the same contracts the vault uses.
    function test_webCanTestBothKeysBeforeTying() public view {
        bytes32 d = vault.recoveryDigest(keccak256(nextKey), newOwner, 0, deadline);
        assertTrue(slhdsa.verify(recoveryKey, d, _bytes(".recover0")));
        assertFalse(slhdsa.verify(bytes32(uint256(recoveryKey) ^ 1), d, _bytes(".recover0")));
        assertEq(address(vault.slhdsa()), address(slhdsa));
        assertEq(address(vault.mldsa()), address(mldsa));
    }
}

/// Every call is its own transaction here, so the numbers include the fixed cost and the data.
/// forge-config: default.isolate = true
contract KnotGasReport is KnotSetup {
    uint256 constant TX_LIMIT = 32_000_000; // read on chain on 25 December 2026

    function _log(string memory what) internal {
        uint256 g = vm.lastFrameGas().gasTotalUsed;
        console2.log(what, g);
        assertLt(g, TX_LIMIT / 2, "too close to the limit of one transaction");
    }

    function test_gasReport() public {
        bytes memory u0 = _bytes(".untie0");
        bytes memory r0 = _bytes(".recover0");
        bytes32 key = keccak256(nextKey);
        basket.mint(newOwner, amount);
        vm.prank(newOwner);
        basket.approve(address(factory), amount);
        vm.prank(newOwner);
        factory.tie(token, amount, key, recoveryKey);
        _log("tie gas:");
        vm.prank(owner);
        vault.untie(token, to, amount, deadline, mainKey, u0);
        _log("untie gas:");
        vault.startRecovery(key, newOwner, deadline, r0);
        _log("startRecovery gas:");
        vm.warp(vm.getBlockTimestamp() + 3 days);
        vault.finishRecovery();
        _log("finishRecovery gas:");
    }
}
