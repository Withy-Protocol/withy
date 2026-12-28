// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ForkBlock} from "./ForkBlock.sol";
import {MainnetDeployment} from "../src/MainnetDeployment.sol";
import {WithyBasket} from "../src/WithyBasket.sol";

/// The exact contract that will be deployed on mainnet, against real pools and Stock Tokens.
/// tools/web/test-mainnet.mjs runs the whole site on top of it, with real keys.
contract MainnetDeploymentForkTest is ForkBlock {
    uint256[] u;

    function setUp() public {
        u = [uint256(213523131672597864), 86066192943089961, 42971845672429743, 73018248175182481, 17494839572418783];
    }

    function test_refusesOtherChains() public {
        vm.chainId(46630);
        vm.expectRevert(MainnetDeployment.WrongChain.selector);
        new MainnetDeployment("n", "s", u, 1e18);
    }

    /// forge-config: default.isolate = true
    function test_fork_fitsInOneTransactionAndIsWiredCorrectly() public {
        _fork();
        assertLe(type(MainnetDeployment).creationCode.length + 512, 49152, "creation code is too large");
        MainnetDeployment d = new MainnetDeployment("n", "s", u, 10e18);
        uint256 g = vm.lastFrameGas().gasTotalUsed;
        console2.log("mainnet deployment gas:", g);
        assertLt(g, 30_000_000);

        WithyBasket b = d.basket();
        assertEq(b.maxSupply(), 10e18);
        assertEq(b.units(), u);
        assertEq(address(d.router().basket()), address(b));
        assertEq(address(d.router().usdg()), d.USDG());
        string[5] memory want = ["NVDA", "GOOGL", "MSFT", "AMZN", "IBM"];
        for (uint256 i; i < 5; ++i) {
            assertEq(WithyBasket(b.tokens()[i]).symbol(), want[i]);
        }
        assertEq(d.knots().implementation().owner(), address(0));
    }

    function test_fork_rejectsBadAmounts() public {
        _fork();
        u[3] = 0;
        vm.expectRevert(WithyBasket.BadConfig.selector);
        new MainnetDeployment("n", "s", u, 10e18);
        u.pop();
        vm.expectRevert(WithyBasket.BadConfig.selector);
        new MainnetDeployment("n", "s", u, 10e18);
    }
}
