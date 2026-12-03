import { useEffect, useState } from 'react';
import { PackageX, RefreshCw, RotateCcw, X } from 'lucide-react';
import type { OrderRecord, OrderReturnRequest } from '../types/profile';
import {
  ORDER_CANCEL_REASONS,
  ORDER_RETURN_REASONS,
  REVERSE_PICKUP_SLOTS,
} from '../utils/commerceLaunch';

export type OrderLifecycleDialogMode =
  | { kind: 'cancel'; order: OrderRecord }
  | { kind: 'return'; order: OrderRecord }
  | null;

interface OrderLifecycleDialogProps {
  mode: OrderLifecycleDialogMode;
  onClose: () => void;
  onConfirmCancel: (orderNumber: string, reason: string) => Promise<void> | void;
  onConfirmReturn: (
    orderNumber: string,
    request: Omit<OrderReturnRequest, 'requestedAt' | 'status'>
  ) => Promise<void> | void;
}

export function OrderLifecycleDialog({
  mode,
  onClose,
  onConfirmCancel,
  onConfirmReturn,
}: OrderLifecycleDialogProps) {
  const [cancelReason, setCancelReason] = useState<string>(
    ORDER_CANCEL_REASONS[0]
  );
  const [returnType, setReturnType] = useState<'refund' | 'replacement'>(
    'replacement'
  );
  const [returnReason, setReturnReason] = useState<string>(
    ORDER_RETURN_REASONS[0]
  );
  const [pickupSlot, setPickupSlot] = useState<string>(REVERSE_PICKUP_SLOTS[0]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!mode) return;
    setCancelReason(ORDER_CANCEL_REASONS[0]);
    setReturnType('replacement');
    setReturnReason(ORDER_RETURN_REASONS[0]);
    setPickupSlot(REVERSE_PICKUP_SLOTS[0]);
    setSubmitting(false);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mode, onClose]);

  if (!mode) return null;

  const isCancel = mode.kind === 'cancel';
  const order = mode.order;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      if (isCancel) {
        await onConfirmCancel(order.orderNumber, cancelReason);
      } else {
        await onConfirmReturn(order.orderNumber, {
          type: returnType,
          reason: returnReason,
          pickupSlot,
        });
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="hydration-confirm-backdrop"
      role="presentation"
      onClick={onClose}
      data-lenis-prevent
    >
      <div
        className="order-lifecycle-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-lifecycle-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="order-lifecycle-head">
          <div className="order-lifecycle-title-wrap">
            <span className="order-lifecycle-icon" aria-hidden="true">
              {isCancel ? <PackageX size={18} /> : <RefreshCw size={18} />}
            </span>
            <div>
              <h3 id="order-lifecycle-title" className="order-lifecycle-title">
                {isCancel
                  ? `Cancel Order #${order.orderNumber}`
                  : `Return or Replace #${order.orderNumber}`}
              </h3>
              <p className="order-lifecycle-sub">
                {order.items.length}{' '}
                {order.items.length === 1 ? 'item' : 'items'} · Placed{' '}
                {order.date}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form className="order-lifecycle-form" onSubmit={handleSubmit}>
          {isCancel ? (
            <>
              <div className="order-lifecycle-field">
                <span className="order-lifecycle-label">
                  Why are you cancelling this order?
                </span>
                <div className="order-lifecycle-options" role="radiogroup">
                  {ORDER_CANCEL_REASONS.map((reason) => (
                    <label
                      key={reason}
                      className={`order-lifecycle-radio${cancelReason === reason ? ' is-active' : ''}`}
                    >
                      <input
                        type="radio"
                        name="cancel-reason"
                        checked={cancelReason === reason}
                        onChange={() => setCancelReason(reason)}
                      />
                      <span>{reason}</span>
                    </label>
                  ))}
                </div>
              </div>

              <p className="order-lifecycle-notice">
                {order.paymentMethod === 'cod'
                  ? 'Since this is a Cash on Delivery order, no payment will be collected.'
                  : 'Your full payment will be refunded automatically to your original payment method within 3–5 business days.'}
              </p>
            </>
          ) : (
            <>
              <div className="order-lifecycle-field">
                <span className="order-lifecycle-label">Choose resolution</span>
                <div className="order-resolution-grid" role="radiogroup">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={returnType === 'replacement'}
                    className={`order-resolution-card${returnType === 'replacement' ? ' is-active' : ''}`}
                    onClick={() => setReturnType('replacement')}
                  >
                    <strong>Free Replacement</strong>
                    <span>Fresh unit dispatched as soon as pickup scans</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={returnType === 'refund'}
                    className={`order-resolution-card${returnType === 'refund' ? ' is-active' : ''}`}
                    onClick={() => setReturnType('refund')}
                  >
                    <strong>Full Refund</strong>
                    <span>Credited to original payment rail after pickup</span>
                  </button>
                </div>
              </div>

              <div className="order-lifecycle-field">
                <label
                  htmlFor="return-reason-select"
                  className="order-lifecycle-label"
                >
                  Reason for {returnType === 'replacement' ? 'replacement' : 'return'}
                </label>
                <select
                  id="return-reason-select"
                  className="filter-select"
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                >
                  {ORDER_RETURN_REASONS.map((reason) => (
                    <option key={reason} value={reason}>
                      {reason}
                    </option>
                  ))}
                </select>
              </div>

              <div className="order-lifecycle-field">
                <span className="order-lifecycle-label">
                  Doorstep reverse-pickup window
                </span>
                <div className="order-slot-grid" role="radiogroup">
                  {REVERSE_PICKUP_SLOTS.map((slot) => (
                    <button
                      key={slot}
                      type="button"
                      role="radio"
                      aria-checked={pickupSlot === slot}
                      className={`order-slot-btn${pickupSlot === slot ? ' is-active' : ''}`}
                      onClick={() => setPickupSlot(slot)}
                    >
                      {slot}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          <div className="order-lifecycle-actions">
            <button
              type="button"
              className="btn-card-secondary"
              onClick={onClose}
              disabled={submitting}
            >
              Keep Order
            </button>
            <button
              type="submit"
              className={
                isCancel
                  ? 'hydration-confirm-delete-btn'
                  : 'btn btn-primary order-lifecycle-submit'
              }
              disabled={submitting}
            >
              {isCancel ? (
                <>
                  <PackageX size={14} aria-hidden="true" />
                  <span>{submitting ? 'Cancelling…' : 'Confirm Cancellation'}</span>
                </>
              ) : (
                <>
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>
                    {submitting
                      ? 'Scheduling…'
                      : returnType === 'replacement'
                        ? 'Schedule Free Replacement'
                        : 'Submit Return & Refund'}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
