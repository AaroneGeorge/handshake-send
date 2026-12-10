// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {HandshakeSend, IStablecoin} from "../src/HandshakeSend.sol";

/// @dev The token surface the tests use: tUSD8 (real, on a fork) and TestUSD8 (mock) both have it.
interface ITestToken is IStablecoin {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function nonces(address owner) external view returns (uint256);
    function authorizationState(address authorizer, bytes32 nonce) external view returns (bool);
}

/// @dev Shared setup and signing helpers for the HandshakeSend unit, fork and contrast tests. Every signature is
///      built from scratch with vm.sign the way a wallet would (not via the contract's digest helpers), except the
///      Accept/Cancel/Bind digests, which are also checked against a local re-implementation once.
abstract contract HandshakeBase is Test {
    bytes32 internal constant RECEIVE_TYPEHASH = keccak256(
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );
    bytes32 internal constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");
    bytes32 internal constant ACCEPT_TYPEHASH = keccak256(
        "Accept(bytes32 holdId,address payer,address receiver,address token,uint256 amount,bytes32 code,uint64 deadline)"
    );
    bytes32 internal constant CANCEL_TYPEHASH = keccak256("Cancel(bytes32 holdId,uint64 deadline)");
    bytes32 internal constant BIND_TYPEHASH = keccak256("Bind(address owner,address agent,uint64 deadline)");

    uint40 internal constant MIN_TIMEOUT = 60;
    uint40 internal constant MAX_TIMEOUT = 7 days;
    uint40 internal constant TIMEOUT = 1 hours;

    // demo numbers (6 decimals)
    uint96 internal constant C10 = 100_000; // 0.10
    uint96 internal constant C20 = 200_000;
    uint96 internal constant C25 = 250_000;
    uint96 internal constant C30 = 300_000;
    uint96 internal constant C40 = 400_000;
    uint96 internal constant C50 = 500_000;
    uint96 internal constant C90 = 900_000;
    uint96 internal constant ONE = 1_000_000;

    HandshakeSend internal hs;
    ITestToken internal tok;

    address internal alice;
    uint256 internal aliceKey;
    address internal bob;
    uint256 internal bobKey;
    address internal mallory;
    uint256 internal malloryKey;
    address internal agent;
    uint256 internal agentKey;
    address internal vendor;
    uint256 internal vendorKey;
    address internal carol;
    uint256 internal carolKey;
    address internal relayer;

    function _initActors() internal {
        (alice, aliceKey) = makeAddrAndKey("alice");
        (bob, bobKey) = makeAddrAndKey("bob");
        (mallory, malloryKey) = makeAddrAndKey("mallory");
        (agent, agentKey) = makeAddrAndKey("agent");
        (vendor, vendorKey) = makeAddrAndKey("vendor");
        (carol, carolKey) = makeAddrAndKey("carol");
        relayer = makeAddr("relayer");
    }

    function _code(bytes32 salt) internal pure returns (bytes32) {
        return keccak256(abi.encode("pairing-code", salt));
    }

    // ------------------------------------------------------------------ sender path

    function _params(address sender, address receiver, uint96 amount, uint96 trustCap, bytes32 salt)
        internal
        pure
        returns (HandshakeSend.HoldParams memory)
    {
        return HandshakeSend.HoldParams({
            sender: sender, receiver: receiver, amount: amount, timeout: TIMEOUT, trustCap: trustCap, salt: salt
        });
    }

    function _holdId(HandshakeSend.HoldParams memory p) internal view returns (bytes32) {
        return keccak256(
            abi.encode(address(hs), block.chainid, p.sender, p.receiver, p.amount, p.timeout, p.trustCap, p.salt)
        );
    }

    function _commit(bytes32 holdId, bytes32 code) internal pure returns (bytes32) {
        return keccak256(abi.encode(holdId, code));
    }

    /// @dev The sender's 3009 ReceiveWithAuthorization over (from, to = HandshakeSend, value, window, nonce).
    function _signAuth(uint256 pk, address from, uint256 value, uint256 validBefore, bytes32 nonce)
        internal
        view
        returns (HandshakeSend.Auth memory a)
    {
        bytes32 structHash = keccak256(abi.encode(RECEIVE_TYPEHASH, from, address(hs), value, 0, validBefore, nonce));
        (a.v, a.r, a.s) = vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", tok.DOMAIN_SEPARATOR(), structHash)));
        a.validAfter = 0;
        a.validBefore = validBefore;
    }

    function _authFor(uint256 pk, HandshakeSend.HoldParams memory p, bytes32 codeCommit)
        internal
        view
        returns (HandshakeSend.Auth memory)
    {
        bytes32 nonce = keccak256(abi.encode(_holdId(p), codeCommit));
        return _signAuth(pk, p.sender, p.amount, block.timestamp + 10 minutes, nonce);
    }

    /// @dev Full gasless send through the relayer. Returns the hold id, whether it went direct, and the code.
    function _send(uint256 pk, address receiver, uint96 amount, uint96 trustCap, bytes32 salt)
        internal
        returns (bytes32 holdId, bool direct, bytes32 code)
    {
        HandshakeSend.HoldParams memory p = _params(vm.addr(pk), receiver, amount, trustCap, salt);
        code = _code(salt);
        bytes32 commit = _commit(_holdId(p), code);
        HandshakeSend.Auth memory a = _authFor(pk, p, commit);
        vm.prank(relayer);
        (holdId, direct) = hs.deposit(p, commit, a);
    }

    // ------------------------------------------------------------------ EIP-712 (HandshakeSend domain)

    function _hsDomain() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("HandshakeSend"),
                keccak256("1"),
                block.chainid,
                address(hs)
            )
        );
    }

    function _acceptDigest(bytes32 holdId, bytes32 code, uint64 deadline) internal view returns (bytes32) {
        HandshakeSend.Hold memory h = hs.getHold(holdId);
        bytes32 structHash = keccak256(
            abi.encode(ACCEPT_TYPEHASH, holdId, h.payer, h.receiver, address(tok), uint256(h.amount), code, deadline)
        );
        return keccak256(abi.encodePacked("\x19\x01", _hsDomain(), structHash));
    }

    function _sigOf(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _acceptSig(uint256 pk, bytes32 holdId, bytes32 code, uint64 deadline) internal view returns (bytes memory) {
        return _sigOf(pk, _acceptDigest(holdId, code, deadline));
    }

    function _accept(uint256 pk, bytes32 holdId, bytes32 code) internal {
        uint64 deadline = uint64(block.timestamp + 10 minutes);
        bytes memory sig = _acceptSig(pk, holdId, code, deadline);
        vm.prank(relayer);
        hs.accept(holdId, code, deadline, sig);
    }

    function _cancelSig(uint256 pk, bytes32 holdId, uint64 deadline) internal view returns (bytes memory) {
        bytes32 structHash = keccak256(abi.encode(CANCEL_TYPEHASH, holdId, deadline));
        return _sigOf(pk, keccak256(abi.encodePacked("\x19\x01", _hsDomain(), structHash)));
    }

    function _bindSig(uint256 agentPk, address owner, uint64 deadline) internal view returns (bytes memory) {
        bytes32 structHash = keccak256(abi.encode(BIND_TYPEHASH, owner, vm.addr(agentPk), deadline));
        return _sigOf(agentPk, keccak256(abi.encodePacked("\x19\x01", _hsDomain(), structHash)));
    }

    // ------------------------------------------------------------------ mandate

    function _permit(uint256 ownerPk, uint256 value) internal view returns (HandshakeSend.Permit memory p) {
        address owner = vm.addr(ownerPk);
        p.deadline = block.timestamp + 1 hours;
        bytes32 structHash =
            keccak256(abi.encode(PERMIT_TYPEHASH, owner, address(hs), value, tok.nonces(owner), p.deadline));
        (p.v, p.r, p.s) = vm.sign(ownerPk, keccak256(abi.encodePacked("\x19\x01", tok.DOMAIN_SEPARATOR(), structHash)));
    }

    /// @dev Owner binds the agent (agent consents with Bind) and permits exactly `budget`.
    function _setMandate(uint256 ownerPk, uint256 agentPk, uint96 perPay, uint96 daily, uint96 budget, uint40 ttl)
        internal
    {
        address owner = vm.addr(ownerPk);
        uint64 bindDeadline = uint64(block.timestamp + 10 minutes);
        bytes memory bindSig = _bindSig(agentPk, owner, bindDeadline);
        HandshakeSend.Permit memory p = _permit(ownerPk, budget);
        vm.prank(owner);
        hs.setMandate(vm.addr(agentPk), perPay, daily, budget, uint40(block.timestamp) + ttl, p, bindDeadline, bindSig);
    }

    /// @dev Demo mandate: perPay 0.30 / daily 0.50 / budget 1.00 / expiry 1 h.
    function _demoMandate() internal {
        _setMandate(aliceKey, agentKey, C30, C50, ONE, 1 hours);
    }

    /// @dev Alice -> payee handshake (held, accepted with the code) so Alice gets L1 trust in `payee`.
    function _handshake(uint256 payeeKey, uint96 trustCap, bytes32 salt) internal {
        (bytes32 id,, bytes32 code) = _send(aliceKey, vm.addr(payeeKey), C10, trustCap, salt);
        _accept(payeeKey, id, code);
    }

    function _agentPay(address payee, uint96 amount, bytes32 invoiceRef)
        internal
        returns (HandshakeSend.Outcome outcome, bytes32 holdId)
    {
        vm.prank(agent);
        return hs.tryAgentPay(payee, amount, invoiceRef);
    }
}
