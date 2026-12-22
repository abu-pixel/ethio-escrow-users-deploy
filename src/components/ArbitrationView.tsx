import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, MessageSquare, Scale, Send, ShieldCheck } from 'lucide-react';
import { escrowApi } from '../lib/api.ts';
import { getNicheLabel, type EscrowOrder, type UserProfile } from '../types/escrow.ts';

interface ArbitrationViewProps {
  user: UserProfile | null;
  token: string | null;
  cases: EscrowOrder[];
  onRequireAuth: () => void;
  onCaseResolved: (escrow: EscrowOrder) => void;
}

export const ArbitrationView: React.FC<ArbitrationViewProps> = ({
  user,
  token,
  cases = [],
  onRequireAuth,
  onCaseResolved,
}) => {
  const safeCases = Array.isArray(cases) ? cases : [];
  const [splitMap, setSplitMap] = useState<Record<string, number>>({});
  const [summaryMap, setSummaryMap] = useState<Record<string, string>>({});
  const [arbMessageMap, setArbMessageMap] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!user || !token) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
        <Scale className="mx-auto h-7 w-7 text-emerald-700 dark:text-emerald-400" />
        <h2 className="mt-3 font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
          Problem Help &amp; Disputes
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-600 dark:text-slate-400">
          Sign in to check paused trades and see how problems are solved fairly between buyer and seller.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
        >
          Sign In
        </button>
      </div>
    );
  }

  const isArbitrator = user.role === 'ARBITRATOR';

  const handleResolve = async (escrow: EscrowOrder) => {
    const buyerPct = splitMap[escrow.id] ?? 50;
    const buyerBps = Math.round(buyerPct * 100);
    const resolutionSummary =
      summaryMap[escrow.id]?.trim() ||
      `Helper decision: ${buyerPct}% returned to buyer, ${100 - buyerPct}% sent to seller.`;

    setBusyId(escrow.id);
    setError(null);
    setNotice(null);
    try {
      const res = await escrowApi.resolveDispute(token, escrow.id, {
        buyerBps,
        resolutionSummary,
      });
      onCaseResolved(res.escrow);
      setNotice(`Resolved ${escrow.id} with ${buyerPct}% buyer / ${100 - buyerPct}% seller payout.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resolve dispute');
    } finally {
      setBusyId(null);
    }
  };

  const handleSendMessage = async (escrow: EscrowOrder) => {
    const body = (arbMessageMap[escrow.id] || '').trim();
    if (!body) return;
    setBusyId(escrow.id);
    setError(null);
    try {
      const res = await escrowApi.sendEscrowMessage(token, escrow.id, body);
      setArbMessageMap((prev) => ({ ...prev, [escrow.id]: '' }));
      onCaseResolved(res.escrow);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send message');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <section className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-6 dark:border-slate-800 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
            Fair Problem Solving
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Help With Paused Trades
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Helpers can only review paused trades and decide how to split the money fairly between buyer and seller.
            Helpers can never take the money for themselves.
          </p>
        </div>

        {!isArbitrator && (
          <button
            type="button"
            onClick={onRequireAuth}
            className="min-h-[44px] shrink-0 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            Switch to Helper Role
          </button>
        )}
      </section>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {safeCases.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
          <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-700 dark:text-emerald-400" />
          <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            No open problems right now
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            All reported problems have been solved and money sent to each person&apos;s balance.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {safeCases.map((c) => {
            const buyerPct = splitMap[c.id] ?? 50;
            const buyerAmount = Number(((c.amount * buyerPct) / 100).toFixed(4));
            const sellerAmount = Number((c.amount - buyerAmount).toFixed(4));
            const evidenceItems = c.dispute?.evidenceItems || [];
            const messages = c.messages || [];

            return (
              <article
                key={c.id}
                className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-red-700 dark:text-red-400">
                      <AlertTriangle className="h-4 w-4" />
                      <span>PAUSED FOR HELP · {c.id}</span>
                    </div>
                    <h3 className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                      {c.title}
                    </h3>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {getNicheLabel(c.nicheCategory)} · Buyer: {c.buyerName} · Seller: {c.sellerName}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
                      {c.amount.toLocaleString()} {c.currency}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Locked Safely</div>
                  </div>
                </div>

                {c.dispute && (
                  <div className="mt-4 space-y-4 text-xs">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <div className="font-semibold text-slate-700 dark:text-slate-300">
                          Dispute Reason (Opened by {c.dispute.openedByName})
                        </div>
                        <p className="mt-1 text-slate-600 dark:text-slate-400">{c.dispute.reason}</p>
                      </div>
                      <div>
                        <div className="font-semibold text-slate-700 dark:text-slate-300">
                          Initial Evidence &amp; Reference
                        </div>
                        <p className="mt-1 text-slate-600 dark:text-slate-400">{c.dispute.evidenceNote}</p>
                        {c.proofReference && (
                          <p className="mt-1 font-mono text-slate-700 dark:text-slate-300">
                            Proof Ref: {c.proofReference}
                          </p>
                        )}
                      </div>
                    </div>

                    {evidenceItems.length > 0 && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          Proof Sent by Both Sides ({evidenceItems.length})
                        </div>
                        <div className="mt-2 space-y-2">
                          {evidenceItems.map((ev) => {
                            const partyLabel =
                              ev.submittedById === c.buyerId
                                ? 'Buyer'
                                : ev.submittedById === c.sellerId
                                  ? 'Seller'
                                  : 'Party';
                            return (
                              <div
                                key={ev.id}
                                className="border-b border-slate-200/80 pb-2 last:border-b-0 last:pb-0 dark:border-slate-800"
                              >
                                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                                    {ev.submittedByName} ({partyLabel})
                                  </span>
                                  <span className="font-mono">{new Date(ev.createdAt).toLocaleString()}</span>
                                </div>
                                <p className="mt-1 text-slate-700 dark:text-slate-300">{ev.statement}</p>
                                {ev.reference && (
                                  <div className="mt-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                                    Ref: {ev.reference}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-950/40">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                        <MessageSquare className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                        Trade Messages ({messages.length})
                      </div>
                      {messages.length === 0 ? (
                        <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                          No messages saved on this trade yet.
                        </p>
                      ) : (
                        <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto pr-1">
                          {messages.map((m) => (
                            <div key={m.id} className="text-[11px] leading-relaxed">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {m.senderName} ({m.senderRole}):
                              </span>{' '}
                              <span className="text-slate-700 dark:text-slate-300">{m.body}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {isArbitrator && (
                        <div className="mt-2 flex gap-2">
                          <input
                            type="text"
                            value={arbMessageMap[c.id] || ''}
                            onChange={(e) =>
                              setArbMessageMap((prev) => ({ ...prev, [c.id]: e.target.value }))
                            }
                            placeholder="Request clarification or receipt from buyer/seller..."
                            className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            disabled={busyId === c.id}
                            onClick={() => handleSendMessage(c)}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 px-3 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <Send className="h-3 w-3" />
                            Post Note
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {isArbitrator ? (
                  <div className="mt-5 space-y-4 border-t border-slate-200 pt-4 dark:border-slate-800">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                        <span>Choose Fair Money Split</span>
                        <span className="font-mono tabular-nums">
                          Buyer {buyerPct}% ({buyerAmount.toLocaleString()} {c.currency}) · Seller {100 - buyerPct}% (
                          {sellerAmount.toLocaleString()} {c.currency})
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={buyerPct}
                        onChange={(e) =>
                          setSplitMap((prev) => ({ ...prev, [c.id]: Number(e.target.value) }))
                        }
                        className="mt-2 w-full accent-emerald-700"
                      />
                    </div>

                    <div className="flex flex-col gap-3 sm:flex-row">
                      <input
                        type="text"
                        value={summaryMap[c.id] || ''}
                        onChange={(e) =>
                          setSummaryMap((prev) => ({ ...prev, [c.id]: e.target.value }))
                        }
                        placeholder="Short note explaining your decision (example: bank receipt checked)..."
                        className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={busyId === c.id}
                        onClick={() => handleResolve(c)}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-700 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        <ShieldCheck className="h-4 w-4" />
                        {busyId === c.id ? 'Sending Payout...' : 'Finish & Send Money'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 border-t border-slate-200 pt-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    Waiting for a helper to check both receipts and send the money fairly. Your money stays safely locked until then.
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
