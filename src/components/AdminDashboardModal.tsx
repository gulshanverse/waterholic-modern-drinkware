import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Building2,
  Check,
  MessageSquare,
  Package,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';
import type {
  BulkQuoteRecord,
  BulkQuoteStatus,
  ProductQuestion,
} from '../types/profile';
import {
  advanceAdminOrderStatus,
  loadAdminAnalytics,
  loadAdminBulkQuotes,
  loadAdminOrders,
  loadAdminQuestions,
  postAdminOfficialAnswer,
  updateAdminBulkQuoteStatus,
  type AdminAnalyticsSnapshot,
  type AdminOrderRow,
} from '../services/firestoreCommerceSuite';

interface AdminDashboardModalProps {
  open: boolean;
  onClose: () => void;
  onShowToast?: (message: string) => void;
}

type AdminTab = 'orders' | 'qa' | 'quotes' | 'analytics';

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
  const { user, isAdmin } = useAuth();
  const { formatPrice } = useCurrency();
  const [tab, setTab] = useState<AdminTab>('orders');
  const [loading, setLoading] = useState(false);

  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [questions, setQuestions] = useState<ProductQuestion[]>([]);
  const [quotes, setQuotes] = useState<BulkQuoteRecord[]>([]);
  const [analytics, setAnalytics] = useState<AdminAnalyticsSnapshot | null>(null);

  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const [ordList, qList, quoteList, stats] = await Promise.all([
        loadAdminOrders(),
        loadAdminQuestions(),
        loadAdminBulkQuotes(),
        loadAdminAnalytics(),
      ]);
      setOrders(ordList);
      setQuestions(qList);
      setQuotes(quoteList);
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
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !isAdmin || !user) return null;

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
                id: 'qa',
                label: `Q&A Desk (${questions.length})`,
                icon: <MessageSquare size={14} aria-hidden="true" />,
              },
              {
                id: 'quotes',
                label: `Bulk Quotes (${quotes.length})`,
                icon: <Building2 size={14} aria-hidden="true" />,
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

          {/* TAB 2: OFFICIAL Q&A ANSWER DESK */}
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

          {/* TAB 3: BULK QUOTES INBOX */}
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

          {/* TAB 4: REFERRAL & BUNDLE ANALYTICS */}
          {tab === 'analytics' && (
            <div className="admin-analytics-grid">
              <div className="admin-kpi-row tabular-nums">
                <div className="admin-kpi-card">
                  <span>Cloud Orders</span>
                  <strong>{orders.length}</strong>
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
