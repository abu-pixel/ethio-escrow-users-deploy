import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FileCode2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { computeTermsSha256, escrowApi } from '../lib/api.ts';
import type {
  EscrowOrder,
  PaymentCapabilities,
  SmsBridgeEvent,
  UserProfile,
} from '../types/escrow.ts';

interface SecurityViewProps {
  user: UserProfile | null;
  token: string | null;
  escrows: EscrowOrder[];
  paymentConfig: PaymentCapabilities | null;
  onRequireAuth: () => void;
  onEscrowUpdated: (escrow: EscrowOrder) => void;
}

const SOLIDITY_PREVIEW = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

contract EthioEscrowVault is ReentrancyGuard, AccessControl, Pausable {
    using SafeERC20 for IERC20;
    bytes32 public constant ARBITRATOR_ROLE = keccak256("ARBITRATOR_ROLE");
    uint16 public constant MAX_FEE_BPS = 250; // Hard 2.50% ceiling
    uint16 public constant BPS_DENOMINATOR = 10_000;

    enum EscrowType { UNIVERSAL_NICHE, P2P_CRYPTO }
    enum EscrowState { NONE, FUNDED, PROOF_SUBMITTED, DISPUTED, COMPLETED, REFUNDED }

    mapping(address => mapping(address => uint256)) public claimableBalances;
    // Full source located in /contracts/EthioEscrowVault.sol
}`;

const SMS_PAYLOAD_TEMPLATE = `{
  "smsText": "[msg]",
  "from": "[from]"
}`;

export const SecurityView: React.FC<SecurityViewProps> = ({
  user,
  token,
  escrows = [],
  paymentConfig,
  onRequireAuth,
  onEscrowUpdated,
}) => {
  const [title, setTitle] = useState('Bole Logistics ERP — Milestone 2 Delivery');
  const [niche, setNiche] = useState('FREELANCE_SOFTWARE');
  const [currency, setCurrency] = useState('ETB');
  const [amount, setAmount] = useState('85000');
  const [buyerId, setBuyerId] = useState('usr_client_selam');
  const [sellerId, setSellerId] = useState('usr_dev_dawit');
  const [deliverable, setDeliverable] = useState(
    'Full-stack logistics portal milestone 2 with automated invoicing'
  );
  const [computedHash, setComputedHash] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Android SMS-Forwarder Solo Automation state
  const [bridgeEvents, setBridgeEvents] = useState<SmsBridgeEvent[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [selectedEscrowId, setSelectedEscrowId] = useState<string>('');
  const [simSender, setSimSender] = useState('Telebirr (127)');
  const [simSmsText, setSimSmsText] = useState('');
  const [simBusy, setSimBusy] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [simSuccess, setSimSuccess] = useState<string | null>(null);

  const webhookUrl = useMemo(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}/api/webhooks/etb-sms`;
    }
    return '/api/webhooks/etb-sms';
  }, []);

  const awaitingEtbEscrows = useMemo(() => {
    if (!user || !Array.isArray(escrows)) return [];
    return escrows.filter((e) => {
      const canAct = user.role === 'ARBITRATOR' || e.sellerId === user.id;
      if (!canAct) return false;
      const isP2PAwaiting = e.nicheCategory === 'P2P_CRYPTO_EXCHANGE' && e.status === 'FUNDED';
      const isUniversalEtbAwaiting = e.currency === 'ETB' && e.status === 'CREATED';
      return isP2PAwaiting || isUniversalEtbAwaiting;
    });
  }, [escrows, user]);

  useEffect(() => {
    if (awaitingEtbEscrows.length > 0 && !awaitingEtbEscrows.some((e) => e.id === selectedEscrowId)) {
      setSelectedEscrowId(awaitingEtbEscrows[0].id);
    }
  }, [awaitingEtbEscrows, selectedEscrowId]);

  const loadEvents = useCallback(async () => {
    if (!token) {
      setBridgeEvents([]);
      return;
    }
    setLoadingEvents(true);
    try {
      const res = await escrowApi.getSmsBridgeEvents(token);
      setBridgeEvents(Array.isArray(res?.events) ? res.events : []);
    } catch {
      // Keep previous list on transient failure
    } finally {
      setLoadingEvents(false);
    }
  }, [token]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
  };

  const fillSampleSms = (rail: 'TELEBIRR' | 'CBE') => {
    const target = awaitingEtbEscrows.find((e) => e.id === selectedEscrowId) || awaitingEtbEscrows[0];
    if (!target) return;
    const expectedEtb =
      target.nicheCategory === 'P2P_CRYPTO_EXCHANGE'
        ? Number((target.fiatEquivalentEtb || 0).toFixed(2))
        : Number((target.amount + target.feeAmount).toFixed(2));
    const memo = target.etbPaymentMemo || target.id;
    const randomCode = Math.random().toString(36).slice(2, 7).toUpperCase();

    if (rail === 'TELEBIRR') {
      setSimSender('Telebirr (127)');
      setSimSmsText(
        `Dear Customer, you have received ETB ${expectedEtb.toFixed(2)} from Selam Tadesse. Memo: ${memo}. Your transaction number is TB${randomCode}91X.`
      );
    } else {
      setSimSender('CBE');
      setSimSmsText(
        `Dear Customer, your Account 1000***1843 has been Credited with ETB ${expectedEtb.toFixed(2)}. Remark: ${memo}. Ref: FT2634${randomCode}.`
      );
    }
    setSimError(null);
    setSimSuccess(null);
  };

  const handleSimulateSms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !simSmsText.trim()) return;
    setSimBusy(true);
    setSimError(null);
    setSimSuccess(null);
    try {
      const res = await escrowApi.testSmsBridge(token, {
        smsText: simSmsText.trim(),
        sender: simSender.trim() || undefined,
        escrowId: selectedEscrowId || undefined,
      });
      onEscrowUpdated(res.escrow);
      setSimSuccess(
        `Auto-verified ${res.escrow.id} (${res.escrow.status}) with TX ${res.reference} for ${res.amountEtb.toLocaleString()} ETB.`
      );
      setSimSmsText('');
      loadEvents();
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'SMS bridge test failed');
      loadEvents();
    } finally {
      setSimBusy(false);
    }
  };

  const handleCompute = async (e: React.FormEvent) => {
    e.preventDefault();
    const digest = await computeTermsSha256({
      title,
      nicheCategory: niche,
      terms: { deliverable },
      currency,
      amount: Number(amount) || 0,
      buyerId,
      sellerId,
    });
    setComputedHash(digest);
  };

  return (
    <div className="space-y-8">
      <section className="border-b border-slate-200 pb-6 dark:border-slate-800">
        <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
          Defense-in-Depth Architecture &amp; Solo Automation
        </p>
        <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Cryptographic Escrow Guarantees &amp; Android SMS Bridge
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
          Ethio-Escrow isolates value custody from coordination logic and lets solo operators auto-verify incoming
          Telebirr and CBE bank alerts directly from an Android phone without any merchant license.
        </p>
      </section>

      {/* Android SMS-Forwarder Solo Automation Panel */}
      <section className="space-y-6 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Smartphone className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
              Android SMS-Forwarder Auto-Verification Bridge
            </div>
            <p className="mt-1 max-w-2xl text-xs text-slate-600 dark:text-slate-400">
              Forward incoming Telebirr (<span className="font-mono">127</span>) and CBE SMS alerts from your receiving
              Android 8+ phone straight to this webhook. Matching memo codes (<span className="font-mono">EE-XXXX-XXXX</span>)
              and full ETB amounts advance escrows automatically without manual pasting.
            </p>
          </div>
          <div className="text-right text-xs">
            <div className="text-slate-500 dark:text-slate-400">Bridge Secret Status</div>
            <div
              className={`mt-0.5 font-semibold ${
                paymentConfig?.smsWebhookConfigured
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {paymentConfig?.smsWebhookConfigured
                ? 'Active · ETHIO_ESCROW_WEBHOOK_SECRET Set'
                : 'Ephemeral Dev Secret · Set ETHIO_ESCROW_WEBHOOK_SECRET'}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Endpoint, Headers & Android Setup */}
          <div className="space-y-4 lg:col-span-6">
            <div>
              <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                <span>1. Webhook POST URL</span>
                <button
                  type="button"
                  onClick={() => copyText('url', webhookUrl)}
                  className="inline-flex items-center gap-1 text-emerald-700 hover:underline dark:text-emerald-400"
                >
                  {copiedKey === 'url' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedKey === 'url' ? 'Copied' : 'Copy URL'}
                </button>
              </div>
              <div className="mt-1 break-all rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
                {webhookUrl}
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                2. Authentication Header (Choose Either)
              </div>
              <div className="mt-1 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-700 dark:bg-slate-950">
                <div className="font-mono text-[11px] text-slate-800 dark:text-slate-200">
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">Option A (SMS Forwarder / MacroDroid):</span>{' '}
                  X-Ethio-Secret: &lt;your ETHIO_ESCROW_WEBHOOK_SECRET&gt;
                </div>
                <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">Option B (Tasker / Termux HMAC):</span>{' '}
                  X-Ethio-Signature: &lt;HMAC-SHA256 hex of raw JSON body&gt;
                </div>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                <span>3. JSON Body Template (SMS Forwarder / MacroDroid)</span>
                <button
                  type="button"
                  onClick={() => copyText('tpl', SMS_PAYLOAD_TEMPLATE)}
                  className="inline-flex items-center gap-1 text-emerald-700 hover:underline dark:text-emerald-400"
                >
                  {copiedKey === 'tpl' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedKey === 'tpl' ? 'Copied' : 'Copy JSON'}
                </button>
              </div>
              <pre className="mt-1 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
                {SMS_PAYLOAD_TEMPLATE}
              </pre>
            </div>

            <ol className="space-y-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
              <li>
                <strong className="text-slate-800 dark:text-slate-200">Android Setup:</strong> Install{' '}
                <em>SMS Forwarder</em> or <em>MacroDroid</em>, add a rule matching senders{' '}
                <span className="font-mono">127</span>, <span className="font-mono">Telebirr</span>, or{' '}
                <span className="font-mono">CBE</span>, and disable battery optimization so background forwarding runs
                reliably on Android 8+.
              </li>
              <li>
                <strong className="text-slate-800 dark:text-slate-200">Replay Guard:</strong> Each Telebirr/CBE
                transaction reference (<span className="font-mono">FT...</span> or receipt code) can only verify one
                escrow and must meet the exact expected ETB total.
              </li>
            </ol>
          </div>

          {/* Right: Live Solo Simulator & Recent Events */}
          <div className="space-y-4 lg:col-span-6">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/40">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Live SMS Bridge Tester (Seller / Arbitrator)
                </span>
                {awaitingEtbEscrows.length > 0 && (
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => fillSampleSms('TELEBIRR')}
                      className="font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      Load Telebirr Sample
                    </button>
                    <span className="text-slate-400">·</span>
                    <button
                      type="button"
                      onClick={() => fillSampleSms('CBE')}
                      className="font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      Load CBE Sample
                    </button>
                  </div>
                )}
              </div>

              {!user || !token ? (
                <div className="mt-3 text-xs text-slate-600 dark:text-slate-400">
                  <p>
                    Sign in as the receiving Merchant/Seller (e.g. <strong>AddisVerified FX</strong>) or Arbitrator to
                    test incoming SMS auto-verification against your active escrows.
                  </p>
                  <button
                    type="button"
                    onClick={onRequireAuth}
                    className="mt-3 min-h-[38px] rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                  >
                    Sign In / Switch Role
                  </button>
                </div>
              ) : awaitingEtbEscrows.length === 0 ? (
                <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
                  No active escrows waiting for ETB payment under your seller account right now. Create a P2P Buy
                  order as a Client, then switch to the Merchant role (or Arbitrator) to test auto-verification.
                </p>
              ) : (
                <form onSubmit={handleSimulateSms} className="mt-3 space-y-2.5 text-xs">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Target Awaiting Escrow
                      </label>
                      <select
                        value={selectedEscrowId}
                        onChange={(e) => setSelectedEscrowId(e.target.value)}
                        className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {awaitingEtbEscrows.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.id} · Memo {e.etbPaymentMemo || 'N/A'} (
                            {(e.fiatEquivalentEtb || e.amount + e.feeAmount).toLocaleString()} ETB)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        SMS Sender ID
                      </label>
                      <input
                        type="text"
                        value={simSender}
                        onChange={(e) => setSimSender(e.target.value)}
                        className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    required
                    value={simSmsText}
                    onChange={(e) => setSimSmsText(e.target.value)}
                    placeholder="Click 'Load Telebirr Sample' above or paste an incoming bank SMS containing the EE-XXXX-XXXX memo..."
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  {simError && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                      {simError}
                    </div>
                  )}
                  {simSuccess && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                      {simSuccess}
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={simBusy || simSmsText.trim().length < 8}
                    className="min-h-[40px] rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {simBusy ? 'Verifying SMS...' : 'Simulate Incoming Android SMS'}
                  </button>
                </form>
              )}
            </div>

            {/* Recent SMS Bridge Events */}
            {token && (
              <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/50">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Recent SMS Bridge Auto-Verifications
                  </span>
                  <button
                    type="button"
                    onClick={loadEvents}
                    disabled={loadingEvents}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingEvents ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>

                {bridgeEvents.length === 0 ? (
                  <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                    No forwarded SMS events recorded for your account yet.
                  </p>
                ) : (
                  <div className="mt-2.5 max-h-48 space-y-2 overflow-y-auto text-xs">
                    {bridgeEvents.map((ev) => (
                      <div
                        key={ev.id}
                        className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2 last:border-b-0 dark:border-slate-800"
                      >
                        <div>
                          <div className="flex items-center gap-2 font-mono text-[11px]">
                            <span
                              className={
                                ev.status === 'VERIFIED'
                                  ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                                  : 'font-semibold text-red-700 dark:text-red-400'
                              }
                            >
                              {ev.status}
                            </span>
                            <span className="text-slate-800 dark:text-slate-200">{ev.escrowId}</span>
                            {ev.reference && (
                              <span className="text-slate-500 dark:text-slate-400">· TX {ev.reference}</span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                            {ev.reason}
                          </div>
                        </div>
                        <div className="text-right text-[11px]">
                          <div className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                            {new Date(ev.createdAt).toLocaleTimeString()}
                          </div>
                          {ev.verificationUrl && (
                            <a
                              href={ev.verificationUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                            >
                              Receipt
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Built-In Multi-Chain Network Readiness (Zero Secrets Required) */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Built-In Multi-Chain RPC &amp; Settlement Rails (Zero Secret Setup Required)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              All EVM networks run on redundant public RPC pools with Direct Wallet Settlement enabled by default—no
              Alchemy API keys or Remix contract deployments needed.
            </p>
          </div>
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            All Chains Ready
          </span>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(paymentConfig?.chains || []).map((c) => (
            <div
              key={c.name}
              className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/60"
            >
              <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-slate-100">
                <span>{c.name}</span>
                <span className="font-mono text-[11px] text-slate-500">ID {c.chainId}</span>
              </div>
              <div className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                {c.vaultAddress ? 'Custom Vault Contract Active' : 'Direct Wallet & Balance Lock Active'}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                Assets: {c.nativeSymbol}
                {c.tokens.USDT ? ', USDT' : ''}
                {c.tokens.USDC ? ', USDC' : ''}
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
            How Your Money Stays Safe
          </div>
          <ul className="mt-4 space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            <li>
              <strong className="text-slate-900 dark:text-slate-200">Safe Balance Withdrawals:</strong> Finished trade
              money lands safely in your own balance so you choose when and where to withdraw it.
            </li>
            <li>
              <strong className="text-slate-900 dark:text-slate-200">Double-Charge Protection:</strong> If your phone
              internet drops while tapping a button, the same payment or withdrawal is never sent twice.
            </li>
            <li>
              <strong className="text-slate-900 dark:text-slate-200">Buyer &amp; Seller Protection:</strong> Crypto
              never releases by itself on a timer. Only the seller&apos;s own confirmation or a fair helper decision can
              unlock it.
            </li>
            <li>
              <strong className="text-slate-900 dark:text-slate-200">Private Sign-In Locks:</strong> Your sign-in key
              never sits in open phone storage, and your password and safety PIN are scrambled safely.
            </li>
          </ul>
        </div>

        <form
          onSubmit={handleCompute}
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Deal Safety Code Checker
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Re-check a deal&apos;s safety code right on your device to prove the agreement has never been changed.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title"
              className="col-span-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <input
              type="text"
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              placeholder="Niche"
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="Amount"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <input
                type="text"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                placeholder="ETB"
                className="w-20 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <input
              type="text"
              value={buyerId}
              onChange={(e) => setBuyerId(e.target.value)}
              placeholder="Buyer ID"
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <input
              type="text"
              value={sellerId}
              onChange={(e) => setSellerId(e.target.value)}
              placeholder="Seller ID"
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <input
              type="text"
              value={deliverable}
              onChange={(e) => setDeliverable(e.target.value)}
              placeholder="Deliverable"
              className="col-span-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            className="min-h-[40px] rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            Check Safety Code
          </button>
          {computedHash && (
            <div className="break-all rounded-lg bg-slate-50 p-2.5 font-mono text-[11px] text-slate-800 dark:bg-slate-950 dark:text-slate-200">
              {computedHash}
            </div>
          )}
        </form>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <FileCode2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
            Automatic Vault Rule Code (Reference Copy)
          </div>
          <button
            type="button"
            onClick={() => copyText('contract', SOLIDITY_PREVIEW)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {copiedKey === 'contract' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedKey === 'contract' ? 'Copied' : 'Copy Snippet'}
          </button>
        </div>
        <pre className="mt-4 overflow-x-auto rounded-lg bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-200">
          {SOLIDITY_PREVIEW}
        </pre>
      </section>
    </div>
  );
};
