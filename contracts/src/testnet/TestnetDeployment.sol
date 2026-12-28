// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {MLDSAVerifier} from "mldsa-solidity/MLDSAVerifier.sol";
import {WithyBasket} from "../WithyBasket.sol";
import {WithyRouter, ISwapRouter02} from "../WithyRouter.sol";
import {RecoveryVerifier} from "../RecoveryVerifier.sol";
import {KnotFactory} from "../KnotFactory.sol";

// TESTNET ONLY. Pretend tokens and a pretend exchange. The basket, the router, the vault and both
// verifiers deployed below are the real Withy contracts, unchanged.

/// A token without value. The exchange creates it, and anyone can take some if `open` is set.
contract TestToken is ERC20 {
    address public immutable exchange;
    bool public immutable open;
    uint8 private immutable _decimals;

    error NotAllowed();

    constructor(string memory symbol_, uint8 decimals_, bool open_)
        ERC20(string.concat("Withy test ", symbol_, " (no value)"), symbol_)
    {
        (exchange, _decimals, open) = (msg.sender, decimals_, open_);
    }

    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    function mint(address to, uint256 amount) external {
        if (msg.sender != exchange) revert NotAllowed();
        _mint(to, amount);
    }

    /// Gives the caller 1,000 tokens.
    function faucet() external {
        if (!open) revert NotAllowed();
        _mint(msg.sender, 1000 * 10 ** _decimals);
    }
}

/// Stands in for Uniswap's factory, router and quoter, at fixed prices plus the pool fee.
contract TestExchange {
    TestToken public immutable usdg;
    TestToken[] internal _tokens;
    mapping(address token => mapping(uint24 fee => uint256)) public price; // USDG (1e6) for 1e18

    struct QuoteExactOutputSingleParams {
        address tokenIn;
        address tokenOut;
        uint256 amount;
        uint24 fee;
        uint160 sqrtPriceLimitX96;
    }

    error NoPool();
    error TooMuchRequested();

    constructor(string[] memory symbols, uint256[] memory prices, uint24[] memory fees) {
        usdg = new TestToken("tUSDG", 6, true);
        for (uint256 i; i < symbols.length; ++i) {
            TestToken t = new TestToken(symbols[i], 18, false);
            _tokens.push(t);
            price[address(t)][fees[i]] = prices[i];
        }
    }

    function tokens() external view returns (TestToken[] memory) {
        return _tokens;
    }

    function factory() external view returns (address) {
        return address(this);
    }

    function getPool(address a, address b, uint24 fee) external view returns (address) {
        return a == address(usdg) && price[b][fee] != 0 ? address(this) : address(0);
    }

    function _cost(address tokenIn, address tokenOut, uint24 fee, uint256 out) private view returns (uint256) {
        uint256 p = price[tokenOut][fee];
        if (tokenIn != address(usdg) || p == 0) revert NoPool();
        return Math.mulDiv(out, p * 1e6, 1e18 * uint256(1e6 - fee), Math.Rounding.Ceil);
    }

    function quoteExactOutputSingle(QuoteExactOutputSingleParams calldata q)
        external
        view
        returns (uint256 amountIn, uint160, uint32, uint256)
    {
        return (_cost(q.tokenIn, q.tokenOut, q.fee, q.amount), 0, 0, 0);
    }

    function exactOutputSingle(ISwapRouter02.ExactOutputSingleParams calldata p)
        external
        payable
        returns (uint256 amountIn)
    {
        amountIn = _cost(p.tokenIn, p.tokenOut, p.fee, p.amountOut);
        if (amountIn > p.amountInMaximum) revert TooMuchRequested();
        usdg.transferFrom(msg.sender, address(this), amountIn);
        TestToken(p.tokenOut).mint(p.recipient, p.amountOut);
    }
}

/// Deploys everything in one transaction and remembers where it is. It has no power over any of it.
contract TestnetDeployment {
    TestExchange public immutable exchange;
    WithyBasket public immutable basket;
    WithyRouter public immutable router;
    KnotFactory public immutable knots;

    error NotOnMainnet();

    constructor() {
        if (block.chainid == 4663) revert NotOnMainnet();

        string[] memory s = new string[](5);
        (s[0], s[1], s[2], s[3], s[4]) = ("tNVDA", "tGOOGL", "tMSFT", "tAMZN", "tIBM");
        // Pool prices of 25 December 2026.
        uint256[] memory p = new uint256[](5);
        (p[0], p[1], p[2], p[3], p[4]) = (140_501905, 290_472778, 465_419159, 273_904885, 285_802420);
        uint24[] memory f = new uint24[](5);
        (f[0], f[1], f[2], f[3], f[4]) = (500, 500, 3000, 3000, 3000);
        // About $100 per basket at 30/25/20/20/5.
        uint256[] memory u = new uint256[](5);
        (u[0], u[1], u[2]) = (213523131672597864, 86066192943089961, 42971845672429743);
        (u[3], u[4]) = (73018248175182481, 17494839572418783);

        exchange = new TestExchange(s, p, f);
        TestToken[] memory made = exchange.tokens();
        address[] memory t = new address[](5);
        for (uint256 i; i < 5; ++i) {
            t[i] = address(made[i]);
        }
        basket = new WithyBasket("Withy test basket (no value)", "tBASKET", t, u, 1000e18);
        router = new WithyRouter(basket, IERC20(address(exchange.usdg())), ISwapRouter02(address(exchange)), f);
        // Without a key factory: keys are never registered, so there is less code to trust.
        knots = new KnotFactory(new MLDSAVerifier(address(0)), new RecoveryVerifier());
    }
}
