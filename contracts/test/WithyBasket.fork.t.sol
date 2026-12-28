// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ForkBlock} from "./ForkBlock.sol";
import {WithyBasket} from "../src/WithyBasket.sol";

interface IStockIssuer {
    function pause() external;
    function unpause() external;
    function adminBurn(address from, uint256 amount) external;
    function blockAccounts(address[] calldata accounts) external;
    function hasRole(bytes32 role, address account) external view returns (bool);
}

/// The real Stock Tokens on a local copy of Robinhood Chain mainnet. Nothing is sent to the network.
/// Needs internet. Offline: forge test --no-match-path "test/*.fork.t.sol"
contract WithyBasketForkTest is ForkBlock {
    // Beacon and access registry in one. The role holders were read on chain on 25 December 2026.
    IStockIssuer constant REGISTRY = IStockIssuer(0xe10b6f6B275de231345c20D14Ab812db62151b00);
    address constant TOKEN_PAUSER = 0xFCcF56B674113d9C4eb0F9B3370930ceD9E6Ab23;
    address constant PAUSER = 0xe7BCB188254Bc6eBBfF63014DfED4cD4A024F22A;
    address constant ADMIN_BURNER = 0x957B6de6525C63349f7619743Ef1E0ad93cd74D4;
    address constant BLOCKER = 0x913cA87347391218e5De2C17c5A0AEba8B0b28fD;

    address[] t;
    uint256[] u;
    WithyBasket basket;
    address alice = makeAddr("withy fork alice");
    address fresh = makeAddr("withy fork fresh");

    function setUp() public {
        _fork();
        t = [
            0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC,
            0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3,
            0xe93237C50D904957Cf27E7B1133b510C669c2e74,
            0x12f190a9F9d7D37a250758b26824B97CE941bF54,
            0x980dcf6766FA79f5Cf0c4AAdb3ab477ff15a9619
        ];
        // The Uniswap pools, used here only as accounts that hold real tokens.
        address[5] memory pools = [
            0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3,
            0x34D0dC122CF9A8Eb296fC5e0D3A233625D7d19b7,
            0xeb60bCD1D920ad6E102690CCFC6fB488899E1510,
            0x8AC92DA74AB5F3b1d024Dc1943Ad7e15Dc4179Ef,
            0x8cD848ce18b829C5c769AFf27164078bB52e0E97
        ];
        u = [uint256(213523131672597864), 86066192943089961, 42971845672429743, 73018248175182481, 17494839572418783];
        basket = new WithyBasket("Test Basket", "TEST", t, u, 100e18);
        for (uint256 i; i < 5; ++i) {
            vm.prank(pools[i]);
            IERC20(t[i]).transfer(alice, 11 * u[i]);
            vm.prank(alice);
            IERC20(t[i]).approve(address(basket), type(uint256).max);
        }
        vm.prank(alice);
        basket.mint(10e18, alice);
    }

    function test_fork_mintAndRedeemRealStocks() public {
        vm.prank(alice);
        basket.redeem(10e18, fresh);
        for (uint256 i; i < 5; ++i) {
            assertEq(IERC20(t[i]).balanceOf(fresh), 10 * u[i]);
            assertEq(IERC20(t[i]).balanceOf(address(basket)), 0);
        }
    }

    function test_fork_onePausedStock() public {
        vm.prank(TOKEN_PAUSER);
        IStockIssuer(t[0]).pause();
        vm.startPrank(alice);
        vm.expectRevert();
        basket.redeem(1e18, fresh);
        basket.redeemSkipping(1e18, fresh, 1);
        vm.stopPrank();
        assertEq(IERC20(t[1]).balanceOf(fresh), u[1]);

        vm.prank(TOKEN_PAUSER);
        IStockIssuer(t[0]).unpause();
        vm.prank(fresh);
        assertEq(basket.claim(t[0], fresh), u[0]);
    }

    function test_fork_everythingPaused() public {
        vm.prank(PAUSER);
        REGISTRY.pause();
        vm.startPrank(alice);
        vm.expectRevert();
        basket.redeemSkipping(1e18, fresh, 1);
        basket.redeemSkipping(1e18, fresh, 31);
        vm.stopPrank();
        vm.prank(PAUSER);
        REGISTRY.unpause();
        vm.startPrank(fresh);
        for (uint256 i; i < 5; ++i) {
            assertEq(basket.claim(t[i], fresh), u[i]);
        }
    }

    function test_fork_blockedUserRedeemsToAnotherAddress() public {
        address[] memory who = new address[](1);
        who[0] = alice;
        vm.prank(BLOCKER);
        REGISTRY.blockAccounts(who);
        vm.startPrank(alice);
        vm.expectRevert();
        basket.redeem(1e18, alice);
        basket.redeem(1e18, fresh);
        assertEq(IERC20(t[4]).balanceOf(fresh), u[4]);
    }

    /// Withy cannot fix this one. The test records what happens: nothing comes out, claims survive.
    function test_fork_blockedBasketHoldsEverythingAsClaims() public {
        address[] memory who = new address[](1);
        who[0] = address(basket);
        vm.prank(BLOCKER);
        REGISTRY.blockAccounts(who);
        vm.startPrank(alice);
        vm.expectRevert();
        basket.redeem(1e18, alice);
        basket.redeemSkipping(1e18, alice, 31);
        for (uint256 i; i < 5; ++i) {
            assertEq(basket.claims(t[i], alice), u[i]);
            vm.expectRevert();
            basket.claim(t[i], alice);
        }
    }

    function test_fork_issuerBurnsHalfOfOneStock() public {
        vm.prank(ADMIN_BURNER);
        IStockIssuer(t[3]).adminBurn(address(basket), 5 * u[3]);
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(WithyBasket.Underbacked.selector, t[3]));
        basket.mint(1e18, alice);
        basket.redeem(4e18, fresh);
        assertEq(IERC20(t[3]).balanceOf(fresh), 2 * u[3]);
        assertEq(IERC20(t[0]).balanceOf(fresh), 4 * u[0]);
        basket.redeem(6e18, fresh);
        assertEq(IERC20(t[3]).balanceOf(fresh), 5 * u[3]);
    }
}
