import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';
import type { SupportTicketRecord } from '../types/profile';
import {
  submitSupportTicketInCloud,
  subscribeNewsletterInCloud,
  subscribeUserSupportTickets,
} from '../services/firestoreCommerceSuite';

interface SupportSectionProps {
  defaultEmail?: string;
  defaultName?: string;
  onNewsletterJoined: (email: string) => void;
}

const FAQS = [
  {
    q: 'How does the Waterholic Lifetime Replacement Warranty work?',
    a: 'Every insulated stainless steel bottle, tumbler, and carafe is covered against vacuum-seal loss, manufacturing defects, and lid leaks for life. Submit your order ID in the form right beside this guide for a fast replacement.',
  },
  {
    q: 'How do college students claim the 15% .edu discount?',
    a: 'Enter any valid .edu or .ac email in the Campus Edition section or enter promo code CAMPUS15 inside the Shopping Bag Drawer. The 15% discount applies instantly to bottles, dorm filter pitchers, and campus bundles.',
  },
  {
    q: 'Are Waterholic bottles dishwasher safe and BPA-free?',
    a: 'All lids, silicone boots, steel straws, and glass vessels are 100% BPA/PFAS-free and top-rack dishwasher safe. Hand washing powder-coated bottles with our Bamboo Brush or Cleaning Tablets keeps matte finishes pristine for years.',
  },
  {
    q: 'What is the shipping speed and return window?',
    a: 'Orders over $18 qualify automatically for Free Express Shipping (2–4 business days). Unused gear can be returned or exchanged for another colour within 45 days at zero restocking fee.',
  },
  {
    q: 'How often should I replace water filter pitcher cartridges?',
    a: 'Each activated coconut-carbon cartridge filters up to 150 L (roughly 2 months of daily dorm or home drinking). Replacement 4-packs are always stocked under Filters & Purifiers.',
  },
];

interface FaqAccordionItemProps {
  index: number;
  question: string;
  answer: string;
  isOpen: boolean;
  onToggle: () => void;
}

function FaqAccordionItem({
  index,
  question,
  answer,
  isOpen,
  onToggle,
}: FaqAccordionItemProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLParagraphElement | null>(null);
  const hasMountedRef = useRef(false);

  useEffect(() => {
    const panel = panelRef.current;
    const content = contentRef.current;
    if (!panel || !content) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    gsap.killTweensOf([panel, content]);

    if (!hasMountedRef.current || prefersReduced) {
      hasMountedRef.current = true;
      if (isOpen) {
        gsap.set(panel, {
          display: 'block',
          height: 'auto',
          overflow: 'visible',
        });
        gsap.set(content, { opacity: 1, y: 0 });
      } else {
        gsap.set(panel, {
          display: 'none',
          height: 0,
          overflow: 'hidden',
        });
        gsap.set(content, { opacity: 0, y: -6 });
      }
      return;
    }

    if (isOpen) {
      const startHeight =
        panel.style.display === 'none' ? 0 : panel.offsetHeight;
      gsap.set(panel, {
        display: 'block',
        overflow: 'hidden',
        height: startHeight,
      });
      const targetHeight = panel.scrollHeight;

      gsap.to(panel, {
        height: targetHeight,
        duration: 0.34,
        ease: 'power2.out',
        onComplete: () => {
          gsap.set(panel, { height: 'auto', overflow: 'visible' });
        },
      });
      gsap.fromTo(
        content,
        { opacity: 0, y: -7 },
        {
          opacity: 1,
          y: 0,
          duration: 0.3,
          delay: 0.04,
          ease: 'power2.out',
          clearProps: 'transform',
        }
      );
    } else {
      const currentHeight = panel.offsetHeight;
      gsap.set(panel, {
        height: currentHeight,
        overflow: 'hidden',
      });
      gsap.to(content, {
        opacity: 0,
        y: -5,
        duration: 0.18,
        ease: 'power2.in',
      });
      gsap.to(panel, {
        height: 0,
        duration: 0.26,
        ease: 'power2.inOut',
        onComplete: () => {
          gsap.set(panel, { display: 'none' });
        },
      });
    }

    return () => {
      gsap.killTweensOf([panel, content]);
    };
  }, [isOpen]);

  const triggerId = `faq-trigger-${index}`;
  const panelId = `faq-panel-${index}`;

  return (
    <div
      className={`faq-item${isOpen ? ' is-open' : ''}`}
      data-testid={`faq-item-${index}`}
    >
      <button
        id={triggerId}
        type="button"
        className="faq-trigger"
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={onToggle}
      >
        <span>{question}</span>
        <span className="faq-icon" aria-hidden="true">
          {isOpen ? '−' : '+'}
        </span>
      </button>
      <div
        id={panelId}
        ref={panelRef}
        role="region"
        aria-labelledby={triggerId}
        aria-hidden={!isOpen}
        className="faq-answer-panel"
      >
        <p ref={contentRef} className="faq-answer">
          {answer}
        </p>
      </div>
    </div>
  );
}

export function SupportSection({
  defaultEmail = '',
  defaultName = '',
  onNewsletterJoined,
}: SupportSectionProps) {
  const { user } = useAuth();
  const { currency, formatPrice } = useCurrency();
  const [openFaq, setOpenFaq] = useState<number>(0);
  const [supportName, setSupportName] = useState(defaultName);
  const [supportEmail, setSupportEmail] = useState(defaultEmail);
  const [supportOrderNumber, setSupportOrderNumber] = useState('');
  const [supportTopic, setSupportTopic] = useState('Lifetime Warranty Claim');
  const [supportMessage, setSupportMessage] = useState('');
  const [supportSubmitting, setSupportSubmitting] = useState(false);
  const [supportError, setSupportError] = useState<string | null>(null);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [myTickets, setMyTickets] = useState<SupportTicketRecord[]>([]);

  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterDone, setNewsletterDone] = useState(false);
  const [newsletterBusy, setNewsletterBusy] = useState(false);

  useEffect(() => {
    if (defaultName && !supportName) setSupportName(defaultName);
    if (defaultEmail && !supportEmail) setSupportEmail(defaultEmail);
  }, [defaultName, defaultEmail, supportName, supportEmail]);

  useEffect(() => {
    if (!user) {
      setMyTickets([]);
      return;
    }
    return subscribeUserSupportTickets(user.uid, setMyTickets);
  }, [user]);

  const handleSupportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supportName.trim() || !supportEmail.trim() || supportMessage.trim().length < 5) {
      setSupportError('Please fill in your name, email, and at least 5 characters describing your request.');
      return;
    }
    setSupportError(null);
    setSupportSubmitting(true);
    try {
      const result = await submitSupportTicketInCloud(user, {
        name: supportName,
        email: supportEmail,
        topic: supportTopic,
        orderNumber: supportOrderNumber || undefined,
        message: supportMessage,
      });
      if (result.ok && result.ticketId) {
        setTicketId(result.ticketId);
        setSupportMessage('');
        setSupportOrderNumber('');
      } else {
        setSupportError('Could not save your request right now. Please check your details and try again.');
      }
    } finally {
      setSupportSubmitting(false);
    }
  };

  const handleNewsletter = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newsletterEmail.trim();
    if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) return;
    setNewsletterBusy(true);
    try {
      await subscribeNewsletterInCloud(cleaned, 'support', currency.code);
      setNewsletterDone(true);
      onNewsletterJoined(cleaned);
      setNewsletterEmail('');
    } finally {
      setNewsletterBusy(false);
    }
  };

  return (
    <section id="support" className="support-section" aria-label="Support, Warranty and Newsletter">
      <div className="container">
        <div className="support-header">
          <div>
            <span className="campus-kicker">Care, Warranty & Help</span>
            <h2 className="section-title">Here for every refill.</h2>
          </div>
          <div className="support-guarantees tabular-nums">
            <span>Lifetime Warranty</span>
            <span aria-hidden="true">·</span>
            <span>45-Day Returns</span>
            <span aria-hidden="true">·</span>
            <span>Free Express {formatPrice(18)}+</span>
          </div>
        </div>

        <div className="support-grid">
          {/* Interactive FAQ Accordion */}
          <div className="faq-column">
            <h3 className="support-col-title">Frequently Asked Questions</h3>
            <div className="faq-list">
              {FAQS.map((item, idx) => {
                const isOpen = openFaq === idx;
                const answerText =
                  item.q === 'What is the shipping speed and return window?'
                    ? `Orders over ${formatPrice(18)} qualify automatically for Free Express Shipping (2–4 business days). Unused gear can be returned or exchanged for another colour within 45 days at zero restocking fee.`
                    : item.a;
                return (
                  <FaqAccordionItem
                    key={item.q}
                    index={idx}
                    question={item.q}
                    answer={answerText}
                    isOpen={isOpen}
                    onToggle={() => setOpenFaq(isOpen ? -1 : idx)}
                  />
                );
              })}
            </div>
          </div>

          {/* Support & Warranty Claim Form */}
          <div className="support-form-card">
            <h3 className="support-col-title">Contact Support & Warranty</h3>
            {ticketId ? (
              <div className="support-ticket-done" role="status">
                <div className="receipt-check" aria-hidden="true">
                  ✓
                </div>
                <h4>Ticket {ticketId} Saved</h4>
                <p>
                  Logged to Waterholic Care &amp; Warranty. Our specialists will reply to{' '}
                  <strong>{supportEmail}</strong> within 1 business day.
                </p>
                <button
                  type="button"
                  className="btn-card-secondary"
                  onClick={() => setTicketId(null)}
                >
                  Send Another Request
                </button>
              </div>
            ) : (
              <form className="checkout-form" onSubmit={(e) => void handleSupportSubmit(e)}>
                <div className="form-field">
                  <label htmlFor="sup-name">Your Name</label>
                  <input
                    id="sup-name"
                    type="text"
                    required
                    placeholder="Your full name"
                    value={supportName}
                    onChange={(e) => setSupportName(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="sup-email">Email</label>
                  <input
                    id="sup-email"
                    type="email"
                    required
                    placeholder="you@domain.com"
                    value={supportEmail}
                    onChange={(e) => setSupportEmail(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="sup-topic">Topic</label>
                  <select
                    id="sup-topic"
                    className="filter-select"
                    value={supportTopic}
                    onChange={(e) => setSupportTopic(e.target.value)}
                  >
                    <option value="Lifetime Warranty Claim">Lifetime Warranty Claim</option>
                    <option value="Order & Shipping Status">Order & Shipping Status</option>
                    <option value="Campus Bulk / Club Order">Campus Bulk / Club Order</option>
                    <option value="Product & Filter Advice">Product & Filter Advice</option>
                  </select>
                </div>
                <div className="form-field">
                  <label htmlFor="sup-order">Order Number (optional)</label>
                  <input
                    id="sup-order"
                    type="text"
                    placeholder="e.g. WH-4821"
                    value={supportOrderNumber}
                    onChange={(e) => setSupportOrderNumber(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="sup-msg">How can we help?</label>
                  <textarea
                    id="sup-msg"
                    rows={3}
                    required
                    minLength={5}
                    placeholder="Describe your warranty claim, order question, or product inquiry..."
                    value={supportMessage}
                    onChange={(e) => setSupportMessage(e.target.value)}
                  />
                </div>
                {supportError && (
                  <p className="footer-newsletter-error" role="alert">
                    {supportError}
                  </p>
                )}
                <button
                  type="submit"
                  className="btn btn-primary btn-full"
                  disabled={supportSubmitting}
                >
                  {supportSubmitting ? 'Saving Ticket...' : 'Submit Request'}
                </button>
              </form>
            )}

            {user && myTickets.length > 0 && (
              <div className="support-my-tickets" aria-label="Your recent support tickets">
                <h4 className="support-my-tickets-title">
                  Your Support Tickets ({myTickets.length})
                </h4>
                <div className="support-ticket-history">
                  {myTickets.slice(0, 3).map((t) => (
                    <div key={t.id} className="support-ticket-item">
                      <div className="support-ticket-item-top">
                        <strong>{t.topic}</strong>
                        <span className={`bulk-status-badge is-${t.status === 'resolved' ? 'approved' : t.status === 'in_progress' ? 'quoted' : 'new'}`}>
                          {t.status.replace('_', ' ')}
                        </span>
                      </div>
                      <p className="profile-muted">
                        {t.id} · {t.createdAt}
                      </p>
                      {t.adminReply && (
                        <div className="admin-existing-answer">
                          <strong>Waterholic Care:</strong> {t.adminReply}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Hydration Dispatch Newsletter Bar */}
        <div className="newsletter-bar">
          <div>
            <h3>Join the Waterholic Hydration Dispatch</h3>
            <p className="profile-muted">
              Get early access to seasonal bottle colours and instant promo code{' '}
              <code>WATER10</code> for 10% off your first bag.
            </p>
          </div>
          {newsletterDone ? (
            <div className="student-perk-active" role="status">
              <span className="perk-check" aria-hidden="true">
                ✓
              </span>
              <div>
                <strong>Welcome to Waterholic</strong>
                <span>Use code WATER10 in your Bag for 10% off</span>
              </div>
            </div>
          ) : (
            <form className="student-perk-form" onSubmit={(e) => void handleNewsletter(e)}>
              <div className="student-input-row">
                <input
                  type="email"
                  required
                  className="student-email-input"
                  placeholder="Enter your email for 10% off..."
                  aria-label="Newsletter email address"
                  value={newsletterEmail}
                  onChange={(e) => setNewsletterEmail(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={newsletterBusy}
                >
                  {newsletterBusy ? 'Joining...' : 'Subscribe'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}

