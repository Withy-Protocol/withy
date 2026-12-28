// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {WithyBasket} from "../src/WithyBasket.sol";
import {WithyRouter, ISwapRouter02, IUniswapV3Factory} from "../src/WithyRouter.sol";
import {ForkBlock} from "./ForkBlock.sol";
import {KnotBase} from "./KnotBase.sol";

/// The whole way a user goes, with real pools, real Stock Tokens and real post-quantum signatures, on
/// a local copy of Robinhood Chain mainnet: weave, tie, untie, redeem. Needs internet.
contract KnotForkTest is KnotBase, ForkBlock {
    IERC20 constant USDG = IERC20(0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168);
    address constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    IUniswapV3Factory constant FACTORY = IUniswapV3Factory(0x1f7d7550B1b028f7571E69A784071F0205FD2EfA);
    ISwapRouter02 constant SWAP = ISwapRouter02(address(uint160(0x00caf681a66d020601342297493863e78c959e5cb2)));

    function test_fork_weaveTieUntieRedeem() public {
        _fork();
        _loadAndDeploy();
        address[] memory t = new address[](5);
        t[0] = 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC;
        t[1] = 0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3;
        t[2] = 0xe93237C50D904957Cf27E7B1133b510C669c2e74;
        t[3] = 0x12f190a9F9d7D37a250758b26824B97CE941bF54;
        t[4] = 0x980dcf6766FA79f5Cf0c4AAdb3ab477ff15a9619;
        uint256[] memory u = new uint256[](5);
        (u[0], u[1], u[2]) = (213523131672597864, 86066192943089961, 42971845672429743);
        (u[3], u[4]) = (73018248175182481, 17494839572418783);
        uint24[] memory f = new uint24[](5);
        (f[0], f[1], f[2], f[3], f[4]) = (500, 500, 3000, 3000, 3000);
        // At the address the test signatures name.
        deployCodeTo("WithyBasket.sol:WithyBasket", abi.encode("Test Basket", "TEST", t, u, 100e18), token);
        WithyBasket basket = WithyBasket(token);
        WithyRouter router = new WithyRouter(basket, USDG, SWAP, f);

        vm.prank(FACTORY.getPool(address(USDG), WETH, 100));
        USDG.transfer(owner, 300e6);

        vm.startPrank(owner);
        USDG.approve(address(router), 300e6);
        router.weave(2 * amount, 300e6, block.timestamp);
        basket.approve(address(factory), 2 * amount);
        factory.tie(token, 2 * amount, keccak256(mainKey), recoveryKey);
        assertEq(basket.balanceOf(address(vault)), 2 * amount);
        vault.untie(token, to, amount, deadline, mainKey, _bytes(".untie0"));
        vm.stopPrank();

        vm.prank(to);
        basket.redeem(amount, to);
        for (uint256 i; i < 5; ++i) {
            assertEq(IERC20(t[i]).balanceOf(to), u[i]);
        }

        // The second half leaves through a recovery, to a new wallet and a new key.
        vault.startRecovery(keccak256(nextKey), newOwner, deadline, _bytes(".recover0"));
        vm.warp(block.timestamp + 3 days);
        vault.finishRecovery();
        assertEq(vault.owner(), newOwner);
        assertEq(basket.balanceOf(address(vault)), amount);
    }
}
