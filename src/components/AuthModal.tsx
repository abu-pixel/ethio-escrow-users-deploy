import React, { useState } from 'react';
import { Check, CheckCircle2, Copy, Download, ExternalLink, KeyRound, LifeBuoy, RefreshCw, Send, ShieldCheck, Smartphone, UserPlus, Wallet, X } from 'lucide-react';
import { ApiError, escrowApi } from '../lib/api.ts';
import {
  connectWalletProvider,
  getMobileWalletDeepLinks,
  signOwnershipChallenge,
} from '../lib/web3.ts';
import {
  ETHIOPIAN_PAYMENT_RAILS,
  formatReceivingRailsEntries,
  PAYMENT_RAIL_LABELS,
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
  onAuthenticated: (token: string, user: UserProfile, recoveryCode?: string) => void;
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

  // Recovery & abandoned unfinished setup state
  const [emptySetupConflict, setEmptySetupConflict] = useState<{
    maskedIdentifier?: string;
    fullNameHint?: string;
  } | null>(null);
  const [existingAccountConflict, setExistingAccountConflict] = useState<{
    maskedIdentifier?: string;
  } | null>(null);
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
      return;
    }
    setError(null);
    setNotice(null);
    setEmptySetupConflict(null);
    setExistingAccountConflict(null);
    void escrowApi
      .getTelegramStatus()
      .then((res) => setTelegramEnabled(Boolean(res?.enabled)))
      .catch(() => undefined);
  }, [isOpen]);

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
    setLoading(true);
    try {
      const res = await escrowApi.login({ identifier, password });
      onAuthenticated(res.token, res.user);
      onClose();
    } catch (err) {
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
      setNotice('Account security & payout coordinates updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update security settings');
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
      setNotice(`Cryptographically verified wallet ${res.user.walletAddress}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect wallet');
    } finally {
      setLoading(false);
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

  const mobileWalletLinks =
    typeof window !== 'undefined' ? getMobileWalletDeepLinks(window.location.href) : [];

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
                ? 'Manage your bank details and safety PIN for P2P trading.'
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
                {currentUser.identifier} · Role: {currentUser.role} · KYC Tier {currentUser.kycTier}
              </div>
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-slate-600 dark:text-slate-300">
                <span className="break-all">Vault Address: {currentUser.walletAddress}</span>
                {currentUser.walletVerified && (
                  <span className="inline-flex items-center gap-1 font-sans text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Verified Owner
                  </span>
                )}
              </div>
              <div className="pt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleConnectAndVerifyWallet}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950"
                >
                  <Wallet className="h-3.5 w-3.5" />
                  Connect &amp; Verify Web3 Wallet
                </button>
              </div>
              {typeof window !== 'undefined' &&
                !(window as unknown as { ethereum?: unknown }).ethereum && (
                  <div className="pt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>On mobile without browser wallet?</span>
                    {mobileWalletLinks.map((lnk) => (
                      <a
                        key={lnk.label}
                        href={lnk.href}
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                      >
                        {lnk.label}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ))}
                  </div>
                )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Verification Level (KYC Tier)
              </label>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {([0, 1] as const).map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    disabled={loading}
                    onClick={() => handleUpdateSecurity({ kycTier: tier })}
                    className={`min-h-[44px] rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                      currentUser.kycTier === tier
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    Tier {tier}
                  </button>
                ))}
                <div
                  className={`flex min-h-[44px] items-center justify-center rounded-lg border px-3 py-2 text-xs font-medium ${
                    currentUser.kycTier === 2
                      ? 'border-emerald-700 bg-emerald-700 text-white'
                      : 'border-slate-200 bg-slate-100 text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400'
                  }`}
                >
                  {currentUser.kycTier === 2 ? 'Tier 2 Verified' : 'Tier 2 (Admin Only)'}
                </div>
              </div>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                Level 1 unlocks Buy &amp; Sell right away. Level 2 merchant badges are approved by Admin.
              </p>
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

            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                    6-Digit Release Security PIN (2FA Step-Up)
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {currentUser.totpEnabled
                      ? 'Enabled: required before releasing funds.'
                      : 'Optional extra gate before releasing locked escrow funds.'}
                  </div>
                </div>
                {currentUser.totpEnabled && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleUpdateSecurity({ disablePin: true })}
                    className="min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Disable PIN
                  </button>
                )}
              </div>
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
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Email or Ethiopian Phone (+251...)
                  </label>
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <KeyRound className="h-4 w-4" />
                  {loading ? 'Verifying...' : 'Sign In Securely'}
                </button>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setTab('recover');
                      setLookupInput(identifier);
                      setError(null);
                      setNotice(null);
                    }}
                    className="font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    Forgot email, phone, or password?
                  </button>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    You stay signed in until you sign out.
                  </span>
                </div>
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
                      is yours and you forgot your email or password, you can get back in automatically right now.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setExistingAccountConflict(null);
                        setError(null);
                        setLookupInput(identifier);
                        autoLookedUpRef.current = false;
                        setTab('recover');
                      }}
                      className="mt-2.5 min-h-[38px] rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      Recover My Existing Account
                    </button>
                  </div>
                )}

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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Phone Number or Email
                  </label>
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Password (at least 8 characters)
                  </label>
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
