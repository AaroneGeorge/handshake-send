// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {HandshakeSend} from "../src/HandshakeSend.sol";
import {HandshakeBase, ITestToken} from "./HandshakeBase.sol";
import {TestUSD8} from "./mocks/TestUSD8.sol";

/// @notice TEST-ONLY strawman: the usual "receiver signs to claim" escrow. A held payment is released if the
///         stored receiver address signs for it. No pairing code. It proves the key, not the person.
contract NaiveHandshake {
    struct Hold {
        address payer;
        address receiver;
        uint256 amount;
        bool open;
    }

    IERC20 public immutable token;
    mapping(bytes32 => Hold) public holds;
    uint256 public count;

    constructor(IERC20 token_) {
        token = token_;
    }

    function deposit(address receiver, uint256 amount) external returns (bytes32 id) {
        id = keccak256(abi.encode(address(this), block.chainid, ++count));
        holds[id] = Hold(msg.sender, receiver, amount, true);
        require(token.transferFrom(msg.sender, address(this), amount), "transfer");
    }

    function claimDigest(bytes32 id) public view returns (bytes32) {
        return MessageHashUtils.toEthSignedMessageHash(keccak256(abi.encode(address(this), id)));
    }

    /// @dev Release if the stored receiver signed. That is the whole check.
    function accept(bytes32 id, bytes calldata sig) external {
        Hold storage h = holds[id];
        require(h.open, "not open");
        require(ECDSA.recover(claimDigest(id), sig) == h.receiver, "bad signer");
        h.open = false;
        require(token.transfer(h.receiver, h.amount), "transfer");
    }
}

/// @notice Address poisoning, side by side. Alice means to pay Bob but pastes Mallory's lookalike address
///         (same first and last characters; Mallory holds its real private key). The pairing code went to the
///         real Bob over a channel Alice already trusts.
contract NaiveContrastTest is HandshakeBase {
    TestUSD8 internal mock;
    NaiveHandshake internal naive;

    function setUp() public {
        _initActors();
        mock = new TestUSD8();
        tok = ITestToken(address(mock));
        hs = new HandshakeSend(tok, MIN_TIMEOUT, MAX_TIMEOUT);
        naive = new NaiveHandshake(IERC20(address(mock)));
        mock.mint(alice, 10 * ONE);
        vm.label(mallory, "mallory (lookalike of bob)");
    }

    function test_poisoning_1_naiveSignatureOnlyEscrow_lookalikeOwnerSignsAndTakesTheMoney() public {
        vm.startPrank(alice);
        mock.approve(address(naive), C10);
        bytes32 id = naive.deposit(mallory, C10); // the pasted lookalike
        vm.stopPrank();

        // Mallory owns the lookalike key, so her signature is a perfectly valid "receiver" signature
        bytes memory sig = _sigOf(malloryKey, naive.claimDigest(id));
        vm.prank(mallory);
        naive.accept(id, sig);

        assertEq(tok.balanceOf(mallory), C10, "Mallory took Alice's money");
        assertEq(tok.balanceOf(bob), 0, "Bob got nothing");
        assertEq(tok.balanceOf(alice), 10 * ONE - C10, "Alice cannot get it back");
    }

    function test_poisoning_2_handshakeSend_lookalikeOwnerSignsButHasNoCode_revertsBadCode_aliceCancelsAndIsRefunded()
        public
    {
        (bytes32 id,, bytes32 bobsCode) = _send(aliceKey, mallory, C10, C25, "poisoned"); // same mistake
        assertEq(uint8(hs.getHold(id).state), uint8(HandshakeSend.State.Held));

        // Mallory signs a valid Accept with the lookalike's real key, but the code only went to the real Bob
        bytes32 guess = keccak256("mallory guesses");
        uint64 dl = uint64(block.timestamp + 10 minutes);
        bytes memory sig = _acceptSig(malloryKey, id, guess, dl);
        vm.prank(mallory);
        vm.expectRevert(HandshakeSend.BadCode.selector);
        hs.accept(id, guess, dl, sig);

        // Bob never accepts (the hold is not addressed to him); Alice sees "not claimed" and cancels
        vm.prank(alice);
        hs.cancel(id);

        assertEq(tok.balanceOf(mallory), 0, "Mallory got nothing");
        assertEq(tok.balanceOf(alice), 10 * ONE, "Alice has all her money back");
        (,, bool live) = hs.trustOf(alice, mallory);
        assertFalse(live, "no trust was ever granted to the lookalike");
        bobsCode; // the code exists only on Bob's side of the trusted channel
    }

    function test_poisoning_3_handshakeSend_realBobWithTheCodeCannotClaimTheLookalikeHold_revertsBadSigner() public {
        (bytes32 id,, bytes32 bobsCode) = _send(aliceKey, mallory, C10, C25, "poisoned");
        uint64 dl = uint64(block.timestamp + 10 minutes);
        bytes memory sig = _acceptSig(bobKey, id, bobsCode, dl);
        vm.expectRevert(HandshakeSend.BadSigner.selector);
        hs.accept(id, bobsCode, dl, sig);
    }
}
