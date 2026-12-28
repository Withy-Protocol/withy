// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {WithyBasket} from "../src/WithyBasket.sol";
import {MockStock} from "./mocks/MockStock.sol";

contract WithyBasketTest is Test {
    uint256 constant MAX = 1000e18;

    WithyBasket basket;
    MockStock[] s;
    uint256[] u;
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");

    function setUp() public {
        string[5] memory n = ["NVDA", "GOOGL", "MSFT", "AMZN", "IBM"];
        // Deliberately not round numbers, so that rounding shows up.
        u = [uint256(213523131672597864), 86066192943089961, 42971845672429743, 73018248175182481, 17494839572418783];
        address[] memory t = new address[](5);
        for (uint256 i; i < 5; ++i) {
            s.push(new MockStock(n[i]));
            t[i] = address(s[i]);
        }
        basket = new WithyBasket("Test Basket", "TEST", t, u, MAX);
        _fund(alice);
        _fund(bob);
        _fund(carol);
    }

    function _fund(address who) internal {
        for (uint256 i; i < 5; ++i) {
            s[i].mint(who, 1e24);
            vm.prank(who);
            s[i].approve(address(basket), type(uint256).max);
        }
    }

    function _mint(address who, uint256 amount) internal {
        vm.prank(who);
        basket.mint(amount, who);
    }

    function _balances(address who) internal view returns (uint256[] memory b) {
        b = new uint256[](5);
        for (uint256 i; i < 5; ++i) {
            b[i] = s[i].balanceOf(who);
        }
    }

    function _assertBacked() internal view {
        for (uint256 i; i < 5; ++i) {
            assertGe(s[i].balanceOf(address(basket)), basket.liability(address(s[i])), "underbacked");
        }
    }

    // ------------------------------------------------------------- deployment

    function _deploy(address[] memory t, uint256[] memory v, uint256 max) internal {
        vm.expectRevert(WithyBasket.BadConfig.selector);
        new WithyBasket("x", "x", t, v, max);
    }

    function test_deployRejectsBadConfig() public {
        address[] memory t = new address[](2);
        uint256[] memory v = new uint256[](2);
        (t[0], t[1], v[0], v[1]) = (address(s[0]), address(s[1]), 1, 1);

        _deploy(t, v, 0);
        _deploy(new address[](0), new uint256[](0), 1);
        _deploy(t, new uint256[](1), 1);
        v[1] = 0;
        _deploy(t, v, 1); // zero amount
        v[1] = 1;
        t[1] = t[0];
        _deploy(t, v, 1); // same token twice
        t[1] = address(0xBEEF);
        _deploy(t, v, 1); // not a contract
    }

    function test_deployRejectsTooManyTokens() public {
        address[] memory t = new address[](21);
        uint256[] memory v = new uint256[](21);
        for (uint256 i; i < 21; ++i) {
            t[i] = address(new MockStock("X"));
            v[i] = 1;
        }
        _deploy(t, v, 1);
    }

    // ---------------------------------------------------------- mint, redeem

    function test_mintPullsPreviewedAmounts() public {
        uint256[] memory want = basket.previewMint(3e18);
        uint256[] memory before = _balances(alice);
        vm.prank(alice);
        basket.mint(3e18, bob);
        assertEq(basket.balanceOf(bob), 3e18);
        for (uint256 i; i < 5; ++i) {
            assertEq(before[i] - s[i].balanceOf(alice), want[i]);
            assertEq(s[i].balanceOf(address(basket)), want[i]);
        }
    }

    function test_redeemSendsPreviewedAmounts() public {
        _mint(alice, 3e18);
        uint256[] memory want = basket.previewRedeem(1e18);
        vm.prank(alice);
        uint256[] memory paid = basket.redeem(1e18, makeAddr("fresh"));
        assertEq(basket.totalSupply(), 2e18);
        for (uint256 i; i < 5; ++i) {
            assertEq(paid[i], want[i]);
            assertEq(want[i], u[i]);
            assertEq(s[i].balanceOf(makeAddr("fresh")), u[i]);
        }
    }

    function test_zeroAndBadRecipientsAreRejected() public {
        _mint(alice, 1e18);
        vm.startPrank(alice);
        vm.expectRevert(WithyBasket.ZeroAmount.selector);
        basket.mint(0, alice);
        vm.expectRevert(WithyBasket.ZeroAmount.selector);
        basket.redeem(0, alice);
        address[2] memory bad = [address(0), address(basket)];
        for (uint256 i; i < 2; ++i) {
            vm.expectRevert(WithyBasket.BadRecipient.selector);
            basket.mint(1, bad[i]);
            vm.expectRevert(WithyBasket.BadRecipient.selector);
            basket.redeem(1, bad[i]);
            vm.expectRevert(WithyBasket.BadRecipient.selector);
            basket.redeemSkipping(1, bad[i], 1);
            vm.expectRevert(WithyBasket.BadRecipient.selector);
            basket.claim(address(s[0]), bad[i]);
        }
    }

    function test_maxSupply() public {
        _mint(alice, MAX - 1);
        vm.startPrank(bob);
        vm.expectRevert(WithyBasket.MaxSupplyExceeded.selector);
        basket.mint(2, bob);
        vm.expectRevert(WithyBasket.MaxSupplyExceeded.selector);
        basket.mint(type(uint256).max, bob);
        basket.mint(1, bob);
        assertEq(basket.totalSupply(), MAX);
    }

    function test_cannotRedeemMoreThanOwned() public {
        _mint(alice, 1e18);
        _mint(bob, 1e18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, alice, 1e18, 1e18 + 1));
        basket.redeem(1e18 + 1, alice);
    }

    function test_mintFailsWholeIfOneStockIsMissing() public {
        vm.prank(alice);
        s[4].approve(address(basket), 0);
        uint256[] memory before = _balances(alice);
        vm.prank(alice);
        vm.expectRevert();
        basket.mint(1e18, alice);
        assertEq(_balances(alice), before);
        assertEq(basket.totalSupply(), 0);
    }

    function test_mintRejectsTokenThatDeliversLess() public {
        s[2].setFee(1);
        uint256 need = basket.previewMint(1e18)[2];
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(WithyBasket.WrongAmountReceived.selector, address(s[2]), need, need - 1)
        );
        basket.mint(1e18, alice);
    }

    // --------------------------------------------------------------- rounding

    function test_oneWeiMintStillPaysForEveryStock() public {
        uint256[] memory a = basket.previewMint(1);
        for (uint256 i; i < 5; ++i) {
            assertEq(a[i], 1);
        }
        _mint(alice, 1);
        vm.prank(alice);
        uint256[] memory paid = basket.redeem(1, alice);
        for (uint256 i; i < 5; ++i) {
            assertEq(paid[i], 0);
        }
    }

    function testFuzz_roundTripNeverProfits(uint256 amount) public {
        amount = bound(amount, 1, MAX);
        uint256[] memory before = _balances(alice);
        _mint(alice, amount);
        vm.prank(alice);
        basket.redeem(amount, alice);
        for (uint256 i; i < 5; ++i) {
            assertLe(s[i].balanceOf(alice), before[i]);
            assertGe(s[i].balanceOf(alice) + 1, before[i]); // and costs at most one unit
        }
    }

    function testFuzz_splittingNeverProfits(uint256 amount, uint256 parts) public {
        amount = bound(amount, 100, MAX - 7e18 - 3); // leaves room for bob's baskets
        parts = bound(parts, 1, 20);
        uint256[] memory before = _balances(alice);
        _mint(bob, 7e18 + 3);
        _mint(alice, amount);
        for (uint256 i; i < parts; ++i) {
            uint256 left = basket.balanceOf(alice);
            uint256 x = i == parts - 1 ? left : left / (parts - i);
            if (x == 0) continue;
            vm.prank(alice);
            basket.redeem(x, alice);
        }
        for (uint256 i; i < 5; ++i) {
            assertLe(s[i].balanceOf(alice), before[i]);
        }
        _assertBacked();
    }

    // -------------------------------------------------- issuer pauses, blocks

    function test_pausedStockStopsPlainRedeemButNotSkipping() public {
        _mint(alice, 2e18);
        s[1].setPaused(true);

        vm.startPrank(alice);
        vm.expectRevert(MockStock.Paused.selector);
        basket.redeem(2e18, carol);
        assertEq(basket.balanceOf(alice), 2e18);

        uint256[] memory before = _balances(carol);
        basket.redeemSkipping(2e18, carol, 1 << 1);
        vm.stopPrank();
        for (uint256 i; i < 5; ++i) {
            assertEq(s[i].balanceOf(carol) - before[i], i == 1 ? 0 : 2 * u[i]);
        }
        assertEq(basket.claims(address(s[1]), carol), 2 * u[1]);
        assertEq(basket.totalClaims(address(s[1])), 2 * u[1]);
        _assertBacked();

        vm.startPrank(carol);
        vm.expectRevert(MockStock.Paused.selector);
        basket.claim(address(s[1]), carol);
        assertEq(basket.claims(address(s[1]), carol), 2 * u[1], "a failed claim stays open");

        s[1].setPaused(false);
        assertEq(basket.claim(address(s[1]), carol), 2 * u[1]);
        assertEq(s[1].balanceOf(carol) - before[1], 2 * u[1]);
        assertEq(basket.totalClaims(address(s[1])), 0);
        vm.expectRevert(WithyBasket.NothingToClaim.selector);
        basket.claim(address(s[1]), carol);
    }

    function test_pausedStockStopsMint() public {
        s[3].setPaused(true);
        vm.prank(alice);
        vm.expectRevert(MockStock.Paused.selector);
        basket.mint(1e18, alice);
    }

    function test_skippingWorksEvenIfStockFailsOnEveryCall() public {
        _mint(alice, 1e18);
        s[0].setDead(true);
        vm.startPrank(alice);
        vm.expectRevert(MockStock.Dead.selector);
        basket.redeem(1e18, alice);
        basket.redeemSkipping(1e18, alice, 1);
        assertEq(basket.claims(address(s[0]), alice), u[0]);
    }

    function test_allStocksPausedStillLeavesEveryClaim() public {
        _mint(alice, 1e18);
        for (uint256 i; i < 5; ++i) {
            s[i].setPaused(true);
        }
        vm.prank(alice);
        basket.redeemSkipping(1e18, alice, 31);
        for (uint256 i; i < 5; ++i) {
            s[i].setPaused(false);
            vm.prank(alice);
            assertEq(basket.claim(address(s[i]), alice), u[i]);
        }
    }

    function test_blockedUserCanRedeemAndClaimToAnotherAddress() public {
        _mint(alice, 2e18);
        address fresh = makeAddr("fresh");
        for (uint256 i; i < 5; ++i) {
            s[i].setBlocked(alice, true);
        }
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(MockStock.Blocked.selector, alice));
        basket.redeem(1e18, alice);
        basket.redeem(1e18, fresh);
        assertEq(s[0].balanceOf(fresh), u[0]);

        basket.redeemSkipping(1e18, alice, 31);
        vm.expectRevert(abi.encodeWithSelector(MockStock.Blocked.selector, alice));
        basket.claim(address(s[0]), alice);
        basket.claim(address(s[0]), fresh);
        assertEq(s[0].balanceOf(fresh), 2 * u[0]);
    }

    function test_onlyTheAccountWithTheClaimCanCollect() public {
        _mint(alice, 1e18);
        vm.prank(alice);
        basket.redeemSkipping(1e18, carol, 1);
        vm.prank(alice);
        vm.expectRevert(WithyBasket.NothingToClaim.selector);
        basket.claim(address(s[0]), alice);
        vm.prank(carol);
        basket.claim(address(s[0]), carol);
    }

    function test_badSkipMaskAndUnknownToken() public {
        _mint(alice, 1e18);
        vm.startPrank(alice);
        vm.expectRevert(WithyBasket.BadSkipMask.selector);
        basket.redeemSkipping(1e18, alice, 1 << 5);
        vm.expectRevert(abi.encodeWithSelector(WithyBasket.UnknownToken.selector, address(1)));
        basket.claim(address(1), alice);
        vm.expectRevert(abi.encodeWithSelector(WithyBasket.UnknownToken.selector, address(1)));
        basket.liability(address(1));
    }

    // ---------------------------------------------- issuer burns the holdings

    function test_burnIsSharedEquallyWhoeverLeavesFirst() public {
        _mint(alice, 10e18);
        _mint(bob, 10e18);
        vm.prank(bob);
        basket.redeemSkipping(5e18, bob, 1); // a claim on stock 0 shares the loss as well
        s[0].adminBurn(address(basket), s[0].balanceOf(address(basket)) / 2);

        uint256 a0 = s[0].balanceOf(alice);
        uint256 b0 = s[0].balanceOf(bob);
        vm.prank(alice);
        uint256[] memory paid = basket.redeem(10e18, alice);
        assertApproxEqAbs(s[0].balanceOf(alice) - a0, 5 * u[0], 2);
        assertEq(paid[1], 10 * u[1], "other stocks are untouched");

        vm.startPrank(bob);
        basket.redeem(5e18, bob);
        assertApproxEqAbs(s[0].balanceOf(bob) - b0, 5 * u[0] / 2, 2);
        basket.claim(address(s[0]), bob);
        assertApproxEqAbs(s[0].balanceOf(bob) - b0, 5 * u[0], 2);
    }

    function test_mintIsRejectedWhileUnderbackedAndReopensWhenRefilled() public {
        _mint(alice, 10e18);
        s[4].adminBurn(address(basket), 1);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(WithyBasket.Underbacked.selector, address(s[4])));
        basket.mint(1e18, bob);
        s[4].mint(address(basket), 1);
        _mint(bob, 1e18);
        _assertBacked();
    }

    function test_openClaimsAloneAlsoCountAsUnderbacked() public {
        _mint(alice, 1e18);
        vm.prank(alice);
        basket.redeemSkipping(1e18, alice, 1);
        assertEq(basket.totalSupply(), 0);
        s[0].adminBurn(address(basket), 1);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(WithyBasket.Underbacked.selector, address(s[0])));
        basket.mint(1e18, bob);
    }

    function test_everythingBurnedKeepsTheClaimOpen() public {
        _mint(alice, 1e18);
        vm.startPrank(alice);
        basket.redeemSkipping(1e18, alice, 1);
        s[0].adminBurn(address(basket), s[0].balanceOf(address(basket)));
        vm.expectRevert(WithyBasket.NothingToClaim.selector);
        basket.claim(address(s[0]), alice);
        s[0].mint(address(basket), u[0]);
        assertEq(basket.claim(address(s[0]), alice), u[0]);
    }

    function test_redeemNeverGivesUpAStockForNothing() public {
        _mint(alice, 10e18);
        _mint(bob, 10e18);
        uint256 held = s[0].balanceOf(address(basket));
        s[0].adminBurn(address(basket), held);
        uint256[] memory before = _balances(alice);

        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(WithyBasket.NothingToPay.selector, address(s[0])));
        basket.redeem(10e18, alice);
        vm.expectRevert(abi.encodeWithSelector(WithyBasket.NothingToPay.selector, address(s[0])));
        basket.redeemSkipping(10e18, alice, 2); // skipping another stock does not help
        assertEq(basket.balanceOf(alice), 10e18, "nothing was burned");

        basket.redeemSkipping(10e18, alice, 1);
        assertEq(basket.claims(address(s[0]), alice), 10 * u[0]);
        for (uint256 i = 1; i < 5; ++i) {
            assertEq(s[i].balanceOf(alice) - before[i], 10 * u[i], "the others are paid in full");
        }
        s[0].mint(address(basket), held); // the issuer restores the balance
        assertEq(basket.claim(address(s[0]), alice), 10 * u[0]);
        vm.stopPrank();
        vm.prank(bob);
        assertEq(basket.redeem(10e18, bob)[0], 10 * u[0], "bob lost nothing either");
    }

    /// A share too small to be worth one raw unit was never owed, so it does not block a redeem.
    function test_dustWithoutAnyShareCanStillBeRedeemed() public {
        _mint(alice, 1e18);
        vm.prank(alice);
        uint256[] memory paid = basket.redeem(1, alice);
        for (uint256 i; i < 5; ++i) {
            assertEq(paid[i], 0);
        }
    }

    function test_directTransfersChangeNobodysShare() public {
        _mint(alice, 1e18);
        s[0].mint(address(basket), 500e18);
        assertEq(basket.previewRedeem(1e18)[0], u[0]);
        assertEq(basket.previewMint(1e18)[0], u[0]);
    }

    function testFuzz_burnOrderDoesNotMatter(uint256 a, uint256 b, uint256 burnBps) public {
        a = bound(a, 1e12, MAX / 2);
        b = bound(b, 1e12, MAX / 2);
        burnBps = bound(burnBps, 1, 9999); // a full burn is refused, see test_redeemNeverGivesUpAStockForNothing
        _mint(alice, a);
        _mint(bob, b);
        s[2].adminBurn(address(basket), s[2].balanceOf(address(basket)) * burnBps / 10000);

        uint256 aliceFirst = basket.previewRedeem(a)[2];
        uint256 bobFirst = basket.previewRedeem(b)[2];
        vm.prank(alice);
        assertEq(basket.redeem(a, alice)[2], aliceFirst);
        vm.prank(bob);
        uint256 bobSecond = basket.redeem(b, bob)[2];
        assertGe(bobSecond, bobFirst, "leaving second cost something");
        assertLe(bobSecond, bobFirst + 2, "leaving second gained something");
    }

    // -------------------------------------------------------------- callbacks

    function test_callbacksCannotReenter() public {
        _mint(alice, 10e18);
        vm.prank(alice);
        basket.transfer(address(s[0]), 2e18);
        // The stock itself holds baskets and a claim, so only the guard can stop these calls.
        vm.prank(address(s[0]));
        basket.redeemSkipping(1e18, address(s[0]), 2);

        bytes[4] memory calls = [
            abi.encodeCall(basket.redeem, (1e18, address(s[0]))),
            abi.encodeCall(basket.redeemSkipping, (1e18, address(s[0]), 31)),
            abi.encodeCall(basket.claim, (address(s[1]), address(s[0]))),
            abi.encodeCall(basket.mint, (1, address(s[0])))
        ];
        for (uint256 i; i < 4; ++i) {
            s[0].setHook(address(basket), calls[i]);
            vm.prank(alice);
            basket.redeem(1e18, alice);
            _assertHookWasStopped();
            _mint(alice, 1e18);
            _assertHookWasStopped();
        }
        // Without the outer call the same call works, so the test above means something.
        vm.prank(address(s[0]));
        (bool ok,) = address(basket).call(calls[2]);
        assertTrue(ok);
        _assertBacked();
    }

    function _assertHookWasStopped() internal view {
        assertFalse(s[0].hookSucceeded());
        assertEq(bytes4(s[0].hookResult()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
    }
}
