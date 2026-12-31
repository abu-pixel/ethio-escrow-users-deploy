import React, { useState } from 'react';
import { HelpCircle, Lock, ShieldCheck, Trash2, X } from 'lucide-react';
import { escrowApi } from '../lib/api.ts';
import type { UserProfile } from '../types/escrow.ts';

export type LegalSectionTab = 'privacy' | 'terms' | 'support' | 'delete';

interface LegalSupportModalProps {
  isOpen: boolean;
  initialTab: LegalSectionTab;
  onClose: () => void;
  user: UserProfile | null;
  token: string | null;
  onRequireAuth: () => void;
  onAccountDeleted: () => void;
  inAppFeeRate?: number;
  externalFeeRate?: number;
}

export const LegalSupportModal: React.FC<LegalSupportModalProps> = ({
  isOpen,
  initialTab,
  onClose,
  user,
  token,
  onRequireAuth,
  onAccountDeleted,
  inAppFeeRate,
  externalFeeRate,
}) => {
  const inAppFeePct = Number(((inAppFeeRate ?? 0.01) * 100).toFixed(2));
  const externalFeePct = Number(((externalFeeRate ?? 0.06) * 100).toFixed(2));
  const [tab, setTab] = useState<LegalSectionTab>(initialTab);
  const [confirmWord, setConfirmWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  React.useEffect(() => {
    setTab(initialTab);
    setError(null);
    setSuccess(null);
    setConfirmWord('');
  }, [initialTab, isOpen]);

  if (!isOpen) return null;

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || confirmWord.trim().toUpperCase() !== 'DELETE') return;
    setBusy(true);
    setError(null);
    try {
      await escrowApi.deleteAccount(token);
      setSuccess('Your account and personal support data have been permanently deleted.');
      onAccountDeleted();
      setTimeout(() => onClose(), 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete account.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
    >
      <div className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-800 dark:bg-slate-900 sm:p-6">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <h2
              id="legal-modal-title"
              className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              Privacy, Safety Rules &amp; Support
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Clear trade rules, how your data is protected, how to get help, and how to delete your account anytime.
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

        <div className="mt-4 flex flex-wrap gap-1.5 border-b border-slate-200 pb-3 dark:border-slate-800">
          {(
            [
              { id: 'privacy', label: 'Privacy & Data Safety' },
              { id: 'terms', label: 'Anti-Scam & Escrow Terms' },
              { id: 'support', label: 'Support & Disputes' },
              { id: 'delete', label: 'Delete Account' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setError(null);
              }}
              className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === item.id
                  ? 'bg-emerald-700 text-white'
                  : 'border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="mt-4 space-y-4 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
          {tab === 'privacy' && (
            <>
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                <Lock className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                Privacy Policy &amp; Data Safety Summary
              </div>
              <p>
                <strong>What We Collect:</strong> Ethio-Escrow collects your full name, sign-in email or +251 phone
                number, scrambled password lock, optional contact details (phone, Telegram, city, and ID reference if you
                become a verified merchant), your receiving bank accounts (Telebirr, CBE, Abyssinia, and more), and your
                trade records so your money stays safe.
              </p>
              <p>
                <strong>How Your Data Is Protected:</strong> Your password, 6-digit safety PIN, and Backup Recovery Code
                are locked with strong one-way scrambling so nobody can read them. Your sign-in session stays saved on
                your own device so you do not get unexpectedly signed out, and every request is checked against the
                server so resetting your password or moving phones signs out old devices immediately. Your private
                support details are only visible to you and the app owner when you need help with a trade.
              </p>
              <p>
                <strong>No Ad Tracking or Selling:</strong> Ethio-Escrow never sells your personal information or shares
                it with advertising companies.
              </p>
            </>
          )}

          {tab === 'terms' && (
            <>
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                Anti-Scam Rules &amp; Safe Trade Terms
              </div>
              <ul className="list-disc space-y-1.5 pl-4">
                <li>
                  <strong>Locked Trade Terms:</strong> Once a trade starts, its price, amount, parties, and rules are
                  sealed automatically. Nobody can secretly change the agreement later.
                </li>
                <li>
                  <strong>Single-Use Bank &amp; Transfer Receipts:</strong> The same Telebirr/CBE reference number or
                  crypto receipt cannot be used twice on different trades.
                </li>
                <li>
                  <strong>Never Trade Outside the App:</strong> Never release crypto if someone asks you to cancel the
                  trade or sends you screenshots on Telegram or WhatsApp. Tap{' '}
                  <strong>Report Scam / Freeze</strong> immediately to keep your money locked.
                </li>
                <li>
                  <strong>Clear Fees Before You Confirm:</strong> In-app trades and member transfers charge{' '}
                  <strong>{inAppFeePct}%</strong>, sending crypto out to outside apps (such as Bybit, Binance, or MEXC)
                  charges <strong>{externalFeePct}%</strong> plus a small per-network gas fee (varies by chain — Base and
                  Polygon are lowest), and bringing crypto in is <strong>0%</strong> (always shown before you tap
                  confirm). Rates are managed transparently and any change is shown live before you confirm a trade or
                  withdrawal. External transactions may be delayed up to <strong>48 hours</strong> for security review and
                  processing.
                </li>
              </ul>
            </>
          )}

          {tab === 'support' && (
            <>
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                <HelpCircle className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                Quick Support Steps
              </div>
              <p>
                If the other person delays payment, enters a wrong Telebirr/CBE reference, or asks you to release early:
              </p>
              <ol className="list-decimal space-y-1.5 pl-4">
                <li>Open your trade in <strong>My Trades</strong>.</li>
                <li>Tap <strong>Report Scam / Freeze</strong> or <strong>Pause for Help</strong> to lock the money right away.</li>
                <li>Post your bank transfer reference, SMS confirmation, or proof inside the trade chat.</li>
                <li>Our support team reviews the saved record from both sides and sends the money fairly.</li>
              </ol>
              <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] dark:border-slate-700 dark:bg-slate-800/50">
                Tip: Forgot your email or password? Open <strong>Sign In → Forgot email, phone, or password?</strong> to
                recover automatically on this phone or with your Backup Recovery Code—no waiting needed. Most other
                questions are answered in seconds inside <strong>Help → Quick Fix &amp; Help</strong>.
              </p>
            </>
          )}

          {tab === 'delete' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 font-semibold text-red-700 dark:text-red-400">
                <Trash2 className="h-4 w-4" />
                Self-Service Account &amp; Data Deletion
              </div>
              <p>
                In compliance with global mobile app store and privacy standards, you can permanently erase your account
                and personal support data. For financial safety, deletion is blocked while you have active/disputed
                escrows or unclaimed vault balances—withdraw or finalize all escrows first.
              </p>
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                  {error}
                </div>
              )}
              {success && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                  {success}
                </div>
              )}
              {!user || !token ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onRequireAuth();
                  }}
                  className="min-h-[42px] rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  Sign In to Delete Account
                </button>
              ) : (
                <form onSubmit={handleDeleteAccount} className="space-y-2.5">
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    Signed in as <strong>{user.fullName}</strong> ({user.identifier}). Type{' '}
                    <span className="font-mono font-bold">DELETE</span> to permanently remove your account.
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={confirmWord}
                      onChange={(e) => setConfirmWord(e.target.value)}
                      placeholder="Type DELETE to confirm"
                      className="min-h-[40px] flex-1 rounded-lg border border-red-200 bg-white px-3 font-mono text-xs dark:border-red-900/60 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={busy || confirmWord.trim().toUpperCase() !== 'DELETE'}
                      className="min-h-[40px] rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      {busy ? 'Deleting...' : 'Permanently Delete Account'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
