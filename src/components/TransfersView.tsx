import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  History,
  Link2,
  Lock,
  QrCode,
  ShieldCheck,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import { BalanceHeroPanel } from './BalanceHeroPanel.tsx';
import { escrowApi } from '../lib/api.ts';
import {
  getDepositNetworkRecommendation,
  getExchangeTxidGuide,
} from '../lib/depositGuides.ts';
import {
  calculateExternalWithdrawalQuote,
  DEFAULT_EXTERNAL_FEE_RATE,
  DEFAULT_IN_APP_FEE_RATE,
  getNetworkGasFeeAndMin,
} from '../lib/cryptoFees.ts';
import {
  detectWalletPasteMistake,
  extractCryptoPayloadFromScanOrPaste,
  extractTxHashFromInput,
  getTxExplorerUrl,
  isAssetCompatibleWithNetwork,
  maskCryptoAddress,
  validateAndNormalizeCryptoAddress,
} from '../lib/cryptoAddress.ts';
import { connectInjectedWallet } from '../lib/web3.ts';
import {
  CRYPTO_APP_CATALOG,
  CRYPTO_NETWORK_CATALOG,
  type BalanceBreakdown,
  type CounterpartySummary,
  type CryptoAppId,
  type CryptoTransferNetwork,
  type CryptoTransferRecord,
  type CurrencyCode,
  type DepositIntentRecord,
  type DepositNetworkStatus,
  type EvmChainName,
  type LinkedCryptoDestination,
  type PaymentCapabilities,
  type UserProfile,
  type WithdrawalItem,
} from '../types/escrow.ts';

interface TransfersViewProps {
  user: UserProfile | null;
  token: string | null;
  counterparties: CounterpartySummary[];
  claimableBalances: Partial<Record<CurrencyCode, number>>;
  balanceBreakdown?: BalanceBreakdown | null;
  hideBalances?: boolean;
  onToggleHideBalances?: () => void;
  paymentConfig: PaymentCapabilities | null;
  withdrawals?: WithdrawalItem[];
  initialSubView?: SubView;
  initialSubViewSeq?: number;
  onRequireAuth: () => void;
  onBalancesUpdated: (
    balances: Partial<Record<CurrencyCode, number>>,
    withdrawal?: WithdrawalItem
  ) => void;
}

type SubView = 'receive' | 'send' | 'history' | 'link';
type SendRouteType = 'EXTERNAL_APP' | 'INTERNAL_USER';
type HistoryFilter = 'ALL' | 'DEPOSIT' | 'WITHDRAW' | 'TRANSFER';

export const TransfersView: React.FC<TransfersViewProps> = ({
  user,
  token,
  counterparties = [],
  claimableBalances = {},
  balanceBreakdown = null,
  hideBalances = false,
  onToggleHideBalances,
  paymentConfig,
  withdrawals = [],
  initialSubView,
  initialSubViewSeq,
  onRequireAuth,
  onBalancesUpdated,
}) => {
  const [subView, setSubView] = useState<SubView>(initialSubView || 'receive');
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('ALL');
  const [linkedDestinations, setLinkedDestinations] = useState<LinkedCryptoDestination[]>([]);
  const [transfers, setTransfers] = useState<CryptoTransferRecord[]>([]);
  const [depositIntents, setDepositIntents] = useState<DepositIntentRecord[]>([]);
  const [depositNetworks, setDepositNetworks] = useState<DepositNetworkStatus[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Balanced fee policy (default 1% in-app / 6% external transfer out + network gas buffer)
  const [inAppFeeRate, setInAppFeeRate] = useState<number>(
    paymentConfig?.cryptoSellerFeeRate ?? DEFAULT_IN_APP_FEE_RATE
  );
  const [externalFeeRate, setExternalFeeRate] = useState<number>(
    paymentConfig?.externalTransferFeeRate ?? DEFAULT_EXTERNAL_FEE_RATE
  );

  // Send / Withdraw state
  const [sendRoute, setSendRoute] = useState<SendRouteType>('EXTERNAL_APP');
  const [sendAddrMode, setSendAddrMode] = useState<'DIRECT' | 'SAVED'>('DIRECT');
  const [sendCurrency, setSendCurrency] = useState<CurrencyCode>('USDT');
  const [sendNetwork, setSendNetwork] = useState<CryptoTransferNetwork>('POLYGON');
  const [sendAppId, setSendAppId] = useState<CryptoAppId>('BINANCE');
  const [sendDirectAddress, setSendDirectAddress] = useState('');
  const [sendMemoTag, setSendMemoTag] = useState('');
  const [sendSaveAddress, setSendSaveAddress] = useState(false);
  const [sendDirectWarning, setSendDirectWarning] = useState<string | null>(null);
  const [selectedDestId, setSelectedDestId] = useState<string>('');
  const [selectedRecipientId, setSelectedRecipientId] = useState<string>('');
  const [recipientSearch, setRecipientSearch] = useState('');
  const [sendAmountInput, setSendAmountInput] = useState('');
  const [confirmOwnership, setConfirmOwnership] = useState(false);
  const [securityPin, setSecurityPin] = useState('');
  const [sending, setSending] = useState(false);

  // Link Destination (Zero-Typing) state
  const [linkAppId, setLinkAppId] = useState<CryptoAppId>('BYBIT');
  const [linkLabel, setLinkLabel] = useState('My Bybit Main Account');
  const [linkAsset, setLinkAsset] = useState<Exclude<CurrencyCode, 'ETB'>>('USDT');
  const [linkNetwork, setLinkNetwork] = useState<CryptoTransferNetwork>('TRON_TRC20');
  const [capturedRawAddress, setCapturedRawAddress] = useState('');
  const [capturedMethod, setCapturedMethod] = useState<
    'WEB3_SIGNATURE' | 'QR_SCAN' | 'CLIPBOARD_VERIFIED' | null
  >(null);
  const [capturedSignature, setCapturedSignature] = useState<string | undefined>(undefined);
  const [capturedChallenge, setCapturedChallenge] = useState<string | undefined>(undefined);
  const [linkMemoTag, setLinkMemoTag] = useState('');
  const [linkingBusy, setLinkingBusy] = useState(false);

  // Live QR Camera Scanner state
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Receive / Deposit state
  const [recAppId, setRecAppId] = useState<CryptoAppId>('BINANCE');
  const [recAsset, setRecAsset] = useState<Exclude<CurrencyCode, 'ETB'>>('USDT');
  const [recNetwork, setRecNetwork] = useState<CryptoTransferNetwork>('POLYGON');
  const [recExpectedAmount, setRecExpectedAmount] = useState('');
  const [activeIntent, setActiveIntent] = useState<DepositIntentRecord | null>(null);
  const [depositQrDataUrl, setDepositQrDataUrl] = useState<string>('');
  const [copiedField, setCopiedField] = useState<'addr' | 'memo' | null>(null);
  const [confirmTxHash, setConfirmTxHash] = useState('');
  const [confirmAmountInput, setConfirmAmountInput] = useState('');
  const [showOptionalAmount, setShowOptionalAmount] = useState(false);
  const [showTxidGuide, setShowTxidGuide] = useState(true);
  const [confirmMethod] = useState<'ONCHAIN_TX'>('ONCHAIN_TX');
  const [confirmChain, setConfirmChain] = useState<EvmChainName>('Polygon');
  const [depositBusy, setDepositBusy] = useState(false);
  const [depositTxWarning, setDepositTxWarning] = useState<string | null>(null);
  const depositStep2Ref = useRef<HTMLDivElement | null>(null);

  const scrollToDepositStep2 = useCallback(() => {
    setTimeout(() => {
      depositStep2Ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  }, []);

  useEffect(() => {
    if (paymentConfig) {
      setInAppFeeRate(paymentConfig.cryptoSellerFeeRate);
      setExternalFeeRate(paymentConfig.externalTransferFeeRate ?? DEFAULT_EXTERNAL_FEE_RATE);
    }
  }, [paymentConfig]);

  const stopCameraScanner = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setScannerOpen(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCameraScanner();
    };
  }, [stopCameraScanner]);

  const loadOverview = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await escrowApi.getTransfersOverview(token);
      setLinkedDestinations(Array.isArray(res.linkedDestinations) ? res.linkedDestinations : []);
      setTransfers(Array.isArray(res.transfers) ? res.transfers : []);
      const intents = Array.isArray(res.depositIntents) ? res.depositIntents : [];
      setDepositIntents(intents);
      if (Array.isArray(res.depositNetworks)) {
        setDepositNetworks(res.depositNetworks);
        const liveSorted = res.depositNetworks
          .filter((n) => n.configured && n.autoVerifySupported && (n.supportedDepositAssets?.length ?? 0) > 0)
          .sort(
            (a, b) =>
              getDepositNetworkRecommendation(a.network).sortRank -
              getDepositNetworkRecommendation(b.network).sortRank
          );
        const cheapestLive = liveSorted[0];
        if (cheapestLive) {
          setRecNetwork((curr) => {
            const currObj = res.depositNetworks?.find((n) => n.network === curr);
            const targetNet = currObj?.configured && currObj?.autoVerifySupported ? currObj : cheapestLive;
            if (targetNet.supportedDepositAssets?.length) {
              setRecAsset((currAsset) =>
                targetNet.supportedDepositAssets!.includes(currAsset)
                  ? currAsset
                  : targetNet.supportedDepositAssets![0]
              );
            }
            return targetNet.network;
          });
        }
      } else if (Array.isArray(paymentConfig?.depositNetworks)) {
        setDepositNetworks(paymentConfig.depositNetworks);
      }
      if (res.feePolicy) {
        setInAppFeeRate(res.feePolicy.inAppFeeRate);
        setExternalFeeRate(res.feePolicy.externalTransferFeeRate);
      }
      onBalancesUpdated(res.claimableBalances || {});
      const pending = intents.find(
        (i) => i.status === 'AWAITING_TX' && (!i.expiresAt || Date.parse(i.expiresAt) > Date.now())
      );
      if (pending) {
        setActiveIntent((prev) => prev || pending);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load crypto bridge.');
    } finally {
      setLoading(false);
    }
  }, [token, onBalancesUpdated]);

  useEffect(() => {
    if (token) {
      loadOverview();
    }
  }, [token, loadOverview]);

  useEffect(() => {
    if (initialSubView) {
      setSubView(initialSubView);
    }
  }, [initialSubView, initialSubViewSeq]);

  const historyItems = useMemo(() => {
    const normRef = (val?: string) => {
      if (!val) return '';
      const lower = val.trim().toLowerCase();
      return /^0x[0-9a-f]{64}$/.test(lower) ? lower.slice(2) : lower;
    };
    const transferRefs = new Set(transfers.map((t) => normRef(t.txReference)).filter(Boolean));
    const items: Array<{
      id: string;
      kind: 'DEPOSIT' | 'WITHDRAW' | 'TRANSFER';
      label: string;
      detail: string;
      amountText: string;
      feeText: string;
      status: string;
      statusTone: 'emerald' | 'amber' | 'red' | 'slate';
      refText: string;
      explorerUrl?: string | null;
      createdAt: string;
    }> = [];

    for (const d of depositIntents) {
      if (d.txHash && transferRefs.has(normRef(d.txHash))) continue;
      items.push({
        id: `dep_${d.id}`,
        kind: 'DEPOSIT',
        label: 'Deposit',
        detail: `${d.sourceAppName} · ${d.network.replace(/_/g, ' ')}`,
        amountText: `+${d.creditedAmount ?? d.expectedAmount ?? 0} ${d.currency}`,
        feeText: '0%',
        status:
          d.status === 'CREDITED'
            ? 'Completed'
            : d.status === 'EXPIRED'
              ? 'Expired'
              : 'Waiting for TX',
        statusTone:
          d.status === 'CREDITED' ? 'emerald' : d.status === 'EXPIRED' ? 'slate' : 'amber',
        refText: d.txHash || d.depositMemo || d.id,
        explorerUrl: getTxExplorerUrl(d.network, d.txHash),
        createdAt: d.creditedAt || d.createdAt,
      });
    }

    for (const tr of transfers) {
      const isDeposit = tr.direction === 'RECEIVE_EXTERNAL';
      const isWithdraw = tr.direction === 'SEND_EXTERNAL';
      items.push({
        id: `tr_${tr.id}`,
        kind: isDeposit ? 'DEPOSIT' : isWithdraw ? 'WITHDRAW' : 'TRANSFER',
        label: isDeposit ? 'Deposit' : isWithdraw ? 'Withdraw' : 'Peer Send',
        detail:
          tr.appName ||
          tr.recipientUserName ||
          tr.maskedDestination ||
          (tr.network ? tr.network.replace(/_/g, ' ') : 'Internal'),
        amountText: isDeposit
          ? `+${tr.netAmount} ${tr.currency}`
          : `-${tr.grossAmount} ${tr.currency} (net ${tr.netAmount})`,
        feeText:
          tr.feeAmount > 0
            ? tr.networkFeeAmount && tr.networkFeeAmount > 0
              ? `${Number((tr.feeRate * 100).toFixed(2))}% + ${tr.networkFeeAmount} gas (${tr.feeAmount})`
              : `${Number((tr.feeRate * 100).toFixed(2))}% (${tr.feeAmount})`
            : '0%',
        status:
          tr.status === 'PENDING_PAYOUT'
            ? 'Pending (up to 48h)'
            : tr.status === 'REFUNDED'
              ? 'Refunded'
              : 'Completed',
        statusTone:
          tr.status === 'PENDING_PAYOUT' ? 'amber' : tr.status === 'REFUNDED' ? 'red' : 'emerald',
        refText: tr.txReference,
        explorerUrl: getTxExplorerUrl(tr.network, tr.txReference),
        createdAt: tr.createdAt,
      });
    }

    for (const wd of withdrawals) {
      if (wd.txReference && transferRefs.has(normRef(wd.txReference))) continue;
      items.push({
        id: `wd_${wd.id}`,
        kind: 'WITHDRAW',
        label: 'Withdraw',
        detail: `${wd.appName || 'External'} · ${wd.network ? wd.network.replace(/_/g, ' ') : maskCryptoAddress(wd.destination)}`,
        amountText: `-${wd.grossAmount ?? wd.amount} ${wd.currency}`,
        feeText: wd.feeAmount ? `${wd.feeAmount}` : '—',
        status:
          wd.status === 'PENDING_PAYOUT'
            ? 'Pending (up to 48h)'
            : wd.status === 'REFUNDED'
              ? 'Refunded'
              : 'Paid',
        statusTone:
          wd.status === 'PENDING_PAYOUT' ? 'amber' : wd.status === 'REFUNDED' ? 'red' : 'emerald',
        refText: wd.payoutTxRef || wd.txReference,
        explorerUrl: getTxExplorerUrl(wd.network, wd.payoutTxRef || wd.txReference),
        createdAt: wd.settledAt || wd.createdAt,
      });
    }

    items.sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
    return items;
  }, [depositIntents, transfers, withdrawals]);

  const filteredHistoryItems = useMemo(() => {
    if (historyFilter === 'ALL') return historyItems;
    return historyItems.filter((item) => item.kind === historyFilter);
  }, [historyItems, historyFilter]);

  // Generate QR code whenever active deposit intent changes
  useEffect(() => {
    if (!activeIntent) {
      setDepositQrDataUrl('');
      return;
    }
    QRCode.toDataURL(activeIntent.qrPayload || activeIntent.depositAddress, {
      width: 200,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then(setDepositQrDataUrl)
      .catch(() => setDepositQrDataUrl(''));
  }, [activeIntent]);

  // Ensure selected network matches asset for Link form
  const compatibleLinkNetworks = useMemo(
    () => CRYPTO_NETWORK_CATALOG.filter((n) => n.supportedAssets.includes(linkAsset)),
    [linkAsset]
  );

  useEffect(() => {
    if (!compatibleLinkNetworks.some((n) => n.id === linkNetwork) && compatibleLinkNetworks[0]) {
      setLinkNetwork(compatibleLinkNetworks[0].id);
    }
  }, [compatibleLinkNetworks, linkNetwork]);

  // Ensure selected network matches asset for Receive form — always rank live + lowest-fee networks first
  const compatibleReceiveNetworks = useMemo(() => {
    const filtered = CRYPTO_NETWORK_CATALOG.filter((n) => n.supportedAssets.includes(recAsset));
    return [...filtered].sort((a, b) => {
      if (depositNetworks.length > 0) {
        const aStatus = depositNetworks.find((d) => d.network === a.id);
        const bStatus = depositNetworks.find((d) => d.network === b.id);
        const aLive = Boolean(aStatus?.configured && aStatus?.autoVerifySupported);
        const bLive = Boolean(bStatus?.configured && bStatus?.autoVerifySupported);
        if (aLive !== bLive) return aLive ? -1 : 1;
      }
      return (
        getDepositNetworkRecommendation(a.id).sortRank -
        getDepositNetworkRecommendation(b.id).sortRank
      );
    });
  }, [recAsset, depositNetworks]);

  useEffect(() => {
    if (!compatibleReceiveNetworks.some((n) => n.id === recNetwork) && compatibleReceiveNetworks[0]) {
      setRecNetwork(compatibleReceiveNetworks[0].id);
    }
  }, [compatibleReceiveNetworks, recNetwork]);

  // Available external destinations matching send currency
  const matchingSendDestinations = useMemo(() => {
    if (sendCurrency === 'ETB') return [];
    return linkedDestinations.filter((d) => d.asset === sendCurrency);
  }, [linkedDestinations, sendCurrency]);

  useEffect(() => {
    if (sendRoute === 'EXTERNAL_APP' && sendCurrency === 'ETB') {
      setSendCurrency('USDT');
    }
  }, [sendRoute, sendCurrency]);

  useEffect(() => {
    if (!matchingSendDestinations.some((d) => d.id === selectedDestId)) {
      setSelectedDestId(matchingSendDestinations[0]?.id || '');
    }
  }, [matchingSendDestinations, selectedDestId]);

  const selectedDestination = useMemo(
    () => linkedDestinations.find((d) => d.id === selectedDestId) || null,
    [linkedDestinations, selectedDestId]
  );

  // Compatible networks for Withdraw — always ranked cheapest gas fee first
  const compatibleWithdrawNetworks = useMemo(() => {
    const asset: Exclude<CurrencyCode, 'ETB'> =
      sendCurrency === 'ETB' ? 'USDT' : sendCurrency;
    const filtered = CRYPTO_NETWORK_CATALOG.filter((n) => n.supportedAssets.includes(asset));
    return [...filtered].sort(
      (a, b) =>
        getDepositNetworkRecommendation(a.id).sortRank -
        getDepositNetworkRecommendation(b.id).sortRank
    );
  }, [sendCurrency]);

  useEffect(() => {
    if (
      !compatibleWithdrawNetworks.some((n) => n.id === sendNetwork) &&
      compatibleWithdrawNetworks[0]
    ) {
      setSendNetwork(compatibleWithdrawNetworks[0].id);
    }
  }, [compatibleWithdrawNetworks, sendNetwork]);

  // If user switches to SAVED mode when no saved address exists, stay cleanly in DIRECT mode
  useEffect(() => {
    if (sendAddrMode === 'SAVED' && matchingSendDestinations.length === 0) {
      setSendAddrMode('DIRECT');
    }
  }, [sendAddrMode, matchingSendDestinations.length]);

  // Live plain-English safety validation for direct typed/pasted withdrawal address
  const directWithdrawCheck = useMemo(() => {
    const raw = sendDirectAddress.trim();
    if (!raw) return null;
    const mistake = detectWalletPasteMistake(raw);
    if (mistake) {
      return {
        valid: false as const,
        fatal: mistake.kind === 'SEED_PHRASE' || mistake.kind === 'TX_OR_PRIVATE_KEY',
        reason: mistake.message,
        normalizedAddress: undefined as string | undefined,
      };
    }
    const extracted = extractCryptoPayloadFromScanOrPaste(raw);
    const candidate = extracted?.address || raw;
    const res = validateAndNormalizeCryptoAddress(candidate, sendNetwork);
    return {
      valid: res.valid,
      fatal: false,
      reason: res.valid
        ? undefined
        : res.reason || 'This does not look like a valid address for the chosen network.',
      normalizedAddress: res.normalizedAddress,
      extractedMemo: extracted?.memoTag,
    };
  }, [sendDirectAddress, sendNetwork]);

  const applyWithdrawAddressInput = useCallback(
    (rawVal: string) => {
      setSendDirectWarning(null);
      setError(null);
      const trimmed = rawVal.trim();
      if (!trimmed) {
        setSendDirectAddress('');
        return;
      }
      const mistake = detectWalletPasteMistake(trimmed);
      if (mistake && (mistake.kind === 'SEED_PHRASE' || mistake.kind === 'TX_OR_PRIVATE_KEY')) {
        // Clear dangerous secret/wrong-type pastes immediately so they are never submitted or left visible
        setSendDirectAddress('');
        setSendDirectWarning(mistake.message);
        return;
      }
      const extracted = extractCryptoPayloadFromScanOrPaste(trimmed);
      if (extracted) {
        const asset: Exclude<CurrencyCode, 'ETB'> =
          sendCurrency === 'ETB' ? 'USDT' : sendCurrency;
        if (extracted.detectedNetwork && isAssetCompatibleWithNetwork(asset, extracted.detectedNetwork)) {
          setSendNetwork(extracted.detectedNetwork);
        }
        if (extracted.memoTag && !sendMemoTag) {
          setSendMemoTag(extracted.memoTag);
        }
        setSendDirectAddress(extracted.address);
      } else {
        setSendDirectAddress(rawVal);
      }
    },
    [sendCurrency, sendMemoTag]
  );

  const handlePasteWithdrawAddress = async () => {
    setError(null);
    setSendDirectWarning(null);
    try {
      const clip = await navigator.clipboard?.readText();
      if (!clip || !clip.trim()) {
        setError('Your clipboard is empty. Copy your wallet Receive address first, then tap Paste.');
        return;
      }
      applyWithdrawAddressInput(clip);
    } catch {
      setError('Long-press inside the address box and tap Paste to drop your wallet address.');
    }
  };

  const filteredRecipients = useMemo(() => {
    const q = recipientSearch.trim().toLowerCase();
    return counterparties
      .filter((c) => c.id !== user?.id)
      .filter(
        (c) =>
          !q ||
          c.fullName.toLowerCase().includes(q) ||
          c.id.toLowerCase().includes(q) ||
          c.role.toLowerCase().includes(q)
      );
  }, [counterparties, user?.id, recipientSearch]);

  useEffect(() => {
    if (!selectedRecipientId && filteredRecipients[0]) {
      setSelectedRecipientId(filteredRecipients[0].id);
    }
  }, [filteredRecipients, selectedRecipientId]);

  // Capture & verify candidate address for Link form (strictly from QR / Clipboard / Web3, never typed)
  const capturedValidation = useMemo(() => {
    if (!capturedRawAddress) return null;
    const extracted = extractCryptoPayloadFromScanOrPaste(capturedRawAddress);
    if (!extracted) {
      return {
        valid: false,
        normalizedAddress: undefined as string | undefined,
        reason: 'No recognizable crypto receiver address found in scanned/pasted payload.',
        extractedMemo: undefined as string | undefined,
      };
    }
    const res = validateAndNormalizeCryptoAddress(extracted.address, linkNetwork);
    return {
      ...res,
      extractedMemo: extracted.memoTag,
    };
  }, [capturedRawAddress, linkNetwork]);

  const applyScannedOrPastedValue = useCallback(
    (rawText: string, method: 'QR_SCAN' | 'CLIPBOARD_VERIFIED') => {
      setError(null);
      setNotice(null);
      const extracted = extractCryptoPayloadFromScanOrPaste(rawText);
      if (!extracted) {
        setError('Could not detect a valid crypto address inside that QR code or clipboard text.');
        return;
      }
      if (extracted.detectedNetwork && isAssetCompatibleWithNetwork(linkAsset, extracted.detectedNetwork)) {
        setLinkNetwork(extracted.detectedNetwork);
      }
      if (extracted.memoTag && !linkMemoTag) {
        setLinkMemoTag(extracted.memoTag);
      }
      setCapturedRawAddress(rawText.trim());
      setCapturedMethod(method);
      setCapturedSignature(undefined);
      setCapturedChallenge(undefined);
    },
    [linkAsset, linkMemoTag]
  );

  // Live Camera QR Scan loop
  const handleStartCameraScan = async () => {
    setScannerError(null);
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setScannerError('Camera access is not available on this device. Upload a QR screenshot instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
      });
      streamRef.current = stream;
      setScannerOpen(true);

      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => undefined);
        }
      });

      const scanFrame = () => {
        if (!streamRef.current || !videoRef.current || !canvasRef.current) return;
        const video = videoRef.current;
        if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
          const canvas = canvasRef.current;
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(imgData.data, imgData.width, imgData.height);
            if (code?.data) {
              stopCameraScanner();
              applyScannedOrPastedValue(code.data, 'QR_SCAN');
              setNotice('QR code scanned and verified with network checksum.');
              return;
            }
          }
        }
        if (streamRef.current) {
          requestAnimationFrame(scanFrame);
        }
      };
      requestAnimationFrame(scanFrame);
    } catch (err) {
      setScannerError(
        err instanceof Error
          ? err.message
          : 'Camera permission denied. Upload a QR screenshot instead.'
      );
      stopCameraScanner();
    }
  };

  // Decode uploaded QR image screenshot (zero-typing fallback for desktop/mobile)
  const handleQrImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable.');
      ctx.drawImage(bitmap, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imgData.data, imgData.width, imgData.height);
      if (!code?.data) {
        setError('No readable QR code found in the selected image.');
        return;
      }
      applyScannedOrPastedValue(code.data, 'QR_SCAN');
      setNotice('Receiver QR screenshot decoded and checksum-verified.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to decode QR image.');
    }
  };

  // Clipboard paste button (zero manual keystrokes)
  const handleReadClipboard = async () => {
    setError(null);
    setNotice(null);
    try {
      if (!navigator.clipboard?.readText) {
        setError('Use Ctrl+V / long-press Paste inside the verified paste box below.');
        return;
      }
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        setError('Your clipboard is empty. Copy your deposit address from Bybit/MEXC first.');
        return;
      }
      applyScannedOrPastedValue(clip, 'CLIPBOARD_VERIFIED');
      setNotice('Clipboard address captured cleanly and verified.');
    } catch {
      setError('Browser blocked automatic clipboard read—tap inside the Paste Box below and press Paste.');
    }
  };

  // Connect & cryptographically sign EVM wallet ownership
  const handleWeb3SignLink = async () => {
    setError(null);
    setNotice(null);
    if (!user) return;
    const netMeta = CRYPTO_NETWORK_CATALOG.find((n) => n.id === linkNetwork);
    if (!netMeta?.isEvm) {
      setError('Switch Network to an EVM chain (Polygon, Arbitrum, Base, Ethereum, BSC) to sign with MetaMask / Web3.');
      return;
    }
    try {
      const conn = await connectInjectedWallet('Polygon');
      const challengeMessage = `Ethio-Escrow External Receiver Verification\nAccount: ${user.id}\nApp: ${linkAppId}\nNetwork: ${linkNetwork}\nWallet: ${conn.address}\nTimestamp: ${new Date().toISOString()}`;
      const signature = (await conn.provider.request({
        method: 'personal_sign',
        params: [challengeMessage, conn.address],
      })) as string;
      setCapturedRawAddress(conn.address);
      setCapturedMethod('WEB3_SIGNATURE');
      setCapturedSignature(signature);
      setCapturedChallenge(challengeMessage);
      setNotice(`Cryptographic ownership signature verified for ${maskCryptoAddress(conn.address)}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect & sign with Web3 wallet.');
    }
  };

  const handleSaveLinkedDestination = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !capturedMethod || !capturedValidation?.valid) return;
    setLinkingBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await escrowApi.linkCryptoDestination(token, {
        appId: linkAppId,
        label: linkLabel.trim() || `${linkAppId} ${linkAsset}`,
        network: linkNetwork,
        asset: linkAsset,
        rawScannedOrPasted: capturedRawAddress,
        memoTag: linkMemoTag.trim() || undefined,
        verificationMethod: capturedMethod,
        signature: capturedSignature,
        challengeMessage: capturedChallenge,
      });
      setLinkedDestinations(res.linkedDestinations);
      setSelectedDestId(res.destination.id);
      setCapturedRawAddress('');
      setCapturedMethod(null);
      setCapturedSignature(undefined);
      setCapturedChallenge(undefined);
      setLinkMemoTag('');
      setNotice(
        `Saved verified ${res.destination.appName} (${res.destination.network}) receiver: ${res.destination.maskedAddress}.`
      );
      setSubView('send');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to link crypto destination.');
    } finally {
      setLinkingBusy(false);
    }
  };

  const handleRemoveDestination = async (id: string) => {
    if (!token) return;
    setError(null);
    try {
      const res = await escrowApi.removeLinkedCryptoDestination(token, id);
      setLinkedDestinations(res.linkedDestinations);
      setNotice('Verified receiver address removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove linked destination.');
    }
  };

  const handleSendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    const gross = Number(sendAmountInput);
    if (!Number.isFinite(gross) || gross <= 0) {
      setError('Please enter an amount greater than 0.');
      return;
    }

    if (sendRoute === 'EXTERNAL_APP' && sendAddrMode === 'DIRECT') {
      if (!sendDirectAddress.trim()) {
        setError('Please type or paste the wallet address where you want your money sent.');
        return;
      }
      if (!directWithdrawCheck?.valid) {
        setError(
          directWithdrawCheck?.reason ||
            'Please check your wallet address and make sure it matches the network you picked.'
        );
        return;
      }
    }

    setSending(true);
    setError(null);
    setNotice(null);
    setSendDirectWarning(null);
    try {
      const res =
        sendRoute === 'EXTERNAL_APP'
          ? await escrowApi.sendCryptoTransfer(
              token,
              sendAddrMode === 'SAVED' && selectedDestId
                ? {
                    routeType: 'EXTERNAL_APP',
                    linkedDestinationId: selectedDestId,
                    currency: sendCurrency as Exclude<CurrencyCode, 'ETB'>,
                    amount: gross,
                    confirmReceiverOwnership: true,
                    securityPin: securityPin || undefined,
                  }
                : {
                    routeType: 'EXTERNAL_APP',
                    directAddress: directWithdrawCheck?.normalizedAddress || sendDirectAddress.trim(),
                    network: sendNetwork,
                    appId: sendAppId,
                    memoTag: sendMemoTag.trim() || undefined,
                    saveAddress: sendSaveAddress,
                    currency: sendCurrency as Exclude<CurrencyCode, 'ETB'>,
                    amount: gross,
                    confirmReceiverOwnership: true,
                    securityPin: securityPin || undefined,
                  }
            )
          : await escrowApi.sendCryptoTransfer(token, {
              routeType: 'INTERNAL_USER',
              recipientUserId: selectedRecipientId,
              currency: sendCurrency,
              amount: gross,
              securityPin: securityPin || undefined,
            });

      setTransfers(res.transfers);
      if (Array.isArray(res.linkedDestinations)) {
        setLinkedDestinations(res.linkedDestinations);
      }
      onBalancesUpdated(res.claimableBalances, res.withdrawal);
      setSendAmountInput('');
      setSendDirectAddress('');
      setSendMemoTag('');
      setSendSaveAddress(false);
      setConfirmOwnership(false);
      setSecurityPin('');
      setNotice(
        sendRoute === 'EXTERNAL_APP'
          ? `Withdrawal sent! You will receive ${res.transfer.netAmount} ${res.transfer.currency} to ${res.transfer.appName || 'your wallet'} (app fee: ${Number((res.transfer.feeRate * 100).toFixed(2))}%${res.transfer.networkFeeAmount ? ` + ${res.transfer.networkFeeAmount} ${res.transfer.currency} network fee` : ''}). We check every outside payout for safety — it may take up to 48 hours. Ref: ${res.transfer.txReference}`
          : `Sent ${res.transfer.netAmount} ${res.transfer.currency} to ${res.transfer.recipientUserName} (${Number((res.transfer.feeRate * 100).toFixed(2))}% app fee). Ref: ${res.transfer.txReference}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer could not be completed. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const handleCreateDepositIntent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setDepositBusy(true);
    setError(null);
    setNotice(null);
    setDepositTxWarning(null);
    try {
      const exp = Number(recExpectedAmount);
      const res = await escrowApi.createDepositIntent(token, {
        sourceAppId: recAppId,
        network: recNetwork,
        currency: recAsset,
        expectedAmount: Number.isFinite(exp) && exp > 0 ? exp : undefined,
      });
      setActiveIntent(res.intent);
      setDepositIntents(res.depositIntents);
      setConfirmTxHash('');
      setConfirmAmountInput(exp > 0 ? String(exp) : '');
      setNotice(
        `Your ${res.intent.currency} deposit address is ready! Send on ${res.intent.network.replace(/_/g, ' ')} only (0% fee).`
      );
      scrollToDepositStep2();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not prepare your deposit address. Please try again.');
    } finally {
      setDepositBusy(false);
    }
  };

  // Live mistake detector for the "paste your transaction ID" box
  const depositTxCheck = useMemo(() => {
    const raw = confirmTxHash.trim();
    if (!raw || !activeIntent) return null;
    const mistake = detectWalletPasteMistake(raw);
    if (mistake && mistake.kind === 'SEED_PHRASE') {
      return {
        status: 'ERROR' as const,
        message: mistake.message,
      };
    }
    const extracted = extractTxHashFromInput(raw);
    // Catch people accidentally pasting a wallet address instead of a transaction ID
    if (
      /^0x[a-fA-F0-9]{40}$/.test(raw) ||
      /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(raw) ||
      /^(?:bc1|[13])[a-zA-HJ-NP-Z0-9]{25,62}$/.test(raw) ||
      /^(?:UQ|EQ)[A-Za-z0-9_-]{46}$/.test(raw)
    ) {
      return {
        status: 'ERROR' as const,
        message:
          'Oops — that is a wallet address, not your transaction ID. Open your wallet History, tap the payment you sent, and copy the long transaction ID.',
      };
    }
    const isEvm =
      activeIntent.network === 'POLYGON' ||
      activeIntent.network === 'ARBITRUM' ||
      activeIntent.network === 'BASE' ||
      activeIntent.network === 'BSC' ||
      activeIntent.network === 'ETHEREUM';
    const normalized =
      isEvm && /^[a-fA-F0-9]{64}$/.test(extracted)
        ? `0x${extracted}`
        : activeIntent.network === 'TRON_TRC20' && /^0x[a-fA-F0-9]{64}$/i.test(extracted)
        ? extracted.slice(2)
        : extracted;
    if (isEvm && /^0x[a-fA-F0-9]{64}$/.test(normalized)) {
      return {
        status: 'OK' as const,
        normalized,
        message: 'Looks like a real transaction ID! Tap Check My Payment below.',
      };
    }
    if (activeIntent.network === 'TRON_TRC20' && /^[a-fA-F0-9]{64}$/.test(normalized)) {
      return {
        status: 'OK' as const,
        normalized,
        message: 'Looks like a real TRON transaction ID! Tap Check My Payment below.',
      };
    }
    if (raw.length < 40) {
      return {
        status: 'WARN' as const,
        message:
          'That looks too short to be a transaction ID (it may be an Order ID). Copy the long code or the full link from your withdrawal details.',
      };
    }
    return {
      status: 'WARN' as const,
      message:
        'Could not spot a complete transaction ID inside that text yet. Make sure you copied the full ID or explorer link.',
    };
  }, [confirmTxHash, activeIntent]);

  const applyDepositTxInput = useCallback((rawVal: string) => {
    setDepositTxWarning(null);
    setError(null);
    const trimmed = rawVal.trim();
    if (!trimmed) {
      setConfirmTxHash('');
      return;
    }
    const mistake = detectWalletPasteMistake(trimmed);
    if (mistake && mistake.kind === 'SEED_PHRASE') {
      // Never leave secret recovery words sitting in the input box
      setConfirmTxHash('');
      setDepositTxWarning(mistake.message);
      return;
    }
    setConfirmTxHash(extractTxHashFromInput(trimmed));
  }, []);

  const handleConfirmDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !activeIntent) return;
    if (depositTxCheck?.status === 'ERROR') {
      setError(depositTxCheck.message);
      return;
    }
    const rawAmt = confirmAmountInput.trim();
    const amt = rawAmt ? Number(rawAmt) : undefined;
    if (amt !== undefined && (!Number.isFinite(amt) || amt <= 0)) {
      setError('Enter a valid amount, or leave it blank so we read the exact amount automatically.');
      return;
    }
    setDepositBusy(true);
    setError(null);
    setNotice(null);
    setDepositTxWarning(null);
    try {
      const cleanTx =
        depositTxCheck && 'normalized' in depositTxCheck && depositTxCheck.normalized
          ? depositTxCheck.normalized
          : extractTxHashFromInput(confirmTxHash);
      const res = await escrowApi.confirmDepositIntent(token, {
        intentId: activeIntent.id,
        txHash: cleanTx,
        amount: amt,
        verificationMethod: 'ONCHAIN_TX',
        evmChain: confirmChain,
      });
      setActiveIntent(null);
      setDepositIntents(res.depositIntents);
      setTransfers(res.transfers);
      onBalancesUpdated(res.claimableBalances);
      setConfirmTxHash('');
      setConfirmAmountInput('');
      setNotice(
        `Success! We added +${res.verifiedAmount ?? res.transfer.netAmount} ${res.transfer.currency} to your balance (0% fee).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not check your payment yet. Wait 1 minute and try again.');
    } finally {
      setDepositBusy(false);
    }
  };

  const copyText = (val: string, which: 'addr' | 'memo') => {
    navigator.clipboard?.writeText(val).catch(() => undefined);
    setCopiedField(which);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const handlePasteTxHash = async () => {
    setError(null);
    setDepositTxWarning(null);
    try {
      const clip = await navigator.clipboard?.readText();
      if (!clip || !clip.trim()) {
        setError('Your clipboard is empty. Copy your transaction ID (or link) from your wallet first, then tap Paste.');
        return;
      }
      applyDepositTxInput(clip);
    } catch {
      setError('Long-press inside the box and tap Paste to drop your copied transaction ID.');
    }
  };

  if (!user || !token) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
        <ArrowUpRight className="mx-auto h-7 w-7 text-emerald-700 dark:text-emerald-400" />
        <h2 className="mt-3 font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
          Send &amp; Receive Crypto Safely
        </h2>
        <p className="mx-auto mt-2 max-w-lg text-sm text-slate-600 dark:text-slate-400">
          Sign in to receive crypto from Bybit, MEXC, Binance, OKX, or any wallet (0% fee), send to another user
          ({Number((inAppFeeRate * 100).toFixed(2))}% fee), or send out to another app ({Number((externalFeeRate * 100).toFixed(2))}% fee) by scan or paste only—no typing mistakes.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
        >
          Sign In to Send &amp; Receive
        </button>
      </div>
    );
  }

  const grossSendNum = Number(sendAmountInput) || 0;
  const activeWithdrawNetwork: CryptoTransferNetwork | null =
    sendRoute === 'EXTERNAL_APP'
      ? sendAddrMode === 'SAVED' && selectedDestination
        ? selectedDestination.network
        : sendNetwork
      : null;
  const activeWithdrawAppName =
    sendRoute === 'EXTERNAL_APP'
      ? sendAddrMode === 'SAVED' && selectedDestination
        ? selectedDestination.appName
        : CRYPTO_APP_CATALOG.find((a) => a.id === sendAppId)?.name || 'your wallet'
      : 'Ethio-Escrow user';
  const externalQuote =
    sendRoute === 'EXTERNAL_APP' && activeWithdrawNetwork
      ? calculateExternalWithdrawalQuote({
          currency: sendCurrency,
          network: activeWithdrawNetwork,
          grossAmount: grossSendNum,
          feeRate: externalFeeRate,
        })
      : null;
  const selectedNetworkPolicy =
    sendRoute === 'EXTERNAL_APP' && activeWithdrawNetwork
      ? getNetworkGasFeeAndMin(activeWithdrawNetwork, sendCurrency)
      : null;
  const activeFeeRate = sendRoute === 'EXTERNAL_APP' ? externalFeeRate : inAppFeeRate;
  const computedServiceFee =
    sendRoute === 'EXTERNAL_APP'
      ? (externalQuote?.serviceFeeAmount ?? Number((grossSendNum * externalFeeRate).toFixed(6)))
      : Number((grossSendNum * activeFeeRate).toFixed(6));
  const computedNetworkFee =
    sendRoute === 'EXTERNAL_APP' ? (externalQuote?.networkFeeAmount ?? selectedNetworkPolicy?.gasFee ?? 0) : 0;
  const computedNet =
    sendRoute === 'EXTERNAL_APP' && externalQuote
      ? externalQuote.netAmount
      : Number(Math.max(0, grossSendNum - computedServiceFee).toFixed(6));
  const belowExternalMin = Boolean(
    sendRoute === 'EXTERNAL_APP' && externalQuote && grossSendNum > 0 && !externalQuote.valid
  );
  const currentAssetBalance = claimableBalances[sendCurrency] ?? 0;
  const directAddressReady =
    sendAddrMode === 'DIRECT' && Boolean(sendDirectAddress.trim()) && Boolean(directWithdrawCheck?.valid);
  const withdrawTargetReady =
    sendRoute === 'INTERNAL_USER'
      ? Boolean(selectedRecipientId)
      : sendAddrMode === 'SAVED'
      ? Boolean(selectedDestId)
      : directAddressReady;

  return (
    <div className="space-y-6">
      {/* Header & Fee Schedule Strip */}
      <section className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-6 dark:border-slate-800 lg:flex-row lg:items-end">
        <div>
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            Simple crypto wallet · Scan or paste only
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl">
            Wallet &amp; Transfers
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Deposit crypto from Binance, Bybit, OKX, Trust, or MetaMask, withdraw or send to another user, and check your full transaction history.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-white p-3 text-center text-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="px-2">
            <div className="text-slate-500 dark:text-slate-400">Receive Deposit</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-emerald-700 dark:text-emerald-400">
              0% Fee
            </div>
          </div>
          <div className="border-x border-slate-200 px-2 dark:border-slate-800">
            <div className="text-slate-500 dark:text-slate-400">In-App / Peer</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
              {Number((inAppFeeRate * 100).toFixed(2))}% Fee
            </div>
          </div>
          <div className="px-2">
            <div className="text-slate-500 dark:text-slate-400">External App Out</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-amber-700 dark:text-amber-400">
              {Number((externalFeeRate * 100).toFixed(2))}% + Gas
            </div>
          </div>
        </div>
      </section>

      {/* Big, Bold Balance Hero (Funded assets prominent, zero-balance assets quiet below, hide/unhide toggle) */}
      <BalanceHeroPanel
        title="Available Wallet Balance"
        subtitle="Deposit with 0% fee. We recommend low-gas networks (Base, Polygon, Arbitrum, BSC)."
        assets={['USDT', 'USDC', 'ETH', 'BTC', 'ETB']}
        claimableBalances={claimableBalances}
        balanceBreakdown={balanceBreakdown}
        hideBalances={hideBalances}
        onToggleHideBalances={() => onToggleHideBalances?.()}
        signedIn={Boolean(user && token)}
        showActions={false}
      />

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
          <AlertTriangle className="mr-1.5 inline h-3.5 w-3.5" />
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300">
          <CheckCircle2 className="mr-1.5 inline h-3.5 w-3.5" />
          {notice}
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setSubView('receive')}
          className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            subView === 'receive'
              ? 'bg-emerald-700 text-white'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
          }`}
        >
          <ArrowDownLeft className="h-4 w-4" />
          Deposit
        </button>
        <button
          type="button"
          onClick={() => setSubView('send')}
          className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            subView === 'send'
              ? 'bg-emerald-700 text-white'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
          }`}
        >
          <ArrowUpRight className="h-4 w-4" />
          Withdraw / Send
        </button>
        <button
          type="button"
          onClick={() => setSubView('history')}
          className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            subView === 'history'
              ? 'bg-emerald-700 text-white'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
          }`}
        >
          <History className="h-4 w-4" />
          History ({historyItems.length})
        </button>
        <button
          type="button"
          onClick={() => setSubView('link')}
          className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            subView === 'link'
              ? 'bg-emerald-700 text-white'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
          }`}
        >
          <Link2 className="h-4 w-4" />
          Saved Addresses ({linkedDestinations.length})
        </button>
      </div>

      {/* SUBVIEW 1: WITHDRAW / SEND CRYPTO — DIRECT ADDRESS + ZERO HIDDEN FEES */}
      {subView === 'send' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleSendSubmit}
            className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6 lg:col-span-7"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Withdraw or Send Money
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Every fee is shown clearly before you send. Zero hidden charges.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setSendRoute('EXTERNAL_APP')}
                className={`min-h-[42px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                  sendRoute === 'EXTERNAL_APP'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                To My Wallet / Exchange
              </button>
              <button
                type="button"
                onClick={() => setSendRoute('INTERNAL_USER')}
                className={`min-h-[42px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                  sendRoute === 'INTERNAL_USER'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                To Another User ({Number((inAppFeeRate * 100).toFixed(2))}%)
              </button>
            </div>

            {/* Coin + Amount with quick 25% / 50% / Max buttons */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  1. Pick Coin
                </label>
                <select
                  value={sendCurrency}
                  onChange={(e) => setSendCurrency(e.target.value as CurrencyCode)}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {(sendRoute === 'EXTERNAL_APP'
                    ? (['USDT', 'USDC', 'ETH', 'BTC'] as CurrencyCode[])
                    : (['USDT', 'USDC', 'ETH', 'BTC', 'ETB'] as CurrencyCode[])
                  ).map((c) => (
                    <option key={c} value={c}>
                      {c} — Available: {(claimableBalances[c] ?? 0).toLocaleString()}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    2. Amount ({sendCurrency})
                  </label>
                  <div className="flex items-center gap-1">
                    {([0.25, 0.5, 1] as const).map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        disabled={currentAssetBalance <= 0}
                        onClick={() => {
                          const val = Number((currentAssetBalance * pct).toFixed(6));
                          setSendAmountInput(val > 0 ? String(val) : '');
                        }}
                        className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 transition-colors hover:bg-emerald-50 hover:text-emerald-800 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-emerald-950/50 dark:hover:text-emerald-300"
                      >
                        {pct === 1 ? 'Max' : `${pct * 100}%`}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  max={currentAssetBalance > 0 ? currentAssetBalance : undefined}
                  required
                  value={sendAmountInput}
                  onChange={(e) => setSendAmountInput(e.target.value)}
                  placeholder="e.g. 50"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                {selectedNetworkPolicy && (
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Smallest allowed: <strong>{selectedNetworkPolicy.minWithdraw} {sendCurrency}</strong> · Network fee:{' '}
                    <strong>{selectedNetworkPolicy.gasFee} {sendCurrency}</strong>
                  </p>
                )}
              </div>
            </div>

            {sendRoute === 'EXTERNAL_APP' ? (
              <div className="space-y-4">
                {/* Optional mode switcher only when user has saved addresses */}
                {matchingSendDestinations.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setSendAddrMode('DIRECT')}
                      className={`min-h-[36px] rounded-lg border px-3 font-semibold transition-colors ${
                        sendAddrMode === 'DIRECT'
                          ? 'border-emerald-700 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-200'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                      }`}
                    >
                      Type / Paste Address
                    </button>
                    <button
                      type="button"
                      onClick={() => setSendAddrMode('SAVED')}
                      className={`min-h-[36px] rounded-lg border px-3 font-semibold transition-colors ${
                        sendAddrMode === 'SAVED'
                          ? 'border-emerald-700 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-200'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                      }`}
                    >
                      Use Saved Address ({matchingSendDestinations.length})
                    </button>
                  </div>
                )}

                {sendAddrMode === 'DIRECT' ? (
                  <div className="space-y-4">
                    {/* Step 3: Network cards sorted cheapest first */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          3. Pick Network (cheapest first)
                        </span>
                        <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
                          Lower fee = you keep more
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {compatibleWithdrawNetworks.map((n) => {
                          const rec = getDepositNetworkRecommendation(n.id);
                          const pol = getNetworkGasFeeAndMin(n.id, sendCurrency);
                          const isSelected = sendNetwork === n.id;
                          return (
                            <button
                              key={n.id}
                              type="button"
                              onClick={() => setSendNetwork(n.id)}
                              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                                isSelected
                                  ? 'border-emerald-700 bg-emerald-50/70 dark:border-emerald-500 dark:bg-emerald-950/35'
                                  : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:bg-slate-800/50'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                  {n.label}
                                </div>
                                <div
                                  className={`text-[10px] font-medium ${
                                    rec.tier === 'BEST' || rec.tier === 'LOW'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : rec.tier === 'HIGH'
                                      ? 'text-red-700 dark:text-red-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  {rec.tier === 'BEST'
                                    ? 'Cheapest fee'
                                    : rec.tier === 'LOW'
                                    ? 'Low fee'
                                    : rec.tier === 'HIGH'
                                    ? 'High network fee'
                                    : 'Higher fee'}
                                </div>
                              </div>
                              <div className="shrink-0 text-right font-mono text-[11px] font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                                {pol.gasFee} {sendCurrency}
                                <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                                  gas fee
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Step 4: Direct Wallet Address input (type OR paste) */}
                    <div className="space-y-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        4. Type or Paste Your Wallet Address
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          required
                          autoComplete="off"
                          spellCheck={false}
                          value={sendDirectAddress}
                          onChange={(e) => applyWithdrawAddressInput(e.target.value)}
                          placeholder={
                            sendNetwork === 'TRON_TRC20'
                              ? 'Paste T... wallet address here'
                              : sendNetwork === 'BITCOIN'
                              ? 'Paste bc1... / 1... / 3... address'
                              : sendNetwork === 'SOLANA'
                              ? 'Paste Solana wallet address'
                              : sendNetwork === 'TON'
                              ? 'Paste UQ... / EQ... TON address'
                              : 'Paste 0x... wallet address here'
                          }
                          className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={handlePasteWithdrawAddress}
                          className="inline-flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                        >
                          <ClipboardPaste className="h-4 w-4" />
                          Paste
                        </button>
                      </div>

                      {sendDirectWarning && (
                        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                          {sendDirectWarning}
                        </div>
                      )}

                      {sendDirectAddress.trim() && directWithdrawCheck && (
                        directWithdrawCheck.valid ? (
                          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              Address looks good for <strong>{sendNetwork.replace(/_/g, ' ')}</strong>. Double-check the first 6 and last 4 characters.
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-start gap-1.5 text-xs font-medium text-red-700 dark:text-red-400">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{directWithdrawCheck.reason}</span>
                          </div>
                        )
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Which app is this? (optional)
                        </label>
                        <select
                          value={sendAppId}
                          onChange={(e) => setSendAppId(e.target.value as CryptoAppId)}
                          className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        >
                          {CRYPTO_APP_CATALOG.map((app) => (
                            <option key={app.id} value={app.id}>
                              {app.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Memo / Tag (only if your app asks for one)
                        </label>
                        <input
                          type="text"
                          maxLength={64}
                          value={sendMemoTag}
                          onChange={(e) => setSendMemoTag(e.target.value)}
                          placeholder="Leave empty if not needed"
                          className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                      <input
                        type="checkbox"
                        checked={sendSaveAddress}
                        onChange={(e) => setSendSaveAddress(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-emerald-700"
                      />
                      <span>Save this address so I can pick it in 1 tap next time</span>
                    </label>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <select
                      value={selectedDestId}
                      onChange={(e) => setSelectedDestId(e.target.value)}
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      {matchingSendDestinations.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.appName} — {d.label} ({d.network}) · {d.maskedAddress}
                        </option>
                      ))}
                    </select>

                    {selectedDestination && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 text-xs dark:border-emerald-900/50 dark:bg-emerald-950/20">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {selectedDestination.appName} · {selectedDestination.network.replace(/_/g, ' ')}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Saved
                          </span>
                        </div>
                        <div className="mt-1 break-all font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {selectedDestination.address}
                        </div>
                        {selectedDestination.memoTag && (
                          <div className="mt-1 font-mono text-[11px] text-amber-700 dark:text-amber-300">
                            Memo / Tag: {selectedDestination.memoTag}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-300">
                  <input
                    type="checkbox"
                    required
                    checked={confirmOwnership}
                    onChange={(e) => setConfirmOwnership(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-700"
                  />
                  <span>
                    I checked my wallet address and network (
                    <strong>{(activeWithdrawNetwork || sendNetwork).replace(/_/g, ' ')}</strong>), I see the exact fees below, and I know outside payouts can take up to{' '}
                    <strong>48 hours</strong> while we review them for safety.
                  </span>
                </label>
              </div>
            ) : (
              <div className="space-y-2.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Pick the person you want to send to
                </label>
                <input
                  type="text"
                  value={recipientSearch}
                  onChange={(e) => setRecipientSearch(e.target.value)}
                  placeholder="Search by name..."
                  className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <select
                  value={selectedRecipientId}
                  onChange={(e) => setSelectedRecipientId(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {filteredRecipients.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.fullName} ({r.role})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {user.totpEnabled && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Your 6-Digit Security PIN
                </label>
                <input
                  type="password"
                  required
                  maxLength={6}
                  value={securityPin}
                  onChange={(e) => setSecurityPin(e.target.value)}
                  placeholder="••••••"
                  className="mt-1 min-h-[44px] w-40 rounded-xl border border-slate-200 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            )}

            {/* 100% Transparent, Zero-Hidden-Fee Summary */}
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-950">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2 dark:border-slate-800">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Full Cost Breakdown
                </span>
                <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  No hidden fees
                </span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>You send</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {grossSendNum.toLocaleString()} {sendCurrency}
                </span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>
                  App fee ({Number((activeFeeRate * 100).toFixed(2))}%)
                </span>
                <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                  -{computedServiceFee.toLocaleString()} {sendCurrency}
                </span>
              </div>
              {sendRoute === 'EXTERNAL_APP' && (
                <div className="flex justify-between gap-3 text-slate-600 dark:text-slate-400">
                  <span>
                    Network fee (gas) · {(activeWithdrawNetwork || sendNetwork).replace(/_/g, ' ')}
                    <span className="block text-[10px] text-slate-500 dark:text-slate-500">
                      Goes to the blockchain network — not a hidden fee
                    </span>
                  </span>
                  <span className="shrink-0 font-mono tabular-nums text-amber-700 dark:text-amber-400">
                    -{computedNetworkFee.toLocaleString()} {sendCurrency}
                  </span>
                </div>
              )}
              <div className="flex items-baseline justify-between border-t border-slate-200 pt-2.5 dark:border-slate-800">
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  You will receive
                </span>
                <span className="font-mono text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {computedNet.toLocaleString()} {sendCurrency}
                </span>
              </div>
              {sendRoute === 'EXTERNAL_APP' && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                  Time to arrive: We check every outside payout to keep your account safe. Most finish faster, and it can take up to <strong>48 hours</strong>.
                </p>
              )}
              {belowExternalMin && externalQuote?.errorMessage && (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-[11px] font-medium text-red-700 dark:bg-red-950/50 dark:text-red-300">
                  {externalQuote.errorMessage}
                </p>
              )}
              {grossSendNum > currentAssetBalance + 1e-8 && (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-[11px] font-medium text-red-700 dark:bg-red-950/50 dark:text-red-300">
                  Not enough balance: you have {currentAssetBalance.toLocaleString()} {sendCurrency} available right now.
                </p>
              )}
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                {error}
              </div>
            )}
            {notice && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                {notice}
              </div>
            )}

            <button
              type="submit"
              disabled={
                sending ||
                grossSendNum <= 0 ||
                belowExternalMin ||
                grossSendNum > currentAssetBalance + 1e-8 ||
                !withdrawTargetReady ||
                (sendRoute === 'EXTERNAL_APP' && !confirmOwnership)
              }
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
            >
              <ArrowUpRight className="h-4 w-4" />
              {sending
                ? 'Sending Safely...'
                : sendRoute === 'EXTERNAL_APP'
                ? `Withdraw ${grossSendNum > 0 ? `${computedNet.toLocaleString()} ` : ''}${sendCurrency} to ${activeWithdrawAppName}`
                : `Send ${grossSendNum > 0 ? `${computedNet.toLocaleString()} ` : ''}${sendCurrency} to User`}
            </button>
          </form>

          {/* Simple Expectations & Safety Side Card */}
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 text-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
            <div className="flex items-center gap-2 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              <Lock className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
              What to Expect (Simple &amp; Clear)
            </div>
            <ul className="space-y-3 text-slate-600 dark:text-slate-400">
              <li>
                <strong className="text-slate-900 dark:text-slate-200">No Hidden Fees:</strong> You always see the app fee ({Number((externalFeeRate * 100).toFixed(2))}%) and the exact blockchain network fee before you tap Send.
              </li>
              <li>
                <strong className="text-slate-900 dark:text-slate-200">Save Money on Network Fees:</strong> Base, Polygon, Arbitrum, and BSC cost far less than TRON or Ethereum.
              </li>
              <li>
                <strong className="text-slate-900 dark:text-slate-200">Type or Paste Safely:</strong> We automatically catch typos, wrong networks, secret recovery words, private keys, and transaction IDs pasted in the wrong box.
              </li>
              <li>
                <strong className="text-slate-900 dark:text-slate-200">Account Protection:</strong> You cannot accidentally send money to our deposit wallet or another user&apos;s personal wallet address.
              </li>
              <li>
                <strong className="text-slate-900 dark:text-slate-200">Up to 48 Hours for Outside Payouts:</strong> Every withdrawal is double-checked for safety before it hits the blockchain. You can track it live in <strong>History</strong>.
              </li>
            </ul>
          </div>
        </div>
      )}

      {/* SUBVIEW 2: RECEIVE / DEPOSIT CRYPTO (0% FEE · <15s GUIDED FLOW) */}
      {subView === 'receive' && (() => {
        const liveNets = depositNetworks.filter((n) => n.configured && n.autoVerifySupported);
        const selectedStatus = depositNetworks.find((n) => n.network === recNetwork);
        const selectedIsLive = Boolean(selectedStatus?.configured && selectedStatus?.autoVerifySupported);
        const selectedRec = getDepositNetworkRecommendation(recNetwork);
        const exchangeGuide = getExchangeTxidGuide(activeIntent?.sourceAppId || recAppId);
        const stepNumber = !activeIntent ? 1 : confirmTxHash.trim().length >= 8 ? 3 : 2;
        const activeRec = activeIntent ? getDepositNetworkRecommendation(activeIntent.network) : selectedRec;

        return (
          <div className="space-y-5">
            {/* Calm 3-step visual tracker — easy for first-time users, instant to scan for pros */}
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900 sm:p-3">
              {[
                { num: 1, label: 'Pick app & network' },
                { num: 2, label: 'Copy address & send' },
                { num: 3, label: 'Paste your transaction ID' },
              ].map((st) => {
                const isDone = stepNumber > st.num;
                const isCurrent = stepNumber === st.num;
                return (
                  <div
                    key={st.num}
                    className={`flex items-center gap-2 rounded-lg px-2.5 py-2 transition-colors ${
                      isCurrent
                        ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
                        : isDone
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold ${
                        isCurrent || isDone
                          ? 'bg-emerald-700 text-white'
                          : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {isDone ? <Check className="h-3.5 w-3.5" /> : st.num}
                    </span>
                    <span className="truncate font-medium">{st.label}</span>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* LEFT: Step 1 — Choose App, Asset & Low-Gas Network */}
              <form
                onSubmit={handleCreateDepositIntent}
                className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6 lg:col-span-5"
              >
                <div>
                  <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                    1. Choose App &amp; Low-Fee Network
                  </h2>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Cheapest live networks are shown first so you keep more of your money. 0% deposit fee.
                  </p>
                </div>

                {depositNetworks.length > 0 && liveNets.length === 0 && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    Deposits are temporarily paused while a live receiving wallet is activated. No placeholder
                    addresses are ever shown.
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Where are you sending from?
                    </label>
                    <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                      {([
                        { id: 'BINANCE', label: 'Binance' },
                        { id: 'BYBIT', label: 'Bybit' },
                        { id: 'OKX', label: 'OKX' },
                        { id: 'TRUST_WALLET', label: 'Trust' },
                        { id: 'METAMASK', label: 'MetaMask' },
                        { id: 'OTHER_CRYPTO_APP', label: 'Other' },
                      ] as Array<{ id: CryptoAppId; label: string }>).map((tile) => {
                        const active = recAppId === tile.id;
                        return (
                          <button
                            key={tile.id}
                            type="button"
                            onClick={() => setRecAppId(tile.id)}
                            className={`min-h-[38px] rounded-lg border px-2 text-xs font-semibold transition-colors ${
                              active
                                ? 'border-emerald-700 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-200'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                            }`}
                          >
                            {tile.label}
                          </button>
                        );
                      })}
                    </div>
                    <select
                      aria-label="Full list of apps and wallets"
                      value={recAppId}
                      onChange={(e) => setRecAppId(e.target.value as CryptoAppId)}
                      className="mt-2 min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      {CRYPTO_APP_CATALOG.map((app) => (
                        <option key={app.id} value={app.id}>
                          {app.name} ({app.category === 'EXCHANGE' ? 'Exchange' : 'Wallet'})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Coin to Deposit
                    </label>
                    <div className="mt-1 grid grid-cols-4 gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                      {(['USDT', 'USDC', 'ETH', 'BTC'] as const).map((a) => {
                        const active = recAsset === a;
                        return (
                          <button
                            key={a}
                            type="button"
                            onClick={() => setRecAsset(a)}
                            className={`min-h-[38px] rounded-lg px-2 text-xs font-semibold transition-colors ${
                              active
                                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                            }`}
                          >
                            {a}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Clickable Network Cards sorted by lowest gas fee first */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Network (cheapest first)
                    </span>
                    <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
                      Save on gas
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {compatibleReceiveNetworks.map((n) => {
                      const st = depositNetworks.find((d) => d.network === n.id);
                      const hasStatus = depositNetworks.length > 0;
                      const live = !hasStatus || Boolean(st?.configured && st?.autoVerifySupported);
                      const supported = st?.supportedDepositAssets;
                      const assetOk = !hasStatus || !live || !supported?.length || supported.includes(recAsset);
                      const rec = getDepositNetworkRecommendation(n.id);
                      const isSelected = recNetwork === n.id;

                      return (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            setRecNetwork(n.id);
                            if (supported?.length && !supported.includes(recAsset)) {
                              setRecAsset(supported[0]);
                            }
                          }}
                          className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                            isSelected
                              ? 'border-emerald-700 bg-emerald-50/70 dark:border-emerald-500 dark:bg-emerald-950/35'
                              : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:bg-slate-800/50'
                          } ${!live ? 'opacity-60' : ''}`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {n.label}
                              </span>
                              {!live ? (
                                <span className="text-[11px] font-medium text-red-700 dark:text-red-400">
                                  Paused
                                </span>
                              ) : !assetOk ? (
                                <span className="text-[11px] text-amber-700 dark:text-amber-400">
                                  {supported?.join('/') || 'Check asset'}
                                </span>
                              ) : (
                                <span
                                  className={`text-[11px] font-medium ${
                                    rec.tier === 'BEST' || rec.tier === 'LOW'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : rec.tier === 'HIGH'
                                      ? 'text-red-700 dark:text-red-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  {rec.badgeLabel}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              {live ? rec.helperTip : 'Do not send funds on this network right now.'}
                            </div>
                          </div>
                          <div className="shrink-0 text-right font-mono text-[11px] font-semibold text-slate-700 tabular-nums dark:text-slate-300">
                            {rec.feeSummary}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {selectedIsLive &&
                  selectedStatus?.supportedDepositAssets &&
                  selectedStatus.supportedDepositAssets.length > 0 &&
                  !selectedStatus.supportedDepositAssets.includes(recAsset) && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                      {recAsset} is not supported on {selectedStatus.label}. Switch to{' '}
                      <strong>{selectedStatus.supportedDepositAssets.join(' or ')}</strong>.
                    </div>
                  )}

                {depositNetworks.length > 0 && !selectedIsLive && selectedStatus && (
                  <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
                    {selectedStatus.label} is paused (
                    {!selectedStatus.configured
                      ? 'wallet not active yet'
                      : 'auto-verification not enabled yet'}
                    ). Pick a live low-fee network above.
                  </div>
                )}

                <button
                  type="submit"
                  disabled={
                    depositBusy ||
                    (depositNetworks.length > 0 && !selectedIsLive) ||
                    Boolean(
                      selectedIsLive &&
                        selectedStatus?.supportedDepositAssets?.length &&
                        !selectedStatus.supportedDepositAssets.includes(recAsset)
                    )
                  }
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
                >
                  <QrCode className="h-4 w-4" />
                  {depositBusy
                    ? 'Preparing address...'
                    : depositNetworks.length > 0 && !selectedIsLive
                    ? 'Pick a Live Network Above'
                    : `Show ${recAsset} Deposit Address (0% Fee)`}
                </button>
              </form>

              {/* RIGHT: Step 2 & 3 — Copy Address + paste your transaction ID & verify */}
              <div
                ref={depositStep2Ref}
                className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:p-6 lg:col-span-7"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                      2. Send Money &amp; 3. Paste Your Transaction ID
                    </h2>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Copy the address below, send your money, then paste your transaction ID so we add it to your balance right away.
                    </p>
                  </div>
                  {activeIntent && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveIntent(null);
                        setConfirmTxHash('');
                        setDepositTxWarning(null);
                        setError(null);
                      }}
                      className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      Change coin / network
                    </button>
                  )}
                </div>

                {!activeIntent ? (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-10 text-center dark:border-slate-800 dark:bg-slate-950/60">
                    <QrCode className="h-8 w-8 text-emerald-700/70 dark:text-emerald-400/70" />
                    <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      3 super easy steps
                    </p>
                    <ol className="mt-3 max-w-xs space-y-1.5 text-left text-xs text-slate-600 dark:text-slate-400">
                      <li><strong>1.</strong> Pick your app and cheapest network on the left, then tap the green button.</li>
                      <li><strong>2.</strong> Copy our deposit address and send your crypto from your app.</li>
                      <li><strong>3.</strong> Paste your transaction ID back here — your balance updates with 0% fee.</li>
                    </ol>
                  </div>
                ) : (
                  <div className="space-y-5">
                    {/* Unmistakable Coin / Network / Fee strip so nobody mixes up coins */}
                    <div className="grid grid-cols-3 gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-center text-xs dark:border-emerald-900/50 dark:bg-emerald-950/30">
                      <div>
                        <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">Coin</div>
                        <div className="font-bold text-slate-900 dark:text-white">{activeIntent.currency}</div>
                      </div>
                      <div className="border-x border-emerald-200 dark:border-emerald-900/60">
                        <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">Network</div>
                        <div className="font-bold text-slate-900 dark:text-white">{activeIntent.network.replace(/_/g, ' ')}</div>
                      </div>
                      <div>
                        <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">Our Fee</div>
                        <div className="font-bold text-emerald-700 dark:text-emerald-400">0% Free</div>
                      </div>
                    </div>

                    {/* Address + QR Block */}
                    <div className="flex flex-col items-start gap-4 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 sm:flex-row dark:border-emerald-900/50 dark:bg-emerald-950/20">
                      {depositQrDataUrl && (
                        <img
                          src={depositQrDataUrl}
                          alt="Deposit QR code"
                          className="h-32 w-32 shrink-0 rounded-xl border border-slate-200 bg-white p-1.5"
                        />
                      )}
                      <div className="min-w-0 flex-1 space-y-2.5 text-xs">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-700 dark:text-slate-300">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            Send {activeIntent.currency} from {activeIntent.sourceAppName}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-medium ${
                              activeRec.tier === 'HIGH'
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {activeRec.feeSummary}
                          </span>
                        </div>
                        <div className="break-all rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100">
                          {activeIntent.depositAddress}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => copyText(activeIntent.depositAddress, 'addr')}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100"
                          >
                            {copiedField === 'addr' ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400 dark:text-emerald-700" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedField === 'addr' ? 'Address Copied' : 'Copy Address'}
                          </button>
                          <button
                            type="button"
                            onClick={() => copyText(activeIntent.depositMemo, 'memo')}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                          >
                            {copiedField === 'memo' ? 'Ref Copied' : `Ref: ${activeIntent.depositMemo}`}
                          </button>
                        </div>
                        <p className="text-[11px] font-medium text-red-800 dark:text-red-300">
                          Only send <strong>{activeIntent.currency}</strong> on{' '}
                          <strong>{activeIntent.network.replace(/_/g, ' ')}</strong> (
                          {activeIntent.network === 'TRON_TRC20' ? 'T...' : '0x...'} address). Wrong network = permanent loss.
                        </p>
                      </div>
                    </div>

                    {/* Tailored Exchange Guide (Where to find your transaction ID in 5 seconds) */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-950/60">
                      <button
                        type="button"
                        onClick={() => setShowTxidGuide((v) => !v)}
                        className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs font-semibold text-slate-900 dark:text-slate-100"
                      >
                        <span>{exchangeGuide.title} (takes 5 seconds)</span>
                        {showTxidGuide ? (
                          <ChevronUp className="h-4 w-4 text-slate-500" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-slate-500" />
                        )}
                      </button>
                      {showTxidGuide && (
                        <div className="border-t border-slate-200 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
                          <ol className="space-y-1.5">
                            {exchangeGuide.steps.map((step, idx) => (
                              <li key={idx} className="flex gap-2">
                                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                                  {idx + 1}.
                                </span>
                                <span>{step}</span>
                              </li>
                            ))}
                          </ol>
                          {exchangeGuide.note && (
                            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                              {exchangeGuide.note}
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Step 3: Paste your transaction ID form */}
                    <form onSubmit={handleConfirmDeposit} className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                      <div>
                        <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                          3. Paste your transaction ID (or link) after sending
                        </label>
                        <div className="mt-1.5 flex gap-2">
                          <input
                            type="text"
                            required
                            minLength={8}
                            autoComplete="off"
                            spellCheck={false}
                            value={confirmTxHash}
                            onChange={(e) => applyDepositTxInput(e.target.value)}
                            placeholder={
                              activeIntent.network === 'TRON_TRC20'
                                ? 'Paste your TRON transaction ID or Tronscan link'
                                : 'Paste your transaction ID (0x...) or link'
                            }
                            className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={handlePasteTxHash}
                            className="inline-flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                          >
                            <ClipboardPaste className="h-4 w-4" />
                            Paste
                          </button>
                        </div>

                        {depositTxWarning && (
                          <div className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                            {depositTxWarning}
                          </div>
                        )}

                        {depositTxCheck && (
                          <div
                            className={`mt-2 flex items-start gap-1.5 text-xs font-medium ${
                              depositTxCheck.status === 'OK'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : depositTxCheck.status === 'ERROR'
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {depositTxCheck.status === 'OK' ? (
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            ) : (
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            )}
                            <span>{depositTxCheck.message}</span>
                          </div>
                        )}

                        <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                          You do not need to type the amount — we read the exact amount straight from your payment.
                        </p>
                      </div>

                      <div>
                        <button
                          type="button"
                          onClick={() => setShowOptionalAmount((v) => !v)}
                          className="text-[11px] font-medium text-slate-500 hover:text-slate-800 hover:underline dark:text-slate-400 dark:hover:text-slate-200"
                        >
                          {showOptionalAmount ? 'Hide optional amount check' : 'Want to double-check the amount? (optional)'}
                        </button>
                        {showOptionalAmount && (
                          <input
                            type="number"
                            step="any"
                            min="0.0001"
                            value={confirmAmountInput}
                            onChange={(e) => setConfirmAmountInput(e.target.value)}
                            placeholder={`Optional ${activeIntent.currency} amount`}
                            className="mt-1.5 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        )}
                      </div>

                      {error && (
                        <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                          {error}
                        </div>
                      )}
                      {notice && (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                          {notice}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={
                          depositBusy ||
                          confirmTxHash.trim().length < 8 ||
                          depositTxCheck?.status === 'ERROR'
                        }
                        className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
                      >
                        <ShieldCheck className="h-4 w-4" />
                        {depositBusy ? 'Checking Your Payment...' : 'Check My Payment & Add Money (0% Fee)'}
                      </button>
                    </form>
                  </div>
                )}

                {depositIntents.length > 0 && (
                  <div className="border-t border-slate-200 pt-3.5 dark:border-slate-800">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Your Recent Deposits ({depositIntents.length})
                    </div>
                    <div className="mt-2 max-h-44 space-y-1.5 overflow-y-auto text-xs">
                      {depositIntents.map((intent) => (
                        <div
                          key={intent.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950"
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {intent.sourceAppName} · {intent.currency}
                            </span>{' '}
                            <span className="text-slate-500 dark:text-slate-400">
                              on {intent.network.replace(/_/g, ' ')}
                            </span>
                          </div>
                          {intent.status === 'AWAITING_TX' ? (
                            intent.expiresAt && Date.parse(intent.expiresAt) < Date.now() ? (
                              <span className="shrink-0 text-[11px] font-medium text-slate-500">
                                Expired
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveIntent(intent);
                                  setRecAppId(intent.sourceAppId);
                                  setRecAsset(intent.currency);
                                  setRecNetwork(intent.network);
                                  setConfirmTxHash('');
                                  setDepositTxWarning(null);
                                  setConfirmAmountInput(intent.expectedAmount ? String(intent.expectedAmount) : '');
                                  scrollToDepositStep2();
                                }}
                                className="shrink-0 rounded-md bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                              >
                                Open
                              </button>
                            )
                          ) : intent.status === 'EXPIRED' ? (
                            <span className="shrink-0 text-[11px] font-medium text-slate-500">
                              Expired
                            </span>
                          ) : (
                            <span className="shrink-0 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                              Added (+{intent.creditedAmount} {intent.currency})
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* SUBVIEW 3: LINK VERIFIED RECEIVER (ZERO-TYPING) */}
      {subView === 'link' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleSaveLinkedDestination}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7"
          >
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Link Verified External Crypto App (Zero-Typing)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Typing addresses manually is blocked. Scan your exchange/wallet QR code, connect Web3, or
                paste directly from your clipboard.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Destination Crypto App / Wallet
                </label>
                <select
                  value={linkAppId}
                  onChange={(e) => {
                    const next = e.target.value as CryptoAppId;
                    setLinkAppId(next);
                    const info = CRYPTO_APP_CATALOG.find((a) => a.id === next);
                    if (info) setLinkLabel(`My ${info.name}`);
                  }}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {CRYPTO_APP_CATALOG.map((app) => (
                    <option key={app.id} value={app.id}>
                      {app.name} ({app.category})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Account Label
                </label>
                <input
                  type="text"
                  required
                  value={linkLabel}
                  onChange={(e) => setLinkLabel(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Asset
                </label>
                <select
                  value={linkAsset}
                  onChange={(e) => setLinkAsset(e.target.value as Exclude<CurrencyCode, 'ETB'>)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {(['USDT', 'USDC', 'ETH', 'BTC'] as const).map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Network
                </label>
                <select
                  value={linkNetwork}
                  onChange={(e) => setLinkNetwork(e.target.value as CryptoTransferNetwork)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {compatibleLinkNetworks.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Memo / Tag (If exchange requires)
                </label>
                <input
                  type="text"
                  value={linkMemoTag}
                  onChange={(e) => setLinkMemoTag(e.target.value)}
                  placeholder="Optional TON/XRP tag"
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            {/* 3 Zero-Typing Address Capture Buttons */}
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Capture Receiver Address (No Typing Allowed)
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleStartCameraScan}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <Camera className="h-3.5 w-3.5" />
                  Scan QR (Camera)
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload QR Screenshot
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleQrImageUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={handleReadClipboard}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  Read Clipboard
                </button>
                {CRYPTO_NETWORK_CATALOG.find((n) => n.id === linkNetwork)?.isEvm && (
                  <button
                    type="button"
                    onClick={handleWeb3SignLink}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
                  >
                    <Wallet className="h-3.5 w-3.5" />
                    Sign with Web3 Wallet
                  </button>
                )}
              </div>

              {/* Paste-Only Fallback Input (strictly blocks manual keystrokes) */}
              <div>
                <input
                  type="text"
                  value=""
                  onChange={() => undefined}
                  onKeyDown={(e) => {
                    const isPasteShortcut = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v';
                    if (!isPasteShortcut && e.key !== 'Tab') {
                      e.preventDefault();
                    }
                  }}
                  onPaste={(e) => {
                    e.preventDefault();
                    const text = e.clipboardData.getData('text');
                    if (text) applyScannedOrPastedValue(text, 'CLIPBOARD_VERIFIED');
                  }}
                  placeholder="Or tap here & Paste (Ctrl+V / Long-Press Paste — keyboard typing disabled)..."
                  className="min-h-[38px] w-full rounded-lg border border-dashed border-slate-300 bg-white px-3 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                />
              </div>

              {scannerError && (
                <div className="text-xs text-red-600 dark:text-red-400">{scannerError}</div>
              )}

              {scannerOpen && (
                <div className="space-y-2 rounded-lg border border-emerald-300 bg-black p-2">
                  <video ref={videoRef} playsInline muted className="max-h-60 w-full rounded object-cover" />
                  <canvas ref={canvasRef} className="hidden" />
                  <button
                    type="button"
                    onClick={stopCameraScanner}
                    className="w-full rounded bg-slate-800 py-1.5 text-xs font-semibold text-white"
                  >
                    Close Camera
                  </button>
                </div>
              )}

              {capturedRawAddress && capturedValidation && (
                <div
                  className={`rounded-lg border p-3 text-xs ${
                    capturedValidation.valid
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                      : 'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300'
                  }`}
                >
                  {capturedValidation.valid ? (
                    <>
                      <div className="font-semibold">
                        Checksum Verified ({linkNetwork} · {capturedMethod})
                      </div>
                      <div className="mt-1 break-all font-mono text-[11px]">
                        {capturedValidation.normalizedAddress}
                      </div>
                    </>
                  ) : (
                    <div>{capturedValidation.reason}</div>
                  )}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={linkingBusy || !capturedValidation?.valid || !capturedMethod}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              <ShieldCheck className="h-4 w-4" />
              {linkingBusy ? 'Saving...' : 'Save Verified Receiver Destination'}
            </button>
          </form>

          {/* Saved Destinations Book */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Your Verified Receiver Book ({linkedDestinations.length})
            </h2>
            {linkedDestinations.length === 0 ? (
              <div className="rounded-lg bg-slate-50 p-6 text-center text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                No external exchange or wallet destinations linked yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {linkedDestinations.map((dest) => (
                  <div
                    key={dest.id}
                    className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {dest.appName} · {dest.label}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                        {dest.asset} ({dest.network}) · {dest.maskedAddress}
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                        Verified via {dest.verificationMethod.replace('_', ' ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveDestination(dest.id)}
                      aria-label="Remove destination"
                      className="rounded-lg border border-red-200 p-1.5 text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBVIEW 4: UNIFIED HISTORY */}
      {subView === 'history' && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Transaction History ({filteredHistoryItems.length})
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                All deposits, withdrawals, and peer transfers in one newest-first timeline.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'DEPOSIT', label: 'Deposits' },
                  { id: 'WITHDRAW', label: 'Withdrawals' },
                  { id: 'TRANSFER', label: 'Peer Sends' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setHistoryFilter(f.id)}
                  className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                    historyFilter === f.id
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {loading && <div className="mt-2 text-xs text-slate-500">Syncing latest transactions...</div>}

          {filteredHistoryItems.length === 0 ? (
            <div className="mt-4 rounded-lg bg-slate-50 p-8 text-center text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
              No transactions match this filter yet.
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Type</th>
                    <th className="px-3 py-2.5 font-medium">Details</th>
                    <th className="px-3 py-2.5 font-medium">Amount</th>
                    <th className="px-3 py-2.5 font-medium">Fee</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-3 py-2.5 font-medium">Date</th>
                    <th className="px-3 py-2.5 font-medium">Ref / Transaction ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredHistoryItems.map((item) => (
                    <tr key={item.id}>
                      <td className="px-3 py-2.5 font-semibold whitespace-nowrap text-slate-900 dark:text-slate-100">
                        {item.label}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">
                        {item.detail}
                      </td>
                      <td
                        className={`px-3 py-2.5 font-mono tabular-nums font-semibold whitespace-nowrap ${
                          item.kind === 'DEPOSIT'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {item.amountText}
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {item.feeText}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] font-semibold whitespace-nowrap">
                        {item.statusTone === 'emerald' ? (
                          <span className="text-emerald-700 dark:text-emerald-400">{item.status}</span>
                        ) : item.statusTone === 'amber' ? (
                          <span className="text-amber-700 dark:text-amber-400">{item.status}</span>
                        ) : item.statusTone === 'red' ? (
                          <span className="text-red-700 dark:text-red-400">{item.status}</span>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">{item.status}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {item.createdAt ? new Date(item.createdAt).toLocaleString() : '—'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="break-all">{item.refText}</span>
                          {item.explorerUrl && (
                            <a
                              href={item.explorerUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="shrink-0 font-sans text-[10px] font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                            >
                              Verify TX ↗
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
