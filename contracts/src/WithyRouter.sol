// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {WithyBasket} from "./WithyBasket.sol";

/// The parts of Uniswap's SwapRouter02 and v3 factory that are used here.
interface ISwapRouter02 {
    struct ExactOutputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountOut;
        uint256 amountInMaximum;
        uint160 sqrtPriceLimitX96;
    }

    function exactOutputSingle(ExactOutputSingleParams calldata params) external payable returns (uint256 amountIn);
    function factory() external view returns (address);
}

interface IUniswapV3Factory {
    function getPool(address a, address b, uint24 fee) external view returns (address);
}

/// @title Buys every stock of one basket with USDG and mints the basket, in one transaction
/// @notice Holds nothing between transactions and has no owner. The pools are fixed at deployment. If
///         liquidity moves elsewhere, a new router can be deployed for the same basket.
contract WithyRouter is ReentrancyGuard {
    using SafeERC20 for IERC20;

    WithyBasket public immutable basket;
    IERC20 public immutable usdg;
    ISwapRouter02 public immutable swapRouter;

    address[] private _tokens;
    uint24[] private _fees;

    event Woven(address indexed account, uint256 baskets, uint256 usdgSpent);

    error BadConfig();
    error DeadlinePassed();

    /// @param fees_ Uniswap v3 fee tier of the USDG pool to use for each stock, in the order of
    ///              `basket.tokens()`.
    constructor(WithyBasket basket_, IERC20 usdg_, ISwapRouter02 swapRouter_, uint24[] memory fees_) {
        address[] memory t = basket_.tokens();
        if (t.length != fees_.length) revert BadConfig();
        IUniswapV3Factory factory = IUniswapV3Factory(swapRouter_.factory());
        for (uint256 i; i < t.length; ++i) {
            if (factory.getPool(address(usdg_), t[i], fees_[i]) == address(0)) revert BadConfig();
        }
        basket = basket_;
        usdg = usdg_;
        swapRouter = swapRouter_;
        _tokens = t;
        _fees = fees_;
    }

    /// @notice Buys exactly what `baskets` need and mints them to the caller. Takes `maxUsdg` first and
    ///         returns what was not spent. If any step fails, the whole transaction is undone.
    /// @param maxUsdg The most the caller is willing to pay in total. This is the only protection
    ///                against a moving price, so it should be close to a fresh quote.
    /// @return spent USDG paid to the pools, their fees included.
    function weave(uint256 baskets, uint256 maxUsdg, uint256 deadline) external nonReentrant returns (uint256 spent) {
        if (block.timestamp > deadline) revert DeadlinePassed();

        usdg.safeTransferFrom(msg.sender, address(this), maxUsdg);
        usdg.forceApprove(address(swapRouter), maxUsdg);

        uint256[] memory need = basket.previewMint(baskets);
        for (uint256 i; i < need.length; ++i) {
            address t = _tokens[i];
            spent += swapRouter.exactOutputSingle(
                ISwapRouter02.ExactOutputSingleParams({
                    tokenIn: address(usdg),
                    tokenOut: t,
                    fee: _fees[i],
                    recipient: address(this),
                    amountOut: need[i],
                    amountInMaximum: maxUsdg - spent,
                    sqrtPriceLimitX96: 0
                })
            );
            IERC20(t).forceApprove(address(basket), need[i]);
        }

        basket.mint(baskets, msg.sender);

        usdg.forceApprove(address(swapRouter), 0);
        uint256 left = usdg.balanceOf(address(this));
        if (left != 0) usdg.safeTransfer(msg.sender, left);
        emit Woven(msg.sender, baskets, spent);
    }

    /// @notice Uniswap v3 fee tier used for each stock, in the order of `basket.tokens()`.
    function fees() external view returns (uint24[] memory) {
        return _fees;
    }
}
