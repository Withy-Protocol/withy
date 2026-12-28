// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {WithyBasket} from "../src/WithyBasket.sol";
import {MockStock} from "./mocks/MockStock.sol";

/// Calls the basket in random order as three users, while the issuer pauses and (optionally) burns.
contract BasketHandler is Test {
    uint256 constant N = 3;
    uint256 public constant MAX = 1000e18;
    WithyBasket public basket;
    MockStock[] public s;
    address[] public users;
    bool immutable burns;
    mapping(string => uint256) public count;

    constructor(bool burns_) {
        burns = burns_;
        address[] memory t = new address[](N);
        uint256[] memory u = new uint256[](N);
        // Large, small with decimals, and a single raw unit: three very different roundings.
        (u[0], u[1], u[2]) = (213523131672597864, 1234567, 1);
        for (uint256 i; i < N; ++i) {
            s.push(new MockStock("S"));
            t[i] = address(s[i]);
        }
        basket = new WithyBasket("Test Basket", "TEST", t, u, MAX);
        for (uint256 k; k < 3; ++k) {
            address a = address(uint160(0xA11CE + k));
            users.push(a);
            for (uint256 i; i < N; ++i) {
                s[i].mint(a, 1e30);
                vm.prank(a);
                s[i].approve(address(basket), type(uint256).max);
            }
        }
    }

    function _state() internal view returns (uint256[N] memory b, uint256[N] memory l) {
        for (uint256 i; i < N; ++i) {
            b[i] = s[i].balanceOf(address(basket));
            l[i] = basket.liability(address(s[i]));
        }
    }

    /// Nobody leaving may lower the share of those who stay: balance / liability never falls.
    function _assertNobodyDiluted(uint256[N] memory b, uint256[N] memory l) internal view {
        (uint256[N] memory b2, uint256[N] memory l2) = _state();
        for (uint256 i; i < N; ++i) {
            assertGe(b2[i] * l[i], b[i] * l2[i], "someone else's share fell");
        }
    }

    function _amount(uint256 seed, uint256 max) internal pure returns (uint256) {
        // Half of the calls use tiny amounts, where rounding matters most.
        return seed % 2 == 0 ? bound(seed / 2, 1, max < 50 ? max : 50) : bound(seed / 2, 1, max);
    }

    function mint(uint256 who, uint256 to, uint256 amount) external {
        uint256 room = MAX - basket.totalSupply();
        if (room == 0) return;
        (uint256[N] memory b, uint256[N] memory l) = _state();
        for (uint256 i; i < N; ++i) {
            if (s[i].paused() || b[i] < l[i]) return;
        }
        vm.prank(users[who % 3]);
        basket.mint(_amount(amount, room), users[to % 3]);
        (b, l) = _state();
        for (uint256 i; i < N; ++i) {
            assertGe(b[i], l[i], "mint left the basket short");
        }
        count["mint"]++;
    }

    function redeem(uint256 who, uint256 to, uint256 amount, uint256 mask) external {
        address a = users[who % 3];
        uint256 max = basket.balanceOf(a);
        if (max == 0) return;
        mask %= 1 << N;
        for (uint256 i; i < N; ++i) {
            if (s[i].paused()) mask |= 1 << i;
        }
        (uint256[N] memory b, uint256[N] memory l) = _state();
        _leave(a, users[to % 3], _amount(amount, max), mask);
        _assertNobodyDiluted(b, l);
        count["redeem"]++;
    }

    /// Redeems. A refusal is only allowed for a stock that a burn left worth nothing, and skipping
    /// exactly that stock must then work.
    function _leave(address a, address to, uint256 amount, uint256 mask) internal {
        for (uint256 tries; tries <= N; ++tries) {
            vm.prank(a);
            try basket.redeemSkipping(amount, to, mask) {
                return;
            } catch (bytes memory e) {
                assertTrue(burns, "redeem refused without a burn");
                assertEq(bytes4(e), WithyBasket.NothingToPay.selector);
                uint256[] memory preview = basket.previewRedeem(amount);
                for (uint256 i; i < N; ++i) {
                    if (keccak256(e) != keccak256(abi.encodeWithSelector(WithyBasket.NothingToPay.selector, s[i]))) continue;
                    assertEq(preview[i], 0, "refused although there was something to pay");
                    assertEq(mask & (1 << i), 0, "refused for a skipped stock");
                    mask |= 1 << i;
                }
            }
        }
        fail("skipping did not help");
    }

    function claim(uint256 who, uint256 to, uint256 token) external {
        address a = users[who % 3];
        MockStock t = s[token % N];
        if (t.paused() || basket.claims(address(t), a) == 0) return;
        (uint256[N] memory b, uint256[N] memory l) = _state();
        vm.prank(a);
        try basket.claim(address(t), users[to % 3]) {
            _assertNobodyDiluted(b, l);
            count["claim"]++;
        } catch (bytes memory e) {
            // Only allowed when a burn made this claim worth nothing.
            assertTrue(burns);
            assertEq(bytes4(e), WithyBasket.NothingToClaim.selector);
        }
    }

    function transferBasket(uint256 from, uint256 to, uint256 amount) external {
        address a = users[from % 3];
        uint256 bal = basket.balanceOf(a);
        vm.prank(a);
        basket.transfer(users[to % 3], bound(amount, 0, bal));
    }

    function pause(uint256 token, bool v) external {
        s[token % N].setPaused(v);
    }

    function donate(uint256 token, uint256 amount) external {
        s[token % N].mint(address(basket), bound(amount, 0, 1e20));
    }

    function issuerBurn(uint256 token, uint256 amount) external {
        if (!burns) return;
        MockStock t = s[token % N];
        t.adminBurn(address(basket), bound(amount, 0, t.balanceOf(address(basket))));
        count["burn"]++;
    }

    function checkBooks() external view {
        for (uint256 i; i < N; ++i) {
            uint256 sum;
            for (uint256 k; k < 3; ++k) {
                sum += basket.claims(address(s[i]), users[k]);
            }
            assertEq(sum, basket.totalClaims(address(s[i])), "claims do not add up");
        }
        assertLe(basket.totalSupply(), MAX);
    }

    function checkBacked() external view {
        (uint256[N] memory b, uint256[N] memory l) = _state();
        for (uint256 i; i < N; ++i) {
            assertGe(b[i], l[i], "underbacked");
        }
    }

    /// Everyone can always leave, and afterwards nothing is owed.
    function everyoneLeaves() external {
        for (uint256 i; i < N; ++i) {
            s[i].setPaused(false);
        }
        for (uint256 k; k < 3; ++k) {
            uint256 bal = basket.balanceOf(users[k]);
            if (bal != 0) _leave(users[k], users[k], bal, 0);
            vm.startPrank(users[k]);
            for (uint256 i; i < N; ++i) {
                uint256 c = basket.claims(address(s[i]), users[k]);
                if (c == 0) continue;
                try basket.claim(address(s[i]), users[k]) returns (uint256 paid) {
                    if (!burns) assertEq(paid, c, "claim not paid in full");
                } catch {
                    assertTrue(burns, "claim failed without a burn");
                }
            }
            vm.stopPrank();
        }
        assertEq(basket.totalSupply(), 0);
    }
}

/// forge-config: default.invariant.runs = 128
/// forge-config: default.invariant.depth = 200
/// forge-config: default.invariant.fail-on-revert = true
contract BasketSolventInvariant is Test {
    BasketHandler h;

    function setUp() public virtual {
        h = new BasketHandler(false);
        targetContract(address(h));
        _select(address(h));
    }

    function _select(address a) internal {
        bytes4[] memory f = new bytes4[](7);
        f[0] = BasketHandler.mint.selector;
        f[1] = BasketHandler.redeem.selector;
        f[2] = BasketHandler.claim.selector;
        f[3] = BasketHandler.transferBasket.selector;
        f[4] = BasketHandler.pause.selector;
        f[5] = BasketHandler.donate.selector;
        f[6] = BasketHandler.issuerBurn.selector;
        targetSelector(FuzzSelector({addr: a, selectors: f}));
    }

    /// The main promise: always enough for the whole supply and every open claim.
    function invariant_alwaysBacked() public view virtual {
        h.checkBacked();
        h.checkBooks();
    }

    function afterInvariant() public {
        h.everyoneLeaves();
    }
}

/// forge-config: default.invariant.runs = 128
/// forge-config: default.invariant.depth = 200
/// forge-config: default.invariant.fail-on-revert = true
contract BasketBurnInvariant is BasketSolventInvariant {
    function setUp() public override {
        h = new BasketHandler(true);
        targetContract(address(h));
        _select(address(h));
    }

    /// With burns the basket can be short. What must still hold is checked in the handler: nobody's
    /// share falls because somebody else left.
    function invariant_alwaysBacked() public view override {
        h.checkBooks();
    }
}
