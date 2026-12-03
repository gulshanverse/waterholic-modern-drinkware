import { useEffect, useMemo, useState } from 'react';
import { HelpCircle, Search, Send, ThumbsUp } from 'lucide-react';
import type { Product } from '../data/products';
import type { ProductQuestion } from '../types/profile';
import { useAuth } from '../contexts/AuthContext';
import { getSeededProductQuestions } from '../utils/commerceLaunch';

interface ProductQaSectionProps {
  product: Product;
  defaultAuthor: string;
}

const LOCAL_QA_PREFIX = 'wh_local_qa_v1_';

function loadLocalQuestions(productId: string): ProductQuestion[] {
  try {
    const raw = window.localStorage.getItem(`${LOCAL_QA_PREFIX}${productId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalQuestions(productId: string, list: ProductQuestion[]): void {
  try {
    window.localStorage.setItem(
      `${LOCAL_QA_PREFIX}${productId}`,
      JSON.stringify(list.slice(0, 20))
    );
  } catch {
    // Ignore quota errors
  }
}

export function ProductQaSection({
  product,
  defaultAuthor,
}: ProductQaSectionProps) {
  const {
    user,
    subscribeProductQuestions,
    submitProductQuestionToCloud,
    upvoteProductQuestionInCloud,
  } = useAuth();

  const [cloudQuestions, setCloudQuestions] = useState<ProductQuestion[]>([]);
  const [localQuestions, setLocalQuestions] = useState<ProductQuestion[]>(() =>
    loadLocalQuestions(product.id)
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [showAskForm, setShowAskForm] = useState(false);
  const [questionDraft, setQuestionDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [upvotedIds, setUpvotedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setLocalQuestions(loadLocalQuestions(product.id));
    setSearchQuery('');
    setShowAskForm(false);
    setQuestionDraft('');
    setStatusMessage('');

    const unsub = subscribeProductQuestions(product.id, (list) => {
      setCloudQuestions(list);
    });
    return () => unsub();
  }, [product.id, subscribeProductQuestions]);

  const seededQuestions = useMemo(
    () => getSeededProductQuestions(product),
    [product]
  );

  const mergedQuestions = useMemo(() => {
    const seenIds = new Set<string>();
    const combined: ProductQuestion[] = [];
    for (const q of [...cloudQuestions, ...localQuestions, ...seededQuestions]) {
      if (seenIds.has(q.id)) continue;
      seenIds.add(q.id);
      combined.push(q);
    }
    return combined;
  }, [cloudQuestions, localQuestions, seededQuestions]);

  const filteredQuestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return mergedQuestions;
    return mergedQuestions.filter(
      (item) =>
        item.question.toLowerCase().includes(q) ||
        (item.answer ?? '').toLowerCase().includes(q)
    );
  }, [mergedQuestions, searchQuery]);

  const handleAskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = questionDraft.trim().slice(0, 300);
    if (cleaned.length < 5) {
      setStatusMessage('Please enter at least 5 characters for your question.');
      return;
    }
    setSubmitting(true);
    setStatusMessage('');

    if (user) {
      const saved = await submitProductQuestionToCloud({
        productId: product.id,
        question: cleaned,
        authorName: defaultAuthor || user.displayName || 'Waterholic Member',
      });
      if (saved) {
        setQuestionDraft('');
        setShowAskForm(false);
        setStatusMessage('Your question was posted and synced to Waterholic Q&A.');
        setSubmitting(false);
        return;
      }
    }

    // Guest or offline fallback saved to localStorage
    const fallbackItem: ProductQuestion = {
      id: `local-qa-${Date.now()}`,
      productId: product.id,
      authorName: defaultAuthor || 'Shopper',
      question: cleaned,
      answer:
        'Thanks for asking! Our hydration specialists usually answer within a few hours — check specs above for immediate thermal & material details.',
      answeredBy: 'Waterholic Support Queue',
      helpfulCount: 0,
      createdAt: new Date().toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
    };
    const nextLocal = [fallbackItem, ...localQuestions];
    setLocalQuestions(nextLocal);
    saveLocalQuestions(product.id, nextLocal);
    setQuestionDraft('');
    setShowAskForm(false);
    setStatusMessage(
      user
        ? 'Question saved locally while cloud sync reconnects.'
        : 'Question posted! Sign in with Google anytime to publish publicly across devices.'
    );
    setSubmitting(false);
  };

  const handleUpvote = async (item: ProductQuestion) => {
    if (upvotedIds.has(item.id)) return;
    setUpvotedIds((prev) => new Set(prev).add(item.id));
    if (user && !item.seeded && !item.id.startsWith('local-qa-')) {
      await upvoteProductQuestionInCloud(item.id, item.helpfulCount);
    }
  };

  return (
    <section className="pdp-qa-section" aria-label="Customer Questions and Answers">
      <div className="pdp-qa-head">
        <div className="pdp-qa-title-group">
          <span className="config-label pdp-qa-heading">
            <HelpCircle size={14} aria-hidden="true" />
            Customer Questions &amp; Answers ({mergedQuestions.length})
          </span>
        </div>
        <button
          type="button"
          className="reset-filters-link"
          onClick={() => {
            setShowAskForm((v) => !v);
            setStatusMessage('');
          }}
        >
          {showAskForm ? 'Cancel' : 'Ask a Question'}
        </button>
      </div>

      <div className="pdp-qa-search">
        <Search size={14} aria-hidden="true" />
        <input
          type="search"
          placeholder="Search Q&A (e.g. leak-proof, dishwasher, ice, filter)..."
          aria-label="Search customer questions and answers"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      {showAskForm && (
        <form className="pdp-qa-form" onSubmit={handleAskSubmit}>
          <textarea
            rows={2}
            maxLength={300}
            required
            placeholder={`Ask about ${product.name} sizing, compatibility, or care...`}
            aria-label="Your question"
            value={questionDraft}
            onChange={(e) => setQuestionDraft(e.target.value)}
          />
          <div className="pdp-qa-form-bar">
            <span className="pdp-qa-char-count tabular-nums">
              {questionDraft.trim().length} / 300
            </span>
            <button
              type="submit"
              className="btn btn-primary pdp-qa-submit-btn"
              disabled={submitting}
            >
              <Send size={13} aria-hidden="true" />
              <span>{submitting ? 'Posting…' : 'Post Question'}</span>
            </button>
          </div>
        </form>
      )}

      {statusMessage && (
        <p className="pdp-qa-status" role="status">
          {statusMessage}
        </p>
      )}

      <div className="pdp-qa-list">
        {filteredQuestions.length === 0 ? (
          <div className="pdp-qa-empty">
            No questions match &ldquo;{searchQuery}&rdquo;. Ask it directly above and our team will respond.
          </div>
        ) : (
          filteredQuestions.map((item) => {
            const voted = upvotedIds.has(item.id);
            const displayHelpful =
              item.helpfulCount +
              (voted && (item.seeded || item.id.startsWith('local-qa-') || !user)
                ? 1
                : 0);
            return (
              <article key={item.id} className="pdp-qa-card">
                <div className="pdp-qa-q-row">
                  <span className="pdp-qa-badge">Q</span>
                  <p className="pdp-qa-q-text">{item.question}</p>
                </div>
                <div className="pdp-qa-a-row">
                  <span className="pdp-qa-badge is-answer">A</span>
                  <div className="pdp-qa-a-body">
                    <p className="pdp-qa-a-text">
                      {item.answer ||
                        'Awaiting response from the Waterholic Product Team.'}
                    </p>
                    <div className="pdp-qa-meta-row">
                      <span>
                        Asked by {item.authorName} · {item.createdAt}
                        {item.answeredBy ? ` · Answered by ${item.answeredBy}` : ''}
                      </span>
                      <button
                        type="button"
                        className={`review-helpful-btn tabular-nums${voted ? ' is-active' : ''}`}
                        aria-pressed={voted}
                        onClick={() => handleUpvote(item)}
                      >
                        <ThumbsUp size={12} aria-hidden="true" />
                        <span>
                          Helpful{displayHelpful > 0 ? ` (${displayHelpful})` : ''}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
