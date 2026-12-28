// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";

/// Tests that share a block share one download of the chain state. Without FORK_BLOCK each test takes
/// the newest block, and the public node starts refusing requests. The node keeps only recent state,
/// so the block has to be recent as well. contracts/test-all.ps1 sets it.
abstract contract ForkBlock is Test {
    function _fork() internal {
        uint256 n = vm.envOr("FORK_BLOCK", uint256(0));
        if (n == 0) vm.createSelectFork("robinhood");
        else vm.createSelectFork("robinhood", n);
    }
}