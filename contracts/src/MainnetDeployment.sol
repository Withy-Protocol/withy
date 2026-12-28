// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MLDSAVerifier} from "mldsa-solidity/MLDSAVerifier.sol";
import {WithyBasket} from "./WithyBasket.sol";
import {WithyRouter, ISwapRouter02} from "./WithyRouter.sol";
import {RecoveryVerifier} from "./RecoveryVerifier.sol";
import {KnotFactory} from "./KnotFactory.sol";

/// @title Deploys all of Withy on Robinhood Chain in one transaction
/// @notice Remembers where everything is. It has no power over any of it, and neither has the deployer.
/// @dev The stocks, the pools and the exchange are written out here. Only the amounts per basket, the
///      supply cap and the name are chosen on the day. tools/web/prepare-mainnet.mjs works out the
///      amounts, and tools/web/check-mainnet.mjs checks the result on chain.
contract MainnetDeployment {
    address public constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address public constant SWAP_ROUTER = 0xCaf681a66D020601342297493863E78C959E5cb2;

    WithyBasket public immutable basket;
    WithyRouter public immutable router;
    KnotFactory public immutable knots;

    error WrongChain();

    /// @param units Raw amount of NVDA, GOOGL, MSFT, AMZN and IBM in one basket (1e18).
    constructor(string memory name, string memory symbol, uint256[] memory units, uint256 maxSupply) {
        if (block.chainid != 4663) revert WrongChain();

        address[] memory t = new address[](5);
        t[0] = 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC; // NVDA
        t[1] = 0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3; // GOOGL
        t[2] = 0xe93237C50D904957Cf27E7B1133b510C669c2e74; // MSFT
        t[3] = 0x12f190a9F9d7D37a250758b26824B97CE941bF54; // AMZN
        t[4] = 0x980dcf6766FA79f5Cf0c4AAdb3ab477ff15a9619; // IBM
        uint24[] memory f = new uint24[](5);
        (f[0], f[1], f[2], f[3], f[4]) = (500, 500, 3000, 3000, 3000);

        basket = new WithyBasket(name, symbol, t, units, maxSupply);
        router = new WithyRouter(basket, IERC20(USDG), ISwapRouter02(SWAP_ROUTER), f);
        // Without a key registry: keys are never registered, so there is less code to trust.
        knots = new KnotFactory(new MLDSAVerifier(address(0)), new RecoveryVerifier());
    }
}
