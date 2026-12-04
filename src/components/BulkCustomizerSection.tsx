import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Building2,
  Check,
  Clock,
  Layers,
  LogIn,
  Sparkles,
  Tag,
} from 'lucide-react';
import { PRODUCTS } from '../data/products';
import { BottleColorImage } from './BottleColorImage';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';
import type { BulkQuoteRecord } from '../types/profile';
import {
  calculateBulkTier,
  submitBulkQuoteInCloud,
  subscribeUserBulkQuotes,
} from '../services/firestoreCommerceSuite';

interface BulkCustomizerSectionProps {
  defaultContactName?: string;
  defaultContactEmail?: string;
  onShowToast?: (message: string) => void;
}

const BULK_ELIGIBLE_IDS = [
  'insulated-chug',
  'glacier-tumbler',
  'trail-wide-mouth',
  'alpine-pitcher',
  'hydro-flask-sport',
];

const EVENT_TYPES = [
  'Corporate Offsite',
  'University / Campus Club',
  'Athletic Team',
  'Conference & Swag',
  'Wedding / Private Event',
] as const;

const BULK_TIERS_TABLE = [
  { range: '20 – 49', discount: '15% OFF', label: 'Starter' },
  { range: '50 – 149', discount: '22% OFF', label: 'Team' },
  { range: '150 – 299', discount: '30% OFF', label: 'Summit' },
  { range: '300 – 500', discount: '38% OFF', label: 'Enterprise' },
];

export function BulkCustomizerSection({
  defaultContactName = '',
  defaultContactEmail = '',
  onShowToast,
}: BulkCustomizerSectionProps) {
  const { user, signInWithGoogle } = useAuth();
  const { formatPrice } = useCurrency();

  const bulkProducts = useMemo(() => {
    const matched = BULK_ELIGIBLE_IDS.map((id) =>
      PRODUCTS.find((p) => p.id === id)
    ).filter((p): p is (typeof PRODUCTS)[number] => Boolean(p));
    return matched.length > 0 ? matched : PRODUCTS.slice(0, 4);
  }, []);

  const [selectedProductId, setSelectedProductId] = useState(
    bulkProducts[0]?.id ?? PRODUCTS[0].id
  );
  const selectedProduct = useMemo(
    () =>
      bulkProducts.find((p) => p.id === selectedProductId) ?? bulkProducts[0],
    [bulkProducts, selectedProductId]
  );

  const [finishIdx, setFinishIdx] = useState(0);
  const [quantity, setQuantity] = useState(60);
  const [engravingText, setEngravingText] = useState('SUMMIT 2026');
  const [organizationName, setOrganizationName] = useState('');
  const [contactName, setContactName] = useState(defaultContactName);
  const [contactEmail, setContactEmail] = useState(defaultContactEmail);
  const [eventType, setEventType] = useState<string>(EVENT_TYPES[0]);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedQuoteId, setSubmittedQuoteId] = useState<string | null>(null);
  const [myQuotes, setMyQuotes] = useState<BulkQuoteRecord[]>([]);

  useEffect(() => {
    setFinishIdx(0);
  }, [selectedProductId]);

  useEffect(() => {
    if (!contactName && (user?.displayName || defaultContactName)) {
      setContactName(user?.displayName || defaultContactName);
    }
    if (!contactEmail && (user?.email || defaultContactEmail)) {
      setContactEmail(user?.email || defaultContactEmail);
    }
  }, [user, defaultContactName, defaultContactEmail, contactName, contactEmail]);

  useEffect(() => {
    if (!user) {
      setMyQuotes([]);
      return;
    }
    const unsub = subscribeUserBulkQuotes(user.uid, (quotes) => {
      setMyQuotes(quotes);
    });
    return () => unsub();
  }, [user]);

  const activeFinish =
    selectedProduct.finishes[finishIdx] ?? selectedProduct.finishes[0];
  const tier = calculateBulkTier(quantity);
  const discountedUnitPrice = Math.max(
    1,
    Math.round(selectedProduct.price * (1 - tier.discountPct / 100) * 100) / 100
  );
  const estimatedTotal = Math.round(discountedUnitPrice * quantity * 100) / 100;
  const totalSavings = Math.max(
    0,
    Math.round((selectedProduct.price * quantity - estimatedTotal) * 100) / 100
  );

  const handleSubmitQuote = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      try {
        await signInWithGoogle();
      } catch {
        onShowToast?.('Sign in with Google to submit a custom bulk quote.');
      }
      return;
    }
    if (!organizationName.trim() || !contactEmail.trim()) {
      onShowToast?.('Please enter your organization name and contact email.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await submitBulkQuoteInCloud(user, {
        organizationName,
        contactName: contactName || user.displayName || 'Team Coordinator',
        contactEmail,
        eventType,
        productId: selectedProduct.id,
        productName: selectedProduct.name,
        finishName: activeFinish.name,
        quantity,
        engravingText,
        unitPrice: discountedUnitPrice,
        discountPct: tier.discountPct,
        estimatedTotal,
        turnaroundLabel: tier.turnaroundLabel,
        notes,
      });
      if (res.ok) {
        setSubmittedQuoteId(res.quoteId ?? 'submitted');
        setOrganizationName('');
        setNotes('');
        onShowToast?.(
          `Bulk quote for ${quantity}× ${selectedProduct.name} submitted! Our team will respond within 24 hours.`
        );
      } else {
        onShowToast?.('Could not submit quote right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      id="bulk-customizer"
      className="section bulk-customizer-section"
      aria-labelledby="bulk-customizer-heading"
      data-testid="bulk-customizer-section"
    >
      <div className="container">
        <div className="section-head bulk-section-head">
          <div>
            <span className="eyebrow">
              <Building2 size={13} aria-hidden="true" />
              Corporate, Campus &amp; Event Studio
            </span>
            <h2 id="bulk-customizer-heading" className="section-title">
              Custom Laser-Engraved Bulk Orders
            </h2>
          </div>
          <p className="section-sub">
            Outfit 20 to 500 teammates with precision-etched Waterholic gear.
            Instant tiered pricing up to 38% off with dedicated studio
            production.
          </p>
        </div>

        <div className="bulk-customizer-grid">
          {/* Left: Live Engraved Bottle Studio Preview + Tier Table */}
          <div className="bulk-preview-panel">
            <div className="bulk-preview-stage">
              <span className="bulk-preview-pill">
                <Sparkles size={12} aria-hidden="true" />
                Live Laser Etch Preview
              </span>
              <div className="bulk-bottle-wrap">
                <BottleColorImage
                  src={selectedProduct.image}
                  alt={`${selectedProduct.name} in ${activeFinish.name}`}
                  finish={activeFinish}
                  maxDimension={520}
                  className="bulk-bottle-img"
                />
                {engravingText.trim() && (
                  <div
                    className="bulk-engraving-overlay"
                    aria-label={`Laser engraving preview: ${engravingText}`}
                  >
                    <span>{engravingText.trim().toUpperCase()}</span>
                  </div>
                )}
              </div>
              <div className="bulk-preview-caption">
                <strong>
                  {selectedProduct.name} · {activeFinish.name}
                </strong>
                <span className="tabular-nums">
                  {quantity} units · {tier.tierLabel} ({tier.discountPct}% off)
                </span>
              </div>
            </div>

            <div className="bulk-tiers-grid" aria-label="Volume discount tiers">
              {BULK_TIERS_TABLE.map((t) => {
                const isCurrent =
                  (t.label === 'Starter' && quantity < 50) ||
                  (t.label === 'Team' && quantity >= 50 && quantity < 150) ||
                  (t.label === 'Summit' && quantity >= 150 && quantity < 300) ||
                  (t.label === 'Enterprise' && quantity >= 300);
                return (
                  <div
                    key={t.label}
                    className={`bulk-tier-chip${isCurrent ? ' is-active' : ''}`}
                  >
                    <span className="bulk-tier-range tabular-nums">{t.range}</span>
                    <strong>{t.discount}</strong>
                    <span className="bulk-tier-name">{t.label}</span>
                  </div>
                );
              })}
            </div>

            <div className="bulk-turnaround-strip">
              <Clock size={14} aria-hidden="true" />
              <span>{tier.turnaroundLabel}</span>
            </div>
          </div>

          {/* Right: Interactive Configurator & Quote Submission Form */}
          <form
            className="bulk-config-form"
            onSubmit={handleSubmitQuote}
            data-testid="bulk-quote-form"
          >
            <div className="bulk-config-group">
              <label className="bulk-label">
                <Layers size={13} aria-hidden="true" />
                1. Choose Bottle Model
              </label>
              <div className="bulk-model-pills">
                {bulkProducts.map((prod) => (
                  <button
                    key={prod.id}
                    type="button"
                    className={`bulk-model-pill${
                      prod.id === selectedProduct.id ? ' is-active' : ''
                    }`}
                    onClick={() => setSelectedProductId(prod.id)}
                  >
                    <span>{prod.name}</span>
                    <small className="tabular-nums">
                      from {formatPrice(prod.price)}
                    </small>
                  </button>
                ))}
              </div>
            </div>

            <div className="bulk-config-row">
              <div className="bulk-config-group">
                <label className="bulk-label">2. Finish Swatch</label>
                <div className="bulk-swatch-row">
                  {selectedProduct.finishes.map((fin, idx) => (
                    <button
                      key={fin.id}
                      type="button"
                      className={`bulk-swatch-btn${
                        idx === finishIdx ? ' is-active' : ''
                      }`}
                      aria-label={fin.name}
                      title={fin.name}
                      onClick={() => setFinishIdx(idx)}
                    >
                      <span
                        className="bulk-swatch-dot"
                        style={{ backgroundColor: fin.hex }}
                      />
                    </button>
                  ))}
                  <span className="bulk-swatch-name">{activeFinish.name}</span>
                </div>
              </div>

              <div className="bulk-config-group">
                <label htmlFor="bulk-engraving-input" className="bulk-label">
                  3. Laser Monogram / Team Text
                </label>
                <input
                  id="bulk-engraving-input"
                  type="text"
                  maxLength={28}
                  placeholder="e.g. ACME LABS · 2026"
                  value={engravingText}
                  onChange={(e) => setEngravingText(e.target.value)}
                />
              </div>
            </div>

            <div className="bulk-config-group">
              <div className="bulk-qty-head">
                <label htmlFor="bulk-qty-range" className="bulk-label">
                  4. Order Quantity (20 – 500 bottles)
                </label>
                <strong className="bulk-qty-readout tabular-nums">
                  {quantity} bottles
                </strong>
              </div>
              <input
                id="bulk-qty-range"
                type="range"
                min={20}
                max={500}
                step={5}
                value={quantity}
                onChange={(e) => setQuantity(Number(e.target.value))}
                className="bulk-range-slider"
              />
              <div className="bulk-price-summary tabular-nums">
                <div>
                  <span>Unit Price ({tier.discountPct}% off)</span>
                  <strong>{formatPrice(discountedUnitPrice)}</strong>
                </div>
                <div>
                  <span>Estimated Total</span>
                  <strong>{formatPrice(estimatedTotal)}</strong>
                </div>
                <div className="bulk-savings-col">
                  <span>
                    <Tag size={11} aria-hidden="true" /> Volume Savings
                  </span>
                  <strong>{formatPrice(totalSavings)}</strong>
                </div>
              </div>
            </div>

            <div className="bulk-form-fields">
              <div className="form-field">
                <label htmlFor="bulk-org">Company, Team, or School Name</label>
                <input
                  id="bulk-org"
                  type="text"
                  required
                  maxLength={100}
                  placeholder="e.g. Boulder Running Club / Vertex Design"
                  value={organizationName}
                  onChange={(e) => setOrganizationName(e.target.value)}
                />
              </div>
              <div className="bulk-config-row">
                <div className="form-field">
                  <label htmlFor="bulk-contact-name">Your Name</label>
                  <input
                    id="bulk-contact-name"
                    type="text"
                    required
                    maxLength={80}
                    placeholder="Alex Mercer"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="bulk-contact-email">Work / Team Email</label>
                  <input
                    id="bulk-contact-email"
                    type="email"
                    required
                    maxLength={140}
                    placeholder="team@company.com"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                  />
                </div>
              </div>
              <div className="bulk-config-row">
                <div className="form-field">
                  <label htmlFor="bulk-event-type">Event / Program Type</label>
                  <select
                    id="bulk-event-type"
                    className="filter-select"
                    value={eventType}
                    onChange={(e) => setEventType(e.target.value)}
                  >
                    {EVENT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label htmlFor="bulk-notes">Target Delivery Date / Notes</label>
                  <input
                    id="bulk-notes"
                    type="text"
                    maxLength={240}
                    placeholder="Optional event date or custom logo note"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="bulk-submit-row">
              {user ? (
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submitting}
                  data-testid="bulk-quote-submit-btn"
                >
                  {submitting
                    ? 'Submitting Quote...'
                    : `Request Custom Quote (${formatPrice(estimatedTotal)})`}
                </button>
              ) : (
                <button
                  type="submit"
                  className="btn btn-primary"
                  data-testid="bulk-quote-signin-btn"
                >
                  <LogIn size={14} aria-hidden="true" />
                  Sign In to Submit Bulk Quote
                </button>
              )}
              {submittedQuoteId && (
                <span className="bulk-submitted-pill" role="status">
                  <Check size={13} aria-hidden="true" />
                  Quote saved to your account
                </span>
              )}
            </div>
          </form>
        </div>

        {/* User's Submitted Bulk Quotes Tracker */}
        {myQuotes.length > 0 && (
          <div className="bulk-my-quotes">
            <div className="bulk-my-quotes-head">
              <h3>Your Submitted Bulk Quotes</h3>
              <span className="tabular-nums">{myQuotes.length} active</span>
            </div>
            <div className="bulk-quotes-strip">
              {myQuotes.slice(0, 4).map((q) => (
                <article key={q.id} className="bulk-quote-mini-card">
                  <div className="bulk-quote-mini-top">
                    <strong>{q.organizationName}</strong>
                    <span className={`bulk-status-badge is-${q.status}`}>
                      {q.status === 'approved'
                        ? 'Approved'
                        : q.status === 'quoted'
                          ? 'Official Quote Sent'
                          : 'In Review'}
                    </span>
                  </div>
                  <p className="tabular-nums">
                    {q.quantity}× {q.productName} ({q.finishName}) ·{' '}
                    {formatPrice(q.estimatedTotal)}
                  </p>
                  <span className="bulk-quote-mini-meta">
                    {q.engravingText ? `Etch: “${q.engravingText}” · ` : ''}
                    Submitted {q.createdAt}
                  </span>
                </article>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
