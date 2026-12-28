// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// Stands in for a Stock Token, with the powers its issuer has: pause, block, burn from anyone.
/// It can also misbehave: charge a fee, call a contract back, or fail on every call.
contract MockStock is ERC20 {
    bool public paused;
    bool public dead;
    uint256 public fee;
    mapping(address => bool) public blocked;
    address public hookTarget;
    bytes public hookData;
    bool public hookSucceeded;
    bytes public hookResult;

    error Paused();
    error Blocked(address who);
    error Dead();

    constructor(string memory s) ERC20(s, s) {}

    function mint(address to, uint256 v) external {
        _mint(to, v);
    }

    function adminBurn(address from, uint256 v) external {
        _burn(from, v);
    }

    function setPaused(bool v) external {
        paused = v;
    }

    function setDead(bool v) external {
        dead = v;
    }

    function setBlocked(address a, bool v) external {
        blocked[a] = v;
    }

    function setFee(uint256 v) external {
        fee = v;
    }

    function setHook(address target, bytes calldata data) external {
        hookTarget = target;
        hookData = data;
    }

    function balanceOf(address a) public view override returns (uint256) {
        if (dead) revert Dead();
        return super.balanceOf(a);
    }

    function _check(address from, address to) private view {
        if (dead) revert Dead();
        if (paused) revert Paused();
        if (blocked[from]) revert Blocked(from);
        if (blocked[to]) revert Blocked(to);
        if (blocked[msg.sender]) revert Blocked(msg.sender);
    }

    function _after(address to) private {
        if (fee != 0) _burn(to, fee);
        if (hookTarget != address(0)) (hookSucceeded, hookResult) = hookTarget.call(hookData);
    }

    function transfer(address to, uint256 v) public override returns (bool) {
        _check(msg.sender, to);
        super.transfer(to, v);
        _after(to);
        return true;
    }

    function transferFrom(address from, address to, uint256 v) public override returns (bool) {
        _check(from, to);
        super.transferFrom(from, to, v);
        _after(to);
        return true;
    }
}
