import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  BellRing,
  Building2,
  Check,
  Copy,
  LifeBuoy,
  Mail,
  MessageSquare,
  Package,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';
import { PRODUCTS } from '../data/products';
import type {
  BulkQuoteRecord,
  BulkQuoteStatus,
  NewsletterSubscriberRecord,
  ProductQuestion,
  ProductStockOverrideStatus,
  SupportTicketRecord,
  SupportTicketStatus,
} from '../types/profile';
import {
  advanceAdminOrderStatus,
  broadcastAdminProductAlert,
  loadAdminAnalytics,
  loadAdminBulkQuotes,
  loadAdminNewsletterSubscribers,
  loadAdminOrders,
  loadAdminQuestions,
  loadAdminSupportTickets,
  postAdminOfficialAnswer,
  updateAdminBulkQuoteStatus,
  updateAdminSupportTicket,
  upsertAdminProductInventory,
  type AdminAnalyticsSnapshot,
  type AdminOrderRow,
} from '../services/firestoreCommerceSuite';

interface AdminDashboardModalProps {
  open: boolean;
  onClose: () => void;
  onShowToast?: (message: string) => void;
}

type AdminTab =
  | 'orders'
  | 'support'
  | 'inventory'
  | 'qa'
  | 'quotes'
  | 'newsletter'
  | 'analytics';

const STEP_LABELS: Record<1 | 2 | 3 | 4, string> = {
  1: 'Confirmed',
  2: 'Shipped',
  3: 'Out for Delivery',
  4: 'Delivered',
};

export function AdminDashboardModal({
  open,
  onClose,
  onShowToast,
}: AdminDashboardModalProps) {
  const { user, isAdmin, inventoryMap } = useAuth();
  const { formatPrice } = useCurrency();
  const [tab, setTab] = useState<AdminTab>('orders');
  const [loading, setLoading] = useState(false);

  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [tickets, setTickets] = useState<SupportTicketRecord[]>([]);
  const [questions, setQuestions] = useState<ProductQuestion[]>([]);
  const [quotes, setQuotes] = useState<BulkQuoteRecord[]>([]);
  const [subscribers, setSubscribers] = useState<NewsletterSubscriberRecord[]>([]);
  const [analytics, setAnalytics] = useState<AdminAnalyticsSnapshot | null>(null);

  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [ticketReplyDrafts, setTicketReplyDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  // Inventory Override & Alert Broadcast Editor State
  const [invProductId, setInvProductId] = useState<string>(PRODUCTS[0]?.id ?? '');
  const [invStatus, setInvStatus] = useState<ProductStockOverrideStatus>('in_stock');
  const [invCount, setInvCount] = useState<string>('40');
  const [invSalePrice, setInvSalePrice] = useState<string>('');
  const [invNote, setInvNote] = useState<string>('');

  const refreshAll = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const [ordList, ticketList, qList, quoteList, subList, stats] =
        await Promise.all([
          loadAdminOrders(),
          loadAdminSupportTickets(),
          loadAdminQuestions(),
          loadAdminBulkQuotes(),
          loadAdminNewsletterSubscribers(),
          loadAdminAnalytics(),
        ]);
      setOrders(ordList);
      setTickets(ticketList);
      setQuestions(qList);
      setQuotes(quoteList);
      setSubscribers(subList);
      setAnalytics(stats);
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (open && isAdmin) {
      void refreshAll();
    }
  }, [open, isAdmin, refreshAll]);

  useEffect(() => {
    const existing = inventoryMap[invProductId];
    if (existing) {
      setInvStatus(existing.stockStatus);
      setInvCount(String(existing.stockCount));
      setInvSalePrice(existing.salePriceUsd ? String(existing.salePriceUsd) : '');
      setInvNote(existing.restockNote ?? '');
    } else {
      setInvStatus('in_stock');
      setInvCount('40');
      setInvSalePrice('');
      setInvNote('');
    }
  }, [invProductId, inventoryMap]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !isAdmin || !user) return null;

  const selectedInvProduct =
    PRODUCTS.find((p) => p.id === invProductId) ?? PRODUCTS[0];

  const handleStepChange = async (
    order: AdminOrderRow,
    nextStep: 1 | 2 | 3 | 4
  ) => {
    if (!order.ownerId || !order.firestoreDocId) return;
    setBusyId(order.orderNumber);
    try {
      const ok = await advanceAdminOrderStatus(
        order.ownerId,
        order.firestoreDocId,
        nextStep
      );
      if (ok) {
        setOrders((prev) =>
          prev.map((o) =>
            o.orderNumber === order.orderNumber
              ? { ...o, statusStep: nextStep }
              : o
          )
        );
        onShowToast?.(
          `Order #${order.orderNumber} updated to ${STEP_LABELS[nextStep]}.`
        );
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateTicket = async (
    ticket: SupportTicketRecord,
    nextStatus: SupportTicketStatus
  ) => {
    setBusyId(ticket.id);
    const reply = (ticketReplyDrafts[ticket.id] ?? '').trim();
    try {
      const ok = await updateAdminSupportTicket(ticket.id, {
        status: nextStatus,
        adminReply: reply || undefined,
        recipientEmail: ticket.email,
        recipientName: ticket.name,
      });
      if (ok) {
        setTickets((prev) =>
          prev.map((t) =>
            t.id === ticket.id
              ? {
                  ...t,
                  status: nextStatus,
                  adminReply: reply || t.adminReply,
                }
              : t
          )
        );
        if (reply) {
          setTicketReplyDrafts((prev) => ({ ...prev, [ticket.id]: '' }));
        }
        onShowToast?.(
          reply
            ? `Reply sent & ticket ${ticket.id} marked ${nextStatus.replace('_', ' ')}.`
            : `Ticket ${ticket.id} marked ${nextStatus.replace('_', ' ')}.`
        );
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveInventory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invProductId) return;
    setBusyId(`inv_${invProductId}`);
    try {
      const parsedSale = Number(invSalePrice);
      const ok = await upsertAdminProductInventory({
        productId: invProductId,
        stockStatus: invStatus,
        stockCount: Math.max(0, Number(invCount) || 0),
        salePriceUsd:
          invSalePrice.trim() && Number.isFinite(parsedSale) && parsedSale > 0
            ? parsedSale
            : undefined,
        restockNote: invNote.trim() || undefined,
      });
      if (ok) {
        onShowToast?.(
          `Live inventory updated for ${selectedInvProduct?.name ?? invProductId}.`
        );
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleBroadcastAlert = async (type: 'restock' | 'price_drop') => {
    if (!invProductId) return;
    setBusyId(`bcast_${type}`);
    try {
      const parsedSale = Number(invSalePrice);
      const res = await broadcastAdminProductAlert(
        invProductId,
        type,
        type === 'price_drop' && Number.isFinite(parsedSale) && parsedSale > 0
          ? parsedSale
          : undefined
      );
      if (res.ok) {
        onShowToast?.(
          res.notifiedCount > 0
            ? `Broadcast ${type.replace('_', ' ')} alert to ${res.notifiedCount} subscribed member(s)!`
            : 'No members currently subscribed to alerts for this product.'
        );
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleAnswerQuestion = async (qId: string) => {
    const text = (answerDrafts[qId] ?? '').trim();
    if (!text) return;
    setBusyId(qId);
    try {
      const ok = await postAdminOfficialAnswer(user, qId, text);
      if (ok) {
        setQuestions((prev) =>
          prev.map((q) =>
            q.id === qId
              ? {
                  ...q,
                  answer: text,
                  answeredBy: 'Waterholic Care Team (Official)',
                }
              : q
          )
        );
        setAnswerDrafts((prev) => ({ ...prev, [qId]: '' }));
        onShowToast?.('Official Waterholic answer published!');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleQuoteStatus = async (quoteId: string, status: BulkQuoteStatus) => {
    setBusyId(quoteId);
    try {
      const ok = await updateAdminBulkQuoteStatus(quoteId, status);
      if (ok) {
        setQuotes((prev) =>
          prev.map((q) => (q.id === quoteId ? { ...q, status } : q))
        );
        onShowToast?.(`Bulk quote marked as ${status}.`);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyNewsletterEmails = () => {
    const uniqueEmails = Array.from(new Set(subscribers.map((s) => s.email)));
    if (uniqueEmails.length === 0) return;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(uniqueEmails.join(', ')).catch(() => {});
    }
    onShowToast?.(`Copied ${uniqueEmails.length} subscriber email(s) to clipboard.`);
  };

  const inventoryOverrides = Object.values(inventoryMap);

  return (
    <div
      className="modal-backdrop admin-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-dashboard-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-lenis-prevent
      data-testid="admin-dashboard-modal"
    >
      <div className="admin-modal-shell">
        <header className="admin-modal-header">
          <div className="admin-modal-title-group">
            <span className="admin-shield-badge" aria-hidden="true">
              <ShieldCheck size={17} />
            </span>
            <div>
              <span className="admin-kicker">Waterholic Launch Console</span>
              <h2 id="admin-dashboard-title">Admin Operations Dashboard</h2>
            </div>
          </div>

          <div className="admin-header-actions">
            <button
              type="button"
              className="btn-card-secondary"
              disabled={loading}
              onClick={() => void refreshAll()}
            >
              <RefreshCw size={13} aria-hidden="true" />
              {loading ? 'Syncing...' : 'Refresh'}
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Close admin dashboard"
              onClick={onClose}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </header>

        <nav
          className="admin-tabs"
          role="tablist"
          aria-label="Admin dashboard sections"
        >
          {(
            [
              {
                id: 'orders',
                label: `Orders (${orders.length})`,
                icon: <Package size={14} aria-hidden="true" />,
              },
              {
                id: 'support',
                label: `Support (${tickets.length})`,
                icon: <LifeBuoy size={14} aria-hidden="true" />,
              },
              {
                id: 'inventory',
                label: `Inventory (${inventoryOverrides.length})`,
                icon: <SlidersHorizontal size={14} aria-hidden="true" />,
              },
              {
                id: 'qa',
                label: `Q&A (${questions.length})`,
                icon: <MessageSquare size={14} aria-hidden="true" />,
              },
              {
                id: 'quotes',
                label: `Bulk (${quotes.length})`,
                icon: <Building2 size={14} aria-hidden="true" />,
              },
              {
                id: 'newsletter',
                label: `Newsletter (${subscribers.length})`,
                icon: <Mail size={14} aria-hidden="true" />,
              },
              {
                id: 'analytics',
                label: 'Analytics',
                icon: <BarChart3 size={14} aria-hidden="true" />,
              },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`admin-tab-btn${tab === t.id ? ' is-active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </nav>

        <div className="admin-modal-body" data-lenis-prevent>
          {/* TAB 1: LIVE ORDER STATUS MANAGER */}
          {tab === 'orders' && (
            <div className="admin-list">
              {orders.length === 0 ? (
                <p className="admin-empty">
                  No cloud orders found yet. Completed customer checkouts appear
                  here in real time.
                </p>
              ) : (
                orders.map((ord) => (
                  <article key={ord.docPath} className="admin-card">
                    <div className="admin-card-top">
                      <div>
                        <strong className="tabular-nums">
                          Order #{ord.orderNumber}
                        </strong>
                        <p className="admin-muted">
                          {ord.customerName} · {ord.contact} · {ord.date}
                        </p>
                      </div>
                      <span className="admin-price tabular-nums">
                        {formatPrice(ord.total)}
                      </span>
                    </div>
                    <p className="admin-muted">{ord.address}</p>
                    <div className="admin-step-bar">
                      {([1, 2, 3, 4] as const).map((step) => (
                        <button
                          key={step}
                          type="button"
                          disabled={busyId === ord.orderNumber}
                          className={`admin-step-btn${
                            ord.statusStep === step ? ' is-active' : ''
                          }${ord.statusStep > step ? ' is-done' : ''}`}
                          onClick={() => void handleStepChange(ord, step)}
                        >
                          {ord.statusStep >= step && (
                            <Check size={11} aria-hidden="true" />
                          )}
                          <span>
                            {step}. {STEP_LABELS[step]}
                          </span>
                        </button>
                      ))}
                    </div>
                  </article>
                ))
              )}
            </div>
          )}

          {/* TAB 2: SUPPORT & WARRANTY TICKETS */}
          {tab === 'support' && (
            <div className="admin-list">
              {tickets.length === 0 ? (
                <p className="admin-empty">
                  No support or warranty tickets submitted yet. Submissions from
                  the storefront Support form appear here immediately.
                </p>
              ) : (
                tickets.map((t) => (
                  <article key={t.id} className="admin-card">
                    <div className="admin-card-top">
                      <div>
                        <strong>
                          {t.topic}{' '}
                          <span className="admin-muted tabular-nums">
                            ({t.id})
                          </span>
                        </strong>
                        <p className="admin-muted">
                          {t.name} · {t.email} · {t.createdAt}
                          {t.orderNumber ? ` · Order #${t.orderNumber}` : ''}
                        </p>
                      </div>
                      <span
                        className={`bulk-status-badge is-${
                          t.status === 'resolved'
                            ? 'approved'
                            : t.status === 'in_progress'
                              ? 'quoted'
                              : 'new'
                        }`}
                      >
                        {t.status.replace('_', ' ')}
                      </span>
                    </div>
                    <p>{t.message}</p>
                    {t.adminReply && (
                      <div className="admin-existing-answer">
                        <strong>Official Reply:</strong> {t.adminReply}
                      </div>
                    )}
                    <div className="admin-reply-row">
                      <input
                        type="text"
                        placeholder="Write official care reply (also triggers email notice)..."
                        value={ticketReplyDrafts[t.id] ?? ''}
                        onChange={(e) =>
                          setTicketReplyDrafts((prev) => ({
                            ...prev,
                            [t.id]: e.target.value,
                          }))
                        }
                      />
                      <button
                        type="button"
                        className="btn-card-primary"
                        disabled={busyId === t.id}
                        onClick={() => void handleUpdateTicket(t, 'resolved')}
                      >
                        {busyId === t.id ? 'Saving...' : 'Reply & Resolve'}
                      </button>
                    </div>
                    <div className="admin-step-bar">
                      {(['open', 'in_progress', 'resolved'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          disabled={busyId === t.id}
                          className={`admin-step-btn${
                            t.status === st ? ' is-active' : ''
                          }`}
                          onClick={() => void handleUpdateTicket(t, st)}
                        >
                          Mark {st.replace('_', ' ')}
                        </button>
                      ))}
                    </div>
                  </article>
                ))
              )}
            </div>
          )}

          {/* TAB 3: LIVE INVENTORY OVERRIDES & ALERT BROADCASTS */}
          {tab === 'inventory' && (
            <div className="admin-list">
              <form
                className="admin-card admin-inventory-form"
                onSubmit={(e) => void handleSaveInventory(e)}
              >
                <div className="admin-card-top">
                  <div>
                    <strong>Live Product Stock &amp; Sale Price Override</strong>
                    <p className="admin-muted">
                      Changes publish immediately to storefront product cards &amp;
                      quick-view modals via Firestore.
                    </p>
                  </div>
                </div>

                <div className="admin-inventory-grid">
                  <label className="form-field">
                    <span>Product</span>
                    <select
                      className="filter-select"
                      value={invProductId}
                      onChange={(e) => setInvProductId(e.target.value)}
                    >
                      {PRODUCTS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (Base ${p.price})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="form-field">
                    <span>Stock Status</span>
                    <select
                      className="filter-select"
                      value={invStatus}
                      onChange={(e) =>
                        setInvStatus(e.target.value as ProductStockOverrideStatus)
                      }
                    >
                      <option value="in_stock">In Stock</option>
                      <option value="low_stock">Low Stock</option>
                      <option value="out_of_stock">Out of Stock</option>
                    </select>
                  </label>

                  <label className="form-field">
                    <span>Units Available</span>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={invCount}
                      onChange={(e) => setInvCount(e.target.value)}
                    />
                  </label>

                  <label className="form-field">
                    <span>Sale Price Override (USD, optional)</span>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      placeholder={`Leave blank for $${selectedInvProduct?.price ?? 0}`}
                      value={invSalePrice}
                      onChange={(e) => setInvSalePrice(e.target.value)}
                    />
                  </label>
                </div>

                <label className="form-field">
                  <span>Restock / Promo Note (optional)</span>
                  <input
                    type="text"
                    maxLength={160}
                    placeholder="e.g. Back in stock Friday · Limited seasonal drop"
                    value={invNote}
                    onChange={(e) => setInvNote(e.target.value)}
                  />
                </label>

                <div className="admin-inventory-actions">
                  <button
                    type="submit"
                    className="btn-card-primary"
                    disabled={busyId === `inv_${invProductId}`}
                  >
                    {busyId === `inv_${invProductId}`
                      ? 'Publishing...'
                      : 'Publish Live Override'}
                  </button>
                  <button
                    type="button"
                    className="btn-card-secondary"
                    disabled={busyId === 'bcast_restock'}
                    onClick={() => void handleBroadcastAlert('restock')}
                  >
                    <BellRing size={13} aria-hidden="true" />
                    Broadcast Restock Alert
                  </button>
                  <button
                    type="button"
                    className="btn-card-secondary"
                    disabled={busyId === 'bcast_price_drop'}
                    onClick={() => void handleBroadcastAlert('price_drop')}
                  >
                    <BellRing size={13} aria-hidden="true" />
                    Broadcast Price-Drop Alert
                  </button>
                </div>
              </form>

              {inventoryOverrides.length > 0 && (
                <div className="admin-card">
                  <h3>Active Catalog Overrides ({inventoryOverrides.length})</h3>
                  <ul className="admin-stat-list tabular-nums">
                    {inventoryOverrides.map((ov) => {
                      const prod = PRODUCTS.find((p) => p.id === ov.productId);
                      return (
                        <li key={ov.productId}>
                          <span>
                            {prod?.name ?? ov.productId} ·{' '}
                            <strong className={`stock-pill is-${ov.stockStatus}`}>
                              {ov.stockStatus.replace('_', ' ')} ({ov.stockCount})
                            </strong>
                          </span>
                          <strong>
                            {ov.salePriceUsd
                              ? `Sale ${formatPrice(ov.salePriceUsd)}`
                              : 'Standard Price'}
                          </strong>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: OFFICIAL Q&A ANSWER DESK */}
          {tab === 'qa' && (
            <div className="admin-list">
              {questions.length === 0 ? (
                <p className="admin-empty">
                  No customer questions in Firestore yet.
                </p>
              ) : (
                questions.map((q) => (
                  <article key={q.id} className="admin-card">
                    <div className="admin-card-top">
                      <strong>{q.question}</strong>
                      <span className="admin-pill">{q.productId}</span>
                    </div>
                    <p className="admin-muted">
                      Asked by {q.authorName} · {q.createdAt}
                      {q.finishName ? ` · ${q.finishName}` : ''}
                    </p>
                    {q.answer && (
                      <div className="admin-existing-answer">
                        <strong>{q.answeredBy || 'Official Answer'}:</strong>{' '}
                        {q.answer}
                      </div>
                    )}
                    <div className="admin-reply-row">
                      <input
                        type="text"
                        placeholder="Write an official Waterholic Care Team reply..."
                        value={answerDrafts[q.id] ?? ''}
                        onChange={(e) =>
                          setAnswerDrafts((prev) => ({
                            ...prev,
                            [q.id]: e.target.value,
                          }))
                        }
                      />
                      <button
                        type="button"
                        className="btn-card-primary"
                        disabled={
                          busyId === q.id ||
                          !(answerDrafts[q.id] ?? '').trim()
                        }
                        onClick={() => void handleAnswerQuestion(q.id)}
                      >
                        {busyId === q.id ? 'Posting...' : 'Post Official Reply'}
                      </button>
                    </div>
                  </article>
                ))
              )}
            </div>
          )}

          {/* TAB 5: BULK QUOTES INBOX */}
          {tab === 'quotes' && (
            <div className="admin-list">
              {quotes.length === 0 ? (
                <p className="admin-empty">
                  No corporate or team bulk quotes submitted yet.
                </p>
              ) : (
                quotes.map((q) => (
                  <article key={q.id} className="admin-card">
                    <div className="admin-card-top">
                      <div>
                        <strong>{q.organizationName}</strong>
                        <p className="admin-muted">
                          {q.contactName} ({q.contactEmail}) · {q.eventType}
                        </p>
                      </div>
                      <span className={`bulk-status-badge is-${q.status}`}>
                        {q.status}
                      </span>
                    </div>
                    <p className="tabular-nums">
                      <strong>
                        {q.quantity}× {q.productName} ({q.finishName})
                      </strong>{' '}
                      · Est. {formatPrice(q.estimatedTotal)} ({q.discountPct}%
                      off)
                    </p>
                    {q.engravingText && (
                      <p className="admin-muted">
                        Laser Etch: “{q.engravingText}”
                        {q.notes ? ` · Note: ${q.notes}` : ''}
                      </p>
                    )}
                    <div className="admin-step-bar">
                      {(['new', 'quoted', 'approved'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          disabled={busyId === q.id}
                          className={`admin-step-btn${
                            q.status === st ? ' is-active' : ''
                          }`}
                          onClick={() => void handleQuoteStatus(q.id, st)}
                        >
                          Mark {st}
                        </button>
                      ))}
                    </div>
                  </article>
                ))
              )}
            </div>
          )}

          {/* TAB 6: NEWSLETTER SUBSCRIBERS */}
          {tab === 'newsletter' && (
            <div className="admin-list">
              <div className="admin-card">
                <div className="admin-card-top">
                  <div>
                    <strong>Hydration Club Subscribers ({subscribers.length})</strong>
                    <p className="admin-muted">
                      Captured from both Support Dispatch and Footer signup forms.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-card-secondary"
                    disabled={subscribers.length === 0}
                    onClick={handleCopyNewsletterEmails}
                  >
                    <Copy size={13} aria-hidden="true" />
                    Copy Emails
                  </button>
                </div>
                {subscribers.length === 0 ? (
                  <p className="admin-muted">
                    No newsletter subscribers recorded yet.
                  </p>
                ) : (
                  <ul className="admin-stat-list tabular-nums">
                    {subscribers.map((s) => (
                      <li key={s.id}>
                        <span>{s.email}</span>
                        <span className="admin-muted">
                          {s.source}
                          {s.country ? ` · ${s.country}` : ''} · {s.createdAt}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* TAB 7: REFERRAL & BUNDLE ANALYTICS */}
          {tab === 'analytics' && (
            <div className="admin-analytics-grid">
              <div className="admin-kpi-row tabular-nums">
                <div className="admin-kpi-card">
                  <span>Cloud Orders</span>
                  <strong>{orders.length}</strong>
                </div>
                <div className="admin-kpi-card">
                  <span>Support Tickets</span>
                  <strong>{tickets.length}</strong>
                </div>
                <div className="admin-kpi-card">
                  <span>Subscribers</span>
                  <strong>{subscribers.length}</strong>
                </div>
                <div className="admin-kpi-card">
                  <span>Verified Referrals</span>
                  <strong>{analytics?.totalReferrals ?? 0}</strong>
                </div>
                <div className="admin-kpi-card">
                  <span>Customer Reviews</span>
                  <strong>{analytics?.totalReviews ?? 0}</strong>
                </div>
                <div className="admin-kpi-card">
                  <span>Bulk Quotes</span>
                  <strong>{quotes.length}</strong>
                </div>
              </div>

              <div className="admin-analytics-cols">
                <div className="admin-card">
                  <h3>Top Co-Purchased Bundles</h3>
                  {!analytics || analytics.topPairs.length === 0 ? (
                    <p className="admin-muted">No bundle pairs tracked yet.</p>
                  ) : (
                    <ul className="admin-stat-list tabular-nums">
                      {analytics.topPairs.map((p) => (
                        <li key={p.id}>
                          <span>
                            {p.anchorProductId} + {p.companionProductId}
                          </span>
                          <strong>{p.coPurchaseCount}×</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="admin-card">
                  <h3>Top Glacier Elite Ambassadors</h3>
                  {!analytics || analytics.topAmbassadors.length === 0 ? (
                    <p className="admin-muted">No leaderboard entries yet.</p>
                  ) : (
                    <ul className="admin-stat-list tabular-nums">
                      {analytics.topAmbassadors.map((a, i) => (
                        <li key={a.userId}>
                          <span>
                            #{i + 1} {a.displayName} ({a.tierName})
                          </span>
                          <strong>{a.referralCount} refs</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

