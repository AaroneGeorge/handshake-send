// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {HandshakeSend} from "../../src/HandshakeSend.sol";
import {HandshakeBase, ITestToken} from "../HandshakeBase.sol";

/// @notice Smoke tests for HandshakeSend against the REAL tUSD8 (Circle FiatToken v2.2 style) on a fork of Aevum.
///         Run with: forge test --match-path 'test/fork/*' --fork-url https://rpc-test.qday.info
contract HandshakeForkTest is HandshakeBase {
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function setUp() public {
        _initActors();
        tok = ITestToken(TUSD8);
        hs = new HandshakeSend(tok, MIN_TIMEOUT, MAX_TIMEOUT);
        deal(TUSD8, alice, 5 * uint256(ONE));
    }

    function test_fork_tusd8DomainMatchesHardCoded() public view {
        assertEq(block.chainid, 44005, "run with --fork-url https://rpc-test.qday.info");
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("tUSD8"),
                keccak256("2"),
                uint256(44005),
                TUSD8
            )
        );
        assertEq(tok.DOMAIN_SEPARATOR(), expected);
        assertEq(hs.domainSeparator(), _hsDomain());
    }

    function test_fork_depositHoldsViaRealReceiveWithAuthorization() public {
        uint256 before = tok.balanceOf(alice);
        (bytes32 id, bool direct, bytes32 code) = _send(aliceKey, bob, C10, C25, "hold");
        assertFalse(direct);
        HandshakeSend.Hold memory h = hs.getHold(id);
        assertEq(uint8(h.state), uint8(HandshakeSend.State.Held));
        assertEq(tok.balanceOf(address(hs)), C10);
        assertEq(tok.balanceOf(alice), before - C10);
        assertEq(hs.totalHeld(), C10);
        assertTrue(tok.authorizationState(alice, keccak256(abi.encode(id, _commit(id, code)))));
    }

    function test_fork_acceptReleasesAndSetsTrust() public {
        (bytes32 id,, bytes32 code) = _send(aliceKey, bob, C10, C25, "accept");
        _accept(bobKey, id, code);
        assertEq(tok.balanceOf(bob), C10);
        assertEq(tok.balanceOf(address(hs)), 0);
        assertEq(uint8(hs.getHold(id).state), uint8(HandshakeSend.State.Released));
        (uint96 cap,, bool live) = hs.trustOf(alice, bob);
        assertEq(cap, C25);
        assertTrue(live);
    }

    function test_fork_trustedPairPaysDirect() public {
        _handshake(bobKey, C25, "hs");
        (bytes32 id, bool direct,) = _send(aliceKey, bob, C20, C25, "direct");
        assertTrue(direct);
        assertEq(tok.balanceOf(bob), C10 + C20);
        assertEq(uint8(hs.getHold(id).state), uint8(HandshakeSend.State.Released));
        // over the pair cap: held again
        (, bool direct2,) = _send(aliceKey, bob, C40, C25, "over-cap");
        assertFalse(direct2);
        assertEq(hs.totalHeld(), C40);
    }

    function test_fork_cancelReturnsToSender() public {
        uint256 before = tok.balanceOf(alice);
        (bytes32 id,,) = _send(aliceKey, bob, C10, C25, "cancel");
        vm.prank(alice);
        hs.cancel(id);
        assertEq(tok.balanceOf(alice), before);
        assertEq(uint8(hs.getHold(id).state), uint8(HandshakeSend.State.Cancelled));
        assertEq(hs.totalHeld(), 0);
    }

    function test_fork_refundAfterTimeoutByStranger() public {
        uint256 before = tok.balanceOf(alice);
        (bytes32 id,,) = _send(aliceKey, bob, C10, C25, "refund");
        vm.prank(carol);
        vm.expectRevert(HandshakeSend.NotExpired.selector);
        hs.refund(id);
        vm.warp(block.timestamp + TIMEOUT);
        vm.prank(carol);
        hs.refund(id);
        assertEq(tok.balanceOf(alice), before);
        assertEq(uint8(hs.getHold(id).state), uint8(HandshakeSend.State.Refunded));
    }

    function test_fork_malloryLookalikeWithoutCodeRevertsBadCode() public {
        // Alice pastes Mallory's lookalike address; Mallory holds its key but never gets the claim link.
        uint256 before = tok.balanceOf(alice);
        (bytes32 id,,) = _send(aliceKey, mallory, C10, C25, "lookalike");
        bytes32 guess = keccak256("mallory-guess");
        uint64 deadline = uint64(block.timestamp + 10 minutes);
        bytes memory sig = _acceptSig(malloryKey, id, guess, deadline);
        vm.prank(mallory);
        vm.expectRevert(HandshakeSend.BadCode.selector);
        hs.accept(id, guess, deadline, sig);
        vm.prank(alice);
        hs.cancel(id);
        assertEq(tok.balanceOf(alice), before);
        assertEq(tok.balanceOf(mallory), 0);
    }

    function test_fork_permitMandateAgentPaidHeldRefused() public {
        _handshake(bobKey, C25, "hs-bob");
        _demoMandate(); // real permit for exactly the budget
        assertEq(tok.allowance(alice, address(hs)), ONE);
        vm.prank(alice);
        hs.setPayee(bob, C25, uint40(block.timestamp + 1 days));

        // #1 approved payee: paid straight from Alice's wallet
        uint256 bobBefore = tok.balanceOf(bob);
        vm.expectEmit(true, true, true, true, address(hs));
        emit HandshakeSend.AgentPaid(alice, agent, bob, C10, "inv-1");
        (HandshakeSend.Outcome o1,) = _agentPay(bob, C10, "inv-1");
        assertEq(uint8(o1), uint8(HandshakeSend.Outcome.Paid));
        assertEq(tok.balanceOf(bob), bobBefore + C10);

        // #2 new (poisoned) payee: held for the owner, no tokens move
        uint256 aliceBefore = tok.balanceOf(alice);
        (HandshakeSend.Outcome o2, bytes32 hid) = _agentPay(mallory, C10, "inv-2");
        assertEq(uint8(o2), uint8(HandshakeSend.Outcome.Held));
        HandshakeSend.Hold memory h = hs.getHold(hid);
        assertEq(uint8(h.kind), uint8(HandshakeSend.Kind.Agent));
        assertEq(h.codeCommit, bytes32(0));
        assertEq(tok.balanceOf(alice), aliceBefore);

        // #3 over the per-payment cap: refused, tx succeeds, event logged
        vm.expectEmit(true, true, true, true, address(hs));
        emit HandshakeSend.Refused(alice, agent, bob, C90, "inv-3", hs.OVER_PER_PAYMENT_CAP());
        (HandshakeSend.Outcome o3,) = _agentPay(bob, C90, "inv-3");
        assertEq(uint8(o3), uint8(HandshakeSend.Outcome.Refused));
    }

    function test_fork_agentNewPayeeHeldWithReason() public {
        _demoMandate();
        bytes32 expectedId =
            keccak256(abi.encode(address(hs), block.chainid, "AGENT", alice, vendor, uint96(C10), bytes32("inv-v")));
        vm.expectEmit(true, true, true, true, address(hs));
        emit HandshakeSend.AgentHeld(alice, agent, vendor, C10, "inv-v", expectedId, hs.NEW_PAYEE());
        (HandshakeSend.Outcome o, bytes32 hid) = _agentPay(vendor, C10, "inv-v");
        assertEq(uint8(o), uint8(HandshakeSend.Outcome.Held));
        // owner approves, vendor accepts with the code: paid from Alice's wallet via transferFrom
        bytes32 code = keccak256("vendor-code");
        vm.prank(alice);
        hs.ownerApprove(hid, _commit(hid, code));
        _accept(vendorKey, hid, code);
        assertEq(tok.balanceOf(vendor), C10);
        (, , bool live) = hs.trustOf(alice, vendor);
        assertTrue(live);
    }
}
