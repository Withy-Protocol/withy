// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ForkBlock} from "./ForkBlock.sol";
import {WithyBasket} from "../src/WithyBasket.sol";
import {WithyRouter, ISwapRouter02, IUniswapV3Factory} from "../src/WithyRouter.sol";

interface IQuoterV2 {
    struct QuoteExactOutputSingleParams {
        address tokenIn;
        address tokenOut;
        uint256 amount;
        uint24 fee;
        uint160 sqrtPriceLimitX96;
    }

    function quoteExactOutputSingle(QuoteExactOutputSingleParams memory p)
        external
        returns (uint256 amountIn, uint160, uint32, uint256);
}

interface IPool {
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool);
    function liquidity() external view returns (uint128);
}

interface IPausable {
    function pause() external;
    function adminBurn(address from, uint256 amount) external;
}

/// Real pools and real Stock Tokens on a local copy of Robinhood Chain mainnet. Needs internet.
abstract contract RouterForkBase is ForkBlock {
    IERC20 constant USDG = IERC20(0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168);
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    IUniswapV3Factory constant FACTORY = IUniswapV3Factory(0x1f7d7550B1b028f7571E69A784071F0205FD2EfA);
    ISwapRouter02 constant SWAP = ISwapRouter02(address(uint160(0x00caf681a66d020601342297493863e78c959e5cb2)));
    IQuoterV2 constant QUOTER = IQuoterV2(address(uint160(0x0033e885ed0ec9bf04ecfb19341582aadcb4c8a9e7)));
    address constant TOKEN_PAUSER = 0xFCcF56B674113d9C4eb0F9B3370930ceD9E6Ab23;
    address constant ADMIN_BURNER = 0x957B6de6525C63349f7619743Ef1E0ad93cd74D4;

    address[] t;
    uint256[] u;
    uint24[] f;
    WithyBasket basket;
    WithyRouter router;
    address alice = makeAddr("withy fork alice");

    function setUp() public {
        _fork();
        t = [
            0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC, // NVDA
            0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3, // GOOGL
            0xe93237C50D904957Cf27E7B1133b510C669c2e74, // MSFT
            0x12f190a9F9d7D37a250758b26824B97CE941bF54, // AMZN
            0x980dcf6766FA79f5Cf0c4AAdb3ab477ff15a9619 // IBM
        ];
        f = [500, 500, 3000, 3000, 3000];
        // About $100 per basket at 30/25/20/20/5, from the pool prices of 25 December 2026.
        u = [uint256(213523131672597864), 86066192943089961, 42971845672429743, 73018248175182481, 17494839572418783];
        basket = new WithyBasket("Test Basket", "TEST", t, u, 100e18);
        router = new WithyRouter(basket, USDG, SWAP, f);

        // The deepest WETH pool, used only as an account that holds real USDG.
        vm.prank(FACTORY.getPool(address(USDG), WETH, 100));
        USDG.transfer(alice, 100_000e6);
        vm.prank(alice);
        USDG.approve(address(router), type(uint256).max);
    }

    function _quote(uint256 baskets) internal returns (uint256 sum) {
        uint256[] memory need = basket.previewMint(baskets);
        for (uint256 i; i < 5; ++i) {
            (uint256 a,,,) = QUOTER.quoteExactOutputSingle(
                IQuoterV2.QuoteExactOutputSingleParams(address(USDG), t[i], need[i], f[i], 0)
            );
            sum += a;
        }
    }

    /// Value of raw amounts in USDG (6 decimals) at the current pool price, without fees.
    function _value(address token, uint24 fee, uint256 amount) internal view returns (uint256) {
        (uint160 p,,,,,,) = IPool(FACTORY.getPool(address(USDG), token, fee)).slot0();
        return address(USDG) < token
            ? Math.mulDiv(Math.mulDiv(amount, 1 << 96, p), 1 << 96, p)
            : Math.mulDiv(Math.mulDiv(amount, p, 1 << 96), p, 1 << 96);
    }

    function _assertRouterEmpty(WithyRouter r) internal view {
        assertEq(USDG.balanceOf(address(r)), 0, "router kept USDG");
        assertEq(USDG.allowance(address(r), address(SWAP)), 0, "router kept an approval");
        for (uint256 i; i < 5; ++i) {
            assertEq(IERC20(t[i]).balanceOf(address(r)), 0, "router kept stock");
            assertEq(IERC20(t[i]).allowance(address(r), address(basket)), 0, "router kept an approval");
        }
    }
}

contract WithyRouterForkTest is RouterForkBase {
    /// A failed weave must leave everything as it was.
    function _expectNothingMoved(WithyRouter r, uint256 baskets, uint256 max, uint256 deadline, bytes memory err)
        internal
    {
        uint256 usdgBefore = USDG.balanceOf(alice);
        uint256 supply = basket.totalSupply();
        vm.prank(alice);
        if (err.length == 0) vm.expectRevert();
        else vm.expectRevert(err);
        r.weave(baskets, max, deadline);
        assertEq(USDG.balanceOf(alice), usdgBefore);
        assertEq(basket.totalSupply(), supply);
        assertEq(basket.balanceOf(alice), 0);
        _assertRouterEmpty(r);
    }

    function test_fork_weaveThenRedeem() public {
        uint256[3] memory sizes = [uint256(0.1e18), 2.5e18, 50e18];
        for (uint256 k; k < 3; ++k) {
            uint256 quote = _quote(sizes[k]);
            uint256 before = USDG.balanceOf(alice);
            vm.prank(alice);
            uint256 spent = router.weave(sizes[k], quote * 101 / 100, block.timestamp);
            assertEq(spent, quote, "paid something else than the quote");
            assertEq(before - USDG.balanceOf(alice), spent, "unspent USDG did not come back");
            assertEq(basket.balanceOf(alice), sizes[k]);
            _assertRouterEmpty(router);

            address out = makeAddr(string.concat("out", vm.toString(k)));
            vm.prank(alice);
            basket.redeem(sizes[k], out);
            for (uint256 i; i < 5; ++i) {
                assertEq(IERC20(t[i]).balanceOf(out), sizes[k] * u[i] / 1e18);
            }
        }
    }

    function test_fork_exactMaximumIsEnoughAndOneLessIsNot() public {
        uint256 quote = _quote(2.5e18);
        _expectNothingMoved(router, 2.5e18, quote - 1, block.timestamp, "");
        vm.prank(alice);
        router.weave(2.5e18, quote, block.timestamp);
        assertEq(basket.balanceOf(alice), 2.5e18);
    }

    function test_fork_maxUsdgFarTooSmallOrZero() public {
        _expectNothingMoved(router, 2.5e18, 1e6, block.timestamp, "");
        _expectNothingMoved(router, 2.5e18, 0, block.timestamp, "");
    }

    /// Somebody buys ahead of the user and moves the price beyond the 1% the user accepted.
    function test_fork_priceMovedBeforeTheUser() public {
        uint256 quote = _quote(2.5e18);
        address whale = makeAddr("whale");
        vm.prank(FACTORY.getPool(address(USDG), WETH, 100));
        USDG.transfer(whale, 500_000e6);
        uint256 half = IERC20(t[1]).balanceOf(FACTORY.getPool(address(USDG), t[1], f[1])) / 2;
        vm.startPrank(whale);
        USDG.approve(address(SWAP), type(uint256).max);
        SWAP.exactOutputSingle(
            ISwapRouter02.ExactOutputSingleParams(address(USDG), t[1], f[1], whale, half, 500_000e6, 0)
        );
        vm.stopPrank();
        assertGt(_quote(2.5e18), quote * 101 / 100, "the price did not move enough to test this");
        _expectNothingMoved(router, 2.5e18, quote * 101 / 100, block.timestamp, "");
    }

    function test_fork_deadline() public {
        uint256 quote = _quote(1e18);
        bytes memory err = abi.encodeWithSelector(WithyRouter.DeadlinePassed.selector);
        _expectNothingMoved(router, 1e18, quote, block.timestamp - 1, err);
    }

    // The two tests below use 1% pools on purpose. Uniswap walks through the whole price range before
    // it gives up, and these pools have the fewest steps to download.

    function test_fork_emptyPool() public {
        uint24[] memory g = f;
        g[1] = 10000; // this GOOGL pool exists, but has no liquidity
        assertEq(IPool(FACTORY.getPool(address(USDG), t[1], 10000)).liquidity(), 0);
        WithyRouter r = new WithyRouter(basket, USDG, SWAP, g);
        vm.prank(alice);
        USDG.approve(address(r), type(uint256).max);
        _expectNothingMoved(r, 1e18, 10_000e6, block.timestamp, "");
    }

    function test_fork_moreThanThePoolHolds() public {
        address[] memory one = new address[](1);
        uint256[] memory unit = new uint256[](1);
        uint24[] memory g = new uint24[](1);
        (one[0], unit[0], g[0]) = (t[4], 1e18, 10000);
        WithyBasket big = new WithyBasket("Test Basket", "TEST", one, unit, 1e30);
        WithyRouter r = new WithyRouter(big, USDG, SWAP, g);
        uint256 held = IERC20(t[4]).balanceOf(FACTORY.getPool(address(USDG), t[4], 10000));
        assertGt(held, 0);
        vm.prank(alice);
        USDG.approve(address(r), type(uint256).max);
        _expectNothingMoved(r, held + 1, 100_000e6, block.timestamp, "");
        assertEq(big.totalSupply(), 0);
    }
    function test_fork_pausedStock() public {
        uint256 quote = _quote(1e18);
        vm.prank(TOKEN_PAUSER);
        IPausable(t[4]).pause(); // the last one, after four purchases already went through
        _expectNothingMoved(router, 1e18, quote * 2, block.timestamp, "");
    }

    function test_fork_basketRefusesToMint() public {
        _expectNothingMoved(
            router, 0, 1e6, block.timestamp, ""
        );
        uint256 quote = _quote(100e18);
        _expectNothingMoved(
            router,
            100e18 + 1,
            quote * 101 / 100,
            block.timestamp,
            abi.encodeWithSelector(WithyBasket.MaxSupplyExceeded.selector)
        );
    }

    function test_fork_underbackedBasket() public {
        address bob = makeAddr("withy fork bob");
        vm.prank(alice);
        USDG.transfer(bob, 1000e6);
        vm.startPrank(bob);
        USDG.approve(address(router), type(uint256).max);
        router.weave(1e18, 200e6, block.timestamp);
        vm.stopPrank();
        vm.prank(ADMIN_BURNER);
        IPausable(t[0]).adminBurn(address(basket), 1);
        _expectNothingMoved(
            router,
            1e18,
            200e6,
            block.timestamp,
            abi.encodeWithSelector(WithyBasket.Underbacked.selector, t[0])
        );
    }

    function test_fork_noApprovalOrNoMoney() public {
        vm.prank(alice);
        USDG.approve(address(router), 0);
        _expectNothingMoved(router, 1e18, 200e6, block.timestamp, "");
        vm.prank(alice);
        USDG.approve(address(router), type(uint256).max);
        _expectNothingMoved(router, 1e18, 100_001e6, block.timestamp, "");
    }

    /// USDG left in the router by mistake must not raise what the user can be charged.
    function test_fork_strayUsdgDoesNotLoosenTheLimit() public {
        uint256 quote = _quote(1e18);
        vm.prank(alice);
        USDG.transfer(address(router), 50e6);
        uint256 before = USDG.balanceOf(alice);
        vm.prank(alice);
        vm.expectRevert();
        router.weave(1e18, quote - 1, block.timestamp);
        assertEq(USDG.balanceOf(alice), before);

        vm.prank(alice);
        uint256 spent = router.weave(1e18, quote, block.timestamp);
        assertEq(spent, quote);
        _assertRouterEmpty(router);
    }

    function test_fork_deployRejectsBadConfig() public {
        vm.expectRevert(WithyRouter.BadConfig.selector);
        new WithyRouter(basket, USDG, SWAP, new uint24[](4));
        uint24[] memory g = f;
        g[2] = 123; // no such pool
        vm.expectRevert(WithyRouter.BadConfig.selector);
        new WithyRouter(basket, USDG, SWAP, g);
    }

    /// forge-config: default.fuzz.runs = 40
    function testFuzz_fork_anySize(uint256 baskets) public {
        // Raw stock amounts that cost less than a millionth of a dollar still have to work.
        baskets = baskets % 2 == 0 ? bound(baskets / 2, 1, 1e13) : bound(baskets / 2, 1e13, 100e18);
        uint256 quote = _quote(baskets);
        uint256 before = USDG.balanceOf(alice);
        vm.prank(alice);
        uint256 spent = router.weave(baskets, quote, block.timestamp);
        assertEq(before - USDG.balanceOf(alice), spent);
        assertLe(spent, quote);
        assertEq(basket.balanceOf(alice), baskets);
        for (uint256 i; i < 5; ++i) {
            assertGe(IERC20(t[i]).balanceOf(address(basket)), basket.liability(t[i]));
        }
        _assertRouterEmpty(router);
    }
}

/// Prints what a user pays on top of the stocks themselves. Each call is measured as its own
/// transaction, so the gas includes the fixed cost of a transaction.
/// forge-config: default.isolate = true
contract WithyRouterCostReport is RouterForkBase {
    function test_fork_costReport() public {
        uint256[3] memory usd = [uint256(10e6), 250e6, 5000e6];
        uint256 gasPrice = 0.02 gwei; // read on chain on 25 December 2026
        for (uint256 k; k < 3; ++k) {
            // Like the web page will do it: as many baskets as the amount buys.
            uint256 baskets = usd[k] * 1e18 / 100e6;
            baskets = baskets * usd[k] / _quote(baskets);
            uint256 value;
            for (uint256 i; i < 5; ++i) {
                value += _value(t[i], f[i], baskets * u[i] / 1e18);
            }
            uint256 snap = vm.snapshotState();
            uint256 quote = _quote(baskets);
            vm.prank(alice);
            uint256 spent = router.weave(baskets, quote * 101 / 100, block.timestamp);
            uint256 g1 = vm.lastFrameGas().gasTotalUsed;
            vm.prank(alice);
            basket.redeem(baskets, makeAddr("out"));
            uint256 g2 = vm.lastFrameGas().gasTotalUsed;
            vm.revertToState(snap);
            assertLt(spent - value, spent / 100, "costs more than 1%");

            console2.log("--- dollars:", usd[k] / 1e6);
            console2.log("baskets (1e18):", baskets);
            console2.log("USDG spent (1e6):", spent);
            console2.log("stocks at pool price (1e6):", value);
            console2.log("difference (1e6):", spent - value);
            console2.log("weave gas, and its cost (1e6):", g1, _value(WETH, 100, g1 * gasPrice));
            console2.log("redeem gas, and its cost (1e6):", g2, _value(WETH, 100, g2 * gasPrice));
        }
    }
}
