import React, { useState } from 'react';
import jsQR from 'jsqr';
import { Check, CheckCircle2, Copy, Download, ExternalLink, KeyRound, LifeBuoy, LogOut, QrCode, RefreshCw, Send, ShieldCheck, Smartphone, Trash2, UserPlus, Wallet, X } from 'lucide-react';
import { ApiError, escrowApi } from '../lib/api.ts';
import {
  detectWalletPasteMistake,
  extractCryptoPayloadFromScanOrPaste,
  maskCryptoAddress,
  validateAndNormalizeCryptoAddress,
} from '../lib/cryptoAddress.ts';
import {
  connectWalletProvider,
  getMobileWalletDeepLinks,
  signOwnershipChallenge,
} from '../lib/web3.ts';
import {
  ETHIOPIAN_PAYMENT_RAILS,
  formatReceivingRailsEntries,
  PAYMENT_RAIL_LABELS,
  type LinkedCryptoDestination,
  type PaymentRail,
  type ReceivingRails,
  type UserProfile,
  type UserRole,
  type UserSupportProfile,
} from '../types/escrow.ts';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: UserProfile | null;
  token: string | null;
  isInstalledApp: boolean;
  isInstallable: boolean;
  allowSandboxDemo?: boolean;
  onAuthenticated: (token: string, user: UserProfile, recoveryCode?: string, sessionNotice?: string) => void;
  onSignOut: () => void;
  onOpenAccountDeletion?: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  token,
  isInstalledApp,
  isInstallable,
  allowSandboxDemo = false,
  onAuthenticated,
  onSignOut,
  onOpenAccountDeletion,
}) => {
  const [tab, setTab] = useState<'login' | 'register' | 'recover'>('login');
  const [identifier, setIdentifier] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'TRADER' | 'MERCHANT'>('TRADER');
  const [kycTier] = useState<0 | 1>(1);
  const [showOptionalContact, setShowOptionalContact] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [telebirr, setTelebirr] = useState(currentUser?.receivingRails?.telebirr || '');
  const [cbeAccount, setCbeAccount] = useState(currentUser?.receivingRails?.cbeAccount || '');
  const [abyssinia, setAbyssinia] = useState(currentUser?.receivingRails?.abyssinia || '');
  const [extraReceivingRails, setExtraReceivingRails] = useState<ReceivingRails>(
    currentUser?.receivingRails || {}
  );
  const [selectedExtraRail, setSelectedExtraRail] = useState<PaymentRail>('DASHEN_AMOLE');
  const [extraRailValue, setExtraRailValue] = useState('');
  const [phoneNumber, setPhoneNumber] = useState(currentUser?.supportProfile?.phoneNumber || '');
  const [cityRegion, setCityRegion] = useState(currentUser?.supportProfile?.cityRegion || '');
  const [telegramHandle, setTelegramHandle] = useState(currentUser?.supportProfile?.telegramHandle || '');
  const [idDocumentType, setIdDocumentType] = useState<
    'FAYDA' | 'PASSPORT' | 'DRIVING_LICENSE' | 'KEBELE_ID' | 'OTHER'
  >(currentUser?.supportProfile?.idDocumentType || 'FAYDA');
  const [idNumberRef, setIdNumberRef] = useState(currentUser?.supportProfile?.idNumberRef || '');
  const [supportConsent, setSupportConsent] = useState(
    currentUser?.supportProfile?.supportConsent ?? true
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showMoveDevice, setShowMoveDevice] = useState(false);
  const [moveDevicePassword, setMoveDevicePassword] = useState('');
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPasswordInput, setCurrentPasswordInput] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [changePasswordPin, setChangePasswordPin] = useState('');
  const [showDisablePinForm, setShowDisablePinForm] = useState(false);
  const [disablePinSecret, setDisablePinSecret] = useState('');

  // Recovery & abandoned unfinished setup state
  const [emptySetupConflict, setEmptySetupConflict] = useState<{
    maskedIdentifier?: string;
    fullNameHint?: string;
  } | null>(null);
  const [existingAccountConflict, setExistingAccountConflict] = useState<{
    maskedIdentifier?: string;
    canSignInExisting?: boolean;
  } | null>(null);
  const [lostPhoneHint, setLostPhoneHint] = useState(false);
  const [needsNewDevicePin, setNeedsNewDevicePin] = useState(false);
  const [loginPin, setLoginPin] = useState('');
  const autoLookedUpRef = React.useRef(false);
  const [lookupInput, setLookupInput] = useState('');
  const [lookupResult, setLookupResult] = useState<{
    found: boolean;
    matchedByDevice?: boolean;
    maskedIdentifier?: string;
    fullNameHint?: string;
    hasRecoveryCode?: boolean;
    hasTelegramLinked?: boolean;
    hasPin?: boolean;
    isIncompleteSetup?: boolean;
    canResetOnThisDevice?: boolean;
    canReleaseEmptySetup?: boolean;
    message: string;
  } | null>(null);
  const [resetMode, setResetMode] = useState<'SAME_DEVICE' | 'TELEGRAM_OTP' | 'RECOVERY_CODE'>('SAME_DEVICE');
  const [resetFullName, setResetFullName] = useState('');
  const [resetRecoveryCode, setResetRecoveryCode] = useState('');
  const [resetTelegramOtp, setResetTelegramOtp] = useState('');
  const [resetPin, setResetPin] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [issuedBackupCode, setIssuedBackupCode] = useState<string | null>(null);
  const [copiedBackupCode, setCopiedBackupCode] = useState(false);
  const [telegramEnabled, setTelegramEnabled] = useState(false);
  const [telegramLinkUrl, setTelegramLinkUrl] = useState<string | null>(null);
  const [telegramOtpHint, setTelegramOtpHint] = useState<string | null>(null);
  const [telegramCooldown, setTelegramCooldown] = useState(0);

  // Simple guided browser wallet-connect bridge state (no ERR_CONNECTION_REFUSED)
  const [walletBridge, setWalletBridge] = useState<{
    connectUrl: string;
    isPublicHttps: boolean;
    deepLinks: { metamask: string; trust: string; coinbase: string } | null;
  } | null>(null);
  const [walletBridgeLoading, setWalletBridgeLoading] = useState(false);
  const [walletWaiting, setWalletWaiting] = useState(false);
  const [copiedWalletLink, setCopiedWalletLink] = useState(false);
  const [manualWalletInput, setManualWalletInput] = useState('');
  const [selectedWalletApp, setSelectedWalletApp] = useState<
    'BINANCE' | 'BYBIT' | 'OKX' | 'TRUST_WALLET' | 'METAMASK' | 'OTHER'
  >('BINANCE');
  const [walletSavedBanner, setWalletSavedBanner] = useState<string | null>(null);
  const [copiedBuiltInWallet, setCopiedBuiltInWallet] = useState(false);
  const [showBrowserVerify, setShowBrowserVerify] = useState(false);
  const [boundDestinations, setBoundDestinations] = useState<LinkedCryptoDestination[]>([]);
  const [confirmRemoveDestId, setConfirmRemoveDestId] = useState<string | null>(null);
  const [removingDestId, setRemovingDestId] = useState<string | null>(null);
  const walletQrInputRef = React.useRef<HTMLInputElement | null>(null);
  const hasInjectedWallet =
    typeof window !== 'undefined' && Boolean((window as unknown as { ethereum?: unknown }).ethereum);

  React.useEffect(() => {
    setTelebirr(currentUser?.receivingRails?.telebirr || '');
    setCbeAccount(currentUser?.receivingRails?.cbeAccount || '');
    setAbyssinia(currentUser?.receivingRails?.abyssinia || '');
    setExtraReceivingRails(currentUser?.receivingRails || {});
    setPhoneNumber(currentUser?.supportProfile?.phoneNumber || '');
    setCityRegion(currentUser?.supportProfile?.cityRegion || '');
    setTelegramHandle(currentUser?.supportProfile?.telegramHandle || '');
    setIdDocumentType(currentUser?.supportProfile?.idDocumentType || 'FAYDA');
    setIdNumberRef(currentUser?.supportProfile?.idNumberRef || '');
    setSupportConsent(currentUser?.supportProfile?.supportConsent ?? true);
  }, [currentUser]);

  React.useEffect(() => {
    if (!isOpen) {
      autoLookedUpRef.current = false;
      setIssuedBackupCode(null);
      setCopiedBackupCode(false);
      setLookupResult(null);
      setTelegramLinkUrl(null);
      setTelegramOtpHint(null);
      setResetTelegramOtp('');
      setWalletWaiting(false);
      setCopiedWalletLink(false);
      setWalletSavedBanner(null);
      setShowBrowserVerify(false);
      setConfirmRemoveDestId(null);
      setLostPhoneHint(false);
      setNeedsNewDevicePin(false);
      setLoginPin('');
      setShowChangePassword(false);
      setCurrentPasswordInput('');
      setNewPasswordInput('');
      setChangePasswordPin('');
      setShowDisablePinForm(false);
      setDisablePinSecret('');
      return;
    }
    setError(null);
    setNotice(null);
    setEmptySetupConflict(null);
    setExistingAccountConflict(null);
    setNeedsNewDevicePin(false);
    setLoginPin('');
    void escrowApi
      .getTelegramStatus()
      .then((res) => setTelegramEnabled(Boolean(res?.enabled)))
      .catch(() => undefined);
    if (token && currentUser) {
      void escrowApi
        .getTransfersOverview(token)
        .then((res) => {
          if (Array.isArray(res?.linkedDestinations)) {
            setBoundDestinations(res.linkedDestinations);
          }
        })
        .catch(() => undefined);
    }
  }, [isOpen, token, currentUser]);

  // Only prepare browser wallet-connect bridge link when user opens the optional browser-verify section
  React.useEffect(() => {
    if (!isOpen || !showBrowserVerify || !token || !currentUser || currentUser.walletVerified || hasInjectedWallet) {
      return;
    }
    let cancelled = false;
    setWalletBridgeLoading(true);
    void escrowApi
      .startWalletLink(token)
      .then((res) => {
        if (!cancelled) {
          setWalletBridge({
            connectUrl: res.connectUrl,
            isPublicHttps: res.isPublicHttps,
            deepLinks: res.deepLinks,
          });
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setWalletBridgeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, showBrowserVerify, token, currentUser, hasInjectedWallet]);

  // Auto-detect completed wallet link when user returns from MetaMask / Trust / Coinbase
  React.useEffect(() => {
    if (!isOpen || !token || !currentUser || currentUser.walletVerified || !walletWaiting) {
      return;
    }
    const checkStatus = () => {
      void escrowApi
        .getWalletLinkStatus(token)
        .then((res) => {
          if (res.walletVerified) {
            setWalletWaiting(false);
            onAuthenticated(token, res.user);
            setNotice(`Wallet connected & verified automatically (${res.walletAddress.slice(0, 6)}...${res.walletAddress.slice(-4)}).`);
          }
        })
        .catch(() => undefined);
    };
    const interval = setInterval(checkStatus, 2500);
    const onVisible = () => {
      if (document.visibilityState === 'visible') checkStatus();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isOpen, token, currentUser, walletWaiting, onAuthenticated]);

  React.useEffect(() => {
    if (telegramCooldown <= 0) return;
    const t = setTimeout(() => setTelegramCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [telegramCooldown]);

  React.useEffect(() => {
    if (!isOpen || currentUser || tab !== 'recover' || autoLookedUpRef.current) return;
    autoLookedUpRef.current = true;
    void escrowApi
      .lookupAccount(lookupInput || undefined)
      .then((res) => {
        setLookupResult(res);
        if (res.found) {
          setResetMode(
            res.canResetOnThisDevice
              ? 'SAME_DEVICE'
              : res.hasTelegramLinked
              ? 'TELEGRAM_OTP'
              : 'RECOVERY_CODE'
          );
        }
      })
      .catch(() => undefined);
  }, [isOpen, currentUser, tab, lookupInput]);

  if (!isOpen) return null;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await escrowApi.login({
        identifier,
        password,
        pin: needsNewDevicePin && loginPin.length === 6 ? loginPin : undefined,
      });
      setNeedsNewDevicePin(false);
      setLoginPin('');
      setLostPhoneHint(false);
      onAuthenticated(res.token, res.user, undefined, res.message);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.meta?.requiresPinForNewDevice) {
        setNeedsNewDevicePin(true);
      }
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  const submitRegister = async (replaceAbandonedSetup = false) => {
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await escrowApi.register({
        identifier,
        fullName,
        password,
        role,
        kycTier,
        replaceAbandonedSetup,
        supportProfile: {
          phoneNumber: phoneNumber.trim() || undefined,
          cityRegion: cityRegion.trim() || undefined,
          telegramHandle: telegramHandle.trim() || undefined,
          idDocumentType,
          idNumberRef: idNumberRef.trim() || undefined,
          supportConsent,
        },
      });
      setEmptySetupConflict(null);
      setExistingAccountConflict(null);
      onAuthenticated(res.token, res.user, res.recoveryCode);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.meta?.recoverableEmptyAccount) {
          setEmptySetupConflict({
            maskedIdentifier: err.meta.maskedIdentifier,
            fullNameHint: err.meta.fullNameHint,
          });
          setExistingAccountConflict(null);
        } else if (err.meta?.canRecoverAccount) {
          setExistingAccountConflict({
            maskedIdentifier: err.meta.maskedIdentifier,
            canSignInExisting: Boolean(err.meta.canSignInExisting),
          });
        }
      }
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitRegister(false);
  };

  const handleLookupAccount = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await escrowApi.lookupAccount(lookupInput || undefined);
      setLookupResult(res);
      if (res.found) {
        setResetMode(
          res.canResetOnThisDevice
            ? 'SAME_DEVICE'
            : res.hasTelegramLinked
            ? 'TELEGRAM_OTP'
            : 'RECOVERY_CODE'
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check your account right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleSendTelegramOtp = async () => {
    setError(null);
    setNotice(null);
    setTelegramOtpHint(null);
    setLoading(true);
    try {
      const res = await escrowApi.sendTelegramOtp(lookupInput.trim() || undefined);
      setTelegramOtpHint(res.message);
      setTelegramCooldown(res.cooldownSeconds || 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send Telegram code right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleStartTelegramLink = async () => {
    if (!token) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await escrowApi.startTelegramLink(token);
      setTelegramLinkUrl(res.linkUrl);
      setNotice('Tap "Open Telegram & Press Start" below, then come back and tap Refresh Status.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create Telegram link right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleRefreshTelegramLink = async () => {
    if (!token) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await escrowApi.getProfile(token);
      onAuthenticated(token, res.user);
      if (res.user.hasTelegramLinked) {
        setTelegramLinkUrl(null);
        setNotice(
          `Telegram linked successfully${res.user.telegramLinkedUsername ? ` (@${res.user.telegramLinkedUsername})` : ''}!`
        );
      } else {
        setNotice('Not linked yet—open the Telegram link and press Start, then tap Refresh Status again.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh Telegram status.');
    } finally {
      setLoading(false);
    }
  };

  const handleUnlinkTelegram = async () => {
    if (!token) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await escrowApi.unlinkTelegram(token);
      setTelegramLinkUrl(null);
      onAuthenticated(token, res.user);
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not unlink Telegram right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await escrowApi.resetPassword({
        identifier: lookupInput.trim() || undefined,
        fullName: resetMode === 'SAME_DEVICE' ? resetFullName.trim() : undefined,
        recoveryCode: resetMode === 'RECOVERY_CODE' ? resetRecoveryCode.trim() : undefined,
        telegramOtp: resetMode === 'TELEGRAM_OTP' ? resetTelegramOtp.trim() : undefined,
        pin: resetMode === 'SAME_DEVICE' && resetPin.trim() ? resetPin.trim() : undefined,
        newPassword: resetNewPassword,
      });
      setResetFullName('');
      setResetRecoveryCode('');
      setResetTelegramOtp('');
      setResetPin('');
      setResetNewPassword('');
      setTelegramOtpHint(null);
      setLookupResult(null);
      setEmptySetupConflict(null);
      onAuthenticated(res.token, res.user, res.recoveryCode);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset password.');
    } finally {
      setLoading(false);
    }
  };

  const handleReleaseEmptySetup = async () => {
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await escrowApi.releaseAbandonedDevice();
      setLookupResult(null);
      setEmptySetupConflict(null);
      setNotice(res.message);
      setTab('register');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear the unfinished setup.');
    } finally {
      setLoading(false);
    }
  };

  const handleRotateBackupCode = async () => {
    if (!token) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await escrowApi.rotateRecoveryCode(token);
      setIssuedBackupCode(res.recoveryCode);
      setCopiedBackupCode(false);
      onAuthenticated(token, res.user, res.recoveryCode);
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create a new Backup Recovery Code.');
    } finally {
      setLoading(false);
    }
  };

  const handleSandbox = async (persona: 'CLIENT' | 'MERCHANT' | 'ARBITRATOR') => {
    setError(null);
    setLoading(true);
    try {
      const res = await escrowApi.sandboxSignIn(persona);
      onAuthenticated(res.token, res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to switch persona');
    } finally {
      setLoading(false);
    }
  };

  const handleUpdateSecurity = async (payload: {
    kycTier?: 0 | 1;
    enablePin?: string;
    disablePin?: boolean;
    currentPin?: string;
    currentPassword?: string;
    receivingRails?: ReceivingRails;
    supportProfile?: UserSupportProfile;
  }) => {
    if (!token) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await escrowApi.updateSecurity(token, payload);
      onAuthenticated(res.token, res.user);
      setPinInput('');
      setShowDisablePinForm(false);
      setDisablePinSecret('');
      setNotice('Account security & payout coordinates updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update security settings');
    } finally {
      setLoading(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !currentPasswordInput || !newPasswordInput) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await escrowApi.changePassword(token, {
        currentPassword: currentPasswordInput,
        newPassword: newPasswordInput,
        pin: currentUser?.totpEnabled && changePasswordPin.length === 6 ? changePasswordPin : undefined,
      });
      onAuthenticated(res.token, res.user, undefined, res.message);
      setCurrentPasswordInput('');
      setNewPasswordInput('');
      setChangePasswordPin('');
      setShowChangePassword(false);
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change password');
    } finally {
      setLoading(false);
    }
  };

  const handleRevokeOtherSessions = async () => {
    if (!token) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await escrowApi.revokeOtherSessions(token);
      onAuthenticated(res.token, res.user);
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign out other devices');
    } finally {
      setLoading(false);
    }
  };

  const handleConnectAndVerifyWallet = async () => {
    if (!token || !currentUser) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const conn = await connectWalletProvider();
      const signed = await signOwnershipChallenge(conn.provider, conn.address, currentUser.id);
      const res = await escrowApi.verifyWalletOwnership(token, {
        walletAddress: conn.address,
        message: signed.message,
        signature: signed.signature,
      });
      onAuthenticated(token, res.user);
      setNotice(`Wallet connected & verified: ${res.user.walletAddress}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect wallet');
    } finally {
      setLoading(false);
    }
  };

  const walletAppLabelMap: Record<typeof selectedWalletApp, string> = {
    BINANCE: 'Binance',
    BYBIT: 'Bybit',
    OKX: 'OKX',
    TRUST_WALLET: 'Trust Wallet',
    METAMASK: 'MetaMask',
    OTHER: 'My Wallet',
  };

  const detectedWalletPreview = React.useMemo(() => {
    const raw = manualWalletInput.trim();
    if (!raw) return null;
    const mistake = detectWalletPasteMistake(raw);
    if (mistake) {
      return { valid: false as const, danger: true as const, label: mistake.message };
    }
    const extracted = extractCryptoPayloadFromScanOrPaste(raw);
    if (!extracted) return { valid: false as const, danger: false as const, label: 'That does not look like a wallet address yet.' };
    if (/^0x[a-fA-F0-9]{40}$/.test(extracted.address)) {
      const check = validateAndNormalizeCryptoAddress(extracted.address, 'ETHEREUM');
      if (!check.valid) return { valid: false as const, danger: false as const, label: check.reason || 'Invalid 0x address checksum.' };
      return { valid: true as const, kind: 'EVM' as const, address: check.normalizedAddress || extracted.address, label: 'Ready — valid 0x wallet detected.' };
    }
    if (
      extracted.detectedNetwork === 'TRON_TRC20' ||
      extracted.detectedNetwork === 'BITCOIN' ||
      extracted.detectedNetwork === 'SOLANA' ||
      extracted.detectedNetwork === 'TON'
    ) {
      const check = validateAndNormalizeCryptoAddress(extracted.address, extracted.detectedNetwork);
      if (!check.valid) {
        return { valid: false as const, danger: false as const, label: check.reason || 'Address checksum failed. Please copy it again.' };
      }
      const niceName =
        extracted.detectedNetwork === 'TRON_TRC20'
          ? 'TRC-20'
          : extracted.detectedNetwork === 'BITCOIN'
            ? 'Bitcoin'
            : extracted.detectedNetwork === 'SOLANA'
              ? 'Solana'
              : 'TON';
      return { valid: true as const, kind: extracted.detectedNetwork, address: check.normalizedAddress || extracted.address, label: `Ready — valid ${niceName} wallet detected${extracted.memoTag ? ` (memo: ${extracted.memoTag})` : ''}.` };
    }
    return { valid: false as const, danger: false as const, label: 'Copy just your wallet address and try again.' };
  }, [manualWalletInput]);

  const bindWalletValue = async (rawValue: string) => {
    if (!token || loading) return;
    const mistake = detectWalletPasteMistake(rawValue);
    if (mistake) {
      // Clear dangerous pastes immediately so secret words or private keys never linger or hit the network
      setManualWalletInput('');
      setWalletSavedBanner(null);
      setNotice(null);
      setError(mistake.message);
      return;
    }
    const extracted = extractCryptoPayloadFromScanOrPaste(rawValue);
    if (!extracted) {
      setWalletSavedBanner(null);
      setError('No wallet address found. Copy your Receive / Deposit address from Binance, Bybit, OKX, Trust, or MetaMask first.');
      return;
    }
    const appLabel = walletAppLabelMap[selectedWalletApp];
    const destAppId = selectedWalletApp === 'OTHER' ? 'OTHER_CRYPTO_APP' : selectedWalletApp;
    setError(null);
    setNotice(null);
    setWalletSavedBanner(null);
    setLoading(true);
    try {
      if (/^0x[a-fA-F0-9]{40}$/.test(extracted.address)) {
        const evmCheck = validateAndNormalizeCryptoAddress(extracted.address, 'ETHEREUM');
        if (!evmCheck.valid || !evmCheck.normalizedAddress) {
          setError(evmCheck.reason || 'Invalid 0x address checksum. Please copy it again.');
          return;
        }
        const res = await escrowApi.updateSecurity(token, { walletAddress: evmCheck.normalizedAddress });
        onAuthenticated(token, res.user);
        setManualWalletInput('');
        setWalletSavedBanner(`${appLabel} · ${res.user.walletAddress}`);
        setNotice(`Done! Your ${appLabel} wallet is now bound.`);
      } else if (
        extracted.detectedNetwork === 'TRON_TRC20' ||
        extracted.detectedNetwork === 'BITCOIN' ||
        extracted.detectedNetwork === 'SOLANA' ||
        extracted.detectedNetwork === 'TON'
      ) {
        const net = extracted.detectedNetwork;
        const netCheck = validateAndNormalizeCryptoAddress(extracted.address, net);
        if (!netCheck.valid || !netCheck.normalizedAddress) {
          setError(netCheck.reason || 'That wallet address failed checksum verification. Please copy it again.');
          return;
        }
        const asset = net === 'BITCOIN' ? 'BTC' : 'USDT';
        const res = await escrowApi.linkCryptoDestination(token, {
          appId: destAppId,
          label: `${appLabel} ${asset}`,
          network: net,
          asset,
          rawScannedOrPasted: netCheck.normalizedAddress,
          memoTag: extracted.memoTag,
          verificationMethod: 'CLIPBOARD_VERIFIED',
        });
        setBoundDestinations(res.linkedDestinations || []);
        setManualWalletInput('');
        setWalletSavedBanner(`${appLabel} · ${netCheck.normalizedAddress}${extracted.memoTag ? ` (memo ${extracted.memoTag})` : ''}`);
        setNotice(`Done! Your ${appLabel} wallet is now bound.`);
      } else {
        setError('Could not recognize that address. Copy a deposit address from Binance, Bybit, OKX, Trust, or MetaMask and tap Paste & Bind.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not bind that wallet address.');
    } finally {
      setLoading(false);
    }
  };

  const handleRemoveBoundDestination = async (id: string) => {
    if (!token || removingDestId) return;
    setError(null);
    setNotice(null);
    setRemovingDestId(id);
    try {
      const res = await escrowApi.removeLinkedCryptoDestination(token, id);
      setBoundDestinations(res.linkedDestinations || []);
      setConfirmRemoveDestId(null);
      setNotice('Saved wallet removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove that saved wallet.');
    } finally {
      setRemovingDestId(null);
    }
  };

  const handleSaveManualWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    await bindWalletValue(manualWalletInput);
  };

  const handlePasteWalletFromClipboard = async () => {
    setError(null);
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        const trimmed = text.trim();
        if (!detectWalletPasteMistake(trimmed)) {
          setManualWalletInput(trimmed);
        }
        await bindWalletValue(trimmed);
      } else {
        setError('Your clipboard is empty. First tap Copy on your wallet address in Binance, Bybit, OKX, Trust, or MetaMask.');
      }
    } catch {
      setError('Tap inside the white box below and press Paste — it binds automatically.');
    }
  };

  const handleWalletQrUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    if (!file.type.startsWith('image/')) {
      setError('Please choose an image file (PNG or JPG screenshot of your deposit QR code).');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('That image is too large (max 10 MB). Take a quick screenshot or tap Paste & Bind instead.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1024;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Could not read image.');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height);
          if (!code?.data) {
            setError('No QR square found in that photo. Crop closer to the QR square or tap Paste & Bind.');
            return;
          }
          const scanned = code.data.trim();
          if (!detectWalletPasteMistake(scanned)) {
            setManualWalletInput(scanned);
          }
          void bindWalletValue(scanned);
        } catch {
          setError('Could not read that screenshot. Tap Paste & Bind instead.');
        }
      };
      img.onerror = () => setError('Could not open that image file.');
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleRefreshWalletBridge = async () => {
    if (!token) return;
    setError(null);
    setWalletBridgeLoading(true);
    try {
      const status = await escrowApi.getWalletLinkStatus(token);
      if (status.walletVerified) {
        setWalletWaiting(false);
        onAuthenticated(token, status.user);
        setNotice(`Wallet connected & verified: ${status.walletAddress}.`);
        return;
      }
      const res = await escrowApi.startWalletLink(token);
      setWalletBridge({
        connectUrl: res.connectUrl,
        isPublicHttps: res.isPublicHttps,
        deepLinks: res.deepLinks,
      });
      setNotice('Fresh wallet connect link ready below.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create wallet link right now.');
    } finally {
      setWalletBridgeLoading(false);
    }
  };

  const handleMoveAccountToThisDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !moveDevicePassword) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await escrowApi.moveAccountToThisDevice(token, moveDevicePassword);
      onAuthenticated(res.token, res.user);
      setMoveDevicePassword('');
      setShowMoveDevice(false);
      setNotice(
        res.message ||
          'Done. Your account is now moved to this phone and all old devices are signed out.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to move your account to this phone');
    } finally {
      setLoading(false);
    }
  };

  const fallbackMobileLinks =
    typeof window !== 'undefined' ? getMobileWalletDeepLinks(window.location.href) : [];
  const activeWalletDeepLinks = walletBridge?.deepLinks
    ? [
        { label: 'MetaMask', href: walletBridge.deepLinks.metamask },
        { label: 'Trust Wallet', href: walletBridge.deepLinks.trust },
        { label: 'Coinbase Wallet', href: walletBridge.deepLinks.coinbase },
      ]
    : fallbackMobileLinks;

  return (
    <div
      className="pb-safe pt-safe fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-800 dark:bg-slate-900 sm:p-6">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <h2 id="auth-modal-title" className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
              {currentUser ? 'My Account & Banks' : 'Sign In or Join'}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {currentUser
                ? 'Manage your crypto wallet, bank details, and safety PIN.'
                : 'Start buying and selling crypto with Telebirr and Ethiopian banks in seconds.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
            {error}
          </div>
        )}
        {notice && (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300">
            {notice}
          </div>
        )}

        {currentUser ? (
          <div className="mt-5 space-y-5">
            <div className="space-y-1 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {currentUser.fullName}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {currentUser.identifier} · {currentUser.role === 'MERCHANT' ? 'Offer Poster' : currentUser.role === 'ARBITRATOR' ? 'Dispute Helper' : 'Buyer & Seller'} · Level {currentUser.kycTier}
              </div>
            </div>

            {/* 1-Tap Zero-Jargon Wallet Binding Card */}
            <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <Wallet className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                  <span>My Crypto Wallet</span>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {currentUser.walletVerified ? 'Verified owner' : 'Ready to use'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2.5 dark:border-emerald-900/50 dark:bg-slate-900">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                    {currentUser.walletAddress ? 'Your connected EVM wallet' : 'No personal wallet connected yet'}
                  </div>
                  <div className="truncate font-mono text-xs text-slate-800 dark:text-slate-200">
                    {currentUser.walletAddress ||
                      'Use Crypto Apps → Receive to deposit crypto on live networks, or save your own withdrawal address below.'}
                  </div>
                </div>
                {currentUser.walletAddress && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard
                        ?.writeText(currentUser.walletAddress)
                        .then(() => {
                          setCopiedBuiltInWallet(true);
                          setTimeout(() => setCopiedBuiltInWallet(false), 1800);
                        })
                        .catch(() => undefined);
                    }}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {copiedBuiltInWallet ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedBuiltInWallet ? 'Copied' : 'Copy'}
                  </button>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Want to bind your own wallet? (1 tap)
                </div>

                <div className="mt-2 grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'BINANCE', label: 'Binance' },
                      { id: 'BYBIT', label: 'Bybit' },
                      { id: 'OKX', label: 'OKX' },
                      { id: 'TRUST_WALLET', label: 'Trust' },
                      { id: 'METAMASK', label: 'MetaMask' },
                      { id: 'OTHER', label: 'Other' },
                    ] as const
                  ).map((app) => (
                    <button
                      key={app.id}
                      type="button"
                      onClick={() => setSelectedWalletApp(app.id)}
                      className={`min-h-[38px] rounded-lg border px-2 text-xs font-semibold transition-colors ${
                        selectedWalletApp === app.id
                          ? 'border-emerald-700 bg-emerald-700 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {app.label}
                    </button>
                  ))}
                </div>

                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handlePasteWalletFromClipboard}
                    className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <Copy className="h-4 w-4" />
                    {loading ? 'Binding...' : 'Tap to Paste & Bind'}
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => walletQrInputRef.current?.click()}
                    className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg border border-emerald-700 bg-white px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-600 dark:bg-slate-900 dark:text-emerald-300"
                  >
                    <QrCode className="h-4 w-4" />
                    Upload QR Photo
                  </button>
                  <input
                    ref={walletQrInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleWalletQrUpload}
                    className="hidden"
                  />
                </div>

                <form onSubmit={handleSaveManualWallet} className="mt-2.5 flex gap-2">
                  <input
                    type="text"
                    value={manualWalletInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setWalletSavedBanner(null);
                      const mistake = detectWalletPasteMistake(val);
                      if (mistake && mistake.kind === 'SEED_PHRASE') {
                        setManualWalletInput('');
                        setError(mistake.message);
                        return;
                      }
                      setManualWalletInput(val);
                    }}
                    onPaste={(e) => {
                      const pasted = e.clipboardData?.getData('text');
                      if (pasted && pasted.trim().length >= 20) {
                        e.preventDefault();
                        const trimmed = pasted.trim();
                        if (!detectWalletPasteMistake(trimmed)) {
                          setManualWalletInput(trimmed);
                        }
                        void bindWalletValue(trimmed);
                      }
                    }}
                    placeholder="Or paste public address here (auto-binds)"
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={loading || !manualWalletInput.trim()}
                    className="min-h-[38px] shrink-0 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
                  >
                    Bind
                  </button>
                </form>

                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Safety rule: Only paste a public <strong>Receive / Deposit</strong> address — never your 12/24 secret words or private key.
                </p>

                {detectedWalletPreview && !walletSavedBanner && (
                  <p
                    className={`mt-1.5 text-[11px] font-medium ${
                      detectedWalletPreview.valid
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : detectedWalletPreview.danger
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {detectedWalletPreview.label}
                  </p>
                )}

                {walletSavedBanner && (
                  <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                    <span className="break-all">Bound! {walletSavedBanner}</span>
                  </div>
                )}

                {boundDestinations.length > 0 && (
                  <div className="mt-2.5 space-y-1.5 border-t border-slate-100 pt-2 dark:border-slate-800">
                    <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      Your saved TRC-20 / Bitcoin / exchange wallets:
                    </div>
                    {boundDestinations.map((dest) => (
                      <div
                        key={dest.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-2.5 py-1.5 text-[11px] dark:bg-slate-950"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {dest.label || dest.appName} · {dest.asset} ({dest.network.replace('_', ' ')})
                          </span>
                          <div className="font-mono text-[10px] text-slate-600 dark:text-slate-400">
                            {maskCryptoAddress(dest.address)}
                            {dest.memoTag ? ` · Memo: ${dest.memoTag}` : ''}
                          </div>
                        </div>
                        {confirmRemoveDestId === dest.id ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={removingDestId === dest.id}
                              onClick={() => handleRemoveBoundDestination(dest.id)}
                              className="rounded bg-red-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                            >
                              {removingDestId === dest.id ? 'Removing...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveDestId(null)}
                              className="rounded border border-slate-300 px-2 py-1 text-[10px] font-semibold text-slate-700 dark:border-slate-600 dark:text-slate-300"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveDestId(dest.id)}
                            aria-label={`Remove ${dest.label || dest.appName}`}
                            className="inline-flex min-h-[28px] items-center gap-1 rounded px-1.5 text-[10px] font-semibold text-slate-500 hover:bg-red-50 hover:text-red-700 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-300"
                          >
                            <Trash2 className="h-3 w-3" />
                            Remove
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Optional advanced browser verification (hidden by default so beginners aren't pressured to install apps) */}
              <div className="pt-0.5">
                <button
                  type="button"
                  onClick={() => setShowBrowserVerify((v) => !v)}
                  className="text-[11px] font-semibold text-slate-600 underline-offset-2 hover:text-emerald-800 hover:underline dark:text-slate-400 dark:hover:text-emerald-300"
                >
                  {showBrowserVerify
                    ? 'Hide advanced browser verification'
                    : 'Optional: Already have MetaMask / Trust / Coinbase? Verify signature'}
                </button>

                {showBrowserVerify && (
                  <div className="mt-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                    {hasInjectedWallet ? (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={handleConnectAndVerifyWallet}
                        className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-emerald-700 bg-white px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-600 dark:bg-slate-900 dark:text-emerald-300"
                      >
                        <Wallet className="h-4 w-4" />
                        {currentUser.walletVerified ? 'Re-Verify Wallet Automatically' : 'Verify Wallet Automatically'}
                      </button>
                    ) : (
                      <div className="space-y-2">
                        {activeWalletDeepLinks.length > 0 ? (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            {activeWalletDeepLinks.map((lnk) => (
                              <a
                                key={lnk.label}
                                href={lnk.href}
                                rel="noopener noreferrer"
                                onClick={() => setWalletWaiting(true)}
                                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-emerald-700 bg-white px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 dark:border-emerald-600 dark:bg-slate-900 dark:text-emerald-300"
                              >
                                <span>{lnk.label}</span>
                                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                              </a>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-600 dark:text-slate-400">
                            {walletBridgeLoading
                              ? 'Preparing browser verify link...'
                              : 'You do not need MetaMask just to trade. Deposit crypto on live networks under Crypto Apps → Receive, and only save your own address above for withdrawals.'}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          {walletBridge?.connectUrl && (
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard
                                  ?.writeText(walletBridge.connectUrl)
                                  .then(() => {
                                    setCopiedWalletLink(true);
                                    setWalletWaiting(true);
                                    setTimeout(() => setCopiedWalletLink(false), 2000);
                                  })
                                  .catch(() => undefined);
                              }}
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                            >
                              {copiedWalletLink ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                              {copiedWalletLink ? 'Link Copied' : 'Copy Browser Link'}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={walletBridgeLoading}
                            onClick={handleRefreshWalletBridge}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${walletBridgeLoading ? 'animate-spin' : ''}`} />
                            {walletBridge?.connectUrl ? 'Check Status' : 'Get Browser Link'}
                          </button>
                        </div>
                        {walletWaiting && !currentUser.walletVerified && (
                          <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] font-medium text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200">
                            Waiting for your signature in the wallet browser — this screen updates automatically when you return.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                Your Account Level (KYC)
              </label>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Pick <strong>Ready to Trade</strong> to buy &amp; sell right away. You do not need to finish everything before starting.
              </p>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {(
                  [
                    { tier: 0 as const, title: 'Basic', sub: 'Browse only' },
                    { tier: 1 as const, title: 'Ready to Trade', sub: 'Buy & Sell' },
                  ]
                ).map((item) => (
                  <button
                    key={item.tier}
                    type="button"
                    disabled={loading}
                    onClick={() => handleUpdateSecurity({ kycTier: item.tier })}
                    className={`flex min-h-[54px] flex-col items-center justify-center rounded-lg border px-2 py-2 text-center transition-colors ${
                      currentUser.kycTier === item.tier
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <span className="text-xs font-semibold leading-tight">{item.title}</span>
                    <span className={`text-[10px] ${currentUser.kycTier === item.tier ? 'text-emerald-100' : 'text-slate-500 dark:text-slate-400'}`}>
                      {item.sub}
                    </span>
                  </button>
                ))}
                <div
                  className={`flex min-h-[54px] flex-col items-center justify-center rounded-lg border px-2 py-2 text-center ${
                    currentUser.kycTier === 2
                      ? 'border-emerald-700 bg-emerald-700 text-white'
                      : 'border-slate-200 bg-slate-100 text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400'
                  }`}
                >
                  <span className="text-xs font-semibold leading-tight">
                    {currentUser.kycTier === 2 ? 'Trusted Pro' : 'Trusted Pro'}
                  </span>
                  <span className={`text-[10px] ${currentUser.kycTier === 2 ? 'text-emerald-100' : 'text-slate-400'}`}>
                    {currentUser.kycTier === 2 ? 'Verified' : 'Admin approves'}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
              <div className="flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                <span>One Person = One Account Lock (Active)</span>
              </div>
              <p className="mt-1 text-emerald-900/80 dark:text-emerald-200/80">
                Your phone/laptop, email/phone, Telebirr &amp; bank numbers, crypto wallets, and optional ID are
                protected so nobody can make fake second accounts or farm reviews.
              </p>
              <div className="mt-2.5 border-t border-emerald-200/80 pt-2.5 dark:border-emerald-800/70">
                <button
                  type="button"
                  onClick={() => setShowMoveDevice((prev) => !prev)}
                  className="inline-flex min-h-[34px] items-center gap-1.5 text-xs font-semibold text-emerald-800 hover:underline dark:text-emerald-300"
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  {showMoveDevice
                    ? 'Hide lost-phone recovery'
                    : 'Lost your old phone? Move your account to this device'}
                </button>
                {showMoveDevice && (
                  <form onSubmit={handleMoveAccountToThisDevice} className="mt-2 space-y-2">
                    <p className="text-[11px] text-emerald-900/80 dark:text-emerald-200/80">
                      Never worry if your phone is lost or stolen. Enter your password to immediately log out all old
                      devices and lock your account and money to this phone only.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="password"
                        value={moveDevicePassword}
                        onChange={(e) => setMoveDevicePassword(e.target.value)}
                        placeholder="Enter your current password"
                        required
                        className="w-full min-w-0 flex-1 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-emerald-800 dark:bg-slate-950 dark:text-slate-100 sm:min-w-[180px]"
                      />
                      <button
                        type="submit"
                        disabled={loading || !moveDevicePassword}
                        className="min-h-[38px] rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                      >
                        Move Account &amp; Sign Out Old Phone
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold">
                  <KeyRound className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                  <span>Backup Recovery Code</span>
                </div>
                <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  {currentUser.hasRecoveryCode ? 'Active' : 'Not saved yet'}
                </span>
              </div>
              <p className="mt-1 text-slate-600 dark:text-slate-400">
                Keep one Backup Recovery Code somewhere safe so you can instantly recover your account even if you forget
                both your email and password or switch to a brand-new phone.
              </p>
              {issuedBackupCode && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 dark:border-emerald-800 dark:bg-emerald-950/50">
                  <span className="font-mono text-xs font-bold tracking-wider text-emerald-900 dark:text-emerald-200">
                    {issuedBackupCode}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(issuedBackupCode).then(() => {
                        setCopiedBackupCode(true);
                        setTimeout(() => setCopiedBackupCode(false), 2000);
                      }).catch(() => undefined);
                    }}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
                  >
                    {copiedBackupCode ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedBackupCode ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}
              <button
                type="button"
                disabled={loading}
                onClick={handleRotateBackupCode}
                className="mt-2 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {currentUser.hasRecoveryCode ? 'Generate New Backup Code' : 'Create Backup Code'}
              </button>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-700 dark:bg-slate-800/40">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <Send className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                  Telegram Recovery (Free 6-Digit Code)
                </div>
                <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  {currentUser.hasTelegramLinked
                    ? `Linked${currentUser.telegramLinkedUsername ? ` (@${currentUser.telegramLinkedUsername})` : ''}`
                    : 'Not linked'}
                </span>
              </div>
              <p className="mt-1 text-slate-600 dark:text-slate-400">
                Link your Telegram once so you can receive free 6-digit reset codes if you ever lose both your phone
                and Backup Recovery Code.
              </p>
              {telegramLinkUrl && (
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 dark:border-sky-900/60 dark:bg-sky-950/40">
                  <a
                    href={telegramLinkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-700"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Open Telegram &amp; Press Start
                  </a>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleRefreshTelegramLink}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-sky-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-sky-900 hover:bg-sky-100 dark:border-sky-700 dark:bg-slate-900 dark:text-sky-200"
                  >
                    Refresh Status
                  </button>
                </div>
              )}
              {telegramEnabled || currentUser.hasTelegramLinked ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {telegramEnabled && (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleStartTelegramLink}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-sky-300 bg-white px-3 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-50 disabled:opacity-50 dark:border-sky-700 dark:bg-slate-900 dark:text-sky-200"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {currentUser.hasTelegramLinked ? 'Re-link Telegram' : 'Link Telegram'}
                    </button>
                  )}
                  {currentUser.hasTelegramLinked && (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleUnlinkTelegram}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300"
                    >
                      Unlink
                    </button>
                  )}
                </div>
              ) : (
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Telegram bot recovery is optional and turns on automatically once configured in server settings (see README Step 12).
                </p>
              )}
            </div>

            {currentUser.withdrawCooldownUntil &&
              Date.parse(currentUser.withdrawCooldownUntil) > Date.now() && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                  <div className="font-semibold">
                    Withdrawal Safety Hold Active ({Math.max(1, Math.ceil((Date.parse(currentUser.withdrawCooldownUntil) - Date.now()) / 3600000))}h left)
                  </div>
                  <p className="mt-0.5 text-[11px] text-amber-900/85 dark:text-amber-200/85">
                    {currentUser.withdrawCooldownReason ||
                      'Withdrawals and external sends are temporarily paused after a recent security change. You can still view balances and trade safely.'}
                  </p>
                </div>
              )}

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-700 dark:bg-slate-800/40">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <Smartphone className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span>Active Device &amp; Password</span>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {currentUser.deviceResetCount ? `Moved ${currentUser.deviceResetCount}×` : 'Single device active'}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                Last sign-in:{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {currentUser.lastLoginAt
                    ? new Date(currentUser.lastLoginAt).toLocaleString()
                    : 'This session'}
                </strong>
                {currentUser.lastLoginIp ? ` · IP ${currentUser.lastLoginIp}` : ''}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setShowChangePassword((prev) => !prev)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  {showChangePassword ? 'Hide Change Password' : 'Change Password'}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleRevokeOtherSessions}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-50 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out All Other Devices
                </button>
              </div>
              {showChangePassword && (
                <form onSubmit={handleChangePassword} className="mt-3 space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700">
                  <input
                    type="password"
                    required
                    value={currentPasswordInput}
                    onChange={(e) => setCurrentPasswordInput(e.target.value)}
                    placeholder="Current password"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPasswordInput}
                    onChange={(e) => setNewPasswordInput(e.target.value)}
                    placeholder="New password (at least 8 characters)"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  {currentUser.totpEnabled && (
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={changePasswordPin}
                      onChange={(e) => setChangePasswordPin(e.target.value.replace(/\D/g, ''))}
                      placeholder="6-digit security PIN"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  )}
                  <button
                    type="submit"
                    disabled={loading || !currentPasswordInput || newPasswordInput.length < 8}
                    className="min-h-[38px] w-full rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Update Password &amp; Sign Out Others
                  </button>
                </form>
              )}
            </div>

            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                    6-Digit Release Security PIN (2FA Step-Up)
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {currentUser.totpEnabled
                      ? 'Enabled: required before releasing funds, moving phones, or changing passwords.'
                      : 'Optional extra gate before releasing locked escrow funds.'}
                  </div>
                </div>
                {currentUser.totpEnabled && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setShowDisablePinForm((v) => !v);
                      setDisablePinSecret('');
                    }}
                    className="min-h-[40px] shrink-0 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    {showDisablePinForm ? 'Cancel' : 'Disable PIN'}
                  </button>
                )}
              </div>
              {currentUser.totpEnabled && showDisablePinForm && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = disablePinSecret.trim();
                    if (!trimmed) return;
                    const isPin = /^\d{6}$/.test(trimmed);
                    void handleUpdateSecurity({
                      disablePin: true,
                      currentPin: isPin ? trimmed : undefined,
                      currentPassword: !isPin ? trimmed : undefined,
                    });
                  }}
                  className="mt-2 flex flex-wrap gap-2"
                >
                  <input
                    type="password"
                    required
                    value={disablePinSecret}
                    onChange={(e) => setDisablePinSecret(e.target.value)}
                    placeholder="Enter current 6-digit PIN or account password"
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={loading || !disablePinSecret.trim()}
                    className="min-h-[38px] rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    Confirm Disable
                  </button>
                </form>
              )}
              {!currentUser.totpEnabled && (
                <div className="mt-2 flex gap-2">
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                    placeholder="Enter 6-digit PIN"
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={loading || pinInput.length !== 6}
                    onClick={() => handleUpdateSecurity({ enablePin: pinInput })}
                    className="min-h-[44px] rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Enable 2FA PIN
                  </button>
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                Receiving Payment Coordinates (Shown to Counterparties in Funded P2P Trades)
              </div>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  value={telebirr}
                  onChange={(e) => setTelebirr(e.target.value)}
                  placeholder="Telebirr (+251...)"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={cbeAccount}
                  onChange={(e) => setCbeAccount(e.target.value)}
                  placeholder="CBE Account #"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={abyssinia}
                  onChange={(e) => setAbyssinia(e.target.value)}
                  placeholder="Abyssinia #"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  Add Any Ethiopian Bank or Wallet (Dashen, Tsehay, Oromia, Coopbank, Awash, M-PESA &amp; more)
                </div>
                <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                  <select
                    value={selectedExtraRail}
                    onChange={(e) => setSelectedExtraRail(e.target.value as PaymentRail)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:w-56"
                  >
                    {ETHIOPIAN_PAYMENT_RAILS.map((rail) => (
                      <option key={rail} value={rail}>
                        {PAYMENT_RAIL_LABELS[rail]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={extraRailValue}
                    onChange={(e) => setExtraRailValue(e.target.value)}
                    placeholder="Account # or Mobile Wallet Phone"
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={loading || !extraRailValue.trim()}
                    onClick={() => {
                      const trimmed = extraRailValue.trim();
                      if (!trimmed) return;
                      const next: ReceivingRails = {
                        ...extraReceivingRails,
                        telebirr: telebirr.trim(),
                        cbeAccount: cbeAccount.trim(),
                        abyssinia: abyssinia.trim(),
                        otherBanks: { ...(extraReceivingRails.otherBanks || {}) },
                      };
                      if (selectedExtraRail === 'TELEBIRR') {
                        next.telebirr = trimmed;
                        setTelebirr(trimmed);
                      } else if (selectedExtraRail === 'CBE_TRANSFER') {
                        next.cbeAccount = trimmed;
                        setCbeAccount(trimmed);
                      } else if (selectedExtraRail === 'CBE_BIRR') {
                        next.cbeBirr = trimmed;
                      } else if (selectedExtraRail === 'ABYSSINIA') {
                        next.abyssinia = trimmed;
                        setAbyssinia(trimmed);
                      } else if (selectedExtraRail === 'DASHEN_AMOLE') {
                        next.dashen = trimmed;
                      } else if (selectedExtraRail === 'AWASH_BIRR') {
                        next.awash = trimmed;
                      } else if (selectedExtraRail === 'COOP_BANK') {
                        next.coopBank = trimmed;
                      } else if (selectedExtraRail === 'OROMIA_BANK') {
                        next.oromiaBank = trimmed;
                      } else if (selectedExtraRail === 'TSEHAY_BANK') {
                        next.tsehayBank = trimmed;
                      } else if (selectedExtraRail === 'MPESA_ETHIOPIA') {
                        next.mpesa = trimmed;
                      } else {
                        next.otherBanks![selectedExtraRail] = trimmed;
                      }
                      setExtraReceivingRails(next);
                      setExtraRailValue('');
                      handleUpdateSecurity({ receivingRails: next });
                    }}
                    className="min-h-[36px] rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Add &amp; Save
                  </button>
                </div>

                {formatReceivingRailsEntries({
                  ...extraReceivingRails,
                  telebirr: telebirr.trim(),
                  cbeAccount: cbeAccount.trim(),
                  abyssinia: abyssinia.trim(),
                }).length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {formatReceivingRailsEntries({
                      ...extraReceivingRails,
                      telebirr: telebirr.trim(),
                      cbeAccount: cbeAccount.trim(),
                      abyssinia: abyssinia.trim(),
                    }).map((item) => (
                      <span
                        key={item.railKey}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <span>
                          {item.label}: {item.value}
                        </span>
                        <button
                          type="button"
                          disabled={loading}
                          aria-label={`Remove ${item.label}`}
                          onClick={() => {
                            const next: ReceivingRails = {
                              ...extraReceivingRails,
                              telebirr: telebirr.trim(),
                              cbeAccount: cbeAccount.trim(),
                              abyssinia: abyssinia.trim(),
                              otherBanks: { ...(extraReceivingRails.otherBanks || {}) },
                            };
                            if (item.railKey === 'TELEBIRR') {
                              next.telebirr = '';
                              setTelebirr('');
                            } else if (item.railKey === 'CBE_TRANSFER') {
                              next.cbeAccount = '';
                              setCbeAccount('');
                            } else if (item.railKey === 'CBE_BIRR') {
                              next.cbeBirr = '';
                            } else if (item.railKey === 'ABYSSINIA') {
                              next.abyssinia = '';
                              setAbyssinia('');
                            } else if (item.railKey === 'DASHEN_AMOLE') {
                              next.dashen = '';
                            } else if (item.railKey === 'AWASH_BIRR') {
                              next.awash = '';
                            } else if (item.railKey === 'COOP_BANK') {
                              next.coopBank = '';
                            } else if (item.railKey === 'OROMIA_BANK') {
                              next.oromiaBank = '';
                            } else if (item.railKey === 'TSEHAY_BANK') {
                              next.tsehayBank = '';
                            } else if (item.railKey === 'MPESA_ETHIOPIA') {
                              next.mpesa = '';
                            } else {
                              next.otherBanks![item.railKey as PaymentRail] = '';
                            }
                            setExtraReceivingRails(next);
                            handleUpdateSecurity({ receivingRails: next });
                          }}
                          className="text-slate-400 hover:text-red-600"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={loading}
                onClick={() =>
                  handleUpdateSecurity({
                    receivingRails: {
                      ...extraReceivingRails,
                      telebirr: telebirr.trim(),
                      cbeAccount: cbeAccount.trim(),
                      abyssinia: abyssinia.trim(),
                    },
                  })
                }
                className="mt-2 min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Save Receiving Rails
              </button>
            </div>

            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                User Support &amp; Dispute Contact Data (Private — Support &amp; Admin Only)
              </div>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="Support Phone (+251...)"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={cityRegion}
                  onChange={(e) => setCityRegion(e.target.value)}
                  placeholder="City / Sub-city (e.g., Addis Ababa · Bole)"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={telegramHandle}
                  onChange={(e) => setTelegramHandle(e.target.value)}
                  placeholder="Telegram (@username)"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <div className="flex gap-1.5">
                  <select
                    value={idDocumentType}
                    onChange={(e) =>
                      setIdDocumentType(
                        e.target.value as 'FAYDA' | 'PASSPORT' | 'DRIVING_LICENSE' | 'KEBELE_ID' | 'OTHER'
                      )
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="FAYDA">Fayda</option>
                    <option value="KEBELE_ID">Kebele ID</option>
                    <option value="PASSPORT">Passport</option>
                    <option value="DRIVING_LICENSE">License</option>
                    <option value="OTHER">Other ID</option>
                  </select>
                  <input
                    type="text"
                    value={idNumberRef}
                    onChange={(e) => setIdNumberRef(e.target.value)}
                    placeholder="ID Ref #"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>
              <label className="mt-2 flex cursor-pointer items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                <input
                  type="checkbox"
                  checked={supportConsent}
                  onChange={(e) => setSupportConsent(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-700"
                />
                <span>Allow Ethio-Escrow operator support to contact me on these channels for order help.</span>
              </label>
              <button
                type="button"
                disabled={loading}
                onClick={() =>
                  handleUpdateSecurity({
                    supportProfile: {
                      phoneNumber: phoneNumber.trim(),
                      cityRegion: cityRegion.trim(),
                      telegramHandle: telegramHandle.trim(),
                      idDocumentType,
                      idNumberRef: idNumberRef.trim(),
                      supportConsent,
                    },
                  })
                }
                className="mt-2 min-h-[38px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Save Support Data
              </button>
            </div>

            {allowSandboxDemo && (
              <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Switch Workspace Role (Preview Mode)
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleSandbox('CLIENT')}
                    className="min-h-[44px] rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Client / Buyer
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleSandbox('MERCHANT')}
                    className="min-h-[44px] rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    P2P Merchant
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleSandbox('ARBITRATOR')}
                    className="min-h-[44px] rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Arbitrator
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              {onOpenAccountDeletion ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAccountDeletion();
                  }}
                  className="text-xs font-medium text-slate-500 underline-offset-2 hover:text-red-700 hover:underline dark:text-slate-400 dark:hover:text-red-400"
                >
                  Delete Account &amp; Data
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => {
                  onSignOut();
                  onClose();
                }}
                className="min-h-[44px] rounded-lg border border-red-200 px-4 py-2 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:text-red-300 dark:hover:bg-red-950/40"
              >
                Sign Out
              </button>
            </div>
          </div>
        ) : !isInstalledApp ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-xs leading-relaxed text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <Smartphone className="h-4 w-4 text-amber-700 dark:text-amber-400" />
                No Web Version Exists
              </div>
              <p className="mt-1.5">
                Ethio-Escrow has <strong>no web version</strong> and never operates inside a browser tab.
                Download and open the installed app on your <strong>phone or laptop</strong> to use this service.
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Open Inside Downloaded Device App to Continue
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                <li>
                  <strong>Android Phone:</strong> Install the Android app (or Chrome menu -&gt; <em>Install app</em>), then open the Home Screen icon.
                </li>
                <li>
                  <strong>iPhone / iPad:</strong> Safari -&gt; <strong>Share</strong> -&gt; <strong>Add to Home Screen</strong>, then launch the installed app.
                </li>
                <li>
                  <strong>Laptop (Windows / Mac / Linux):</strong> Install the Laptop Desktop App and launch from your Desktop or Applications menu.
                </li>
              </ul>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              <Download className="h-4 w-4" />
              {isInstallable ? 'Return to App Installer' : 'View Device Download Steps'}
            </button>
          </div>
        ) : (
          <div className="mt-4">
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setError(null);
                  setNotice(null);
                }}
                className={`min-h-[40px] rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                  tab === 'login'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('register');
                  setError(null);
                  setNotice(null);
                }}
                className={`min-h-[40px] rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                  tab === 'register'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Create Account
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('recover');
                  setError(null);
                  setNotice(null);
                }}
                className={`min-h-[40px] rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                  tab === 'recover'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Recover
              </button>
            </div>

            {tab === 'login' ? (
              <form onSubmit={handleLogin} className="mt-4 space-y-3">
                {lostPhoneHint && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2.5 text-xs text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-100">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <Smartphone className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                      <span>Moving From an Old or Lost Phone</span>
                    </div>
                    <p className="mt-1 text-[11px] text-emerald-900/85 dark:text-emerald-200/85">
                      Sign in below with your email/phone and password. Your account moves straight to this phone and your old phone is signed out automatically.
                    </p>
                  </div>
                )}
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Email or Ethiopian Phone (+251...)
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setTab('recover');
                        setLookupInput(identifier);
                        autoLookedUpRef.current = false;
                        setError(null);
                        setNotice(null);
                      }}
                      className="text-[11px] font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      Forgot email / phone?
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="name@company.et or +251911..."
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setTab('recover');
                        setLookupInput(identifier);
                        autoLookedUpRef.current = false;
                        setError(null);
                        setNotice(null);
                      }}
                      className="text-[11px] font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                {needsNewDevicePin && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40">
                    <label className="block text-xs font-semibold text-amber-950 dark:text-amber-100">
                      6-Digit Security PIN (New Phone Check)
                    </label>
                    <p className="mt-0.5 text-[11px] text-amber-900/80 dark:text-amber-200/80">
                      Enter your 6-digit PIN to move your account to this phone and sign out the old one.
                    </p>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={loginPin}
                      onChange={(e) => setLoginPin(e.target.value.replace(/\D/g, ''))}
                      placeholder="6-digit PIN"
                      className="mt-2 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 font-mono text-sm tracking-widest text-slate-900 dark:border-amber-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                )}
                <button
                  type="submit"
                  disabled={loading || (needsNewDevicePin && loginPin.length !== 6)}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <KeyRound className="h-4 w-4" />
                  {loading
                    ? 'Verifying...'
                    : needsNewDevicePin || lostPhoneHint
                    ? 'Move Account & Sign In Here'
                    : 'Sign In Securely'}
                </button>
                <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTab('recover');
                      setLookupInput(identifier);
                      autoLookedUpRef.current = false;
                      setError(null);
                      setNotice(null);
                    }}
                    className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300"
                  >
                    Forgot Email / Phone?
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTab('recover');
                      setLookupInput(identifier);
                      autoLookedUpRef.current = false;
                      setError(null);
                      setNotice(null);
                    }}
                    className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200"
                  >
                    Forgot Password?
                  </button>
                </div>
                {!lostPhoneHint && (
                  <button
                    type="button"
                    onClick={() => {
                      setLostPhoneHint(true);
                      setError(null);
                      setNotice(null);
                    }}
                    className="flex min-h-[36px] w-full items-center justify-center gap-1.5 text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    Lost your old phone? Sign in here to sign it out
                  </button>
                )}
                <p className="text-center text-[11px] text-slate-500 dark:text-slate-400">
                  Signing in on a new phone automatically signs out your old phone. On the same phone, you stay signed in until you tap Sign Out.
                </p>
              </form>
            ) : tab === 'recover' ? (
              <div className="mt-4 space-y-4">
                <form onSubmit={handleLookupAccount} className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/40">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    <LifeBuoy className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                    Step 1 · Find My Account Automatically
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Forgot your email or phone? Leave the box blank to check this device, or type a phone number/email hint.
                  </p>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="text"
                      value={lookupInput}
                      onChange={(e) => setLookupInput(e.target.value)}
                      placeholder="Optional email or phone (+251...)"
                      className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={loading}
                      className="min-h-[38px] rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      {loading ? 'Checking...' : 'Check My Account'}
                    </button>
                  </div>
                </form>

                {lookupResult && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-100">
                    <p className="font-medium">{lookupResult.message}</p>
                    {lookupResult.found && (
                      <div className="mt-2 space-y-1 text-[11px] text-emerald-900/90 dark:text-emerald-200/90">
                        {lookupResult.maskedIdentifier && (
                          <div>
                            Account hint: <strong className="font-mono">{lookupResult.maskedIdentifier}</strong>
                          </div>
                        )}
                        {lookupResult.fullNameHint && (
                          <div>
                            Name hint: <strong>{lookupResult.fullNameHint}</strong>
                          </div>
                        )}
                        <div>
                          Status:{' '}
                          <strong>
                            {lookupResult.isIncompleteSetup
                              ? 'Unfinished empty setup (safe to recover or restart)'
                              : 'Active account (protected)'}
                          </strong>
                        </div>
                      </div>
                    )}
                    {lookupResult.canReleaseEmptySetup && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={handleReleaseEmptySetup}
                        className="mt-3 min-h-[38px] rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-50 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200"
                      >
                        Clear Empty Setup &amp; Start Fresh
                      </button>
                    )}
                  </div>
                )}

                <form onSubmit={handleResetPassword} className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-950/60">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Step 2 · Reset Password &amp; Sign Back In
                  </div>
                  <div className={`grid gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800 ${telegramEnabled || lookupResult?.hasTelegramLinked ? 'grid-cols-3' : 'grid-cols-2'}`}>
                    <button
                      type="button"
                      onClick={() => setResetMode('SAME_DEVICE')}
                      className={`min-h-[34px] rounded-md px-2 text-[11px] font-semibold ${
                        resetMode === 'SAME_DEVICE'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Same Phone
                    </button>
                    {(telegramEnabled || lookupResult?.hasTelegramLinked) && (
                      <button
                        type="button"
                        onClick={() => setResetMode('TELEGRAM_OTP')}
                        className={`min-h-[34px] rounded-md px-2 text-[11px] font-semibold ${
                          resetMode === 'TELEGRAM_OTP'
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Telegram Code
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setResetMode('RECOVERY_CODE')}
                      className={`min-h-[34px] rounded-md px-2 text-[11px] font-semibold ${
                        resetMode === 'RECOVERY_CODE'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Backup Code
                    </button>
                  </div>

                  {resetMode === 'SAME_DEVICE' ? (
                    <>
                      <input
                        type="text"
                        required
                        value={resetFullName}
                        onChange={(e) => setResetFullName(e.target.value)}
                        placeholder="Exact full name on this account"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                      {lookupResult?.hasPin && (
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={6}
                          required
                          value={resetPin}
                          onChange={(e) => setResetPin(e.target.value.replace(/\D/g, ''))}
                          placeholder="Your 6-digit security PIN"
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      )}
                    </>
                  ) : resetMode === 'TELEGRAM_OTP' ? (
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled={loading || telegramCooldown > 0}
                        onClick={handleSendTelegramOtp}
                        className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-700 dark:bg-sky-950/40 dark:text-sky-200"
                      >
                        <Send className="h-3.5 w-3.5" />
                        {telegramCooldown > 0
                          ? `Resend Code in ${telegramCooldown}s`
                          : 'Send 6-Digit Code to Telegram'}
                      </button>
                      {telegramOtpHint && (
                        <p className="rounded-md bg-sky-50 px-2.5 py-1.5 text-[11px] text-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
                          {telegramOtpHint}
                        </p>
                      )}
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={resetTelegramOtp}
                        onChange={(e) => setResetTelegramOtp(e.target.value.replace(/\D/g, ''))}
                        placeholder="Enter 6-digit Telegram code"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tracking-widest text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  ) : (
                    <input
                      type="text"
                      required
                      value={resetRecoveryCode}
                      onChange={(e) => setResetRecoveryCode(e.target.value.toUpperCase())}
                      placeholder="Backup code (EE-XXXX-XXXX-XXXX)"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs uppercase text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  )}

                  <input
                    type="password"
                    required
                    minLength={8}
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    placeholder="New password (at least 8 characters)"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />

                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    For your safety, strangers on a different phone can never reset your password without your Telegram code or Backup Recovery Code.
                  </p>

                  <button
                    type="submit"
                    disabled={loading}
                    className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <KeyRound className="h-4 w-4" />
                    {loading ? 'Updating password...' : 'Reset Password & Sign In'}
                  </button>
                </form>
              </div>
            ) : (
              <form onSubmit={handleRegister} className="mt-4 space-y-3">
                {emptySetupConflict && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                    <div className="font-semibold">Unfinished Empty Sign-Up Found</div>
                    <p className="mt-1">
                      This phone has an empty unfinished setup
                      {emptySetupConflict.maskedIdentifier ? ` (${emptySetupConflict.maskedIdentifier})` : ''} with no
                      balance, bank, or trades. Choose the easiest option below:
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => submitRegister(true)}
                        className="min-h-[38px] rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                      >
                        Release Empty Setup &amp; Start Fresh
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTab('recover');
                          setError(null);
                          void handleLookupAccount();
                        }}
                        className="min-h-[38px] rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200"
                      >
                        Recover Existing Setup
                      </button>
                    </div>
                  </div>
                )}

                {existingAccountConflict && !emptySetupConflict && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-100">
                    <div className="font-semibold">Already have an account here?</div>
                    <p className="mt-1">
                      If that account
                      {existingAccountConflict.maskedIdentifier ? ` (${existingAccountConflict.maskedIdentifier})` : ''}{' '}
                      is yours, you do not need to create a new account. Sign in with your password to move your account here and automatically sign out your old phone.
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setExistingAccountConflict(null);
                          setError(null);
                          setNotice(null);
                          setLostPhoneHint(true);
                          setNeedsNewDevicePin(false);
                          setLoginPin('');
                          setTab('login');
                        }}
                        className="min-h-[38px] rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                      >
                        Sign In &amp; Move From Old Phone
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setExistingAccountConflict(null);
                          setError(null);
                          setLookupInput(identifier);
                          autoLookedUpRef.current = false;
                          setTab('recover');
                        }}
                        className="min-h-[38px] rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-200"
                      >
                        Forgot Password? Recover
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/30">
                  <span className="text-emerald-950 dark:text-emerald-100">
                    Lost your old phone or already joined?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setLostPhoneHint(true);
                      setError(null);
                      setNotice(null);
                      setTab('login');
                    }}
                    className="font-semibold text-emerald-800 underline underline-offset-2 hover:text-emerald-950 dark:text-emerald-300"
                  >
                    Sign in &amp; move here
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Your Name
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Abebe Bikila"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Phone Number or Email
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setTab('recover');
                        setLookupInput(identifier);
                        autoLookedUpRef.current = false;
                        setError(null);
                        setNotice(null);
                      }}
                      className="text-[11px] font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      Forgot email / phone?
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="+251911... or name@email.com"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Password (at least 8 characters)
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setTab('recover');
                        setLookupInput(identifier);
                        autoLookedUpRef.current = false;
                        setError(null);
                        setNotice(null);
                      }}
                      className="text-[11px] font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    How will you use the app?
                  </label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as 'TRADER' | 'MERCHANT')}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="TRADER">Buy &amp; Sell Crypto (Most People)</option>
                    <option value="MERCHANT">Post My Own Offers</option>
                  </select>
                </div>

                <p className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                  <strong>Safe one-account protection:</strong> Real accounts, bank/Telebirr numbers, and IDs stay locked
                  to one person so scammers cannot fake profiles. Stopped halfway before adding anything? You can recover
                  or restart anytime in one tap.
                </p>

                <div>
                  <button
                    type="button"
                    onClick={() => setShowOptionalContact((v) => !v)}
                    className="text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    {showOptionalContact
                      ? 'Hide extra contact details'
                      : 'Add contact details for faster help (optional)'}
                  </button>
                  {showOptionalContact && (
                    <div className="mt-2 grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 dark:border-slate-700 dark:bg-slate-800/40">
                      <input
                        type="text"
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value)}
                        placeholder="Phone (+251 9...)"
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        value={cityRegion}
                        onChange={(e) => setCityRegion(e.target.value)}
                        placeholder="City"
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        value={telegramHandle}
                        onChange={(e) => setTelegramHandle(e.target.value)}
                        placeholder="Telegram (@username)"
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        value={idNumberRef}
                        onChange={(e) => setIdNumberRef(e.target.value)}
                        placeholder="ID number (optional)"
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <UserPlus className="h-4 w-4" />
                  {loading ? 'Creating account...' : 'Create Free Account'}
                </button>
                <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTab('recover');
                      setLookupInput(identifier);
                      autoLookedUpRef.current = false;
                      setError(null);
                      setNotice(null);
                    }}
                    className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300"
                  >
                    Forgot Email / Phone?
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTab('recover');
                      setLookupInput(identifier);
                      autoLookedUpRef.current = false;
                      setError(null);
                      setNotice(null);
                    }}
                    className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200"
                  >
                    Forgot Password?
                  </button>
                </div>
              </form>
            )}

            {allowSandboxDemo && (
              <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                  Instant Preview Roles (Full API &amp; Escrow Workflow)
                </div>
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleSandbox('CLIENT')}
                    className="min-h-[44px] rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Trader / Buyer
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleSandbox('MERCHANT')}
                    className="min-h-[44px] rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    P2P Merchant
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleSandbox('ARBITRATOR')}
                    className="min-h-[44px] rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Arbitrator
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
