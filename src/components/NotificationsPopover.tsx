import { useMemo } from 'react';
import {
  Bell,
  Check,
  Clock,
  LogIn,
  Snowflake,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';
import {
  deleteProductAlertInCloud,
  markAlertReadInCloud,
} from '../services/firestoreCommerceSuite';
import type { Product } from '../data/products';
import { PRODUCTS } from '../data/products';

interface NotificationsPopoverProps {
  open: boolean;
  reminderEnabled?: boolean;
  reminderIntervalMinutes?: number;
  onClose: () => void;
  onSelectProduct: (product: Product, finishId?: string) => void;
  onOpenReferrals: () => void;
  onShowToast?: (message: string) => void;
}

const ALERT_TYPE_LABELS = {
  price_drop: 'Price-Drop Alert',
  restock: 'Restock Alert',
  limited_drop: 'Limited Drop Alert',
} as const;

export function NotificationsPopover({
  open,
  reminderEnabled,
  reminderIntervalMinutes,
  onClose,
  onSelectProduct,
  onOpenReferrals,
  onShowToast,
}: NotificationsPopoverProps) {
  const {
    user,
    authLoading,
    signInWithGoogle,
    cloudAlerts,
    cloudReferralActivity,
  } = useAuth();
  const { formatPrice } = useCurrency();

  const recentReferralEvents = useMemo(
    () => cloudReferralActivity.slice(0, 3),
    [cloudReferralActivity]
  );

  if (!open) return null;

  return (
    <>
      <div
        className="notif-backdrop"
        role="presentation"
        onClick={onClose}
      />
      <aside
        className="notif-popover"
        role="dialog"
        aria-modal="false"
        aria-label="Notifications and price-drop alerts"
        data-testid="notifications-popover"
        data-lenis-prevent
      >
        <div className="notif-popover-head">
          <div className="notif-popover-title">
            <Bell size={16} aria-hidden="true" />
            <h3>Alerts &amp; Updates</h3>
          </div>
          <button
            type="button"
            className="icon-btn notif-close-btn"
            aria-label="Close notifications"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="notif-popover-body">
          {!user ? (
            <div className="notif-empty-state">
              <Bell size={20} aria-hidden="true" />
              <p className="profile-muted">
                Sign in with Google to save stock &amp; price-drop alerts and receive
                Glacier Elite updates.
              </p>
              <button
                type="button"
                className="btn-card-primary"
                disabled={authLoading}
                onClick={() => void signInWithGoogle().catch(() => {})}
              >
                <LogIn size={14} aria-hidden="true" />
                Sign in with Google
              </button>
            </div>
          ) : (
            <>
              {/* Active Hydration Reminder Pill */}
              {reminderEnabled && (
                <div className="notif-reminder-strip">
                  <Clock size={14} aria-hidden="true" />
                  <span>
                    Smart Hydration Reminders active · every{' '}
                    <strong>{reminderIntervalMinutes ?? 90} min</strong>
                  </span>
                </div>
              )}

              {/* Stock & Price-Drop Alerts */}
              <div className="notif-section">
                <span className="notif-section-label">
                  Stock &amp; Price-Drop Alerts ({cloudAlerts.length})
                </span>
                {cloudAlerts.length === 0 ? (
                  <p className="profile-muted notif-sub-empty">
                    No active alerts yet. Open any bottle and tap{' '}
                    <strong>Notify Me</strong> to track price drops or limited finish
                    releases.
                  </p>
                ) : (
                  <ul className="notif-list">
                    {cloudAlerts.map((alert) => {
                      const matched = PRODUCTS.find((p) => p.id === alert.productId);
                      return (
                        <li
                          key={alert.id}
                          className={`notif-item${alert.read ? ' is-read' : ''}`}
                        >
                          <div className="notif-item-main">
                            <span className="notif-item-tag">
                              {alert.alertType === 'price_drop' ? (
                                <Tag size={11} aria-hidden="true" />
                              ) : (
                                <Sparkles size={11} aria-hidden="true" />
                              )}
                              {ALERT_TYPE_LABELS[alert.alertType]}
                            </span>
                            <button
                              type="button"
                              className="notif-item-link"
                              onClick={() => {
                                if (user && !alert.read) {
                                  void markAlertReadInCloud(user, alert.id);
                                }
                                if (matched) {
                                  onSelectProduct(matched, alert.finishId);
                                  onClose();
                                }
                              }}
                            >
                              {alert.productName} · {alert.finishName}
                            </button>
                            <span className="profile-muted tabular-nums">
                              Watching at {formatPrice(alert.targetPrice)} ·{' '}
                              {alert.createdAt}
                            </span>
                          </div>
                          <div className="notif-item-actions">
                            {!alert.read && (
                              <button
                                type="button"
                                className="notif-icon-action"
                                title="Mark as read"
                                aria-label="Mark alert as read"
                                onClick={() => void markAlertReadInCloud(user, alert.id)}
                              >
                                <Check size={13} aria-hidden="true" />
                              </button>
                            )}
                            <button
                              type="button"
                              className="notif-icon-action is-danger"
                              title="Remove alert"
                              aria-label="Remove alert"
                              onClick={() => {
                                void deleteProductAlertInCloud(user, alert.id);
                                onShowToast?.('Removed product alert');
                              }}
                            >
                              <Trash2 size={13} aria-hidden="true" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Recent Glacier Elite Referral Activity */}
              {recentReferralEvents.length > 0 && (
                <div className="notif-section">
                  <div className="notif-section-head">
                    <span className="notif-section-label">
                      Glacier Elite Activity
                    </span>
                    <button
                      type="button"
                      className="reset-filters-link"
                      onClick={() => {
                        onClose();
                        onOpenReferrals();
                      }}
                    >
                      View Feed
                    </button>
                  </div>
                  <ul className="notif-list">
                    {recentReferralEvents.map((ev) => (
                      <li key={ev.id} className="notif-item">
                        <div className="notif-item-main">
                          <span className="notif-item-tag is-glacier">
                            <Snowflake size={11} aria-hidden="true" />
                            {ev.title}
                          </span>
                          <span className="profile-muted">{ev.detail}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </>
  );
}
