import { useState } from 'react';
import {
  CalendarClock,
  Check,
  LogIn,
  Pause,
  Play,
  RefreshCw,
  SkipForward,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';
import { PRODUCTS } from '../data/products';
import type {
  ReplenishmentSubscription,
  SubscriptionCadenceDays,
} from '../types/profile';
import {
  computeNextDeliveryDate,
  createSubscriptionInCloud,
  updateSubscriptionInCloud,
} from '../services/firestoreCommerceSuite';

interface SubscriptionsPanelProps {
  onShowToast?: (message: string) => void;
}

const REPLENISHMENT_ESSENTIALS = [
  {
    productId:
      PRODUCTS.find(
        (p) =>
          p.name.toLowerCase().includes('filter') ||
          p.variety.toLowerCase().includes('filter')
      )?.id ?? PRODUCTS[0].id,
    subtitle: 'Activated carbon filter cartridge refill · keeps water pure & crisp',
    cadenceDays: 60 as SubscriptionCadenceDays,
  },
  {
    productId: PRODUCTS.find((p) => p.category === 'accessories')?.id ?? PRODUCTS[1]?.id ?? PRODUCTS[0].id,
    subtitle: 'Silicone boot guard & gasket refresh kit · zero-leak seal protection',
    cadenceDays: 90 as SubscriptionCadenceDays,
  },
];

export function SubscriptionsPanel({ onShowToast }: SubscriptionsPanelProps) {
  const { user, authLoading, signInWithGoogle, cloudSubscriptions } = useAuth();
  const { formatPrice } = useCurrency();
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleTogglePause = async (sub: ReplenishmentSubscription) => {
    if (!user) return;
    setBusyId(sub.id);
    const nextStatus = sub.status === 'active' ? 'paused' : 'active';
    const ok = await updateSubscriptionInCloud(user, sub.id, {
      status: nextStatus,
    });
    setBusyId(null);
    if (ok) {
      onShowToast?.(
        nextStatus === 'paused'
          ? `Paused ${sub.productName} auto-replenishment`
          : `Resumed ${sub.productName} auto-replenishment`
      );
    }
  };

  const handleSkipNext = async (sub: ReplenishmentSubscription) => {
    if (!user) return;
    setBusyId(sub.id);
    const nextSkipped = sub.skippedCount + 1;
    const nextDate = computeNextDeliveryDate(sub.cadenceDays, nextSkipped);
    const ok = await updateSubscriptionInCloud(user, sub.id, {
      skippedCount: nextSkipped,
      nextDeliveryDate: nextDate,
    });
    setBusyId(null);
    if (ok) {
      onShowToast?.(`Skipped next shipment — rescheduled for ${nextDate}`);
    }
  };

  const handleChangeCadence = async (
    sub: ReplenishmentSubscription,
    cadenceDays: SubscriptionCadenceDays
  ) => {
    if (!user || sub.cadenceDays === cadenceDays) return;
    setBusyId(sub.id);
    const nextDate = computeNextDeliveryDate(cadenceDays, 0);
    const ok = await updateSubscriptionInCloud(user, sub.id, {
      cadenceDays,
      nextDeliveryDate: nextDate,
    });
    setBusyId(null);
    if (ok) {
      onShowToast?.(`Updated delivery cadence to every ${cadenceDays} days`);
    }
  };

  const handleCancel = async (sub: ReplenishmentSubscription) => {
    if (!user) return;
    setBusyId(sub.id);
    const ok = await updateSubscriptionInCloud(user, sub.id, {
      status: 'cancelled',
    });
    setBusyId(null);
    if (ok) {
      onShowToast?.(`Cancelled ${sub.productName} subscription`);
    }
  };

  const handleQuickSubscribe = async (
    productId: string,
    cadenceDays: SubscriptionCadenceDays
  ) => {
    if (!user) return;
    const product = PRODUCTS.find((p) => p.id === productId);
    if (!product) return;
    setBusyId(`quick_${productId}`);
    const discountedPrice = Math.max(1, Math.round(product.price * 0.85));
    const ok = await createSubscriptionInCloud(user, {
      productId: product.id,
      productName: product.name,
      finishName: product.finishes[0]?.name ?? 'Signature',
      sizeLabel: product.capacity,
      image: product.image,
      cadenceDays,
      discountPct: 15,
      unitPrice: discountedPrice,
    });
    setBusyId(null);
    if (ok) {
      onShowToast?.(
        `Subscribed to ${product.name} every ${cadenceDays} days (15% off)!`
      );
    }
  };

  return (
    <div className="profile-stack" data-testid="subscriptions-panel">
      <div className="profile-card sub-hero-card">
        <div className="profile-card-head">
          <div>
            <span className="glacier-kicker">Subscribe &amp; Save 15%</span>
            <h3>Auto-Replenishment Plans</h3>
            <p className="profile-muted">
              Automatic deliveries for replacement filters, silicone boots, and lids
              every 30, 60, or 90 days. Pause, skip, or cancel anytime.
            </p>
          </div>
          <span className="referral-link-icon" aria-hidden="true">
            <RefreshCw size={16} />
          </span>
        </div>

        {!user ? (
          <div className="referral-guest-gate">
            <p className="profile-muted">
              Sign in with Google to manage your recurring filter &amp; gasket
              deliveries in Firestore.
            </p>
            <button
              type="button"
              className="btn-card-primary"
              disabled={authLoading}
              onClick={() => void signInWithGoogle().catch(() => {})}
            >
              <LogIn size={14} aria-hidden="true" />
              Sign in to Manage Plans
            </button>
          </div>
        ) : cloudSubscriptions.length === 0 ? (
          <div className="referral-empty-ledger">
            <CalendarClock size={20} aria-hidden="true" />
            <p className="profile-muted">
              No active replenishment plans yet. Toggle{' '}
              <strong>Subscribe &amp; Save 15%</strong> on any product or start a
              quick refill plan below.
            </p>
          </div>
        ) : (
          <div className="sub-list">
            {cloudSubscriptions.map((sub) => {
              const isBusy = busyId === sub.id;
              return (
                <div
                  key={sub.id}
                  className={`sub-item-card is-${sub.status}`}
                >
                  <div className="sub-item-top">
                    <div>
                      <strong>{sub.productName}</strong>
                      <p className="profile-muted">
                        {sub.finishName} · {sub.sizeLabel} ·{' '}
                        <span className="tabular-nums">
                          {formatPrice(sub.unitPrice)} ({sub.discountPct}% off)
                        </span>
                      </p>
                    </div>
                    <span className={`sub-status-pill is-${sub.status}`}>
                      {sub.status === 'active'
                        ? 'Active'
                        : sub.status === 'paused'
                          ? 'Paused'
                          : 'Cancelled'}
                    </span>
                  </div>

                  {sub.status !== 'cancelled' && (
                    <>
                      <div className="sub-next-row tabular-nums">
                        <CalendarClock size={13} aria-hidden="true" />
                        <span>
                          Next delivery: <strong>{sub.nextDeliveryDate}</strong>
                          {sub.skippedCount > 0 && ` (${sub.skippedCount} skipped)`}
                        </span>
                      </div>

                      <div className="sub-cadence-row">
                        <span className="sub-cadence-label">Cadence:</span>
                        {([30, 60, 90] as const).map((days) => (
                          <button
                            key={days}
                            type="button"
                            disabled={isBusy}
                            className={`sub-cadence-pill${
                              sub.cadenceDays === days ? ' is-active' : ''
                            }`}
                            onClick={() => void handleChangeCadence(sub, days)}
                          >
                            {days}d
                          </button>
                        ))}
                      </div>

                      <div className="sub-actions-row">
                        <button
                          type="button"
                          className="btn-card-secondary"
                          disabled={isBusy}
                          onClick={() => void handleTogglePause(sub)}
                        >
                          {sub.status === 'active' ? (
                            <>
                              <Pause size={12} aria-hidden="true" />
                              Pause
                            </>
                          ) : (
                            <>
                              <Play size={12} aria-hidden="true" />
                              Resume
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          className="btn-card-secondary"
                          disabled={isBusy || sub.status !== 'active'}
                          onClick={() => void handleSkipNext(sub)}
                        >
                          <SkipForward size={12} aria-hidden="true" />
                          Skip Next
                        </button>
                        <button
                          type="button"
                          className="btn-card-ghost sub-cancel-btn"
                          disabled={isBusy}
                          onClick={() => void handleCancel(sub)}
                        >
                          <XCircle size={12} aria-hidden="true" />
                          Cancel
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Quick-Start Filter & Gasket Refill Plans */}
      {user && (
        <div className="profile-card">
          <div className="profile-card-head">
            <div>
              <h3>Popular Refill Plans</h3>
              <p className="profile-muted">
                One-click Subscribe &amp; Save 15% for essential Waterholic upkeep.
              </p>
            </div>
          </div>

          <div className="sub-quick-grid">
            {REPLENISHMENT_ESSENTIALS.map((item) => {
              const prod = PRODUCTS.find((p) => p.id === item.productId);
              if (!prod) return null;
              const alreadyActive = cloudSubscriptions.some(
                (s) => s.productId === prod.id && s.status !== 'cancelled'
              );
              const subPrice = Math.max(1, Math.round(prod.price * 0.85));
              return (
                <div key={prod.id} className="sub-quick-card">
                  <div>
                    <strong>{prod.name}</strong>
                    <p className="profile-muted">{item.subtitle}</p>
                    <span className="sub-quick-price tabular-nums">
                      {formatPrice(subPrice)} every {item.cadenceDays} days · Save 15%
                    </span>
                  </div>
                  <button
                    type="button"
                    className={
                      alreadyActive ? 'btn-card-secondary' : 'btn-card-primary'
                    }
                    disabled={alreadyActive || busyId === `quick_${prod.id}`}
                    onClick={() =>
                      void handleQuickSubscribe(prod.id, item.cadenceDays)
                    }
                  >
                    {alreadyActive ? (
                      <>
                        <Check size={13} aria-hidden="true" />
                        Subscribed
                      </>
                    ) : busyId === `quick_${prod.id}` ? (
                      'Activating...'
                    ) : (
                      'Subscribe · -15%'
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
