import React, { useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  ArrowDownToLine,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  FileCheck2,
  ImageUp,
  Lock,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Star,
  Wallet,
  XCircle,
} from 'lucide-react';
import { computeTermsSha256, escrowApi } from '../lib/api.ts';
import {
  calculateExternalWithdrawalQuote,
  DEFAULT_EXTERNAL_FEE_RATE,
  getNetworkGasFeeAndMin,
} from '../lib/cryptoFees.ts';
import {
  connectWalletProvider,
  signAndDepositEscrowOnchain,
  signEscrowBalanceLock,
} from '../lib/web3.ts';
import {
  formatReceivingRailsEntries,
  getNicheLabel,
  PAYMENT_RAIL_LABELS,
  type CounterpartySummary,
  type CurrencyCode,
  type EscrowOrder,
  type EscrowStatus,
  type EvmChainName,
  type LinkedCryptoDestination,
  type PaymentCapabilities,
  type UserProfile,
  type WithdrawalItem,
} from '../types/escrow.ts';

interface VaultsViewProps {
  user: UserProfile | null;
  token: string | null;
  escrows: EscrowOrder[];
  counterparties?: CounterpartySummary[];
  claimableBalances: Partial<Record<CurrencyCode, number>>;
  withdrawals: WithdrawalItem[];
  paymentConfig?: PaymentCapabilities | null;
  onRequireAuth: () => void;
  onEscrowUpdated: (escrow: EscrowOrder, balances?: Partial<Record<CurrencyCode, number>>) => void;
  onBalanceWithdrawn: (
    withdrawal: WithdrawalItem,
    balances: Partial<Record<CurrencyCode, number>>
  ) => void;
}

function StatusDisplay({ status }: { status: EscrowStatus }) {
  const map: Record<EscrowStatus, { label: string; colorClass: string; Icon: React.ElementType }> = {
    CREATED: {
      label: 'Started · Waiting to Lock',
      colorClass: 'text-slate-600 dark:text-slate-300',
      Icon: Clock,
    },
    FUNDED: {
      label: 'Locked · Waiting for Payment',
      colorClass: 'text-emerald-700 dark:text-emerald-400',
      Icon: Lock,
    },
    PROOF_SUBMITTED: {
      label: 'Paid · Check & Release',
      colorClass: 'text-amber-700 dark:text-amber-400',
      Icon: FileCheck2,
    },
    DISPUTED: {
      label: 'Paused · Help Needed',
      colorClass: 'text-red-700 dark:text-red-400',
      Icon: AlertTriangle,
    },
    COMPLETED: {
      label: 'Done · Released',
      colorClass: 'text-emerald-700 dark:text-emerald-400',
      Icon: CheckCircle2,
    },
    REFUNDED: {
      label: 'Refunded · Money Returned',
      colorClass: 'text-slate-600 dark:text-slate-400',
      Icon: ArrowDownToLine,
    },
    CANCELLED: {
      label: 'Cancelled',
      colorClass: 'text-slate-500 dark:text-slate-400',
      Icon: ShieldAlert,
    },
  };
  const cfg = map[status];
  const Icon = cfg.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${cfg.colorClass}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span>{cfg.label}</span>
    </span>
  );
}

function formatRemaining(isoDate: string, nowMs: number): { label: string; expired: boolean } {
  const diff = new Date(isoDate).getTime() - nowMs;
  if (diff <= 0) return { label: 'Time is up — can cancel & refund', expired: true };
  const totalMinutes = Math.floor(diff / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    return { label: `${days}d ${hours % 24}h left`, expired: false };
  }
  return { label: `${hours}h ${mins}m left`, expired: false };
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTermLabel(key: string): string {
  const known: Record<string, string> = {
    deliverable: 'Deliverable',
    inspectionWindow: 'Inspection Window',
    acceptanceCriteria: 'Approval Criteria',
    paymentMethod: 'Payment Method',
    milestones: 'Milestones',
    feeSplit: 'Escrow Fee Split',
  };
  if (known[key]) return known[key];
  return key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

function parseMilestonesText(raw?: string): Array<{ index: number; label: string; percent: number }> {
  if (!raw || typeof raw !== 'string') return [];
  const items: Array<{ index: number; label: string; percent: number }> = [];
  for (const segment of raw.split('·')) {
    const cleaned = segment.trim();
    if (!cleaned) continue;
    const match = cleaned.match(/^(?:(\d+)\.\s*)?(.+?)\s*\((\d+(?:\.\d+)?)%\)\s*$/);
    if (match) {
      items.push({
        index: match[1] ? Number(match[1]) : items.length + 1,
        label: match[2].trim(),
        percent: Number(match[3]),
      });
    }
  }
  return items;
}

function isActionNeededForUser(esc: EscrowOrder, userId: string): boolean {
  const isP2P = esc.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
  const isBuyer = esc.buyerId === userId;
  const isSeller = esc.sellerId === userId;
  if (esc.status === 'DISPUTED') return isBuyer || isSeller;
  if (esc.status === 'CREATED') return (isP2P && isSeller) || (!isP2P && isBuyer);
  if (esc.status === 'FUNDED') return (isP2P && isBuyer) || (!isP2P && isSeller);
  if (esc.status === 'PROOF_SUBMITTED') return (isP2P && isSeller) || (!isP2P && isBuyer);
  return false;
}

function DealProgressStepper({ status }: { status: EscrowStatus }) {
  const stages = [
    { key: 'CREATED', label: 'Created' },
    { key: 'FUNDED', label: 'Secured' },
    { key: 'PROOF_SUBMITTED', label: 'Delivered' },
    { key: 'COMPLETED', label: 'Approved' },
  ] as const;

  const isException = status === 'DISPUTED' || status === 'REFUNDED' || status === 'CANCELLED';
  const stageIndexMap: Record<EscrowStatus, number> = {
    CREATED: 0,
    FUNDED: 1,
    PROOF_SUBMITTED: 2,
    COMPLETED: 3,
    DISPUTED: 2,
    REFUNDED: 1,
    CANCELLED: 0,
  };
  const currentIdx = stageIndexMap[status];

  return (
    <div className="space-y-2 rounded-lg bg-slate-50 px-3.5 py-3 dark:bg-slate-950/60">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Deal Progress
        </span>
        {isException && (
          <span
            className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
              status === 'DISPUTED'
                ? 'text-red-700 dark:text-red-400'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {status === 'DISPUTED' ? (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            ) : status === 'REFUNDED' ? (
              <ArrowDownToLine className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <XCircle className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>
              {status === 'DISPUTED'
                ? 'Paused · Under Dispute Review'
                : status === 'REFUNDED'
                ? 'Closed · Funds Refunded'
                : 'Closed · Cancelled'}
            </span>
          </span>
        )}
      </div>

      <div className="grid grid-cols-4 gap-2">
        {stages.map((stage, idx) => {
          const completed = !isException && (idx < currentIdx || status === 'COMPLETED');
          const active = !isException && status !== 'COMPLETED' && idx === currentIdx;
          const halted = isException && idx === currentIdx;
          const barClass = completed
            ? 'bg-emerald-700 dark:bg-emerald-500'
            : active
            ? 'bg-amber-500 dark:bg-amber-400'
            : halted
            ? status === 'DISPUTED'
              ? 'bg-red-600 dark:bg-red-500'
              : 'bg-slate-500 dark:bg-slate-400'
            : 'bg-slate-200 dark:bg-slate-800';
          const textClass = completed
            ? 'text-emerald-800 dark:text-emerald-400'
            : active
            ? 'text-amber-800 dark:text-amber-300'
            : halted
            ? status === 'DISPUTED'
              ? 'text-red-700 dark:text-red-400'
              : 'text-slate-700 dark:text-slate-300'
            : 'text-slate-400 dark:text-slate-500';
          return (
            <div key={stage.key} className="min-w-0">
              <div className={`h-1.5 w-full rounded-full ${barClass}`} />
              <div className={`mt-1.5 flex items-center gap-1 text-[11px] font-semibold ${textClass}`}>
                {completed && <CheckCircle2 className="h-3 w-3 shrink-0" />}
                {active && <Clock className="h-3 w-3 shrink-0" />}
                {halted && status === 'DISPUTED' && <AlertTriangle className="h-3 w-3 shrink-0" />}
                <span className="truncate">{stage.label}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export const VaultsView: React.FC<VaultsViewProps> = ({
  user,
  token,
  escrows = [],
  counterparties = [],
  claimableBalances = {},
  withdrawals = [],
  paymentConfig,
  onRequireAuth,
  onEscrowUpdated,
  onBalanceWithdrawn,
}) => {
  const safeEscrows = useMemo(() => (Array.isArray(escrows) ? escrows : []), [escrows]);
  const safeCounterparties = useMemo(
    () => (Array.isArray(counterparties) ? counterparties : []),
    [counterparties]
  );
  const safeWithdrawals = useMemo(() => (Array.isArray(withdrawals) ? withdrawals : []), [withdrawals]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'ACTION_NEEDED' | EscrowStatus>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [summaryCopied, setSummaryCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [proofRef, setProofRef] = useState('');
  const [proofNotes, setProofNotes] = useState('');
  const [disputeReason, setDisputeReason] = useState('');
  const [evidenceNote, setEvidenceNote] = useState('');
  const [securityPin, setSecurityPin] = useState('');
  const [showDisputeBox, setShowDisputeBox] = useState(false);
  const [showScamBox, setShowScamBox] = useState(false);
  const [scamReason, setScamReason] = useState('');

  const [chatInput, setChatInput] = useState('');
  const [counterEvidenceRef, setCounterEvidenceRef] = useState('');
  const [counterEvidenceStmt, setCounterEvidenceStmt] = useState('');
  const [ratingScore, setRatingScore] = useState(5);
  const [ratingComment, setRatingComment] = useState('');

  const [smsOrRefInput, setSmsOrRefInput] = useState('');
  const [selectedChain, setSelectedChain] = useState<EvmChainName>('Polygon');
  const [manualTxHash, setManualTxHash] = useState('');

  const [withdrawCurrency, setWithdrawCurrency] = useState<CurrencyCode>('ETB');
  const [withdrawDest, setWithdrawDest] = useState('');
  const [linkedDestinations, setLinkedDestinations] = useState<LinkedCryptoDestination[]>([]);
  const [selectedLinkedDestId, setSelectedLinkedDestId] = useState('');
  const [withdrawPin, setWithdrawPin] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [hashCheckResult, setHashCheckResult] = useState<string | null>(null);

  const [p2pReleaseChecked, setP2pReleaseChecked] = useState(false);
  const [buyerNameMatchChecked, setBuyerNameMatchChecked] = useState(false);
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const [qrScanStatus, setQrScanStatus] = useState<string | null>(null);
  const [recheckingReceipt, setRecheckingReceipt] = useState(false);
  const qrVideoRef = useRef<HTMLVideoElement | null>(null);
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const qrStreamRef = useRef<MediaStream | null>(null);
  const qrTimerRef = useRef<number | null>(null);
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);

  const stopReceiptQrCamera = () => {
    if (qrTimerRef.current !== null) {
      window.clearInterval(qrTimerRef.current);
      qrTimerRef.current = null;
    }
    if (qrStreamRef.current) {
      qrStreamRef.current.getTracks().forEach((t) => t.stop());
      qrStreamRef.current = null;
    }
    setQrScannerOpen(false);
  };

  useEffect(() => {
    return () => {
      if (qrTimerRef.current !== null) window.clearInterval(qrTimerRef.current);
      if (qrStreamRef.current) qrStreamRef.current.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    setP2pReleaseChecked(false);
    setBuyerNameMatchChecked(false);
    setProofRef('');
    setProofNotes('');
    setDisputeReason('');
    setEvidenceNote('');
    setSecurityPin('');
    setShowDisputeBox(false);
    setShowScamBox(false);
    setScamReason('');
    setChatInput('');
    setSmsOrRefInput('');
    setManualTxHash('');
    setHashCheckResult(null);
    setSummaryCopied(false);
    setQrScanStatus(null);
    stopReceiptQrCamera();
  }, [selectedId]);

  useEffect(() => {
    if (!token) {
      setLinkedDestinations([]);
      return;
    }
    escrowApi
      .getTransfersOverview(token)
      .then((res) => setLinkedDestinations(Array.isArray(res.linkedDestinations) ? res.linkedDestinations : []))
      .catch(() => undefined);
  }, [token]);

  const dealStats = useMemo(() => {
    const uid = user?.id ?? '';
    let active = 0;
    let actionNeeded = 0;
    let completed = 0;
    let disputed = 0;
    for (const e of safeEscrows) {
      if (e.status === 'CREATED' || e.status === 'FUNDED' || e.status === 'PROOF_SUBMITTED') active += 1;
      if (e.status === 'COMPLETED') completed += 1;
      if (e.status === 'DISPUTED') disputed += 1;
      if (uid && isActionNeededForUser(e, uid)) actionNeeded += 1;
    }
    return { active, actionNeeded, completed, disputed };
  }, [safeEscrows, user?.id]);

  const filteredEscrows = useMemo(() => {
    return safeEscrows.filter((e) => {
      if (statusFilter === 'ACTIVE') {
        if (e.status !== 'CREATED' && e.status !== 'FUNDED' && e.status !== 'PROOF_SUBMITTED') {
          return false;
        }
      } else if (statusFilter === 'ACTION_NEEDED') {
        if (!user || !isActionNeededForUser(e, user.id)) return false;
      } else if (statusFilter !== 'ALL' && e.status !== statusFilter) {
        return false;
      }
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          e.id.toLowerCase().includes(q) ||
          e.title.toLowerCase().includes(q) ||
          e.buyerName.toLowerCase().includes(q) ||
          e.sellerName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [safeEscrows, statusFilter, search, user]);

  const activeEscrow = useMemo(() => {
    if (selectedId) {
      const found = safeEscrows.find((e) => e.id === selectedId);
      if (found) return found;
    }
    return filteredEscrows[0] || null;
  }, [safeEscrows, filteredEscrows, selectedId]);

  const nonZeroBalances = useMemo(() => {
    return (Object.entries(claimableBalances || {}) as [CurrencyCode, number][]).filter(
      ([, val]) => val > 0
    );
  }, [claimableBalances]);

  const matchingCryptoDestinations = useMemo(() => {
    if (withdrawCurrency === 'ETB') return [];
    return linkedDestinations.filter((d) => d.asset === withdrawCurrency);
  }, [linkedDestinations, withdrawCurrency]);

  useEffect(() => {
    if (nonZeroBalances.length > 0 && !nonZeroBalances.some(([c]) => c === withdrawCurrency)) {
      setWithdrawCurrency(nonZeroBalances[0][0]);
    }
  }, [nonZeroBalances, withdrawCurrency]);

  useEffect(() => {
    if (withdrawCurrency === 'ETB') {
      setSelectedLinkedDestId('');
    } else if (!matchingCryptoDestinations.some((d) => d.id === selectedLinkedDestId)) {
      setSelectedLinkedDestId(matchingCryptoDestinations[0]?.id || '');
    }
  }, [withdrawCurrency, matchingCryptoDestinations, selectedLinkedDestId]);

  if (!user || !token) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
        <Lock className="mx-auto h-7 w-7 text-emerald-700 dark:text-emerald-400" />
        <h2 className="mt-3 font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
          Sign in to see your trades and balance
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-600 dark:text-slate-400">
          See all your active Buy &amp; Sell orders, other deals, and money ready to withdraw in one safe place.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
        >
          Sign In or Switch Workspace Role
        </button>
      </div>
    );
  }

  const runTransition = async (
    action: 'MARK_FUNDED' | 'SUBMIT_PROOF' | 'RELEASE' | 'CANCEL_OR_TIMEOUT' | 'DISPUTE'
  ) => {
    if (!activeEscrow) return;
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await escrowApi.transitionEscrow(token, activeEscrow.id, {
        action,
        proofReference: proofRef || undefined,
        proofNotes: proofNotes || undefined,
        disputeReason: disputeReason || undefined,
        evidenceNote: evidenceNote || undefined,
        securityPin: securityPin || undefined,
        sellerConfirmedBankApp:
          action === 'RELEASE' && isP2P && isSeller ? p2pReleaseChecked : undefined,
        buyerNameMatchConfirmed:
          action === 'SUBMIT_PROOF' && isP2P && isBuyer ? buyerNameMatchChecked : undefined,
      });
      onEscrowUpdated(res.escrow, res.claimableBalances);
      setProofRef('');
      setProofNotes('');
      setDisputeReason('');
      setEvidenceNote('');
      setSecurityPin('');
      setP2pReleaseChecked(false);
      setBuyerNameMatchChecked(false);
      setShowDisputeBox(false);
      if (res.strikeNotice?.message) {
        setActionError(res.strikeNotice.message);
      } else {
        setActionSuccess(`Trade ${res.escrow.id} updated: ${res.escrow.status}.`);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Transition failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleReportScamFreeze = async () => {
    if (!activeEscrow || !token || scamReason.trim().length < 8) return;
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await escrowApi.reportEscrowFraud(token, activeEscrow.id, scamReason.trim());
      onEscrowUpdated(res.escrow);
      setScamReason('');
      setShowScamBox(false);
      setActionSuccess(`Anti-Scam Freeze applied: escrow ${res.escrow.id} is now locked in DISPUTED.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to trigger anti-scam freeze');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEscrow || !chatInput.trim()) return;
    setBusyAction(true);
    setActionError(null);
    try {
      const res = await escrowApi.sendEscrowMessage(token, activeEscrow.id, chatInput.trim());
      onEscrowUpdated(res.escrow);
      setChatInput('');
      if (res.scamWarning) {
        setActionError(res.scamWarning);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to send message');
    } finally {
      setBusyAction(false);
    }
  };

  const handleAttachEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEscrow) return;
    setBusyAction(true);
    setActionError(null);
    try {
      const res = await escrowApi.submitDisputeEvidence(token, activeEscrow.id, {
        reference: counterEvidenceRef,
        statement: counterEvidenceStmt,
      });
      onEscrowUpdated(res.escrow);
      setCounterEvidenceRef('');
      setCounterEvidenceStmt('');
      setActionSuccess('Counter-evidence appended to dispute record.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to attach evidence');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEscrow) return;
    setBusyAction(true);
    setActionError(null);
    try {
      const res = await escrowApi.rateEscrow(token, activeEscrow.id, {
        score: ratingScore,
        comment: ratingComment || undefined,
      });
      onEscrowUpdated(res.escrow);
      setRatingComment('');
      setActionSuccess('Counterparty rating recorded.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to submit rating');
    } finally {
      setBusyAction(false);
    }
  };

  const applyScannedReceiptQr = (raw: string) => {
    const cleaned = raw.trim();
    if (!cleaned) return;
    setSmsOrRefInput(cleaned);
    setQrScanStatus('QR code scanned! Review it and tap Verify & Attach ETB Receipt.');
    setActionError(null);
    stopReceiptQrCamera();
  };

  const startReceiptQrCamera = async () => {
    setQrScanStatus(null);
    setActionError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setActionError('Camera is not available here. Upload a photo of the receipt QR instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      qrStreamRef.current = stream;
      setQrScannerOpen(true);
      window.setTimeout(() => {
        const video = qrVideoRef.current;
        if (video) {
          video.srcObject = stream;
          video.play().catch(() => undefined);
        }
        qrTimerRef.current = window.setInterval(() => {
          const v = qrVideoRef.current;
          const c = qrCanvasRef.current;
          if (!v || !c || v.readyState < 2) return;
          c.width = v.videoWidth || 320;
          c.height = v.videoHeight || 240;
          const ctx = c.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(v, 0, 0, c.width, c.height);
          const img = ctx.getImageData(0, 0, c.width, c.height);
          const code = jsQR(img.data, img.width, img.height);
          if (code?.data) {
            applyScannedReceiptQr(code.data);
          }
        }, 300);
      }, 80);
    } catch {
      setActionError('Camera permission was denied. You can still upload a QR photo or paste the official link.');
    }
  };

  const handleReceiptQrFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setQrScanStatus(null);
    setActionError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setActionError('Could not read the selected image.');
          return;
        }
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(data.data, data.width, data.height);
        if (!code?.data) {
          setActionError('No readable QR code found in that image. Make sure the Telebirr/CBE QR is sharp and cropped.');
          return;
        }
        applyScannedReceiptQr(code.data);
      };
      img.onerror = () => setActionError('Could not decode the selected image.');
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleRecheckReceipt = async () => {
    if (!activeEscrow || !token) return;
    setRecheckingReceipt(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await escrowApi.verifyEscrowReceipt(token, activeEscrow.id);
      onEscrowUpdated(res.escrow);
      setActionSuccess(res.receiptVerification.summary);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to re-check bank receipt right now.');
    } finally {
      setRecheckingReceipt(false);
    }
  };

  const handleSubmitSmsReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEscrow || !token || !smsOrRefInput.trim()) return;
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await escrowApi.submitSmsReceipt(token, activeEscrow.id, {
        smsOrReference: smsOrRefInput.trim(),
      });
      onEscrowUpdated(res.escrow);
      setSmsOrRefInput('');
      setQrScanStatus(null);
      setActionSuccess(
        res.receiptVerification?.summary ||
          `Extracted reference ${res.escrow.proofReference || ''} and updated escrow ${res.escrow.id}.`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to parse Ethiopian bank receipt');
    } finally {
      setBusyAction(false);
    }
  };

  const handleWalletOnchainLockup = async (purpose: 'FUND' | 'SETTLE_PAYOUT' = 'FUND') => {
    if (!activeEscrow || !token) return;
    const chainCap = paymentConfig?.chains.find((c) => c.name === selectedChain);
    if (!chainCap) {
      setActionError('Selected chain is not available right now.');
      return;
    }
    const activeVaultAddr = chainCap.vaultAddress;

    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const conn = await connectWalletProvider();
      const buyerProfile = safeCounterparties.find((c) => c.id === activeEscrow.buyerId);
      const sellerProfile = safeCounterparties.find((c) => c.id === activeEscrow.sellerId);
      const buyerAddress = (
        activeEscrow.buyerId === user.id
          ? conn.address
          : activeEscrow.buyerWalletAddress || buyerProfile?.walletAddress
      ) as `0x${string}` | undefined;
      const sellerAddress = (
        activeEscrow.sellerId === user.id
          ? conn.address
          : activeEscrow.sellerWalletAddress || sellerProfile?.walletAddress
      ) as `0x${string}` | undefined;

      if (!buyerAddress || !sellerAddress) {
        throw new Error('Counterparty wallet address unavailable for on-chain transaction.');
      }

      const isP2POrder = activeEscrow.nicheCategory === 'P2P_CRYPTO_EXCHANGE';

      // For P2P funding when no Vault Contract is deployed: verify live on-chain balance + sign terms commitment
      if (purpose === 'FUND' && isP2POrder && !activeVaultAddr) {
        const signedLock = await signEscrowBalanceLock({
          provider: conn.provider,
          account: conn.address,
          chainCap,
          escrow: activeEscrow,
        });
        const lockRes = await escrowApi.verifyOnchainBalanceLock(token, activeEscrow.id, {
          chain: selectedChain,
          walletAddress: conn.address,
          message: signedLock.message,
          signature: signedLock.signature,
        });
        onEscrowUpdated(lockRes.escrow);
        setActionSuccess(
          `Verified ${lockRes.balanceVerified} ${activeEscrow.currency} live on ${selectedChain} & locked ${activeEscrow.id}.`
        );
        return;
      }

      const depositRes = await signAndDepositEscrowOnchain({
        provider: conn.provider,
        account: conn.address,
        chainCap,
        escrow: activeEscrow,
        buyerAddress,
        sellerAddress,
        directRecipientAddress: purpose === 'SETTLE_PAYOUT' ? buyerAddress : sellerAddress,
      });

      const verified = await escrowApi.verifyOnchainEscrowReceipt(token, activeEscrow.id, {
        chain: selectedChain,
        txHash: depositRes.txHash,
        purpose,
      });
      onEscrowUpdated(verified.escrow);
      setActionSuccess(
        purpose === 'SETTLE_PAYOUT'
          ? `On-chain payout verified on ${selectedChain} (Block #${verified.receipt.blockNumber}) and trade completed.`
          : `On-chain ${depositRes.mode === 'VAULT_CONTRACT' ? 'vault deposit' : 'direct transfer'} verified on ${selectedChain} (Block #${verified.receipt.blockNumber}).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/no web3 wallet|no injected|ethereum.*not found|install metamask/i.test(msg)) {
        setActionError(
          'No browser wallet is open right now — and you do not need to download one. You can send from Binance, Bybit, OKX, Trust, or any wallet you already use, then paste the transaction ID below.'
        );
      } else {
        setActionError(msg || 'Could not complete that wallet step. Please try again.');
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleVerifyTxHash = async (
    e: React.FormEvent,
    purpose: 'FUND' | 'SETTLE_PAYOUT' = 'FUND'
  ) => {
    e.preventDefault();
    if (!activeEscrow || !token || !manualTxHash.trim()) return;
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await escrowApi.verifyOnchainEscrowReceipt(token, activeEscrow.id, {
        chain: selectedChain,
        txHash: manualTxHash.trim(),
        purpose,
      });
      onEscrowUpdated(res.escrow);
      setManualTxHash('');
      setActionSuccess(`Verified ${selectedChain} receipt on Block #${res.receipt.blockNumber}.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to verify on-chain transaction hash');
    } finally {
      setBusyAction(false);
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (withdrawCurrency !== 'ETB' && !selectedLinkedDestId) {
      setActionError(
        `Zero-typing protection: link or scan your ${withdrawCurrency} receiver address in the Wallet tab before withdrawing.`
      );
      return;
    }
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await escrowApi.withdrawBalance(
        token,
        withdrawCurrency === 'ETB'
          ? {
              currency: withdrawCurrency,
              destination: withdrawDest,
              securityPin: withdrawPin || undefined,
            }
          : {
              currency: withdrawCurrency,
              linkedDestinationId: selectedLinkedDestId,
              securityPin: withdrawPin || undefined,
            }
      );
      onBalanceWithdrawn(res.withdrawal, res.claimableBalances);
      setWithdrawDest('');
      setWithdrawPin('');
      const netText =
        res.withdrawal.netAmount !== undefined && res.withdrawal.feeAmount
          ? ` (Delivered: ${res.withdrawal.netAmount.toLocaleString()} ${res.withdrawal.currency} after ${Number(((res.withdrawal.feeRate ?? DEFAULT_EXTERNAL_FEE_RATE) * 100).toFixed(2))}% external fee${res.withdrawal.networkFeeAmount ? ` + ${res.withdrawal.networkFeeAmount} ${res.withdrawal.currency} gas` : ''})`
          : '';
      const delayNote =
        withdrawCurrency !== 'ETB'
          ? ' External transactions may be delayed up to 48 hours for security review and processing.'
          : '';
      setActionSuccess(
        `Submitted withdrawal of ${res.withdrawal.amount.toLocaleString()} ${res.withdrawal.currency}${netText}.${delayNote}`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Withdrawal failed');
    } finally {
      setBusyAction(false);
    }
  };

  const verifySelectedTermsHash = async () => {
    if (!activeEscrow) return;
    const recomputed = await computeTermsSha256({
      title: activeEscrow.title,
      nicheCategory: activeEscrow.nicheCategory,
      terms: activeEscrow.terms,
      currency: activeEscrow.currency,
      amount: activeEscrow.amount,
      buyerId: activeEscrow.buyerId,
      sellerId: activeEscrow.sellerId,
    });
    if (recomputed === activeEscrow.termsHash) {
      setHashCheckResult('Verified: These trade terms are locked and have not been changed.');
    } else {
      setHashCheckResult('Warning: These details do not match the original safety lock.');
    }
  };

  const downloadEscrowReceipt = () => {
    if (!activeEscrow) return;
    const payload = JSON.stringify(
      {
        platform: 'Ethio-Escrow',
        exportedAt: new Date().toISOString(),
        escrowId: activeEscrow.id,
        onchainEscrowId: activeEscrow.onchainEscrowId,
        nicheCategory: activeEscrow.nicheCategory,
        status: activeEscrow.status,
        buyer: activeEscrow.buyerName,
        seller: activeEscrow.sellerName,
        amount: activeEscrow.amount,
        currency: activeEscrow.currency,
        fiatEquivalentEtb: activeEscrow.fiatEquivalentEtb,
        paymentRail: activeEscrow.paymentRail,
        terms: activeEscrow.terms,
        termsHash: activeEscrow.termsHash,
        proofReference: activeEscrow.proofReference,
        auditLogs: activeEscrow.auditLogs,
      },
      null,
      2
    );
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeEscrow.id}-verified-receipt.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopySummary = async () => {
    if (!activeEscrow) return;
    const feeSplitLabel =
      activeEscrow.feeSplitPayer === 'BUYER'
        ? 'Buyer 100%'
        : activeEscrow.feeSplitPayer === 'SPLIT_50_50'
        ? 'Split 50 / 50'
        : 'Seller 100%';
    const lines = [
      `Escrow Deal Certificate — ${activeEscrow.id}`,
      `Title: ${activeEscrow.title}`,
      `Status: ${activeEscrow.status}`,
      `Buyer: ${activeEscrow.buyerName}`,
      `Seller: ${activeEscrow.sellerName}`,
      `Amount: ${activeEscrow.amount.toLocaleString()} ${activeEscrow.currency}`,
      `Fee Split: ${feeSplitLabel}`,
      activeEscrow.buyerTotalDue !== undefined
        ? `Buyer Total Due: ${activeEscrow.buyerTotalDue.toLocaleString()} ${activeEscrow.currency}`
        : null,
      activeEscrow.netRecipientAmount !== undefined
        ? `Seller Net Payout: ${activeEscrow.netRecipientAmount.toLocaleString()} ${activeEscrow.currency}`
        : null,
      `Payment Method: ${activeEscrow.terms?.paymentMethod || PAYMENT_RAIL_LABELS[activeEscrow.paymentRail]}`,
      `Inspection Window: ${activeEscrow.terms?.inspectionWindow || 'Per agreement'}`,
      `Sealed Terms SHA-256: ${activeEscrow.termsHash}`,
      `Generated: ${new Date().toISOString()}`,
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(lines);
      setSummaryCopied(true);
      setTimeout(() => setSummaryCopied(false), 2200);
    } catch {
      setActionError('Could not copy summary automatically. Please download the certificate instead.');
    }
  };

  const handleDownloadCertificate = () => {
    if (!activeEscrow) return;
    const feeSplitLabel =
      activeEscrow.feeSplitPayer === 'BUYER'
        ? 'Buyer 100%'
        : activeEscrow.feeSplitPayer === 'SPLIT_50_50'
        ? 'Split 50 / 50'
        : 'Seller 100%';
    const feeRatePct = Number(((activeEscrow.sellerServiceFeeRate ?? 0.01) * 100).toFixed(2));
    const termsEntries = Object.entries(activeEscrow.terms || {}).filter(
      ([, v]) => typeof v === 'string' && v.trim().length > 0
    );
    const parsedCertMilestones = parseMilestonesText(activeEscrow.terms?.milestones);
    const certMilestoneSectionHtml =
      parsedCertMilestones.length > 0
        ? `<h2>Milestone Schedule</h2><table><thead><tr><th>#</th><th>Milestone</th><th>Share</th><th>Amount</th></tr></thead><tbody>${parsedCertMilestones
            .map(
              (m) =>
                `<tr><td class="mono">${escapeHtml(m.index)}</td><td>${escapeHtml(m.label)}</td><td class="mono">${escapeHtml(m.percent)}%</td><td class="mono">${escapeHtml(Number(((activeEscrow.amount * m.percent) / 100).toFixed(4)).toLocaleString())} ${escapeHtml(activeEscrow.currency)}</td></tr>`
            )
            .join('')}</tbody></table>`
        : '';
    const termsRowsHtml = termsEntries
      .map(
        ([k, v]) =>
          `<tr><td class="label">${escapeHtml(formatTermLabel(k))}</td><td>${escapeHtml(v)}</td></tr>`
      )
      .join('');
    const auditRowsHtml = (activeEscrow.auditLogs || [])
      .map(
        (log) =>
          `<tr><td class="mono">${escapeHtml(log.action)}</td><td>${escapeHtml(log.actorName)}</td><td class="mono">${escapeHtml(new Date(log.createdAt).toLocaleString())}</td></tr>`
      )
      .join('');

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(activeEscrow.id)} — Escrow Deal Certificate</title>
<style>
  body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;background:#f8fafc;margin:0;padding:24px;}
  .sheet{max-width:780px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:12px;padding:32px;}
  .head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:2px solid #047857;padding-bottom:16px;margin-bottom:20px;}
  h1{font-size:20px;margin:0 0 4px;}
  .sub{font-size:12px;color:#475569;font-family:ui-monospace,SFMono-Regular,monospace;}
  .badge{font-size:12px;font-weight:700;color:#047857;text-transform:uppercase;letter-spacing:.04em;}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:20px;}
  .kv{padding:10px 12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;}
  .k{font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:.04em;margin-bottom:3px;}
  .v{font-size:14px;font-weight:600;}
  .mono{font-family:ui-monospace,SFMono-Regular,monospace;word-break:break-all;}
  h2{font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:#334155;border-bottom:1px solid #e2e8f0;padding-bottom:6px;margin:22px 0 10px;}
  table{width:100%;border-collapse:collapse;font-size:12px;}
  td,th{text-align:left;padding:7px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top;}
  td.label{color:#64748b;width:30%;font-weight:600;}
  .hash{background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;font-size:12px;font-family:ui-monospace,SFMono-Regular,monospace;word-break:break-all;}
  .foot{margin-top:24px;font-size:11px;color:#64748b;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;}
  @media print{body{background:#fff;padding:0;}.sheet{border:none;border-radius:0;}}
</style>
</head>
<body>
<div class="sheet">
  <div class="head">
    <div>
      <h1>Escrow Deal Certificate</h1>
      <div class="sub">${escapeHtml(activeEscrow.id)} · On-Chain Vault #${escapeHtml(activeEscrow.onchainEscrowId)}</div>
    </div>
    <div style="text-align:right">
      <div class="badge">${escapeHtml(activeEscrow.status)}</div>
      <div class="sub">${escapeHtml(new Date().toUTCString())}</div>
    </div>
  </div>
  <div class="grid">
    <div class="kv"><div class="k">Deal Title</div><div class="v">${escapeHtml(activeEscrow.title)}</div></div>
    <div class="kv"><div class="k">Deal Category</div><div class="v">${escapeHtml(getNicheLabel(activeEscrow.nicheCategory))}</div></div>
    <div class="kv"><div class="k">Buyer</div><div class="v">${escapeHtml(activeEscrow.buyerName)}</div></div>
    <div class="kv"><div class="k">Seller</div><div class="v">${escapeHtml(activeEscrow.sellerName)}</div></div>
    <div class="kv"><div class="k">Principal Amount</div><div class="v mono">${escapeHtml(activeEscrow.amount.toLocaleString())} ${escapeHtml(activeEscrow.currency)}</div></div>
    <div class="kv"><div class="k">Fee Split (${escapeHtml(feeRatePct)}%)</div><div class="v">${escapeHtml(feeSplitLabel)}</div></div>
    <div class="kv"><div class="k">Buyer Total Due</div><div class="v mono">${escapeHtml((activeEscrow.buyerTotalDue ?? activeEscrow.amount).toLocaleString())} ${escapeHtml(activeEscrow.currency)}</div></div>
    <div class="kv"><div class="k">Seller Net Payout</div><div class="v mono">${escapeHtml((activeEscrow.netRecipientAmount ?? activeEscrow.amount).toLocaleString())} ${escapeHtml(activeEscrow.currency)}</div></div>
    <div class="kv"><div class="k">Payment Rail / Method</div><div class="v">${escapeHtml(activeEscrow.terms?.paymentMethod || PAYMENT_RAIL_LABELS[activeEscrow.paymentRail])}</div></div>
    <div class="kv"><div class="k">Custody Verification</div><div class="v">${escapeHtml((activeEscrow.custodyVerification || 'NONE').replace(/_/g, ' '))}</div></div>
  </div>
  <h2>Sealed Agreement Terms</h2>
  <table><tbody>${termsRowsHtml || '<tr><td>No additional terms recorded.</td></tr>'}</tbody></table>
  ${certMilestoneSectionHtml}
  <h2>Tamper-Proof Agreement Hash (SHA-256)</h2>
  <div class="hash">${escapeHtml(activeEscrow.termsHash)}</div>
  <h2>Immutable Audit Timeline</h2>
  <table>
    <thead><tr><th>Action</th><th>Actor</th><th>Timestamp</th></tr></thead>
    <tbody>${auditRowsHtml}</tbody>
  </table>
  <div class="foot">
    <span>Verified offline printable record · Ethio-Escrow Universal Vault</span>
    <span>Tip: Use your browser&apos;s Print menu to save as PDF.</span>
  </div>
</div>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeEscrow.id}-escrow-certificate.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isP2P = activeEscrow?.nicheCategory === 'P2P_CRYPTO_EXCHANGE';
  const isBuyer = activeEscrow?.buyerId === user.id;
  const isSeller = activeEscrow?.sellerId === user.id;

  const fundingTimer = activeEscrow ? formatRemaining(activeEscrow.fundingDeadline, nowMs) : null;
  const inspectionTimer =
    activeEscrow?.inspectionDeadline ? formatRemaining(activeEscrow.inspectionDeadline, nowMs) : null;

  const canFund =
    activeEscrow?.status === 'CREATED' && ((isP2P && isSeller) || (!isP2P && isBuyer));
  const canSubmitProof =
    activeEscrow?.status === 'FUNDED' && ((isP2P && isBuyer) || (!isP2P && isSeller));
  const canRelease =
    (activeEscrow?.status === 'FUNDED' || activeEscrow?.status === 'PROOF_SUBMITTED') &&
    ((isP2P && isSeller) || (!isP2P && isBuyer));
  const canDispute =
    (activeEscrow?.status === 'FUNDED' || activeEscrow?.status === 'PROOF_SUBMITTED') &&
    (isBuyer || isSeller);
  const canCancelDraft =
    activeEscrow?.status === 'CREATED' && (isBuyer || isSeller);
  const canVoluntaryCancel =
    activeEscrow?.status === 'FUNDED' && ((isP2P && isBuyer) || (!isP2P && isSeller));
  const canFunderReclaimTimeout =
    activeEscrow?.status === 'FUNDED' &&
    fundingTimer?.expired &&
    ((isP2P && isSeller) || (!isP2P && isBuyer));
  const alreadyRated = Boolean(
    activeEscrow?.ratings?.some((r) => r.fromUserId === user.id)
  );

  return (
    <div className="space-y-6">
      {/* Pull-Payment Claimable Balances Strip */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Your Available Balance
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Money from finished or refunded trades stays safely here until you withdraw it.
            </p>
            <div className="mt-3 flex flex-wrap gap-5">
              {nonZeroBalances.length === 0 ? (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  No unclaimed balance available yet.
                </span>
              ) : (
                nonZeroBalances.map(([curr, amt]) => (
                  <div key={curr}>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{curr}</div>
                    <div className="font-mono text-lg font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
                      {amt.toLocaleString()} {curr}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {nonZeroBalances.length > 0 && (
            <form onSubmit={handleWithdraw} className="flex flex-wrap items-end gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Asset
                </label>
                <select
                  value={withdrawCurrency}
                  onChange={(e) => setWithdrawCurrency(e.target.value as CurrencyCode)}
                  className="mt-1 min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {nonZeroBalances.map(([curr]) => (
                    <option key={curr} value={curr}>
                      {curr}
                    </option>
                  ))}
                </select>
              </div>
              {withdrawCurrency === 'ETB' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    ETB Destination (Telebirr / Bank Account)
                  </label>
                  <input
                    type="text"
                    required
                    value={withdrawDest}
                    onChange={(e) => setWithdrawDest(e.target.value)}
                    placeholder="Telebirr +2519... or CBE 1000..."
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 sm:w-60"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Verified {withdrawCurrency} App Destination (Zero-Typing ·{' '}
                    {Number(((paymentConfig?.externalTransferFeeRate ?? DEFAULT_EXTERNAL_FEE_RATE) * 100).toFixed(2))}%
                    {(() => {
                      const sel = matchingCryptoDestinations.find((d) => d.id === selectedLinkedDestId);
                      if (!sel) return ' + gas';
                      const info = getNetworkGasFeeAndMin(sel.network, withdrawCurrency);
                      return ` + ${info.gasFee} ${withdrawCurrency} gas, min ${info.minWithdraw}`;
                    })()}
                    )
                  </label>
                  {matchingCryptoDestinations.length > 0 ? (
                    <select
                      value={selectedLinkedDestId}
                      onChange={(e) => setSelectedLinkedDestId(e.target.value)}
                      className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 sm:w-72"
                    >
                      {matchingCryptoDestinations.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.appName} ({d.network}) · {d.maskedAddress}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="mt-1 flex min-h-[42px] items-center rounded-lg border border-amber-300 bg-amber-50 px-3 text-[11px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                      Link/scan your {withdrawCurrency} address in the Wallet tab first
                    </div>
                  )}
                  <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                    External transactions may be delayed up to 48 hours for security review and processing.
                  </p>
                </div>
              )}
              {user.totpEnabled && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    6-Digit PIN
                  </label>
                  <input
                    type="password"
                    required
                    maxLength={6}
                    value={withdrawPin}
                    onChange={(e) => setWithdrawPin(e.target.value)}
                    placeholder="••••••"
                    className="mt-1 min-h-[42px] w-24 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              )}
              <button
                type="submit"
                disabled={
                  busyAction ||
                  (withdrawCurrency !== 'ETB' &&
                    (matchingCryptoDestinations.length === 0 ||
                      (() => {
                        const sel = matchingCryptoDestinations.find((d) => d.id === selectedLinkedDestId);
                        const bal = nonZeroBalances.find(([c]) => c === withdrawCurrency)?.[1] ?? 0;
                        if (!sel || bal <= 0) return true;
                        const q = calculateExternalWithdrawalQuote({
                          currency: withdrawCurrency,
                          network: sel.network,
                          grossAmount: bal,
                          feeRate: paymentConfig?.externalTransferFeeRate ?? DEFAULT_EXTERNAL_FEE_RATE,
                        });
                        return !q.valid;
                      })()))
                }
                className="min-h-[42px] rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
              >
                Withdraw Now
              </button>
              {withdrawCurrency !== 'ETB' &&
                matchingCryptoDestinations.length > 0 &&
                (() => {
                  const sel = matchingCryptoDestinations.find((d) => d.id === selectedLinkedDestId);
                  const bal = nonZeroBalances.find(([c]) => c === withdrawCurrency)?.[1] ?? 0;
                  if (!sel || bal <= 0) return null;
                  const q = calculateExternalWithdrawalQuote({
                    currency: withdrawCurrency,
                    network: sel.network,
                    grossAmount: bal,
                    feeRate: paymentConfig?.externalTransferFeeRate ?? DEFAULT_EXTERNAL_FEE_RATE,
                  });
                  return (
                    <div className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] dark:border-slate-800 dark:bg-slate-950">
                      <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-slate-700 dark:text-slate-300">
                        <span>Gross: {q.grossAmount} {withdrawCurrency}</span>
                        <span>Fee ({Number((q.feeRate * 100).toFixed(2))}%): -{q.serviceFeeAmount}</span>
                        <span>Gas: -{q.networkFeeAmount}</span>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          Net Delivered: {q.netAmount} {withdrawCurrency}
                        </span>
                      </div>
                      {!q.valid && q.errorMessage && (
                        <p className="mt-1 font-medium text-red-700 dark:text-red-400">{q.errorMessage}</p>
                      )}
                    </div>
                  );
                })()}
            </form>
          )}
        </div>

        {safeWithdrawals.length > 0 && (
          <div className="mt-4 border-t border-slate-200 pt-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Latest withdrawal: <span className="font-mono">{safeWithdrawals[0].amount} {safeWithdrawals[0].currency}</span> to{' '}
            <span className="font-mono">{safeWithdrawals[0].destination}</span> · Ref{' '}
            <span className="font-mono">{safeWithdrawals[0].id}</span>
          </div>
        )}
      </section>

      {actionError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
          {actionError}
        </div>
      )}
      {actionSuccess && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300">
          {actionSuccess}
        </div>
      )}

      {/* Compact 4-Column KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 border-y border-slate-200 py-3.5 dark:border-slate-800 sm:grid-cols-4">
        <button
          type="button"
          onClick={() => setStatusFilter('ACTIVE')}
          className="text-left transition-opacity hover:opacity-80"
        >
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Active Deals
          </div>
          <div className="mt-0.5 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
            {dealStats.active}
          </div>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('ACTION_NEEDED')}
          className="text-left transition-opacity hover:opacity-80"
        >
          <div className="text-[11px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">
            Action Needed
          </div>
          <div className="mt-0.5 font-mono text-2xl font-bold text-amber-700 tabular-nums dark:text-amber-400">
            {dealStats.actionNeeded}
          </div>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('COMPLETED')}
          className="text-left transition-opacity hover:opacity-80"
        >
          <div className="text-[11px] font-medium uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
            Completed
          </div>
          <div className="mt-0.5 font-mono text-2xl font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
            {dealStats.completed}
          </div>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter('DISPUTED')}
          className="text-left transition-opacity hover:opacity-80"
        >
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
            In Dispute
          </div>
          <div
            className={`mt-0.5 font-mono text-2xl font-bold tabular-nums ${
              dealStats.disputed > 0
                ? 'text-red-700 dark:text-red-400'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {dealStats.disputed}
          </div>
        </button>
      </div>

      {/* Search & Status Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full min-w-0 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search escrow ID, title, or party..."
            className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="flex flex-wrap gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
          {(['ALL', 'ACTIVE', 'ACTION_NEEDED', 'FUNDED', 'PROOF_SUBMITTED', 'DISPUTED', 'COMPLETED', 'REFUNDED'] as const).map(
            (st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`min-h-[36px] rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {st === 'ALL'
                  ? 'All'
                  : st === 'ACTIVE'
                  ? `Active (${dealStats.active})`
                  : st === 'ACTION_NEEDED'
                  ? `Action Needed (${dealStats.actionNeeded})`
                  : st.replace('_', ' ')}
              </button>
            )
          )}
        </div>
      </div>

      {/* Master-Detail Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left List */}
        <div className="space-y-2.5 lg:col-span-5">
          {filteredEscrows.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              No escrow vaults match your current filter.
            </div>
          ) : (
            filteredEscrows.map((esc) => {
              const selected = activeEscrow?.id === esc.id;
              return (
                <button
                  key={esc.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(esc.id);
                    setHashCheckResult(null);
                    setActionError(null);
                    setActionSuccess(null);
                  }}
                  className={`w-full rounded-xl border p-4 text-left transition-colors ${
                    selected
                      ? 'border-emerald-700 bg-emerald-50/50 dark:border-emerald-500 dark:bg-emerald-950/20'
                      : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{esc.id}</span>
                    <span className="font-mono text-sm font-bold text-slate-900 tabular-nums dark:text-slate-100">
                      {esc.amount.toLocaleString()} {esc.currency}
                    </span>
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {esc.title}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {getNicheLabel(esc.nicheCategory)} · {PAYMENT_RAIL_LABELS[esc.paymentRail]}
                  </div>
                  <div className="mt-2.5">
                    <StatusDisplay status={esc.status} />
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right Detail Inspector */}
        <div className="lg:col-span-7">
          {activeEscrow ? (
            <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                <div>
                  <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {activeEscrow.id} · On-Chain Vault #{activeEscrow.onchainEscrowId}
                  </div>
                  <h3 className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                    {activeEscrow.title}
                  </h3>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Buyer: {activeEscrow.buyerName} · Seller: {activeEscrow.sellerName}
                  </div>
                  {(activeEscrow.status === 'FUNDED' || activeEscrow.status === 'PROOF_SUBMITTED') && (
                    <div className="mt-1 font-mono text-xs text-slate-600 tabular-nums dark:text-slate-300">
                      {activeEscrow.status === 'PROOF_SUBMITTED' && inspectionTimer
                        ? `Inspection window: ${inspectionTimer.label}`
                        : fundingTimer
                        ? `Action deadline: ${fundingTimer.label}`
                        : null}
                    </div>
                  )}
                </div>
                <div className="text-right">
                  <div className="font-mono text-xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
                    {activeEscrow.amount.toLocaleString()} {activeEscrow.currency}
                  </div>
                  {activeEscrow.fiatEquivalentEtb && (
                    <div className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                      ≈ {activeEscrow.fiatEquivalentEtb.toLocaleString()} ETB
                    </div>
                  )}
                  {(activeEscrow.sellerServiceFeeAmount || 0) > 0 && (
                    <div className="mt-0.5 space-y-0.5 font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-400">
                      <div>
                        Fee ({Number(((activeEscrow.sellerServiceFeeRate ?? 0.01) * 100).toFixed(2))}%
                        {activeEscrow.feeSplitPayer === 'BUYER'
                          ? ' · Buyer pays'
                          : activeEscrow.feeSplitPayer === 'SPLIT_50_50'
                          ? ' · Split 50/50'
                          : ''}
                        ): {activeEscrow.sellerServiceFeeAmount} {activeEscrow.currency} · Net:{' '}
                        <strong className="text-emerald-700 dark:text-emerald-400">
                          {activeEscrow.netRecipientAmount} {activeEscrow.currency}
                        </strong>
                      </div>
                      {activeEscrow.buyerTotalDue !== undefined &&
                        activeEscrow.buyerTotalDue > activeEscrow.amount && (
                          <div>
                            Buyer locked total:{' '}
                            <strong className="text-slate-900 dark:text-slate-100">
                              {activeEscrow.buyerTotalDue.toLocaleString()} {activeEscrow.currency}
                            </strong>
                          </div>
                        )}
                    </div>
                  )}
                  <div className="mt-1 flex flex-col items-end gap-1">
                    <StatusDisplay status={activeEscrow.status} />
                    {activeEscrow.custodyVerification && activeEscrow.custodyVerification !== 'NONE' && (
                      <span className="font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                        Custody: {activeEscrow.custodyVerification.replace(/_/g, ' ')}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* 5-Stage Visual Progress Stepper */}
              <DealProgressStepper status={activeEscrow.status} />

              {/* Downloadable Deal Certificate & Copy Summary */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadCertificate}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span>Download Certificate</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopySummary}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  {summaryCopied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                  )}
                  <span>{summaryCopied ? 'Summary Copied' : 'Copy Summary'}</span>
                </button>
              </div>

              {/* Operator Holding Payment & Payout Route (OPERATOR_HOLDING mode) */}
              {activeEscrow.settlementMode === 'OPERATOR_HOLDING' && (
                <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-4 text-xs dark:border-amber-800/70 dark:bg-amber-950/30">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      Operator Holding Account Mode ·{' '}
                      {activeEscrow.operatorHoldingStage === 'DISPATCHED_TO_RECIPIENT'
                        ? 'Dispatched to Recipient'
                        : activeEscrow.operatorHoldingStage === 'HELD_BY_OPERATOR'
                        ? 'Held in Operator Bank Account'
                        : 'Awaiting Payment to Operator Bank'}
                    </div>
                    {activeEscrow.etbPaymentMemo && (
                      <span className="font-mono text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                        Memo: {activeEscrow.etbPaymentMemo}
                      </span>
                    )}
                  </div>

                  {activeEscrow.operatorHoldingAccountSnapshot && (
                    <div className="mt-2 grid grid-cols-1 gap-2 rounded-md border border-amber-200 bg-white/80 p-2.5 dark:border-amber-900/50 dark:bg-slate-900/70 sm:grid-cols-2">
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Pay Into Operator Holding Account
                        </div>
                        <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                          {activeEscrow.operatorHoldingAccountSnapshot.label} (
                          {PAYMENT_RAIL_LABELS[activeEscrow.operatorHoldingAccountSnapshot.rail]})
                        </div>
                        <div className="font-mono text-slate-800 dark:text-slate-200">
                          {activeEscrow.operatorHoldingAccountSnapshot.accountName} ·{' '}
                          {activeEscrow.operatorHoldingAccountSnapshot.accountNumber}
                        </div>
                        {activeEscrow.operatorHoldingAccountSnapshot.notes && (
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {activeEscrow.operatorHoldingAccountSnapshot.notes}
                          </div>
                        )}
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Final Recipient (&ldquo;Going To&rdquo;)
                        </div>
                        <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                          {activeEscrow.sellerName} (Seller / Beneficiary)
                        </div>
                        {activeEscrow.sellerReceivingRails && (
                          <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                            {formatReceivingRailsEntries(activeEscrow.sellerReceivingRails)
                              .map((item) => `${item.label}: ${item.value}`)
                              .join(' · ') || 'Wallet / Account on file'}
                          </div>
                        )}
                        {activeEscrow.operatorPayoutReference && (
                          <div className="mt-1 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            Dispatched Ref: {activeEscrow.operatorPayoutReference}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Direct P2P Seller Fiat Payment Coordinates (Preserved for DIRECT_P2P mode) */}
              {isP2P &&
                activeEscrow.settlementMode !== 'OPERATOR_HOLDING' &&
                (activeEscrow.status === 'FUNDED' || activeEscrow.status === 'PROOF_SUBMITTED') &&
                activeEscrow.sellerReceivingRails && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-700 dark:bg-slate-800/50">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        Verified Seller Payment Instructions ({PAYMENT_RAIL_LABELS[activeEscrow.paymentRail]})
                      </div>
                      {activeEscrow.etbPaymentMemo && (
                        <span className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          Memo / Remark: {activeEscrow.etbPaymentMemo}
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 grid grid-cols-1 gap-1.5 font-mono text-slate-700 dark:text-slate-300 sm:grid-cols-2">
                      {formatReceivingRailsEntries(activeEscrow.sellerReceivingRails).map((item) => (
                        <div key={item.railKey}>
                          {item.label}: {item.value}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Terms & Cryptographic Hash Verification */}
              <div className="space-y-2 text-xs">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  Deal Details &amp; Safety Lock
                </div>
                <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {Object.entries(activeEscrow.terms).map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-slate-500 dark:text-slate-400">{formatTermLabel(k)}</dt>
                      <dd className="font-medium text-slate-800 dark:text-slate-200">{v}</dd>
                    </div>
                  ))}
                </dl>
                {(() => {
                  const parsedMilestones = parseMilestonesText(activeEscrow.terms?.milestones);
                  if (parsedMilestones.length === 0) return null;
                  return (
                    <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        Milestone Payout Schedule
                      </div>
                      <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                        {parsedMilestones.map((m) => (
                          <div
                            key={`${m.index}-${m.label}`}
                            className="flex items-center justify-between gap-3 py-1.5 text-xs"
                          >
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {m.index}. {m.label}
                            </span>
                            <span className="shrink-0 font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
                              {m.percent}% ·{' '}
                              <strong className="text-slate-900 dark:text-slate-100">
                                {Number(((activeEscrow.amount * m.percent) / 100).toFixed(4)).toLocaleString()}{' '}
                                {activeEscrow.currency}
                              </strong>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
                <div className="pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 break-all">
                      Safety Code: {activeEscrow.termsHash}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={verifySelectedTermsHash}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                        Check Safety Code
                      </button>
                      <button
                        type="button"
                        onClick={downloadEscrowReceipt}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Save Receipt
                      </button>
                    </div>
                  </div>
                  {hashCheckResult && (
                    <div className="mt-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      {hashCheckResult}
                    </div>
                  )}
                </div>
              </div>

              {activeEscrow.proofReference && (
                <div className="space-y-2.5 border-t border-slate-200 pt-4 text-xs dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      Payment Reference Number
                      {activeEscrow.smsVerified && (
                        <span className="ml-2 font-medium text-emerald-700 dark:text-emerald-400">
                          · {activeEscrow.smsSenderVerified ? `Verified SMS shortcode (${activeEscrow.smsSender || 'Bank'})` : 'Auto-checked by SMS'}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      {activeEscrow.receiptVerificationUrl && (
                        <a
                          href={activeEscrow.receiptVerificationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                        >
                          Open Official Receipt
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {isP2P && (
                        <button
                          type="button"
                          onClick={handleRecheckReceipt}
                          disabled={recheckingReceipt}
                          className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:text-emerald-700 disabled:opacity-50 dark:text-slate-300 dark:hover:text-emerald-400"
                        >
                          <RefreshCw className={`h-3 w-3 ${recheckingReceipt ? 'animate-spin' : ''}`} />
                          {recheckingReceipt ? 'Checking...' : 'Re-check Receipt'}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="font-mono text-slate-900 dark:text-slate-100">
                    {activeEscrow.proofReference}
                  </div>
                  {activeEscrow.proofNotes && (
                    <p className="text-slate-600 dark:text-slate-400">{activeEscrow.proofNotes}</p>
                  )}
                  {activeEscrow.receiptVerification && (
                    <div
                      className={`space-y-2 rounded-lg border p-3 text-[11px] ${
                        activeEscrow.receiptVerification.status === 'VERIFIED'
                          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
                          : activeEscrow.receiptVerification.status === 'MISMATCH' ||
                            activeEscrow.receiptVerification.status === 'BLOCKED_DOMAIN'
                          ? 'border-red-300 bg-red-50 text-red-950 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
                          : 'border-amber-200 bg-amber-50/80 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                        <span className="inline-flex items-center gap-1.5">
                          {activeEscrow.receiptVerification.status === 'VERIFIED' ? (
                            <ShieldCheck className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                          ) : activeEscrow.receiptVerification.status === 'MISMATCH' ||
                            activeEscrow.receiptVerification.status === 'BLOCKED_DOMAIN' ? (
                            <XCircle className="h-3.5 w-3.5 text-red-700 dark:text-red-400" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-700 dark:text-amber-400" />
                          )}
                          {activeEscrow.receiptVerification.status === 'VERIFIED'
                            ? 'Official Bank Portal Verified'
                            : activeEscrow.receiptVerification.status === 'MISMATCH'
                            ? 'Receipt Mismatch Warning'
                            : activeEscrow.receiptVerification.status === 'BLOCKED_DOMAIN'
                            ? 'Unofficial Link Blocked'
                            : activeEscrow.receiptVerification.status === 'MANUAL_REQUIRED'
                            ? 'No Public Bank Portal — Confirm in Bank App'
                            : 'Portal Check Pending — Confirm in Bank App'}
                        </span>
                        <span className="font-normal opacity-80">
                          {new Date(activeEscrow.receiptVerification.checkedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="leading-relaxed">{activeEscrow.receiptVerification.summary}</p>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-0.5 sm:grid-cols-3">
                        {[
                          ['Official Domain', activeEscrow.receiptVerification.checks.domainAllowlisted],
                          ['Reference', activeEscrow.receiptVerification.checks.referenceMatched],
                          ['ETB Amount', activeEscrow.receiptVerification.checks.amountMatched],
                          ['Receiver', activeEscrow.receiptVerification.checks.receiverMatched],
                          ['Sender Name', activeEscrow.receiptVerification.checks.senderNameMatched],
                          ['After Order Time', activeEscrow.receiptVerification.checks.timestampAfterOrder],
                        ].map(([label, val]) => (
                          <div key={String(label)} className="inline-flex items-center gap-1">
                            {val === true ? (
                              <CheckCircle2 className="h-3 w-3 text-emerald-700 dark:text-emerald-400" />
                            ) : val === false ? (
                              <XCircle className="h-3 w-3 text-red-700 dark:text-red-400" />
                            ) : (
                              <Clock className="h-3 w-3 opacity-60" />
                            )}
                            <span>{label}</span>
                          </div>
                        ))}
                      </div>
                      {activeEscrow.receiptVerification.mismatchReasons.length > 0 && (
                        <ul className="list-disc space-y-0.5 pl-4 font-medium">
                          {activeEscrow.receiptVerification.mismatchReasons.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}

              {activeEscrow.onchainTxHash && (
                <div className="border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      On-Chain Vault Transaction {activeEscrow.onchainChain ? `(${activeEscrow.onchainChain})` : ''}
                    </span>
                    {activeEscrow.onchainChain && (
                      <a
                        href={`${
                          paymentConfig?.chains.find((c) => c.name === activeEscrow.onchainChain)?.explorerUrl ||
                          'https://polygonscan.com'
                        }/tx/${activeEscrow.onchainTxHash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                      >
                        View Explorer
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                  <div className="mt-1 break-all font-mono text-[11px] text-slate-600 dark:text-slate-400">
                    {activeEscrow.onchainTxHash}
                  </div>
                </div>
              )}

              {/* Direct Ethiopian P2P / Bank Receipt Verifier (Zero Business License Required) */}
              {((!isP2P && activeEscrow.currency === 'ETB' && activeEscrow.status === 'CREATED' && isBuyer) ||
                (isP2P && activeEscrow.status === 'FUNDED' && isBuyer)) && (
                <form
                  onSubmit={handleSubmitSmsReceipt}
                  className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-700 dark:bg-slate-800/50"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                      <CreditCard className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                      Direct Ethiopian Transfer &amp; Receipt Verifier
                    </div>
                    {activeEscrow.etbPaymentMemo && (
                      <span className="font-mono text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                        Memo Code: {activeEscrow.etbPaymentMemo}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                    Transfer directly via {PAYMENT_RAIL_LABELS[activeEscrow.paymentRail]} with memo{' '}
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                      {activeEscrow.etbPaymentMemo || activeEscrow.id}
                    </span>
                    . Scan the official Telebirr / CBE receipt QR code or paste the official link/SMS below.
                    Screenshots or uploaded PDF files alone are never accepted.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => (qrScannerOpen ? stopReceiptQrCamera() : startReceiptQrCamera())}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      {qrScannerOpen ? 'Close Camera' : 'Scan Receipt QR'}
                    </button>
                    <button
                      type="button"
                      onClick={() => qrFileInputRef.current?.click()}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <ImageUp className="h-3.5 w-3.5" />
                      Read QR from Photo
                    </button>
                    <input
                      ref={qrFileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleReceiptQrFileUpload}
                      className="hidden"
                    />
                  </div>
                  {qrScannerOpen && (
                    <div className="overflow-hidden rounded-lg border border-emerald-300 bg-black">
                      <video ref={qrVideoRef} playsInline muted className="max-h-56 w-full object-cover" />
                      <canvas ref={qrCanvasRef} className="hidden" />
                    </div>
                  )}
                  {qrScanStatus && (
                    <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      {qrScanStatus}
                    </p>
                  )}
                  <textarea
                    rows={2}
                    required
                    value={smsOrRefInput}
                    onChange={(e) => setSmsOrRefInput(e.target.value)}
                    placeholder="Scan official QR or paste Telebirr/CBE link or SMS (e.g., https://transactioninfo.ethiotelecom.et/receipt/BCH4920X1A or FT26340ABC12)..."
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="submit"
                      disabled={busyAction || smsOrRefInput.trim().length < 6}
                      className="min-h-[40px] rounded-lg bg-emerald-700 px-4 py-1.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      Verify &amp; Attach ETB Receipt
                    </button>
                    {paymentConfig?.smsWebhookConfigured && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Shortcode SMS Bridge Active
                      </span>
                    )}
                  </div>
                </form>
              )}

              {/* Web3 Wallet Settlement, Live Balance Lock & Built-In Multi-RPC Verification */}
              {activeEscrow.currency !== 'ETB' &&
                (canFund ||
                  (isP2P &&
                    isSeller &&
                    (activeEscrow.status === 'FUNDED' || activeEscrow.status === 'PROOF_SUBMITTED'))) && (
                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-700 dark:bg-slate-800/50">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                      <Wallet className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                      {canFund
                        ? 'On-Chain Crypto Lock & Direct Wallet Settlement'
                        : 'On-Chain Crypto Payout to Buyer (Direct Wallet Transfer)'}
                    </div>
                    <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      Built-In Multi-RPC Active
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                    {canFund
                      ? isP2P
                        ? 'Zero contract setup required: connect your Polygon, Arbitrum, or Base wallet to verify live token balance and sign the cryptographic escrow lock (or deposit into an optional Vault contract).'
                        : 'Zero contract setup required: send USDT/USDC/ETH directly from your connected wallet on Polygon, Arbitrum, or Base and verify the transfer receipt live on-chain.'
                      : 'Once you verify the ETB transfer, click below to send crypto directly from your wallet to the buyer on-chain and auto-complete the escrow.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={selectedChain}
                      onChange={(e) => setSelectedChain(e.target.value as EvmChainName)}
                      className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      {(paymentConfig?.chains || []).map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name} (Chain {c.chainId}){' '}
                          {c.vaultAddress ? '· Vault Contract' : '· Direct Wallet Mode'}
                        </option>
                      ))}
                      {!paymentConfig?.chains?.length && (
                        <>
                          <option value="Polygon">Polygon (137) · Direct Wallet Mode</option>
                          <option value="Arbitrum">Arbitrum (42161) · Direct Wallet Mode</option>
                          <option value="Base">Base (8453) · Direct Wallet Mode</option>
                        </>
                      )}
                    </select>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleWalletOnchainLockup(canFund ? 'FUND' : 'SETTLE_PAYOUT')}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
                    >
                      <Wallet className="h-3.5 w-3.5" />
                      {canFund
                        ? isP2P
                          ? 'Connect Wallet & Verify Balance Lock'
                          : 'Connect Wallet & Send On-Chain'
                        : 'Send Crypto On-Chain to Buyer & Complete'}
                    </button>
                  </div>
                  <form
                    onSubmit={(e) => handleVerifyTxHash(e, canFund ? 'FUND' : 'SETTLE_PAYOUT')}
                    className="grid grid-cols-1 gap-2 sm:grid-cols-12"
                  >
                    <input
                      type="text"
                      value={manualTxHash}
                      onChange={(e) => setManualTxHash(e.target.value)}
                      placeholder="Paste 0x... transaction hash to verify via RPC"
                      className="sm:col-span-9 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={busyAction || !/^0x[a-fA-F0-9]{64}$/.test(manualTxHash.trim())}
                      className="sm:col-span-3 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                    >
                      Verify RPC
                    </button>
                  </form>
                </div>
              )}

              {/* State-Machine Action Controls */}
              <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Next Steps ({isBuyer ? 'You are Buying' : isSeller ? 'You are Selling' : 'Viewing'})
                </div>

                {canFund && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => runTransition('MARK_FUNDED')}
                    className="min-h-[44px] rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Lock{' '}
                    {(isP2P
                      ? activeEscrow.amount
                      : activeEscrow.buyerTotalDue ?? activeEscrow.amount
                    ).toLocaleString()}{' '}
                    {activeEscrow.currency} Now
                  </button>
                )}

                {canSubmitProof && (
                  <div className="space-y-2 rounded-lg bg-slate-50 p-3.5 dark:bg-slate-800/60">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {isP2P
                        ? 'Submit Telebirr / CBE Payment Reference'
                        : 'Submit Deliverable / Completion Proof'}
                    </div>
                    <input
                      type="text"
                      value={proofRef}
                      onChange={(e) => setProofRef(e.target.value)}
                      placeholder={
                        isP2P
                          ? 'e.g., TELEBIRR-TXN-894210 or CBE FT26340...'
                          : 'e.g., Release tag URL, waybill #, or signed receipt ID'
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <input
                      type="text"
                      value={proofNotes}
                      onChange={(e) => setProofNotes(e.target.value)}
                      placeholder="Optional verification notes for counterparty..."
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    {isP2P && (
                      <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[11px] font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                        <input
                          type="checkbox"
                          checked={buyerNameMatchChecked}
                          onChange={(e) => setBuyerNameMatchChecked(e.target.checked)}
                          className="mt-0.5 h-4 w-4 shrink-0 rounded border-amber-500 text-emerald-700 focus:ring-emerald-600"
                        />
                        <span>
                          I sent the Birr from a Telebirr or bank account in my own name (
                          <span className="font-semibold">{user.fullName}</span>). Third-party payments are not allowed.
                        </span>
                      </label>
                    )}
                    <button
                      type="button"
                      disabled={busyAction || proofRef.trim().length < 3 || (isP2P && !buyerNameMatchChecked)}
                      onClick={() => runTransition('SUBMIT_PROOF')}
                      className="min-h-[42px] rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      {isP2P ? 'Mark ETB Paid & Notify Seller' : 'Submit Delivery Proof'}
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {canRelease && (
                    <div className="w-full space-y-2.5">
                      {isP2P && isSeller && (
                        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                          <input
                            type="checkbox"
                            checked={p2pReleaseChecked}
                            onChange={(e) => setP2pReleaseChecked(e.target.checked)}
                            className="mt-0.5 h-4 w-4 shrink-0 rounded border-amber-500 text-emerald-700 focus:ring-emerald-600"
                          />
                          <span>
                            I opened my own Telebirr or bank app and confirm the full Birr payment has arrived.
                            (Never trust screenshots or SMS messages alone.)
                          </span>
                        </label>
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        {user.totpEnabled && (
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={6}
                            value={securityPin}
                            onChange={(e) => setSecurityPin(e.target.value.replace(/\D/g, ''))}
                            placeholder="6-digit code"
                            className="min-h-[42px] w-36 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        )}
                        <button
                          type="button"
                          disabled={busyAction || (isP2P && isSeller && !p2pReleaseChecked)}
                          onClick={() => runTransition('RELEASE')}
                          className="min-h-[44px] rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {isP2P ? 'Confirm Birr Received & Release Crypto' : 'Approve & Release Money'}
                        </button>
                      </div>
                    </div>
                  )}

                  {canCancelDraft && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => runTransition('CANCEL_OR_TIMEOUT')}
                      className="min-h-[44px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      Cancel Draft Agreement
                    </button>
                  )}

                  {(canVoluntaryCancel || canFunderReclaimTimeout) && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => runTransition('CANCEL_OR_TIMEOUT')}
                      className="min-h-[44px] rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      {canFunderReclaimTimeout ? 'Time Up — Get Refund' : 'Cancel & Refund'}
                    </button>
                  )}

                  {canDispute && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowDisputeBox((v) => !v);
                        setShowScamBox(false);
                      }}
                      className="min-h-[44px] rounded-lg border border-red-200 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:text-red-300 dark:hover:bg-red-950/40"
                    >
                      Ask for Help
                    </button>
                  )}

                  {(isBuyer || isSeller) &&
                    activeEscrow.status !== 'COMPLETED' &&
                    activeEscrow.status !== 'REFUNDED' &&
                    activeEscrow.status !== 'CANCELLED' &&
                    activeEscrow.status !== 'DISPUTED' && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowScamBox((v) => !v);
                          setShowDisputeBox(false);
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
                      >
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Report Scam &amp; Stop Trade
                      </button>
                    )}
                </div>

                {showScamBox && (
                  <div className="space-y-2 rounded-lg border border-red-300 bg-red-50/80 p-3.5 dark:border-red-900/70 dark:bg-red-950/30">
                    <div className="text-xs font-semibold text-red-800 dark:text-red-300">
                      Emergency Scam Lock (Stops the Trade &amp; Alerts Admin Right Away)
                    </div>
                    <input
                      type="text"
                      value={scamReason}
                      onChange={(e) => setScamReason(e.target.value)}
                      placeholder="Tell us what happened (fake receipt, pressure, wrong amount)..."
                      className="w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-xs dark:border-red-900/60 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={busyAction || scamReason.trim().length < 8}
                      onClick={handleReportScamFreeze}
                      className="min-h-[40px] rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                    >
                      Stop Trade &amp; Alert Admin
                    </button>
                  </div>
                )}

                {showDisputeBox && canDispute && (
                  <div className="space-y-2 rounded-lg border border-red-200 bg-red-50/60 p-3.5 dark:border-red-900/50 dark:bg-red-950/20">
                    <div className="text-xs font-semibold text-red-800 dark:text-red-300">
                      Pause This Trade &amp; Ask Admin for Help
                    </div>
                    <input
                      type="text"
                      value={disputeReason}
                      onChange={(e) => setDisputeReason(e.target.value)}
                      placeholder="Clear reason for dispute (min 8 chars)..."
                      className="w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-xs dark:border-red-900/60 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <input
                      type="text"
                      value={evidenceNote}
                      onChange={(e) => setEvidenceNote(e.target.value)}
                      placeholder="Supporting evidence links, bank reference, or inspection notes..."
                      className="w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-xs dark:border-red-900/60 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={busyAction || disputeReason.trim().length < 8}
                      onClick={() => runTransition('DISPUTE')}
                      className="min-h-[40px] rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                    >
                      Freeze Funds &amp; Escalate
                    </button>
                  </div>
                )}
              </div>

              {/* Two-sided Counter-Evidence when DISPUTED */}
              {activeEscrow.status === 'DISPUTED' && (isBuyer || isSeller) && (
                <form
                  onSubmit={handleAttachEvidence}
                  className="space-y-2 border-t border-slate-200 pt-4 text-xs dark:border-slate-800"
                >
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Submit Counter-Evidence for Arbitrator Review
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={counterEvidenceRef}
                      onChange={(e) => setCounterEvidenceRef(e.target.value)}
                      placeholder="Receipt / Lab ID"
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <input
                      type="text"
                      required
                      minLength={8}
                      value={counterEvidenceStmt}
                      onChange={(e) => setCounterEvidenceStmt(e.target.value)}
                      placeholder="Detailed statement or bank/delivery proof..."
                      className="sm:col-span-2 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction}
                    className="min-h-[38px] rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
                  >
                    Attach Evidence
                  </button>
                </form>
              )}

              {/* Counterparty Rating after COMPLETED */}
              {activeEscrow.status === 'COMPLETED' && (isBuyer || isSeller) && !alreadyRated && (
                <form
                  onSubmit={handleRate}
                  className="space-y-2 border-t border-slate-200 pt-4 text-xs dark:border-slate-800"
                >
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Rate Counterparty ({isBuyer ? activeEscrow.sellerName : activeEscrow.buyerName})
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          onClick={() => setRatingScore(star)}
                          className={`min-h-[36px] min-w-[36px] rounded-md border px-2 flex items-center justify-center ${
                            ratingScore >= star
                              ? 'border-amber-500 bg-amber-50 text-amber-600 dark:bg-amber-950/30 dark:text-amber-400'
                              : 'border-slate-200 text-slate-400 dark:border-slate-700'
                          }`}
                        >
                          <Star className="h-3.5 w-3.5 fill-current" />
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={ratingComment}
                      onChange={(e) => setRatingComment(e.target.value)}
                      placeholder="Optional feedback..."
                      className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={busyAction}
                      className="min-h-[38px] rounded-lg bg-emerald-700 px-4 py-1.5 font-semibold text-white hover:bg-emerald-800"
                    >
                      Submit Rating
                    </button>
                  </div>
                </form>
              )}

              {/* In-Escrow Counterparty Chat */}
              <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <MessageSquare className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                    <span>Trade Chat (Protected)</span>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Keep all messages here so disputes are resolved fairly.
                  </span>
                </div>
                <div className="mt-2 max-h-48 space-y-2 overflow-y-auto rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-950/60">
                  {(activeEscrow.messages || []).length === 0 ? (
                    <div className="text-slate-500 dark:text-slate-400">
                      No messages yet. Coordinate delivery, milestones, or payment confirmation here.
                    </div>
                  ) : (
                    activeEscrow.messages!.map((msg) => (
                      <div key={msg.id} className="border-b border-slate-200/70 pb-2 last:border-b-0 dark:border-slate-800">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {msg.senderName} · {msg.senderRole}
                          </span>
                          <span className="font-mono tabular-nums">
                            {new Date(msg.createdAt).toLocaleTimeString()}
                          </span>
                        </div>
                        <p className="mt-0.5 text-slate-700 dark:text-slate-300">{msg.body}</p>
                        {msg.scamWarning && (
                          <div className="mt-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                            {msg.scamWarning}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
                <form onSubmit={handleSendChat} className="mt-2 flex gap-2">
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Send message to counterparty or arbitrator..."
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={busyAction || !chatInput.trim()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send
                  </button>
                </form>
              </div>

              {/* Audit Trail */}
              <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Immutable Escrow Audit Trail
                </div>
                <div className="mt-2 space-y-2">
                  {activeEscrow.auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="flex items-start justify-between gap-4 border-b border-slate-100 pb-2 text-xs last:border-b-0 dark:border-slate-800/70"
                    >
                      <div>
                        <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                          {log.action}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400"> · by {log.actorName}</span>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              Select an escrow from the left to inspect its terms hash, actions, and audit history.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
