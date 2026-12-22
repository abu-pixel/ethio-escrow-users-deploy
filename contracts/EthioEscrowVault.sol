// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title EthioEscrowVault
 * @notice Non-custodial universal & P2P crypto escrow vault with pull-payments and timelocks.
 */
contract EthioEscrowVault is ReentrancyGuard, AccessControl, Pausable {
    using SafeERC20 for IERC20;

    bytes32 public constant ARBITRATOR_ROLE = keccak256("ARBITRATOR_ROLE");
    uint16 public constant MAX_FEE_BPS = 250; // Hard cap: 2.50%
    uint16 public constant BPS_DENOMINATOR = 10_000;

    enum EscrowType {
        UNIVERSAL_NICHE,
        P2P_CRYPTO
    }

    enum EscrowState {
        NONE,
        FUNDED,
        PROOF_SUBMITTED,
        DISPUTED,
        COMPLETED,
        REFUNDED
    }

    struct Escrow {
        address buyer;
        address seller;
        address token;
        uint256 amount;
        uint256 feeAmount;
        uint64 fundingDeadline;
        uint64 inspectionDeadline;
        EscrowType escrowType;
        EscrowState state;
        bytes32 offchainTermsHash;
    }

    uint256 public nextEscrowId = 1;
    uint16 public feeBps;
    address public feeTreasury;

    mapping(uint256 => Escrow) public escrows;
    mapping(address => mapping(address => uint256)) public claimableBalances;

    event EscrowCreated(
        uint256 indexed escrowId,
        address indexed buyer,
        address indexed seller,
        address token,
        uint256 amount,
        uint256 feeAmount,
        EscrowType escrowType,
        bytes32 offchainTermsHash
    );
    event ProofSubmitted(uint256 indexed escrowId, address indexed actor);
    event EscrowReleased(uint256 indexed escrowId, address indexed recipient, uint256 amount);
    event EscrowRefunded(uint256 indexed escrowId, address indexed recipient, uint256 amount);
    event EscrowDisputed(uint256 indexed escrowId, address indexed initiator);
    event DisputeResolved(
        uint256 indexed escrowId,
        uint256 buyerAmount,
        uint256 sellerAmount,
        address indexed arbitrator
    );
    event Withdrawn(address indexed user, address indexed token, uint256 amount);
    event FeeUpdated(uint16 newFeeBps, address newTreasury);

    error InvalidAddress();
    error InvalidAmount();
    error InvalidDuration();
    error InvalidState();
    error Unauthorized();
    error DeadlineNotReached();
    error FeeTooHigh();
    error TransferMismatch();

    constructor(address admin, address treasury, uint16 initialFeeBps) {
        if (admin == address(0) || treasury == address(0)) revert InvalidAddress();
        if (initialFeeBps > MAX_FEE_BPS) revert FeeTooHigh();

        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(ARBITRATOR_ROLE, admin);
        feeTreasury = treasury;
        feeBps = initialFeeBps;
    }

    function createAndFundEscrow(
        address buyer,
        address seller,
        address token,
        uint256 amount,
        EscrowType escrowType,
        uint64 actionWindowSeconds,
        bytes32 offchainTermsHash
    ) external payable nonReentrant whenNotPaused returns (uint256 escrowId) {
        if (buyer == address(0) || seller == address(0) || buyer == seller) {
            revert InvalidAddress();
        }
        if (amount == 0) revert InvalidAmount();
        if (actionWindowSeconds < 15 minutes || actionWindowSeconds > 90 days) {
            revert InvalidDuration();
        }

        if (escrowType == EscrowType.UNIVERSAL_NICHE && msg.sender != buyer) {
            revert Unauthorized();
        }
        if (escrowType == EscrowType.P2P_CRYPTO && msg.sender != seller) {
            revert Unauthorized();
        }

        uint256 feeAmount = (amount * feeBps) / BPS_DENOMINATOR;
        uint256 totalRequired = amount + feeAmount;

        if (token == address(0)) {
            if (msg.value != totalRequired) revert TransferMismatch();
        } else {
            if (msg.value != 0) revert TransferMismatch();
            uint256 beforeBal = IERC20(token).balanceOf(address(this));
            IERC20(token).safeTransferFrom(msg.sender, address(this), totalRequired);
            uint256 received = IERC20(token).balanceOf(address(this)) - beforeBal;
            if (received != totalRequired) revert TransferMismatch();
        }

        escrowId = nextEscrowId++;
        escrows[escrowId] = Escrow({
            buyer: buyer,
            seller: seller,
            token: token,
            amount: amount,
            feeAmount: feeAmount,
            fundingDeadline: uint64(block.timestamp) + actionWindowSeconds,
            inspectionDeadline: 0,
            escrowType: escrowType,
            state: EscrowState.FUNDED,
            offchainTermsHash: offchainTermsHash
        });

        emit EscrowCreated(
            escrowId,
            buyer,
            seller,
            token,
            amount,
            feeAmount,
            escrowType,
            offchainTermsHash
        );
    }

    function submitProof(uint256 escrowId, uint64 inspectionSeconds) external nonReentrant whenNotPaused {
        Escrow storage e = escrows[escrowId];
        if (e.state != EscrowState.FUNDED) revert InvalidState();
        if (inspectionSeconds < 1 hours || inspectionSeconds > 14 days) revert InvalidDuration();

        if (e.escrowType == EscrowType.UNIVERSAL_NICHE) {
            if (msg.sender != e.seller) revert Unauthorized();
        } else {
            if (msg.sender != e.buyer) revert Unauthorized();
        }

        e.state = EscrowState.PROOF_SUBMITTED;
        e.inspectionDeadline = uint64(block.timestamp) + inspectionSeconds;

        emit ProofSubmitted(escrowId, msg.sender);
    }

    function releaseEscrow(uint256 escrowId) external nonReentrant whenNotPaused {
        Escrow storage e = escrows[escrowId];
        if (e.state != EscrowState.FUNDED && e.state != EscrowState.PROOF_SUBMITTED) {
            revert InvalidState();
        }

        address recipient;
        if (e.escrowType == EscrowType.UNIVERSAL_NICHE) {
            if (msg.sender != e.buyer) revert Unauthorized();
            recipient = e.seller;
        } else {
            if (msg.sender != e.seller) revert Unauthorized();
            recipient = e.buyer;
        }

        e.state = EscrowState.COMPLETED;
        _credit(recipient, e.token, e.amount);
        _credit(feeTreasury, e.token, e.feeAmount);

        emit EscrowReleased(escrowId, recipient, e.amount);
    }

    function cancelOrClaimTimeout(uint256 escrowId) external nonReentrant whenNotPaused {
        Escrow storage e = escrows[escrowId];

        if (e.state == EscrowState.FUNDED) {
            address funder = e.escrowType == EscrowType.UNIVERSAL_NICHE ? e.buyer : e.seller;
            address counterparty = e.escrowType == EscrowType.UNIVERSAL_NICHE ? e.seller : e.buyer;

            bool isVoluntaryCancel = (msg.sender == counterparty);
            bool isTimedOut = (msg.sender == funder && block.timestamp > e.fundingDeadline);
            if (!isVoluntaryCancel && !isTimedOut) revert Unauthorized();

            e.state = EscrowState.REFUNDED;
            _credit(funder, e.token, e.amount + e.feeAmount);
            emit EscrowRefunded(escrowId, funder, e.amount + e.feeAmount);
            return;
        }

        if (e.state == EscrowState.PROOF_SUBMITTED) {
            if (block.timestamp <= e.inspectionDeadline) revert DeadlineNotReached();
            if (e.escrowType == EscrowType.UNIVERSAL_NICHE && msg.sender == e.seller) {
                e.state = EscrowState.COMPLETED;
                _credit(e.seller, e.token, e.amount);
                _credit(feeTreasury, e.token, e.feeAmount);
                emit EscrowReleased(escrowId, e.seller, e.amount);
                return;
            }
            revert Unauthorized();
        }

        revert InvalidState();
    }

    function raiseDispute(uint256 escrowId) external nonReentrant {
        Escrow storage e = escrows[escrowId];
        if (e.state != EscrowState.FUNDED && e.state != EscrowState.PROOF_SUBMITTED) {
            revert InvalidState();
        }
        if (msg.sender != e.buyer && msg.sender != e.seller) revert Unauthorized();

        e.state = EscrowState.DISPUTED;
        emit EscrowDisputed(escrowId, msg.sender);
    }

    function resolveDispute(uint256 escrowId, uint16 buyerBps)
        external
        nonReentrant
        onlyRole(ARBITRATOR_ROLE)
    {
        if (buyerBps > BPS_DENOMINATOR) revert InvalidAmount();
        Escrow storage e = escrows[escrowId];
        if (e.state != EscrowState.DISPUTED) revert InvalidState();

        e.state = EscrowState.COMPLETED;

        uint256 buyerShare = (e.amount * buyerBps) / BPS_DENOMINATOR;
        uint256 sellerShare = e.amount - buyerShare;

        if (buyerShare > 0) _credit(e.buyer, e.token, buyerShare);
        if (sellerShare > 0) _credit(e.seller, e.token, sellerShare);
        if (e.feeAmount > 0) _credit(feeTreasury, e.token, e.feeAmount);

        emit DisputeResolved(escrowId, buyerShare, sellerShare, msg.sender);
    }

    function withdraw(address token) external nonReentrant {
        uint256 bal = claimableBalances[msg.sender][token];
        if (bal == 0) revert InvalidAmount();

        claimableBalances[msg.sender][token] = 0;

        if (token == address(0)) {
            (bool ok, ) = payable(msg.sender).call{value: bal}("");
            require(ok, "ETH transfer failed");
        } else {
            IERC20(token).safeTransfer(msg.sender, bal);
        }

        emit Withdrawn(msg.sender, token, bal);
    }

    function setFeeConfig(uint16 newFeeBps, address newTreasury) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newFeeBps > MAX_FEE_BPS) revert FeeTooHigh();
        if (newTreasury == address(0)) revert InvalidAddress();
        feeBps = newFeeBps;
        feeTreasury = newTreasury;
        emit FeeUpdated(newFeeBps, newTreasury);
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    function _credit(address user, address token, uint256 amount) internal {
        if (amount > 0) {
            claimableBalances[user][token] += amount;
        }
    }
}
