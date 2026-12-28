// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title A fixed basket of Stock Tokens
/// @notice One basket token (1e18) stands for a fixed raw amount of every stock in the list. The list,
///         the amounts and the supply cap are set at deployment and cannot change. There is no owner,
///         upgrade, pause, fee, oracle or rebalance.
/// @dev The issuer of the Stock Tokens can still pause them, block addresses and burn balances,
///      including the balance of this contract. `redeemSkipping` and the shared shortfall limit the
///      damage of that. They cannot prevent it.
///
///      For each token, `liability` = what the whole supply is entitled to + claims not yet collected.
///      Entitlements round up on the way in and down on the way out, so the balance covers the
///      liability unless the issuer takes tokens away. Tokens sent here directly cannot be recovered.
contract WithyBasket is ERC20, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant ONE = 1e18;
    uint256 public constant MAX_TOKENS = 20;

    /// @notice The most basket tokens that can exist at once.
    uint256 public immutable maxSupply;

    address[] private _tokens;
    uint256[] private _units;

    /// @notice Position of a token in the list, plus one. Zero means it is not in the basket.
    mapping(address token => uint256) private _indexPlusOne;

    /// @notice Sum of all uncollected claims on a token.
    mapping(address token => uint256) public totalClaims;

    /// @notice Uncollected claim of an account on a token, before any shortfall is applied.
    mapping(address token => mapping(address account => uint256)) public claims;

    event Minted(address indexed from, address indexed to, uint256 amount);
    event Redeemed(address indexed from, address indexed to, uint256 amount, uint256 skipMask, uint256[] paid);
    event ClaimRecorded(address indexed token, address indexed account, uint256 amount);
    event Claimed(address indexed token, address indexed account, address indexed to, uint256 claim, uint256 paid);

    error BadConfig();
    error BadRecipient();
    error ZeroAmount();
    error BadSkipMask();
    error UnknownToken(address token);
    error MaxSupplyExceeded();
    /// @dev The basket holds less of `token` than it owes, so new baskets would cover an old loss.
    error Underbacked(address token);
    /// @dev The token delivered a different amount than was asked for.
    error WrongAmountReceived(address token, uint256 expected, uint256 received);
    error NothingToClaim();
    /// @dev A burn left nothing to pay for this share of `token`. Skip it to keep it as a claim.
    error NothingToPay(address token);

    constructor(
        string memory name_,
        string memory symbol_,
        address[] memory tokens_,
        uint256[] memory units_,
        uint256 maxSupply_
    ) ERC20(name_, symbol_) {
        uint256 n = tokens_.length;
        if (n == 0 || n > MAX_TOKENS || n != units_.length || maxSupply_ == 0) revert BadConfig();
        for (uint256 i; i < n; ++i) {
            address t = tokens_[i];
            if (t.code.length == 0 || units_[i] == 0 || _indexPlusOne[t] != 0) revert BadConfig();
            _indexPlusOne[t] = i + 1;
        }
        _tokens = tokens_;
        _units = units_;
        maxSupply = maxSupply_;
    }

    // ------------------------------------------------------------------ mint

    /// @notice Pulls every stock from the caller and mints `amount` baskets to `to`.
    function mint(uint256 amount, address to) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        _checkRecipient(to);
        uint256 supply = totalSupply();
        if (amount > maxSupply || supply > maxSupply - amount) revert MaxSupplyExceeded();

        uint256 n = _tokens.length;
        for (uint256 i; i < n; ++i) {
            address t = _tokens[i];
            uint256 unit = _units[i];
            uint256 balance = IERC20(t).balanceOf(address(this));
            if (balance < _liability(t, unit, supply)) revert Underbacked(t);

            uint256 need = _in(amount, unit);
            IERC20(t).safeTransferFrom(msg.sender, address(this), need);
            uint256 received = IERC20(t).balanceOf(address(this)) - balance;
            if (received != need) revert WrongAmountReceived(t, need, received);
        }

        _mint(to, amount);
        emit Minted(msg.sender, to, amount);
    }

    // ---------------------------------------------------------------- redeem

    /// @notice Burns `amount` baskets of the caller and sends every stock to `to`. Reverts if a burn by the
    ///         issuer left nothing to pay for one of them, so that nobody gives up a stock for nothing. After
    ///         a partial burn it pays the reduced share and settles it. `previewRedeem` shows both.
    /// @return paid What was sent, in the order of `tokens()`.
    function redeem(uint256 amount, address to) external nonReentrant returns (uint256[] memory paid) {
        return _redeem(amount, to, 0);
    }

    /// @notice Same as `redeem`, but every stock whose bit is set in `skipMask` is not sent. It is
    ///         recorded as a claim of `to`, who can collect it later with `claim`. Bit 0 is `tokens()[0]`.
    function redeemSkipping(uint256 amount, address to, uint256 skipMask)
        external
        nonReentrant
        returns (uint256[] memory paid)
    {
        return _redeem(amount, to, skipMask);
    }

    /// @notice Sends the caller's whole claim on `token` to `to`. During a shortfall this pays the
    ///         reduced share and settles the claim, so waiting is an option as well.
    function claim(address token, address to) external nonReentrant returns (uint256 paid) {
        uint256 index = _indexPlusOne[token];
        if (index == 0) revert UnknownToken(token);
        _checkRecipient(to);
        uint256 amount = claims[token][msg.sender];
        if (amount == 0) revert NothingToClaim();

        paid = _payable(token, amount, _liability(token, _units[index - 1], totalSupply()));
        if (paid == 0) revert NothingToClaim(); // keep the claim instead of settling it for nothing

        claims[token][msg.sender] = 0;
        totalClaims[token] -= amount;
        emit Claimed(token, msg.sender, to, amount, paid);
        IERC20(token).safeTransfer(to, paid);
    }

    function _redeem(uint256 amount, address to, uint256 skipMask) private returns (uint256[] memory paid) {
        if (amount == 0) revert ZeroAmount();
        _checkRecipient(to);
        uint256 n = _tokens.length;
        if (skipMask >> n != 0) revert BadSkipMask();

        uint256 supply = totalSupply();
        _burn(msg.sender, amount);

        paid = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            address t = _tokens[i];
            uint256 unit = _units[i];
            uint256 share = Math.mulDiv(amount, unit, ONE);
            if (share == 0) continue;

            if (skipMask & (1 << i) != 0) {
                // The skipped token is not called at all, so nothing it does can block this path.
                claims[t][to] += share;
                totalClaims[t] += share;
                emit ClaimRecorded(t, to, share);
            } else {
                paid[i] = _payable(t, share, _liability(t, unit, supply));
                if (paid[i] == 0) revert NothingToPay(t);
                IERC20(t).safeTransfer(to, paid[i]);
            }
        }
        emit Redeemed(msg.sender, to, amount, skipMask, paid);
    }

    // ----------------------------------------------------------------- views

    function tokens() external view returns (address[] memory) {
        return _tokens;
    }

    /// @notice Raw amount of each stock per 1e18 baskets, in the order of `tokens()`.
    function units() external view returns (uint256[] memory) {
        return _units;
    }

    /// @notice Exactly what `mint(amount, ...)` pulls from the caller.
    function previewMint(uint256 amount) external view returns (uint256[] memory amounts) {
        uint256 n = _tokens.length;
        amounts = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            amounts[i] = _in(amount, _units[i]);
        }
    }

    /// @notice What `redeem(amount, ...)` would send right now, with any shortfall applied. It does not
    ///         check whether the transfers themselves would go through.
    function previewRedeem(uint256 amount) external view returns (uint256[] memory amounts) {
        uint256 n = _tokens.length;
        uint256 supply = totalSupply();
        amounts = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            uint256 share = Math.mulDiv(amount, _units[i], ONE);
            amounts[i] = _payable(_tokens[i], share, _liability(_tokens[i], _units[i], supply));
        }
    }

    /// @notice What the basket owes in `token` to all holders and all open claims together.
    function liability(address token) external view returns (uint256) {
        uint256 index = _indexPlusOne[token];
        if (index == 0) revert UnknownToken(token);
        return _liability(token, _units[index - 1], totalSupply());
    }

    // -------------------------------------------------------------- internal

    function _checkRecipient(address to) private view {
        if (to == address(0) || to == address(this)) revert BadRecipient();
    }

    function _in(uint256 amount, uint256 unit) private pure returns (uint256) {
        return Math.mulDiv(amount, unit, ONE, Math.Rounding.Ceil);
    }

    function _liability(address token, uint256 unit, uint256 supply) private view returns (uint256) {
        return _in(supply, unit) + totalClaims[token];
    }

    /// @dev amount x min(1, balance / owed), rounded down. Everyone gets the same fraction, so nobody
    ///      gains by leaving first.
    function _payable(address token, uint256 amount, uint256 owed) private view returns (uint256) {
        uint256 balance = IERC20(token).balanceOf(address(this));
        return balance >= owed ? amount : Math.mulDiv(amount, balance, owed);
    }
}
