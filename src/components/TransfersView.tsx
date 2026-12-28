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
import { escrowApi } from '../lib/api.ts';
import {
  calculateExternalWithdrawalQuote,
  DEFAULT_EXTERNAL_FEE_RATE,
  DEFAULT_IN_APP_FEE_RATE,
  getNetworkGasFeeAndMin,
} from '../lib/cryptoFees.ts';
import {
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

  // Send state
  const [sendRoute, setSendRoute] = useState<SendRouteType>('EXTERNAL_APP');
  const [sendCurrency, setSendCurrency] = useState<CurrencyCode>('USDT');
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
  const [recAppId, setRecAppId] = useState<CryptoAppId>('BYBIT');
  const [recAsset, setRecAsset] = useState<Exclude<CurrencyCode, 'ETB'>>('USDT');
  const [recNetwork, setRecNetwork] = useState<CryptoTransferNetwork>('TRON_TRC20');
  const [recExpectedAmount, setRecExpectedAmount] = useState('');
  const [activeIntent, setActiveIntent] = useState<DepositIntentRecord | null>(null);
  const [depositQrDataUrl, setDepositQrDataUrl] = useState<string>('');
  const [copiedField, setCopiedField] = useState<'addr' | 'memo' | null>(null);
  const [confirmTxHash, setConfirmTxHash] = useState('');
  const [confirmAmountInput, setConfirmAmountInput] = useState('');
  const [confirmMethod] = useState<'ONCHAIN_TX'>('ONCHAIN_TX');
  const [confirmChain, setConfirmChain] = useState<EvmChainName>('Polygon');
  const [depositBusy, setDepositBusy] = useState(false);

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
        const firstLive = res.depositNetworks.find(
          (n) => n.configured && n.autoVerifySupported && (n.supportedDepositAssets?.length ?? 0) > 0
        );
        if (firstLive) {
          setRecNetwork((curr) => {
            const currObj = res.depositNetworks?.find((n) => n.network === curr);
            const targetNet = currObj?.configured && currObj?.autoVerifySupported ? currObj : firstLive;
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

  // Ensure selected network matches asset for Receive form
  const compatibleReceiveNetworks = useMemo(
    () => CRYPTO_NETWORK_CATALOG.filter((n) => n.supportedAssets.includes(recAsset)),
    [recAsset]
  );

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
      setError('Enter a valid amount greater than 0.');
      return;
    }

    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const res =
        sendRoute === 'EXTERNAL_APP'
          ? await escrowApi.sendCryptoTransfer(token, {
              routeType: 'EXTERNAL_APP',
              linkedDestinationId: selectedDestId,
              currency: sendCurrency as Exclude<CurrencyCode, 'ETB'>,
              amount: gross,
              confirmReceiverOwnership: true,
              securityPin: securityPin || undefined,
            })
          : await escrowApi.sendCryptoTransfer(token, {
              routeType: 'INTERNAL_USER',
              recipientUserId: selectedRecipientId,
              currency: sendCurrency,
              amount: gross,
              securityPin: securityPin || undefined,
            });

      setTransfers(res.transfers);
      onBalancesUpdated(res.claimableBalances, res.withdrawal);
      setSendAmountInput('');
      setConfirmOwnership(false);
      setSecurityPin('');
      setNotice(
        sendRoute === 'EXTERNAL_APP'
          ? `Submitted withdrawal of ${res.transfer.netAmount} ${res.transfer.currency} net to ${res.transfer.appName} (${Number((res.transfer.feeRate * 100).toFixed(2))}% external fee${res.transfer.networkFeeAmount ? ` + ${res.transfer.networkFeeAmount} ${res.transfer.currency} gas` : ''} applied). External transactions may be delayed up to 48 hours for security review and processing. Ref: ${res.transfer.txReference}`
          : `Transferred ${res.transfer.netAmount} ${res.transfer.currency} to ${res.transfer.recipientUserName} (${Number((res.transfer.feeRate * 100).toFixed(2))}% in-app fee applied). Ref: ${res.transfer.txReference}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Crypto transfer failed.');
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
      setNotice(`Generated ${res.intent.network} deposit address for ${res.intent.sourceAppName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate deposit address.');
    } finally {
      setDepositBusy(false);
    }
  };

  const handleConfirmDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !activeIntent) return;
    const rawAmt = confirmAmountInput.trim();
    const amt = rawAmt ? Number(rawAmt) : undefined;
    if (amt !== undefined && (!Number.isFinite(amt) || amt <= 0)) {
      setError('Enter a valid positive amount, or leave blank to auto-detect from the blockchain.');
      return;
    }
    setDepositBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await escrowApi.confirmDepositIntent(token, {
        intentId: activeIntent.id,
        txHash: extractTxHashFromInput(confirmTxHash),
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
        `Verified on-chain and credited ${res.verifiedAmount ?? res.transfer.netAmount} ${res.transfer.currency} (0% deposit fee).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify deposit on-chain.');
    } finally {
      setDepositBusy(false);
    }
  };

  const copyText = (val: string, which: 'addr' | 'memo') => {
    navigator.clipboard?.writeText(val).catch(() => undefined);
    setCopiedField(which);
    setTimeout(() => setCopiedField(null), 1800);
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
  const externalQuote =
    sendRoute === 'EXTERNAL_APP' && selectedDestination
      ? calculateExternalWithdrawalQuote({
          currency: sendCurrency,
          network: selectedDestination.network,
          grossAmount: grossSendNum,
          feeRate: externalFeeRate,
        })
      : null;
  const selectedNetworkPolicy =
    sendRoute === 'EXTERNAL_APP' && selectedDestination
      ? getNetworkGasFeeAndMin(selectedDestination.network, sendCurrency)
      : null;
  const activeFeeRate = sendRoute === 'EXTERNAL_APP' ? externalFeeRate : inAppFeeRate;
  const computedServiceFee =
    sendRoute === 'EXTERNAL_APP'
      ? (externalQuote?.serviceFeeAmount ?? Number((grossSendNum * externalFeeRate).toFixed(6)))
      : Number((grossSendNum * activeFeeRate).toFixed(6));
  const computedNetworkFee =
    sendRoute === 'EXTERNAL_APP' ? (externalQuote?.networkFeeAmount ?? 0) : 0;
  const computedNet =
    sendRoute === 'EXTERNAL_APP' && externalQuote
      ? externalQuote.netAmount
      : Number(Math.max(0, grossSendNum - computedServiceFee).toFixed(6));
  const belowExternalMin = Boolean(
    sendRoute === 'EXTERNAL_APP' && externalQuote && grossSendNum > 0 && !externalQuote.valid
  );
  const currentAssetBalance = claimableBalances[sendCurrency] ?? 0;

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

      {/* Wallet Balances Bar */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {(['USDT', 'USDC', 'ETH', 'BTC', 'ETB'] as CurrencyCode[]).map((curr) => (
          <div
            key={curr}
            className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{curr} Balance</div>
            <div className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">
              {(claimableBalances[curr] ?? 0).toLocaleString()}
            </div>
          </div>
        ))}
      </div>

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

      {/* SUBVIEW 1: SEND CRYPTO */}
      {subView === 'send' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleSendSubmit}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7"
          >
            <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setSendRoute('EXTERNAL_APP')}
                className={`min-h-[40px] rounded-md px-3 text-xs font-semibold transition-colors ${
                  sendRoute === 'EXTERNAL_APP'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                To External Crypto App ({Number((externalFeeRate * 100).toFixed(2))}% + Gas)
              </button>
              <button
                type="button"
                onClick={() => setSendRoute('INTERNAL_USER')}
                className={`min-h-[40px] rounded-md px-3 text-xs font-semibold transition-colors ${
                  sendRoute === 'INTERNAL_USER'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                To Ethio-Escrow User ({Number((inAppFeeRate * 100).toFixed(2))}% Fee)
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Currency
                </label>
                <select
                  value={sendCurrency}
                  onChange={(e) => setSendCurrency(e.target.value as CurrencyCode)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {(sendRoute === 'EXTERNAL_APP'
                    ? (['USDT', 'USDC', 'ETH', 'BTC'] as CurrencyCode[])
                    : (['USDT', 'USDC', 'ETH', 'BTC', 'ETB'] as CurrencyCode[])
                  ).map((c) => (
                    <option key={c} value={c}>
                      {c} (Avail: {(claimableBalances[c] ?? 0).toLocaleString()})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Amount ({sendCurrency})
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  max={currentAssetBalance > 0 ? currentAssetBalance : undefined}
                  required
                  value={sendAmountInput}
                  onChange={(e) => setSendAmountInput(e.target.value)}
                  placeholder="e.g. 50"
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                {selectedNetworkPolicy && (
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Min: <strong>{selectedNetworkPolicy.minWithdraw} {sendCurrency}</strong> · Gas buffer:{' '}
                    <strong>{selectedNetworkPolicy.gasFee} {sendCurrency}</strong>
                  </p>
                )}
              </div>
            </div>

            {sendRoute === 'EXTERNAL_APP' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Verified External Crypto Receiver (Zero-Typing)
                  </label>
                  <button
                    type="button"
                    onClick={() => setSubView('link')}
                    className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    + Link / Scan New App
                  </button>
                </div>

                {matchingSendDestinations.length === 0 ? (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    <div className="font-semibold">
                      No verified {sendCurrency} receiver destination saved yet
                    </div>
                    <p className="mt-1">
                      For your protection against address typos or sending to another person, manual address
                      typing is disabled. Link your Bybit, MEXC, Binance, or wallet address via QR scan or Web3
                      signature first.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setLinkAsset(sendCurrency as Exclude<CurrencyCode, 'ETB'>);
                        setSubView('link');
                      }}
                      className="mt-3 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      Scan / Link {sendCurrency} Receiver Now
                    </button>
                  </div>
                ) : (
                  <>
                    <select
                      value={selectedDestId}
                      onChange={(e) => setSelectedDestId(e.target.value)}
                      className="min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      {matchingSendDestinations.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.appName} — {d.label} ({d.network}) · {d.maskedAddress}
                        </option>
                      ))}
                    </select>

                    {selectedDestination && (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3.5 text-xs dark:border-emerald-900/50 dark:bg-emerald-950/20">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {selectedDestination.appName} · {selectedDestination.network}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            <ShieldCheck className="h-3.5 w-3.5" />
                            {selectedDestination.verificationMethod.replace('_', ' ')}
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

                    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300">
                      <input
                        type="checkbox"
                        required
                        checked={confirmOwnership}
                        onChange={(e) => setConfirmOwnership(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-700"
                      />
                      <span>
                        I confirm this {selectedDestination?.appName || 'external'} ({selectedDestination?.network})
                        receiver address is mine and matches {sendCurrency}, I accept the{' '}
                        <strong>{Number((externalFeeRate * 100).toFixed(2))}%</strong> external fee
                        {selectedNetworkPolicy
                          ? ` plus the ${selectedNetworkPolicy.gasFee} ${sendCurrency} network gas fee`
                          : ''}, and I understand external transactions may be delayed up to{' '}
                        <strong>48 hours</strong> for security review and processing.
                      </span>
                    </label>
                  </>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Select Verified Ethio-Escrow Recipient
                </label>
                <input
                  type="text"
                  value={recipientSearch}
                  onChange={(e) => setRecipientSearch(e.target.value)}
                  placeholder="Filter recipient by name or role..."
                  className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <select
                  value={selectedRecipientId}
                  onChange={(e) => setSelectedRecipientId(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {filteredRecipients.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.fullName} ({r.role} · KYC Tier {r.kycTier})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {user.totpEnabled && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  6-Digit Security PIN
                </label>
                <input
                  type="password"
                  required
                  maxLength={6}
                  value={securityPin}
                  onChange={(e) => setSecurityPin(e.target.value)}
                  placeholder="••••••"
                  className="mt-1 min-h-[42px] w-40 rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            )}

            {/* Live Fee Breakdown */}
            <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Gross Transfer Amount</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {grossSendNum.toLocaleString()} {sendCurrency}
                </span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>
                  {sendRoute === 'EXTERNAL_APP'
                    ? `External Service Fee (${Number((externalFeeRate * 100).toFixed(2))}%)`
                    : `In-App Transfer Service Fee (${Number((inAppFeeRate * 100).toFixed(2))}%)`}
                </span>
                <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                  -{computedServiceFee.toLocaleString()} {sendCurrency}
                </span>
              </div>
              {sendRoute === 'EXTERNAL_APP' && computedNetworkFee > 0 && (
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>
                    Network Gas Fee ({selectedDestination?.network.replace(/_/g, ' ')})
                  </span>
                  <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                    -{computedNetworkFee.toLocaleString()} {sendCurrency}
                  </span>
                </div>
              )}
              <div className="flex justify-between border-t border-slate-200 pt-1.5 font-semibold text-slate-900 dark:border-slate-800 dark:text-slate-100">
                <span>Net Delivered to Receiver</span>
                <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {computedNet.toLocaleString()} {sendCurrency}
                </span>
              </div>
              {selectedNetworkPolicy && (
                <p className="pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {selectedNetworkPolicy.gasNote}
                </p>
              )}
              {sendRoute === 'EXTERNAL_APP' && (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                  Processing time: External transactions may be delayed up to <strong>48 hours</strong> for security
                  review and manual payout.
                </p>
              )}
              {belowExternalMin && externalQuote?.errorMessage && (
                <p className="rounded-md bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-700 dark:bg-red-950/50 dark:text-red-300">
                  {externalQuote.errorMessage}
                </p>
              )}
              {grossSendNum > currentAssetBalance + 1e-8 && (
                <p className="rounded-md bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-700 dark:bg-red-950/50 dark:text-red-300">
                  Insufficient balance: you have {currentAssetBalance.toLocaleString()} {sendCurrency} available.
                </p>
              )}
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                {error}
              </div>
            )}
            {notice && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                {notice}
              </div>
            )}

            <button
              type="submit"
              disabled={
                sending ||
                belowExternalMin ||
                grossSendNum > currentAssetBalance + 1e-8 ||
                (sendRoute === 'EXTERNAL_APP' && (!selectedDestId || !confirmOwnership)) ||
                (sendRoute === 'INTERNAL_USER' && !selectedRecipientId)
              }
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              <ArrowUpRight className="h-4 w-4" />
              {sending
                ? 'Processing Verified Transfer...'
                : sendRoute === 'EXTERNAL_APP'
                ? `Send ${sendCurrency} to External App`
                : `Send ${sendCurrency} to User`}
            </button>
          </form>

          {/* Protection Rules Side Card */}
          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 text-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
            <div className="flex items-center gap-2 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              <Lock className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
              Anti-Mistake Wiring Guarantees
            </div>
            <ul className="space-y-2.5 text-slate-600 dark:text-slate-400">
              <li>
                <strong className="text-slate-900 dark:text-slate-200">Zero Manual Typing:</strong> Crypto
                addresses cannot be typed character-by-character, eliminating swapped digits or typos.
              </li>
              <li>
                <strong className="text-slate-900 dark:text-slate-200">Cross-Account Ownership Guard:</strong>{' '}
                The server checks every external receiver globally and blocks wiring to an address already
                owned by another Ethio-Escrow user.
              </li>
              <li>
                <strong className="text-slate-900 dark:text-slate-200">Network &amp; Checksum Lock:</strong>{' '}
                Prevents sending BTC over TRC-20 or using invalid EIP-55 / Base58 / Bech32 checksums.
              </li>
              <li>
                <strong className="text-slate-900 dark:text-slate-200">Transparent Dual Fee + Gas Buffer:</strong>{' '}
                In-app trades &amp; peer transfers carry a {Number((inAppFeeRate * 100).toFixed(2))}% fee; sending out to external crypto exchanges
                or wallets carries a {Number((externalFeeRate * 100).toFixed(2))}% fee plus a small per-network gas fee (lowest on Base &amp; Polygon).
              </li>
              <li>
                <strong className="text-slate-900 dark:text-slate-200">Processing Window (Up to 48 Hours):</strong>{' '}
                External withdrawals are reviewed and settled manually and may be delayed up to 48 hours before appearing on-chain.
              </li>
            </ul>
          </div>
        </div>
      )}

      {/* SUBVIEW 2: RECEIVE FROM CRYPTO APP (0% FEE) */}
      {subView === 'receive' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleCreateDepositIntent}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5"
          >
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              01. Generate Custody Deposit Address (0% Fee)
            </h2>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Sending From App / Wallet
              </label>
              <select
                value={recAppId}
                onChange={(e) => setRecAppId(e.target.value as CryptoAppId)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {CRYPTO_APP_CATALOG.map((app) => (
                  <option key={app.id} value={app.id}>
                    {app.name} ({app.category})
                  </option>
                ))}
              </select>
            </div>
            {(() => {
              const liveNets = depositNetworks.filter((n) => n.configured && n.autoVerifySupported);
              const selectedStatus = depositNetworks.find((n) => n.network === recNetwork);
              const selectedIsLive = Boolean(selectedStatus?.configured && selectedStatus?.autoVerifySupported);
              return (
                <>
                  {depositNetworks.length > 0 && liveNets.length === 0 && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-[11px] font-medium text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                      Deposits are temporarily paused while the operator activates a live receiving wallet. Please
                      check back soon — no placeholder or unverified deposit addresses are ever shown.
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Asset
                      </label>
                      <select
                        value={recAsset}
                        onChange={(e) => setRecAsset(e.target.value as Exclude<CurrencyCode, 'ETB'>)}
                        className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {(['USDT', 'USDC', 'ETH', 'BTC'] as const).map((a) => {
                          const supported = selectedStatus?.supportedDepositAssets;
                          const verifiableOnNet =
                            !selectedStatus || !selectedIsLive || !supported || supported.length === 0 || supported.includes(a);
                          return (
                            <option key={a} value={a} disabled={!verifiableOnNet}>
                              {a}{!verifiableOnNet ? ' (Not on this network)' : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Network
                      </label>
                      <select
                        value={recNetwork}
                        onChange={(e) => {
                          const nextNet = e.target.value as CryptoTransferNetwork;
                          setRecNetwork(nextNet);
                          const st = depositNetworks.find((d) => d.network === nextNet);
                          if (st?.supportedDepositAssets?.length && !st.supportedDepositAssets.includes(recAsset)) {
                            setRecAsset(st.supportedDepositAssets[0]);
                          }
                        }}
                        className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {compatibleReceiveNetworks.map((n) => {
                          const st = depositNetworks.find((d) => d.network === n.id);
                          const live = Boolean(st?.configured && st?.autoVerifySupported);
                          return (
                            <option key={n.id} value={n.id}>
                              {n.label} {depositNetworks.length > 0 ? (live ? '· LIVE' : '· PAUSED') : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  </div>
                  {selectedIsLive &&
                    selectedStatus?.supportedDepositAssets &&
                    selectedStatus.supportedDepositAssets.length > 0 &&
                    !selectedStatus.supportedDepositAssets.includes(recAsset) && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                        {recAsset} is not supported for automated deposits on {selectedStatus.label}. Choose{' '}
                        {selectedStatus.supportedDepositAssets.join(' or ')} instead.
                      </div>
                    )}
                  {depositNetworks.length > 0 && !selectedIsLive && selectedStatus && (
                    <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-[11px] font-medium text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
                      {selectedStatus.label} deposits are currently paused (
                      {!selectedStatus.configured
                        ? `operator wallet not configured yet`
                        : 'automated blockchain verification not enabled yet'}
                      ). Do NOT send funds on this network.
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Expected Amount (Optional)
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={recExpectedAmount}
                      onChange={(e) => setRecExpectedAmount(e.target.value)}
                      placeholder="e.g. 250"
                      className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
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
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <QrCode className="h-4 w-4" />
                    {depositBusy
                      ? 'Loading...'
                      : depositNetworks.length > 0 && !selectedIsLive
                      ? 'Network Paused — No Live Wallet'
                      : 'Show Real Deposit Address & QR'}
                  </button>
                </>
              );
            })()}
          </form>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              02. Deposit Coordinates &amp; Verification
            </h2>

            {!activeIntent ? (
              <div className="rounded-lg bg-slate-50 p-6 text-center text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                Generate a network-matched deposit instruction on the left to view the platform custody address,
                QR code, and reference memo.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-col items-start gap-4 rounded-lg border border-emerald-200 bg-emerald-50/50 p-4 sm:flex-row dark:border-emerald-900/50 dark:bg-emerald-950/20">
                  {depositQrDataUrl && (
                    <img
                      src={depositQrDataUrl}
                      alt="Deposit QR code"
                      className="h-36 w-36 shrink-0 rounded-lg border border-slate-200 bg-white p-1.5"
                    />
                  )}
                  <div className="min-w-0 flex-1 space-y-2 text-xs">
                    <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
                      ONLY send {activeIntent.currency} on {activeIntent.network} to this{' '}
                      {activeIntent.network === 'TRON_TRC20' ? 'T...' : '0x...'} address. Sending on any other network
                      or sending the wrong coin will permanently lose your funds.
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Verified Platform Treasury Address ({activeIntent.network}):
                      </div>
                      <div className="mt-0.5 flex items-center gap-2">
                        <code className="break-all font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {activeIntent.depositAddress}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText(activeIntent.depositAddress, 'addr')}
                          className="shrink-0 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          {copiedField === 'addr' ? (
                            <Check className="inline h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="inline h-3 w-3" />
                          )}{' '}
                          Copy
                        </button>
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Reference Memo (for your records):
                      </div>
                      <div className="mt-0.5 flex items-center gap-2">
                        <code className="font-mono text-xs font-bold text-emerald-800 dark:text-emerald-300">
                          {activeIntent.depositMemo}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText(activeIntent.depositMemo, 'memo')}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          {copiedField === 'memo' ? 'Copied' : 'Copy Memo'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <form onSubmit={handleConfirmDeposit} className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    After sending from {activeIntent.sourceAppName}, paste the real <strong>blockchain TXID</strong> below. Our server
                    checks {activeIntent.network === 'TRON_TRC20' ? 'TronGrid (TRON TRC-20)' : `${activeIntent.network} RPC`}{' '}
                    directly and credits the exact confirmed amount automatically.
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Blockchain Transaction Hash (TXID)
                      </label>
                      <input
                        type="text"
                        required
                        minLength={8}
                        value={confirmTxHash}
                        onChange={(e) => setConfirmTxHash(e.target.value)}
                        placeholder={
                          activeIntent.network === 'TRON_TRC20'
                            ? '64-character TRON TXID (no 0x prefix)'
                            : '0x... 66-character EVM transaction hash'
                        }
                        className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Expected Amount ({activeIntent.currency}, optional — exact on-chain amount is always credited)
                      </label>
                      <input
                        type="number"
                        step="any"
                        min="0.0001"
                        value={confirmAmountInput}
                        onChange={(e) => setConfirmAmountInput(e.target.value)}
                        placeholder="Leave blank to read exact amount from blockchain"
                        className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  {error && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                      {error}
                    </div>
                  )}
                  {notice && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                      {notice}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={depositBusy}
                    className="min-h-[42px] w-full rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
                  >
                    {depositBusy ? 'Checking Blockchain...' : 'Verify On-Chain & Credit Balance (0% Deposit Fee)'}
                  </button>
                </form>
              </div>
            )}

            {depositIntents.length > 0 && (
              <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Recent Deposit Instructions ({depositIntents.length})
                </div>
                <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto text-xs">
                  {depositIntents.map((intent) => (
                    <div
                      key={intent.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-mono font-semibold">{intent.id}</span> ·{' '}
                        {intent.sourceAppName} ({intent.currency} / {intent.network})
                      </div>
                      {intent.status === 'AWAITING_TX' ? (
                        intent.expiresAt && Date.parse(intent.expiresAt) < Date.now() ? (
                          <span className="shrink-0 font-mono text-[11px] font-semibold text-slate-500">
                            EXPIRED
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveIntent(intent);
                              setConfirmTxHash('');
                              setConfirmAmountInput(intent.expectedAmount ? String(intent.expectedAmount) : '');
                            }}
                            className="shrink-0 font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                          >
                            Select
                          </button>
                        )
                      ) : intent.status === 'EXPIRED' ? (
                        <span className="shrink-0 font-mono text-[11px] font-semibold text-slate-500">
                          EXPIRED
                        </span>
                      ) : (
                        <span className="shrink-0 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          CREDITED (+{intent.creditedAmount} {intent.currency})
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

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
                    <th className="px-3 py-2.5 font-medium">Ref / TXID</th>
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
