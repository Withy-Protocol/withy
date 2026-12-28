// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {TestnetDeployment, TestToken} from "../src/testnet/TestnetDeployment.sol";
import {WithyBasket} from "../src/WithyBasket.sol";
import {WithyRouter} from "../src/WithyRouter.sol";

contract TestnetDeploymentTest is Test {
    function test_refusesMainnet() public {
        vm.chainId(4663);
        vm.expectRevert(TestnetDeployment.NotOnMainnet.selector);
        new TestnetDeployment();
    }

    /// forge-config: default.isolate = true
    function test_fitsInOneTransaction() public {
        assertLe(type(TestnetDeployment).creationCode.length, 49152, "creation code is too large");
        new TestnetDeployment();
        uint256 g = vm.lastFrameGas().gasTotalUsed;
        console2.log("creation code bytes:", type(TestnetDeployment).creationCode.length);
        console2.log("deployment gas:", g);
        assertLt(g, 30_000_000);
    }

    function test_weaveAndRedeemWithTestTokens() public {
        TestnetDeployment d = new TestnetDeployment();
        (WithyBasket b, WithyRouter r, TestToken usdg) = (d.basket(), d.router(), d.exchange().usdg());
        usdg.faucet();
        usdg.approve(address(r), 250e6);
        uint256 spent = r.weave(2.4e18, 250e6, block.timestamp);
        assertApproxEqAbs(spent, 240e6, 1e6);
        b.redeem(2.4e18, address(this));
        address[] memory t = b.tokens();
        assertEq(TestToken(t[0]).balanceOf(address(this)), b.units()[0] * 24 / 10);
        vm.expectRevert(TestToken.NotAllowed.selector);
        TestToken(t[0]).faucet();
        vm.expectRevert(TestToken.NotAllowed.selector);
        TestToken(t[0]).mint(address(this), 1);
    }
}
