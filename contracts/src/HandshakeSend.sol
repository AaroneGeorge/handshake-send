// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @dev The parts of tUSD8 (Circle FiatToken v2.2 style: EIP-3009 + EIP-2612) this contract uses.
interface IStablecoin is IERC20 {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;

    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external;
}

/// @title HandshakeSend: Confirmation of Payee for stablecoin payments, without a registry.
/// @notice The first payment from a sender to a new address is HELD here. It is released only when the receiver
///         signs an EIP-712 Accept (proof of the key) that carries the 256-bit pairing code from the sender's claim
///         link (proof they are the person the sender meant: the link travelled through a channel the sender
///         already trusts). A poisoner who owns a lookalike address has the key but never gets the code.
///         Until release the payer can cancel; after the timeout anyone can refund it to the payer.
///         A completed handshake gives the sender directional trust in that receiver, capped per payment and
///         expiring after 30 days, so later payments up to the cap go straight through.
///
///         Agent mandates: an owner lets one agent key spend from the owner's wallet with a per-payment cap, a
///         rolling 24 h cap, a lifetime budget and an expiry, revocable at once. The agent may pay only payees the
///         OWNER promoted (and only after a live handshake). For any other address the agent can only open a
///         request that the owner must approve before the receiver can accept it. `tryAgentPay` never reverts on a
///         policy failure: it emits `Refused`, so every refusal is in the on-chain audit trail.
contract HandshakeSend is EIP712, ReentrancyGuard {
    // ------------------------------------------------------------------ types

    enum State {
        None,
        Held,
        Released,
        Cancelled,
        Refunded
    }

    enum Kind {
        Sender,
        Agent
    }

    enum Outcome {
        Refused,
        Paid,
        Held
    }

    struct Hold {
        address payer; // sender (Kind.Sender) or mandate owner (Kind.Agent)
        uint96 amount;
        address receiver;
        uint40 expiry;
        uint40 createdAt;
        State state;
        Kind kind;
        uint8 ringSlot; // agent holds: slot in the owner's spend ring (for credit-back)
        uint32 epoch; // agent holds: mandate epoch they were counted under (credit-back only to that mandate)
        uint96 trustCap; // per-payment cap of the trust granted on release
        bytes32 codeCommit; // keccak256(abi.encode(holdId, code)); 0 = not acceptable yet (agent hold before ownerApprove)
    }

    struct Trust {
        uint96 cap;
        uint40 until;
    }

    struct Mandate {
        address agent;
        uint96 perPayCap;
        uint96 dailyCap;
        uint96 budgetLeft;
        uint40 expiry;
        uint32 epoch;
        bool revoked;
        uint8 ringHead;
    }

    struct Spend {
        uint40 at;
        uint96 amount;
    }

    /// @notice What the sender signs for: every field is bound into the EIP-3009 nonce through the hold id.
    struct HoldParams {
        address sender;
        address receiver;
        uint96 amount;
        uint40 timeout;
        uint96 trustCap;
        bytes32 salt;
    }

    /// @notice The sender's EIP-3009 ReceiveWithAuthorization signature (to = this contract).
    struct Auth {
        uint256 validAfter;
        uint256 validBefore;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    /// @notice An EIP-2612 permit for the mandate budget. deadline == 0 means "no permit, I approved already".
    struct Permit {
        uint256 deadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    // ------------------------------------------------------------------ reason codes (Refused / AgentHeld)

    uint8 public constant REVOKED = 1;
    uint8 public constant EXPIRED = 2;
    uint8 public constant DUPLICATE_INVOICE = 3;
    uint8 public constant BAD_PAYEE_OR_AMOUNT = 4;
    uint8 public constant OVER_PER_PAYMENT_CAP = 5;
    uint8 public constant OVER_BUDGET = 6;
    uint8 public constant OVER_DAILY_CAP = 7;
    uint8 public constant OWNER_FUNDS = 8;
    uint8 public constant TRANSFER_FAILED = 9;
    uint8 public constant NEW_PAYEE = 10;
    uint8 public constant OVER_PAYEE_CAP = 11;

    // ------------------------------------------------------------------ constants

    uint96 public constant DUST = 10_000; // 0.01 tUSD8
    uint40 public constant TRUST_TTL = 30 days;
    uint40 public constant MAX_MANDATE_TTL = 30 days;
    uint40 public constant AGENT_HOLD_TIMEOUT = 1 days;
    uint40 public constant WINDOW = 24 hours;
    uint8 public constant RING = 8;

    bytes32 public constant ACCEPT_TYPEHASH = keccak256(
        "Accept(bytes32 holdId,address payer,address receiver,address token,uint256 amount,bytes32 code,uint64 deadline)"
    );
    bytes32 public constant CANCEL_TYPEHASH = keccak256("Cancel(bytes32 holdId,uint64 deadline)");
    /// @dev The agent key consents to serve this owner, so nobody can squat an agent address with a junk mandate.
    bytes32 public constant BIND_TYPEHASH = keccak256("Bind(address owner,address agent,uint64 deadline)");
    /// @dev A gasless deposit authorization may be valid for at most this long (limits a stale signed payment).
    uint256 public constant MAX_AUTH_WINDOW = 15 minutes;

    // ------------------------------------------------------------------ state

    IStablecoin public immutable token;
    uint40 public immutable minTimeout;
    uint40 public immutable maxTimeout;

    mapping(bytes32 => Hold) internal _holds;
    mapping(address => mapping(address => Trust)) public trust; // L1: from => to
    mapping(address => mapping(address => Trust)) public payees; // L2: owner => payee the agent may pay
    mapping(address => Mandate) public mandates; // one per owner
    mapping(address => address) public ownerOfAgent; // one owner per agent
    mapping(address => Spend[8]) internal _ring; // rolling 24 h window per owner
    mapping(address => mapping(bytes32 => bool)) public invoiceSeen; // owner => invoiceRef
    mapping(bytes32 => bytes32) public agentInvoice; // agent holdId => invoiceRef (cleared from invoiceSeen on cancel)
    mapping(address => uint256) public owed; // pull fallback when a push fails

    /// @notice Sum of escrowed amounts of all Held sender holds. Invariant: token.balanceOf(this) >= totalHeld + totalOwed.
    uint256 public totalHeld;
    uint256 public totalOwed;

    // ------------------------------------------------------------------ events

    event HoldCreated(
        bytes32 indexed holdId, address indexed payer, address indexed receiver, uint96 amount, uint40 expiry, Kind kind
    );
    event PaidDirect(bytes32 indexed holdId, address indexed sender, address indexed receiver, uint96 amount);
    event Released(bytes32 indexed holdId, address indexed receiver, uint96 amount);
    event Cancelled(bytes32 indexed holdId, address indexed payer, uint96 amount);
    event Refunded(bytes32 indexed holdId, address indexed payer, uint96 amount, address caller);
    event RefundOwed(bytes32 indexed holdId, address indexed payer, uint96 amount);
    event OwedWithdrawn(address indexed to, uint256 amount);
    event TrustSet(address indexed from, address indexed to, uint96 cap, uint40 until);
    event TrustRevoked(address indexed from, address indexed to, address by);
    event MandateSet(
        address indexed owner,
        address indexed agent,
        uint96 perPayCap,
        uint96 dailyCap,
        uint96 budget,
        uint40 expiry,
        uint32 epoch
    );
    event MandateRevoked(address indexed owner, address indexed agent, uint32 epoch);
    event PayeeSet(address indexed owner, address indexed payee, uint96 cap, uint40 until);
    event PayeeRemoved(address indexed owner, address indexed payee);
    event OwnerApproved(bytes32 indexed holdId, address indexed owner);
    event AgentPaid(address indexed owner, address indexed agent, address indexed payee, uint96 amount, bytes32 invoiceRef);
    event AgentHeld(
        address indexed owner,
        address indexed agent,
        address indexed payee,
        uint96 amount,
        bytes32 invoiceRef,
        bytes32 holdId,
        uint8 reason
    );
    event Refused(
        address indexed owner, address indexed agent, address indexed payee, uint96 amount, bytes32 invoiceRef, uint8 reason
    );

    // ------------------------------------------------------------------ errors

    error BadParams();
    error HoldExists();
    error NotHeld();
    error Expired();
    error NotExpired();
    error NotApproved();
    error AlreadyApproved();
    error BadCode();
    error BadSigner();
    error SigExpired();
    error NotPayer();
    error NotAgent();
    error NoMandate();
    error NotHandshaken();
    error NothingOwed();
    error TransferFailed();

    constructor(IStablecoin token_, uint40 minTimeout_, uint40 maxTimeout_) EIP712("HandshakeSend", "1") {
        if (address(token_) == address(0) || minTimeout_ == 0 || maxTimeout_ < minTimeout_) revert BadParams();
        token = token_;
        minTimeout = minTimeout_;
        maxTimeout = maxTimeout_;
    }

    // ================================================================== sender path

    /// @notice Gasless send, submitted by anyone (the relayer). Pulls `p.amount` from `p.sender` with the sender's
    ///         EIP-3009 authorization, whose nonce is `computeNonce(holdId, codeCommit)`: the signature is valid only for
    ///         exactly these params and this code commitment. Trusted pair and amount <= cap: paid straight through.
    ///         Otherwise held until the receiver accepts with the code.
    function deposit(HoldParams calldata p, bytes32 codeCommit, Auth calldata a)
        external
        nonReentrant
        returns (bytes32 holdId, bool direct)
    {
        if (
            p.receiver == address(0) || p.receiver == p.sender || p.receiver == address(this)
                || p.receiver == address(token) || p.sender == address(0) || p.amount < DUST
                || p.timeout < minTimeout || p.timeout > maxTimeout || codeCommit == bytes32(0)
                || a.validBefore > block.timestamp + MAX_AUTH_WINDOW
        ) revert BadParams();
        holdId = computeHoldId(p);
        if (_holds[holdId].state != State.None) revert HoldExists();

        token.receiveWithAuthorization(
            p.sender,
            address(this),
            p.amount,
            a.validAfter,
            a.validBefore,
            computeNonce(holdId, codeCommit),
            a.v,
            a.r,
            a.s
        );

        Trust memory t = trust[p.sender][p.receiver];
        direct = t.until > block.timestamp && p.amount <= t.cap;
        Hold storage h = _holds[holdId];
        h.payer = p.sender;
        h.amount = p.amount;
        h.receiver = p.receiver;
        h.createdAt = uint40(block.timestamp);
        h.kind = Kind.Sender;
        h.trustCap = p.trustCap;
        h.codeCommit = codeCommit;

        if (direct) {
            h.state = State.Released; // record kept for receipts
            h.expiry = uint40(block.timestamp);
            _push(p.receiver, p.amount);
            emit PaidDirect(holdId, p.sender, p.receiver, p.amount);
        } else {
            h.state = State.Held;
            h.expiry = uint40(block.timestamp) + p.timeout;
            totalHeld += p.amount;
            emit HoldCreated(holdId, p.sender, p.receiver, p.amount, h.expiry, Kind.Sender);
        }
    }

    // ================================================================== accept

    /// @notice Release a held payment. Needs the receiver's EIP-712 Accept signature (EOA or ERC-1271 wallet) AND
    ///         the pairing code. Anyone may submit; the money only ever goes to the stored receiver.
    function accept(bytes32 holdId, bytes32 code, uint64 deadline, bytes calldata sig) external nonReentrant {
        Hold storage h = _holds[holdId];
        if (h.state != State.Held) revert NotHeld();
        if (block.timestamp >= h.expiry) revert Expired();
        if (block.timestamp > deadline) revert SigExpired();
        if (h.codeCommit == bytes32(0)) revert NotApproved();
        if (computeCommit(holdId, code) != h.codeCommit) revert BadCode();
        if (!SignatureChecker.isValidSignatureNow(h.receiver, acceptDigest(holdId, code, deadline), sig)) {
            revert BadSigner();
        }

        h.state = State.Released;
        address payer = h.payer;
        address receiver = h.receiver;
        uint96 amount = h.amount;

        uint40 until = uint40(block.timestamp) + TRUST_TTL;
        if (h.trustCap > 0) {
            trust[payer][receiver] = Trust({cap: h.trustCap, until: until});
            emit TrustSet(payer, receiver, h.trustCap, until);
        }

        if (h.kind == Kind.Sender) {
            totalHeld -= amount;
            _push(receiver, amount);
        } else {
            // Agent requests are not escrowed: the owner's wallet pays at release, after the owner approved it.
            if (!_tryTransferFrom(payer, receiver, amount)) revert TransferFailed();
        }
        emit Released(holdId, receiver, amount);
    }

    // ================================================================== cancel / refund

    /// @notice The payer takes a held payment back, at any time before release. Direct call, no relayer needed.
    function cancel(bytes32 holdId) external nonReentrant {
        Hold storage h = _holds[holdId];
        if (h.state != State.Held) revert NotHeld();
        if (msg.sender != h.payer) revert NotPayer();
        _close(holdId, h, State.Cancelled);
    }

    /// @notice Gasless cancel through the relayer, signed by the payer.
    function cancelWithSig(bytes32 holdId, uint64 deadline, bytes calldata sig) external nonReentrant {
        Hold storage h = _holds[holdId];
        if (h.state != State.Held) revert NotHeld();
        if (block.timestamp > deadline) revert SigExpired();
        if (!SignatureChecker.isValidSignatureNow(h.payer, cancelDigest(holdId, deadline), sig)) revert BadSigner();
        _close(holdId, h, State.Cancelled);
    }

    /// @notice After the timeout anyone may send a held payment back to its payer (never anywhere else).
    function refund(bytes32 holdId) external nonReentrant {
        Hold storage h = _holds[holdId];
        if (h.state != State.Held) revert NotHeld();
        if (block.timestamp < h.expiry) revert NotExpired();
        _close(holdId, h, State.Refunded);
    }

    /// @notice Pull a refund that could not be pushed (e.g. the token refused the transfer to the payer).
    function withdrawOwed() external nonReentrant {
        uint256 amount = owed[msg.sender];
        if (amount == 0) revert NothingOwed();
        owed[msg.sender] = 0;
        totalOwed -= amount;
        if (!token.transfer(msg.sender, amount)) revert TransferFailed();
        emit OwedWithdrawn(msg.sender, amount);
    }

    // ================================================================== trust

    /// @notice Either side ends the pair's trust (both directions) and any agent-payee entry between them.
    function revokeTrust(address other) external {
        delete trust[msg.sender][other];
        delete trust[other][msg.sender];
        emit TrustRevoked(msg.sender, other, msg.sender);
        emit TrustRevoked(other, msg.sender, msg.sender);
        if (payees[msg.sender][other].until != 0) {
            delete payees[msg.sender][other];
            emit PayeeRemoved(msg.sender, other);
        }
        if (payees[other][msg.sender].until != 0) {
            delete payees[other][msg.sender];
            emit PayeeRemoved(other, msg.sender);
        }
    }

    // ================================================================== agent mandate (owner side)

    /// @notice Bind `agent` to the caller with caps. `agentSig` is the agent key's EIP-712 Bind(owner, agent,
    ///         bindDeadline) consent. With `p.deadline != 0` also submits an EIP-2612 permit for exactly `budget`.
    ///         Replaces any earlier mandate (new epoch, counters cleared). Only the owner can raise limits.
    function setMandate(
        address agent,
        uint96 perPayCap,
        uint96 dailyCap,
        uint96 budget,
        uint40 expiry,
        Permit calldata p,
        uint64 bindDeadline,
        bytes calldata agentSig
    ) external nonReentrant {
        if (
            agent == address(0) || agent == msg.sender || perPayCap == 0 || perPayCap > dailyCap || dailyCap > budget
                || expiry <= block.timestamp || expiry > block.timestamp + MAX_MANDATE_TTL
        ) revert BadParams();
        address bound = ownerOfAgent[agent];
        if (bound != address(0) && bound != msg.sender) {
            Mandate memory other = mandates[bound]; // a revoked or expired mandate frees its agent
            if (other.agent == agent && !other.revoked && other.expiry > block.timestamp) revert BadParams();
        }
        if (block.timestamp > bindDeadline) revert SigExpired();
        if (!SignatureChecker.isValidSignatureNow(agent, bindDigest(msg.sender, agent, bindDeadline), agentSig)) {
            revert BadSigner();
        }

        if (p.deadline != 0) {
            // A front-run of the same permit is fine as long as the allowance is in place.
            try token.permit(msg.sender, address(this), budget, p.deadline, p.v, p.r, p.s) {} catch {}
        }
        if (token.allowance(msg.sender, address(this)) < budget) revert BadParams();

        Mandate storage m = mandates[msg.sender];
        if (m.agent != address(0) && m.agent != agent && ownerOfAgent[m.agent] == msg.sender) {
            delete ownerOfAgent[m.agent]; // only release our own binding, never another owner's
        }
        uint32 epoch = m.epoch + 1;
        mandates[msg.sender] = Mandate({
            agent: agent,
            perPayCap: perPayCap,
            dailyCap: dailyCap,
            budgetLeft: budget,
            expiry: expiry,
            epoch: epoch,
            revoked: false,
            ringHead: 0
        });
        delete _ring[msg.sender];
        ownerOfAgent[agent] = msg.sender;
        emit MandateSet(msg.sender, agent, perPayCap, dailyCap, budget, expiry, epoch);
    }

    /// @notice Stop the agent at once. Its open requests still need the owner, who can cancel them.
    function revokeMandate() external {
        Mandate storage m = mandates[msg.sender];
        if (m.agent == address(0)) revert NoMandate();
        m.revoked = true;
        emit MandateRevoked(msg.sender, m.agent, m.epoch);
    }

    /// @notice Promote a handshaken payee so the agent may pay it directly (owner key only; the agent has no say).
    function setPayee(address payee, uint96 cap, uint40 until) external {
        Trust memory t = trust[msg.sender][payee];
        if (t.until <= block.timestamp) revert NotHandshaken();
        Mandate memory m = mandates[msg.sender];
        if (m.agent == address(0)) revert NoMandate();
        if (cap == 0 || cap > m.perPayCap || until <= block.timestamp || until > t.until) revert BadParams();
        payees[msg.sender][payee] = Trust({cap: cap, until: until});
        emit PayeeSet(msg.sender, payee, cap, until);
    }

    function removePayee(address payee) external {
        delete payees[msg.sender][payee];
        emit PayeeRemoved(msg.sender, payee);
    }

    /// @notice The owner approves an agent's request to a new address: sets the code commitment (the owner's app
    ///         generated the code and sends the claim link to the vendor's known contact). Only then can it be accepted.
    function ownerApprove(bytes32 holdId, bytes32 codeCommit) external {
        Hold storage h = _holds[holdId];
        if (h.payer != msg.sender || h.kind != Kind.Agent) revert NotPayer();
        if (h.state != State.Held) revert NotHeld();
        if (h.codeCommit != bytes32(0)) revert AlreadyApproved();
        if (codeCommit == bytes32(0)) revert BadParams();
        h.codeCommit = codeCommit;
        emit OwnerApproved(holdId, msg.sender);
    }

    // ================================================================== agent path

    /// @notice The bound agent asks to pay `payee` from its owner's wallet. Never reverts on a policy failure: emits
    ///         `Refused(reason)` and returns. Owner-promoted payee within its cap: paid now. Any other address: a
    ///         request is opened that only the owner can approve (`AgentHeld`).
    function tryAgentPay(address payee, uint96 amount, bytes32 invoiceRef)
        external
        nonReentrant
        returns (Outcome outcome, bytes32 holdId)
    {
        address owner = ownerOfAgent[msg.sender];
        if (owner == address(0)) revert NotAgent();
        Mandate storage m = mandates[owner];
        if (m.agent != msg.sender) revert NotAgent();

        uint8 reason = _policy(m, owner, payee, amount, invoiceRef);
        if (reason != 0) {
            emit Refused(owner, msg.sender, payee, amount, invoiceRef, reason);
            return (Outcome.Refused, bytes32(0));
        }

        Trust memory pe = payees[owner][payee];
        if (pe.until > block.timestamp && amount <= pe.cap) {
            if (!_tryTransferFrom(owner, payee, amount)) {
                emit Refused(owner, msg.sender, payee, amount, invoiceRef, TRANSFER_FAILED);
                return (Outcome.Refused, bytes32(0));
            }
            _record(m, owner, amount, invoiceRef);
            emit AgentPaid(owner, msg.sender, payee, amount, invoiceRef);
            return (Outcome.Paid, bytes32(0));
        }

        holdId = keccak256(abi.encode(address(this), block.chainid, "AGENT", owner, payee, amount, invoiceRef));
        if (_holds[holdId].state != State.None) {
            emit Refused(owner, msg.sender, payee, amount, invoiceRef, DUPLICATE_INVOICE);
            return (Outcome.Refused, bytes32(0));
        }
        uint8 slot = _record(m, owner, amount, invoiceRef);
        agentInvoice[holdId] = invoiceRef;
        Hold storage h = _holds[holdId];
        h.payer = owner;
        h.amount = amount;
        h.receiver = payee;
        h.expiry = uint40(block.timestamp) + AGENT_HOLD_TIMEOUT;
        h.createdAt = uint40(block.timestamp);
        h.state = State.Held;
        h.kind = Kind.Agent;
        h.ringSlot = slot;
        h.epoch = m.epoch;
        h.trustCap = amount; // on release the owner gets an L1 handshake with this payee (lets the owner promote it)
        uint8 heldReason = pe.until > block.timestamp ? OVER_PAYEE_CAP : NEW_PAYEE;
        emit HoldCreated(holdId, owner, payee, amount, h.expiry, Kind.Agent);
        emit AgentHeld(owner, msg.sender, payee, amount, invoiceRef, holdId, heldReason);
        return (Outcome.Held, holdId);
    }

    // ================================================================== views

    function getHold(bytes32 holdId) external view returns (Hold memory) {
        return _holds[holdId];
    }

    function trustOf(address from, address to) external view returns (uint96 cap, uint40 until, bool live) {
        Trust memory t = trust[from][to];
        return (t.cap, t.until, t.until > block.timestamp);
    }

    /// @return m the mandate; spent24h agent spend in the rolling window; spendable what the agent could spend now
    ///         (min of budget left, daily room, the owner's allowance and balance).
    function mandateOf(address owner) external view returns (Mandate memory m, uint256 spent24h, uint256 spendable) {
        m = mandates[owner];
        spent24h = spentLast24h(owner);
        if (m.revoked || m.expiry <= block.timestamp) return (m, spent24h, 0);
        spendable = m.budgetLeft;
        uint256 room = m.dailyCap > spent24h ? m.dailyCap - spent24h : 0;
        if (room < spendable) spendable = room;
        uint256 allowance = token.allowance(owner, address(this));
        if (allowance < spendable) spendable = allowance;
        uint256 balance = token.balanceOf(owner);
        if (balance < spendable) spendable = balance;
    }

    function spentLast24h(address owner) public view returns (uint256 total) {
        Spend[8] storage r = _ring[owner];
        for (uint256 i; i < RING; ++i) {
            if (r[i].at != 0 && r[i].at + WINDOW > block.timestamp) total += r[i].amount;
        }
    }

    function computeHoldId(HoldParams calldata p) public view returns (bytes32) {
        return keccak256(
            abi.encode(address(this), block.chainid, p.sender, p.receiver, p.amount, p.timeout, p.trustCap, p.salt)
        );
    }

    function computeCommit(bytes32 holdId, bytes32 code) public pure returns (bytes32) {
        return keccak256(abi.encode(holdId, code));
    }

    function computeNonce(bytes32 holdId, bytes32 codeCommit) public pure returns (bytes32) {
        return keccak256(abi.encode(holdId, codeCommit));
    }

    function acceptDigest(bytes32 holdId, bytes32 code, uint64 deadline) public view returns (bytes32) {
        Hold storage h = _holds[holdId];
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    ACCEPT_TYPEHASH, holdId, h.payer, h.receiver, address(token), uint256(h.amount), code, deadline
                )
            )
        );
    }

    function cancelDigest(bytes32 holdId, uint64 deadline) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(CANCEL_TYPEHASH, holdId, deadline)));
    }

    function bindDigest(address owner, address agent, uint64 deadline) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(BIND_TYPEHASH, owner, agent, deadline)));
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ================================================================== internals

    function _policy(Mandate storage m, address owner, address payee, uint96 amount, bytes32 invoiceRef)
        internal
        view
        returns (uint8)
    {
        if (m.revoked) return REVOKED;
        if (block.timestamp >= m.expiry) return EXPIRED;
        if (invoiceSeen[owner][invoiceRef]) return DUPLICATE_INVOICE;
        if (
            amount < DUST || payee == address(0) || payee == owner || payee == msg.sender || payee == address(this)
                || payee == address(token)
        ) return BAD_PAYEE_OR_AMOUNT;
        if (amount > m.perPayCap) return OVER_PER_PAYMENT_CAP;
        if (amount > m.budgetLeft) return OVER_BUDGET;
        Spend storage oldest = _ring[owner][m.ringHead];
        if (spentLast24h(owner) + amount > m.dailyCap || (oldest.at != 0 && oldest.at + WINDOW > block.timestamp)) {
            return OVER_DAILY_CAP; // also: at most 8 agent spends per rolling 24 h
        }
        if (token.allowance(owner, address(this)) < amount || token.balanceOf(owner) < amount) return OWNER_FUNDS;
        return 0;
    }

    function _record(Mandate storage m, address owner, uint96 amount, bytes32 invoiceRef) internal returns (uint8 slot) {
        invoiceSeen[owner][invoiceRef] = true;
        m.budgetLeft -= amount;
        slot = m.ringHead;
        _ring[owner][slot] = Spend({at: uint40(block.timestamp), amount: amount});
        m.ringHead = uint8((slot + 1) % RING);
    }

    /// @dev Cancel and refund end here: money only goes back to the payer. Agent requests were never escrowed, so
    ///      closing one moves no tokens; it gives the reserved amount back to the budget and the 24 h window.
    function _close(bytes32 holdId, Hold storage h, State to) internal {
        h.state = to;
        address payer = h.payer;
        uint96 amount = h.amount;
        if (h.kind == Kind.Sender) {
            totalHeld -= amount;
            if (!_tryTransfer(payer, amount)) {
                owed[payer] += amount;
                totalOwed += amount;
                emit RefundOwed(holdId, payer, amount);
            }
        } else {
            Mandate storage m = mandates[payer];
            invoiceSeen[payer][agentInvoice[holdId]] = false; // a cancelled poisoned invoice must not block the real one
            if (h.epoch == m.epoch) {
                // Credit back only to the mandate it was counted under; a newer mandate starts from its own budget.
                m.budgetLeft += amount;
                Spend storage s = _ring[payer][h.ringSlot];
                if (s.at == h.createdAt && s.amount == amount) delete _ring[payer][h.ringSlot];
            }
        }
        if (to == State.Cancelled) emit Cancelled(holdId, payer, amount);
        else emit Refunded(holdId, payer, amount, msg.sender);
    }

    function _push(address to, uint256 amount) internal {
        if (!_tryTransfer(to, amount)) revert TransferFailed();
    }

    function _tryTransfer(address to, uint256 amount) internal returns (bool) {
        (bool ok, bytes memory ret) = address(token).call(abi.encodeCall(IERC20.transfer, (to, amount)));
        return ok && (ret.length == 0 || abi.decode(ret, (bool)));
    }

    function _tryTransferFrom(address from, address to, uint256 amount) internal returns (bool) {
        (bool ok, bytes memory ret) = address(token).call(abi.encodeCall(IERC20.transferFrom, (from, to, amount)));
        return ok && (ret.length == 0 || abi.decode(ret, (bool)));
    }
}
