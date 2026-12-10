// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {HandshakeSend, IStablecoin} from "../../src/HandshakeSend.sol";
import {TestUSD8} from "../mocks/TestUSD8.sol";
import {HandshakeBase, ITestToken} from "../HandshakeBase.sol";

/// @dev Drives HandshakeSend with random sequences of deposit / accept (right and wrong) / cancel / refund /
///      tryAgentPay / ownerApprove / warp, and keeps an independent model of every hold, every agent spend and every
///      actor's expected token balance. Assertions inside a handler would be swallowed (fail_on_revert = false), so
///      model mismatches are counted in `violations` and checked by the invariant functions.
contract HandshakeHandler is HandshakeBase {
    uint8 internal constant NONE = 0;
    uint8 internal constant HELD = 1;
    uint8 internal constant RELEASED = 2;
    uint8 internal constant CANCELLED = 3;
    uint8 internal constant REFUNDED = 4;

    uint96 public constant PER_PAY = C30;
    uint96 public constant DAILY = C50;
    uint96 public constant BUDGET = 2_000_000; // 2.00 tUSD8: reachable in ~4 simulated days
    uint96 public constant PAYEE_CAP = C20; // bob is an agent payee up to 0.20

    struct Model {
        bool agentKind;
        address payer;
        uint256 payerKey;
        address receiver;
        uint256 receiverKey;
        uint96 amount;
        uint40 expiry;
        uint8 state;
        bytes32 code;
        bool approved;
        uint96 trustCap;
        uint256 spendIdx;
    }

    struct SpendRec {
        uint40 at;
        uint96 amount;
        bool active;
    }

    struct TrustRec {
        uint96 cap;
        uint40 until;
    }

    address internal dave;
    uint256 internal daveKey;
    address internal erin;
    uint256 internal erinKey;

    uint256 public now_;
    uint256 internal saltCounter;

    bytes32[] public ids;
    mapping(bytes32 => Model) internal model;
    SpendRec[] internal spends;
    mapping(address => mapping(address => TrustRec)) internal trustM;

    address[] public actors;
    mapping(address => uint256) public expected;
    uint256 public ghostHeld; // sum of Held sender-hold amounts
    uint256 public agentMoved; // tokens that left alice through the agent path (paid + released agent requests)

    bool public agentReverted;
    uint256 public violations;
    string public lastViolation;

    // call counters (for the summary)
    mapping(bytes32 => uint256) public calls;

    constructor() {
        _initActors();
        (dave, daveKey) = makeAddrAndKey("dave");
        (erin, erinKey) = makeAddrAndKey("erin");
        TestUSD8 t = new TestUSD8();
        tok = ITestToken(address(t));
        hs = new HandshakeSend(IStablecoin(address(t)), MIN_TIMEOUT, MAX_TIMEOUT);
        t.mint(alice, 1_000e6);
        t.mint(carol, 1_000e6);
        now_ = block.timestamp;

        // Alice <-> Bob handshake (L1, cap 0.50), mandate for the agent, Bob promoted to agent payee (L2, cap 0.20).
        _handshake(bobKey, C50, bytes32("setup"));
        trustM[alice][bob] = TrustRec({cap: C50, until: uint40(now_ + 30 days)});
        _setMandate(aliceKey, agentKey, PER_PAY, DAILY, BUDGET, 30 days);
        vm.prank(alice);
        hs.setPayee(bob, PAYEE_CAP, uint40(now_ + 30 days));

        actors = [alice, carol, bob, vendor, mallory, dave, erin, agent, relayer, address(hs)];
        for (uint256 i; i < actors.length; ++i) {
            expected[actors[i]] = tok.balanceOf(actors[i]);
        }
    }

    // ------------------------------------------------------------------ helpers

    function _sync() internal {
        vm.warp(now_);
    }

    function _check(bool ok, string memory why) internal {
        if (!ok) {
            ++violations;
            lastViolation = why;
        }
    }

    function _pick(uint256 idx) internal view returns (bytes32 id, bool found) {
        if (ids.length == 0) return (bytes32(0), false);
        return (ids[idx % ids.length], true);
    }

    function _depositReceiver(uint256 seed) internal view returns (address, uint256) {
        uint256 i = seed % 3;
        if (i == 0) return (bob, bobKey);
        if (i == 1) return (vendor, vendorKey);
        return (mallory, malloryKey);
    }

    function _agentPayee(uint256 seed) internal view returns (address, uint256) {
        uint256 i = seed % 4;
        if (i == 0) return (bob, bobKey);
        if (i == 1) return (vendor, vendorKey);
        if (i == 2) return (dave, daveKey);
        return (erin, erinKey);
    }

    function _closeModel(Model storage h, uint8 to) internal {
        h.state = to;
        if (!h.agentKind) {
            ghostHeld -= h.amount;
            expected[address(hs)] -= h.amount;
            expected[h.payer] += h.amount; // I3: refunds only ever to the payer
        } else {
            spends[h.spendIdx].active = false;
        }
    }

    // ------------------------------------------------------------------ actions

    function deposit(uint256 sSeed, uint256 rSeed, uint256 amt, uint256 tcSeed, uint256 toSeed) external {
        _sync();
        ++calls["deposit"];
        Model memory h;
        (h.payer, h.payerKey) = sSeed % 2 == 0 ? (alice, aliceKey) : (carol, carolKey);
        (h.receiver, h.receiverKey) = _depositReceiver(rSeed);
        h.amount = uint96(bound(amt, 10_000, 3e6));
        h.trustCap = tcSeed % 3 == 0 ? 0 : uint96(bound(tcSeed, C10, 2e6));
        bytes32 salt = bytes32(++saltCounter);
        HandshakeSend.HoldParams memory p = _params(h.payer, h.receiver, h.amount, h.trustCap, salt);
        p.timeout = uint40(bound(toSeed, MIN_TIMEOUT, 2 days));
        h.expiry = uint40(now_ + p.timeout);
        bytes32 id = _holdId(p);
        h.code = _code(salt);
        bytes32 commit = _commit(id, h.code);
        HandshakeSend.Auth memory a = _authFor(h.payerKey, p, commit);

        vm.prank(relayer);
        try hs.deposit(p, commit, a) returns (bytes32 hid, bool direct) {
            _check(hid == id, "deposit: holdId differs from the off-chain formula");
            _recordDeposit(id, h, direct);
        } catch {
            _check(false, "deposit reverted with valid params");
        }
    }

    function _recordDeposit(bytes32 id, Model memory h, bool direct) internal {
        TrustRec memory t = trustM[h.payer][h.receiver];
        bool predicted = t.until > now_ && h.amount <= t.cap;
        _check(direct == predicted, "I7: direct payment without live L1 trust and amount <= cap (or vice versa)");
        expected[h.payer] -= h.amount;
        if (direct) {
            h.state = RELEASED;
            h.expiry = 0;
            expected[h.receiver] += h.amount;
        } else {
            h.state = HELD;
            ghostHeld += h.amount;
            expected[address(hs)] += h.amount;
        }
        model[id] = h;
        ids.push(id);
    }

    function accept(uint256 idx) external {
        _sync();
        (bytes32 id, bool found) = _pick(idx);
        if (!found) return;
        ++calls["accept"];
        Model storage h = model[id];
        bool ok = h.state == HELD && now_ < h.expiry && (!h.agentKind || h.approved);
        uint64 dl = uint64(now_ + 10 minutes);
        bytes memory sig = _acceptSig(h.receiverKey, id, h.code, dl);

        vm.prank(relayer);
        try hs.accept(id, h.code, dl, sig) {
            _check(ok, "accept succeeded when it must not");
            h.state = RELEASED;
            expected[h.receiver] += h.amount; // I3: release only ever to the stored receiver
            if (!h.agentKind) {
                ghostHeld -= h.amount;
                expected[address(hs)] -= h.amount;
                if (h.trustCap > 0) {
                    trustM[h.payer][h.receiver] = TrustRec({cap: h.trustCap, until: uint40(now_ + 30 days)});
                }
            } else {
                expected[h.payer] -= h.amount;
                agentMoved += h.amount;
                trustM[h.payer][h.receiver] = TrustRec({cap: h.amount, until: uint40(now_ + 30 days)});
            }
        } catch {
            _check(!ok, "accept reverted when it should release");
        }
    }

    /// @dev I4: a wrong code (signed by the real receiver) or the right code signed by someone else never releases.
    function acceptWrong(uint256 idx, uint256 variant) external {
        _sync();
        (bytes32 id, bool found) = _pick(idx);
        if (!found) return;
        ++calls["acceptWrong"];
        Model storage h = model[id];
        bool wrongCode = variant % 2 == 0;
        bytes32 code = wrongCode ? keccak256(abi.encode("wrong", variant)) : h.code;
        uint256 signer = wrongCode ? h.receiverKey : carolKey; // carol is never a receiver
        uint64 dl = uint64(now_ + 10 minutes);
        bytes memory sig = _acceptSig(signer, id, code, dl);
        bool otherwiseOk = h.state == HELD && now_ < h.expiry && (!h.agentKind || h.approved);

        vm.prank(mallory);
        try hs.accept(id, code, dl, sig) {
            _check(false, "I4: accept with a wrong code or wrong signer released");
        } catch (bytes memory err) {
            if (otherwiseOk) {
                bytes4 want = wrongCode ? HandshakeSend.BadCode.selector : HandshakeSend.BadSigner.selector;
                _check(bytes4(err) == want, "wrong accept reverted with an unexpected error");
            }
        }
    }

    function cancel(uint256 idx, bool withSig) external {
        _sync();
        (bytes32 id, bool found) = _pick(idx);
        if (!found) return;
        ++calls["cancel"];
        Model storage h = model[id];
        bool ok = h.state == HELD;
        bool success;
        if (withSig) {
            uint64 dl = uint64(now_ + 10 minutes);
            bytes memory sig = _cancelSig(h.payerKey, id, dl);
            vm.prank(relayer);
            try hs.cancelWithSig(id, dl, sig) {
                success = true;
            } catch {}
        } else {
            vm.prank(h.payer);
            try hs.cancel(id) {
                success = true;
            } catch {}
        }
        _check(success == ok, "cancel outcome differs from the model");
        if (success) _closeModel(h, CANCELLED);
    }

    function refund(uint256 idx) external {
        _sync();
        (bytes32 id, bool found) = _pick(idx);
        if (!found) return;
        ++calls["refund"];
        Model storage h = model[id];
        bool ok = h.state == HELD && now_ >= h.expiry;
        vm.prank(dave); // a stranger
        try hs.refund(id) {
            _check(ok, "refund succeeded when it must not");
            _closeModel(h, REFUNDED);
        } catch {
            _check(!ok, "refund reverted after expiry");
        }
    }

    function agentPay(uint256 pSeed, uint256 amt, uint256 invSeed) external {
        _sync();
        ++calls["agentPay"];
        (address payee, uint256 pk) = _agentPayee(pSeed);
        uint96 amount = uint96(bound(amt, 1, C40)); // includes dust and over-per-payment-cap amounts
        bytes32 inv = bytes32(bound(invSeed, 1, 16));

        vm.prank(agent);
        try hs.tryAgentPay(payee, amount, inv) returns (HandshakeSend.Outcome o, bytes32 hid) {
            if (o == HandshakeSend.Outcome.Paid) {
                _check(payee == bob && amount <= PAYEE_CAP, "I7: agent paid directly outside L2 payee cap");
                expected[alice] -= amount;
                expected[payee] += amount;
                agentMoved += amount;
                spends.push(SpendRec({at: uint40(now_), amount: amount, active: true}));
            } else if (o == HandshakeSend.Outcome.Held) {
                _check(model[hid].state == NONE, "agent hold id reused");
                _check(!(payee == bob && amount <= PAYEE_CAP), "agent request held for an L2 payee within cap");
                Model storage h = model[hid];
                h.agentKind = true;
                h.payer = alice;
                h.payerKey = aliceKey;
                h.receiver = payee;
                h.receiverKey = pk;
                h.amount = amount;
                h.expiry = uint40(now_ + 1 days);
                h.state = HELD;
                h.code = keccak256(abi.encode("agent-code", hid));
                h.trustCap = amount;
                h.spendIdx = spends.length;
                spends.push(SpendRec({at: uint40(now_), amount: amount, active: true}));
                ids.push(hid);
            } else {
                _check(hid == bytes32(0), "refused with a hold id");
            }
        } catch {
            agentReverted = true; // I8
        }
    }

    /// @dev The owner approves an agent request; the agent key itself must never be able to.
    function ownerApprove(uint256 idx, bool asAgent) external {
        _sync();
        (bytes32 id, bool found) = _pick(idx);
        if (!found) return;
        ++calls["ownerApprove"];
        Model storage h = model[id];
        bytes32 commit = _commit(id, h.code);
        if (asAgent) {
            vm.prank(agent);
            try hs.ownerApprove(id, commit) {
                _check(false, "I5: agent approved a request");
            } catch {}
            return;
        }
        bool ok = h.agentKind && h.state == HELD && !h.approved;
        vm.prank(alice);
        try hs.ownerApprove(id, commit) {
            _check(ok, "ownerApprove succeeded when it must not");
            h.approved = true;
        } catch {
            _check(!ok, "ownerApprove reverted for a pending agent request");
        }
    }

    function warp(uint256 secs) external {
        ++calls["warp"];
        now_ += bound(secs, 1, 6 hours);
        vm.warp(now_);
    }

    // ------------------------------------------------------------------ views for the invariants

    function idsLength() external view returns (uint256) {
        return ids.length;
    }

    function modelState(bytes32 id) external view returns (uint8) {
        return model[id].state;
    }

    function spendsLength() external view returns (uint256) {
        return spends.length;
    }

    function spendAt(uint256 i) external view returns (uint40 at, uint96 amount, bool active) {
        SpendRec memory s = spends[i];
        return (s.at, s.amount, s.active);
    }

    function actorsLength() external view returns (uint256) {
        return actors.length;
    }

    function token() external view returns (ITestToken) {
        return tok;
    }

    function handshake() external view returns (HandshakeSend) {
        return hs;
    }
}

/// @notice Invariants I1, I2, I3, I6, I8 (spec 2.9), plus I4/I5/I7 checked inside the handler's model.
///         Run: forge test --match-path 'test/invariant/*'
contract HandshakeInvariantTest is StdInvariant, Test {
    HandshakeHandler internal handler;
    HandshakeSend internal hs;
    ITestToken internal tok;

    function setUp() public {
        handler = new HandshakeHandler();
        hs = handler.handshake();
        tok = handler.token();

        bytes4[] memory sels = new bytes4[](8);
        sels[0] = HandshakeHandler.deposit.selector;
        sels[1] = HandshakeHandler.accept.selector;
        sels[2] = HandshakeHandler.acceptWrong.selector;
        sels[3] = HandshakeHandler.cancel.selector;
        sels[4] = HandshakeHandler.refund.selector;
        sels[5] = HandshakeHandler.agentPay.selector;
        sels[6] = HandshakeHandler.ownerApprove.selector;
        sels[7] = HandshakeHandler.warp.selector;
        targetContract(address(handler));
        targetSelector(FuzzSelector({addr: address(handler), selectors: sels}));
    }

    /// I1: the contract always holds enough for every held payment and every owed refund; totalHeld matches the model.
    function invariant_I1_solvency() public view {
        uint256 bal = tok.balanceOf(address(hs));
        assertGe(bal, hs.totalHeld() + hs.totalOwed(), "I1: balance < totalHeld + totalOwed");
        assertEq(hs.totalHeld(), handler.ghostHeld(), "I1: totalHeld != sum of Held sender holds");
        assertEq(bal, handler.expected(address(hs)), "I1: contract balance differs from the model");
    }

    /// I2: every hold's on-chain state equals the model, and the model only ever leaves Held once.
    function invariant_I2_terminalStatesNeverChange() public view {
        uint256 n = handler.idsLength();
        for (uint256 i; i < n; ++i) {
            bytes32 id = handler.ids(i);
            assertEq(uint8(hs.getHold(id).state), handler.modelState(id), "I2: hold state differs from the model");
        }
    }

    /// I3: every actor's balance equals the model, where releases credit only the stored receiver and
    ///     cancels/refunds only the payer.
    function invariant_I3_moneyOnlyToReceiverOrPayer() public view {
        uint256 n = handler.actorsLength();
        for (uint256 i; i < n; ++i) {
            address a = handler.actors(i);
            assertEq(tok.balanceOf(a), handler.expected(a), "I3: balance differs from the model");
        }
    }

    /// I6: each agent spend <= perPayCap; live spends in any rolling 24 h window <= dailyCap and at most 8;
    ///     net spends and tokens actually moved by the agent path <= budget.
    function invariant_I6_agentLimits() public view {
        uint256 n = handler.spendsLength();
        uint256 net;
        for (uint256 i; i < n; ++i) {
            (uint40 at, uint96 amount, bool active) = handler.spendAt(i);
            assertLe(amount, handler.PER_PAY(), "I6: spend over perPayCap");
            if (!active) continue;
            net += amount;
            uint256 windowSum;
            uint256 count;
            for (uint256 j; j < n; ++j) {
                (uint40 at2, uint96 amount2, bool active2) = handler.spendAt(j);
                if (active2 && at2 <= at && uint256(at2) + 24 hours > at) {
                    windowSum += amount2;
                    ++count;
                }
            }
            assertLe(windowSum, handler.DAILY(), "I6: rolling 24 h spend over dailyCap");
            assertLe(count, 8, "I6: more than 8 agent spends in 24 h");
        }
        assertLe(net, handler.BUDGET(), "I6: net agent spend over budget");
        assertLe(handler.agentMoved(), handler.BUDGET(), "I6: tokens moved by the agent path over budget");
        assertLe(handler.agentMoved(), net, "I6: agent moved more than its live spends");
    }

    /// I8: tryAgentPay from the bound agent never reverted.
    function invariant_I8_tryAgentPayNeverReverts() public view {
        assertFalse(handler.agentReverted(), "I8: tryAgentPay reverted for the bound agent");
    }

    /// I4 / I5 / I7 and the handler's outcome model (no unexpected success or revert anywhere).
    function invariant_modelHasNoViolations() public view {
        assertEq(handler.violations(), 0, handler.lastViolation());
    }

}
