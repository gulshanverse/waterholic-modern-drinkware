import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Cloud,
  Loader2,
  MapPin,
  PackageCheck,
  RotateCcw,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import type { Product } from '../data/products';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';
import {
  fetchPinDeliveryEstimate,
  type DeliveryEstimateApiResult,
} from '../services/deliveryEstimatorApi';

interface PinDeliveryEstimatorProps {
  product: Product;
  activeFinishId: string;
  activeSizeLabel: string;
  unitPrice: number;
  savedPincode: string;
  onSavePincode?: (code: string) => void;
}

type SyncStatus = 'idle' | 'saving' | 'synced' | 'local';

export function PinDeliveryEstimator({
  product,
  activeFinishId,
  activeSizeLabel,
  unitPrice,
  savedPincode,
  onSavePincode,
}: PinDeliveryEstimatorProps) {
  const { user, savePincodeToCloud, signInWithGoogle } = useAuth();
  const { countryCode } = useCurrency();

  const [pinInput, setPinInput] = useState(savedPincode);
  const [estimate, setEstimate] = useState<DeliveryEstimateApiResult | null>(
    null
  );
  const [isChecking, setIsChecking] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() =>
    savedPincode ? (user ? 'synced' : 'local') : 'idle'
  );
  const [lastPersistedPin, setLastPersistedPin] = useState(savedPincode);

  const abortRef = useRef<AbortController | null>(null);

  const runEstimateLookup = useCallback(
    async (rawCode: string, persistOnSuccess: boolean) => {
      const trimmed = rawCode.trim();
      if (!trimmed) {
        setEstimate(null);
        setApiError('Enter a PIN or postal code to check delivery availability.');
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsChecking(true);
      setApiError(null);

      try {
        const result = await fetchPinDeliveryEstimate(
          {
            pincode: trimmed,
            productId: product.id,
            finishId: activeFinishId,
            sizeLabel: activeSizeLabel,
            countryCode,
            orderSubtotalUsd: unitPrice,
          },
          controller.signal
        );

        if (controller.signal.aborted) return;

        setEstimate(result);

        if (result.valid && result.serviceable && persistOnSuccess) {
          setPinInput(result.formatted);
          onSavePincode?.(result.formatted);
          setLastPersistedPin(result.formatted);

          if (user) {
            setSyncStatus('saving');
            const ok = await savePincodeToCloud(result.formatted);
            if (!controller.signal.aborted) {
              setSyncStatus(ok ? 'synced' : 'local');
            }
          } else {
            setSyncStatus('local');
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setApiError(
          'Could not check delivery right now. Please try again in a moment.'
        );
      } finally {
        if (!controller.signal.aborted) {
          setIsChecking(false);
        }
      }
    },
    [
      product.id,
      activeFinishId,
      activeSizeLabel,
      countryCode,
      unitPrice,
      onSavePincode,
      user,
      savePincodeToCloud,
    ]
  );

  // Auto-check whenever a persisted PIN exists (hydrated from Firestore or local state)
  // or when the shopper switches product variant/finish/size
  useEffect(() => {
    const targetPin = savedPincode.trim();
    if (!targetPin) {
      return () => {
        abortRef.current?.abort();
      };
    }
    setPinInput(targetPin);
    setLastPersistedPin(targetPin);
    setSyncStatus(user ? 'synced' : 'local');
    void runEstimateLookup(targetPin, false);

    return () => {
      abortRef.current?.abort();
    };
  }, [savedPincode, user, runEstimateLookup]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runEstimateLookup(pinInput, true);
  };

  const handleSampleClick = (sample: string) => {
    setPinInput(sample);
    void runEstimateLookup(sample, true);
  };

  const handleClear = async () => {
    abortRef.current?.abort();
    setPinInput('');
    setEstimate(null);
    setApiError(null);
    setLastPersistedPin('');
    setSyncStatus('idle');
    onSavePincode?.('');
    if (user) {
      await savePincodeToCloud('');
    }
  };

  const handleSignInToSync = async () => {
    try {
      await signInWithGoogle();
    } catch {
      // User dismissed sign-in popup
    }
  };

  const quickPinExamples =
    countryCode === 'IN'
      ? ['560001', '400001', '110001']
      : countryCode === 'US'
        ? ['94107', '10001', '560001']
        : countryCode === 'GB'
          ? ['SW1A 1AA', 'M1 1AE']
          : ['560001', '94107'];

  const stockToneClass =
    estimate?.availability === 'in_stock'
      ? 'is-in-stock'
      : estimate?.availability === 'low_stock'
        ? 'is-low-stock'
        : estimate?.availability === 'backorder'
          ? 'is-backorder'
          : 'is-unavailable';

  return (
    <section
      className="pdp-delivery-box pdp-pin-estimator"
      aria-label="PIN code delivery estimator"
    >
      <div className="pdp-block-head">
        <span className="pdp-block-title">
          <MapPin size={14} aria-hidden="true" />
          Delivery &amp; Availability Estimator
        </span>
        {estimate?.valid && estimate.serviceable && (
          <span className="pdp-region-tag">{estimate.regionLabel}</span>
        )}
      </div>

      <form className="pdp-pin-form" onSubmit={handleSubmit}>
        <div className="pdp-pin-input-wrap">
          <input
            type="text"
            className="pdp-pin-input tabular-nums"
            placeholder="Enter PIN or ZIP (e.g. 560001, 94107, SW1A 1AA)"
            aria-label="Delivery PIN or ZIP code"
            maxLength={16}
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            disabled={isChecking}
          />
          {pinInput && !isChecking && (
            <button
              type="button"
              className="pdp-pin-clear-btn"
              aria-label="Clear saved PIN code"
              onClick={() => void handleClear()}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
        <button
          type="submit"
          className="btn btn-ghost pdp-pin-btn"
          disabled={isChecking || !pinInput.trim()}
        >
          {isChecking ? (
            <>
              <Loader2 size={14} className="pdp-pin-spinner" aria-hidden="true" />
              <span>Checking</span>
            </>
          ) : (
            <span>Check</span>
          )}
        </button>
      </form>

      {!estimate && !isChecking && (
        <div className="pdp-pin-examples">
          <span>Try PIN:</span>
          {quickPinExamples.map((sample) => (
            <button
              key={sample}
              type="button"
              className="pdp-pin-sample-link tabular-nums"
              onClick={() => handleSampleClick(sample)}
            >
              {sample}
            </button>
          ))}
        </div>
      )}

      {isChecking && (
        <div className="pdp-pin-loading" role="status" aria-live="polite">
          <Loader2 size={14} className="pdp-pin-spinner" aria-hidden="true" />
          <span>Checking local warehouse stock &amp; courier dates…</span>
        </div>
      )}

      {apiError && !isChecking && (
        <p className="pdp-pin-error" role="alert">
          <AlertCircle size={14} aria-hidden="true" />
          <span>{apiError}</span>
        </p>
      )}

      {estimate && !estimate.valid && !isChecking && (
        <p className="pdp-pin-error" role="alert">
          <AlertCircle size={14} aria-hidden="true" />
          <span>{estimate.error}</span>
        </p>
      )}

      {estimate?.valid && estimate.serviceable && !isChecking && (
        <div className="pdp-pin-result" role="status" aria-live="polite">
          {/* Local Warehouse Availability Banner */}
          <div className={`pdp-pin-stock-pill ${stockToneClass}`}>
            <PackageCheck size={14} aria-hidden="true" />
            <span>{estimate.availabilityLabel}</span>
          </div>

          {/* Estimated Delivery Dates */}
          <div className="pdp-pin-eta-row">
            <Truck size={15} aria-hidden="true" />
            <div className="pdp-pin-eta-copy">
              <strong>
                Estimated Delivery by {estimate.standardEta}
                {estimate.freeDeliveryEligible ? ' · Free Delivery' : ''}
              </strong>
              <span>
                Express Priority by {estimate.expressEta} · {estimate.courierPartner}
              </span>
            </div>
          </div>

          {estimate.dispatchWindow && (
            <div className="pdp-pin-dispatch-row">
              <Clock size={13} aria-hidden="true" />
              <span>{estimate.dispatchWindow}</span>
            </div>
          )}

          {/* Trust & Return Metadata */}
          <div className="pdp-pin-meta-line">
            <span>
              <ShieldCheck size={13} aria-hidden="true" />
              {estimate.codAvailable
                ? 'Cash on Delivery & UPI available'
                : 'Verified Express & Card Checkout'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <RotateCcw size={13} aria-hidden="true" />
              30-Day Doorstep Return &amp; Replacement
            </span>
          </div>

          {/* Firestore Persistence Feedback */}
          {lastPersistedPin && (
            <div className="pdp-pin-sync-row">
              {syncStatus === 'saving' ? (
                <span className="pdp-pin-sync-badge">
                  <Loader2 size={12} className="pdp-pin-spinner" aria-hidden="true" />
                  <span>Saving PIN {lastPersistedPin} to your account…</span>
                </span>
              ) : syncStatus === 'synced' ? (
                <span className="pdp-pin-sync-badge is-synced">
                  <CheckCircle2 size={12} aria-hidden="true" />
                  <span>
                    PIN {lastPersistedPin} saved to your Waterholic profile
                  </span>
                </span>
              ) : (
                <span className="pdp-pin-sync-badge">
                  <Cloud size={12} aria-hidden="true" />
                  <span>PIN {lastPersistedPin} saved on this device ·</span>
                  <button
                    type="button"
                    className="pdp-pin-sync-link"
                    onClick={() => void handleSignInToSync()}
                  >
                    Sign in to sync
                  </button>
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
