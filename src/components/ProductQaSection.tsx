import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  HelpCircle,
  MessageSquarePlus,
  Search,
  Send,
  ThumbsUp,
} from 'lucide-react';
import type { Product } from '../data/products';
import type {
  ProductAnswer,
  ProductQaTopic,
  ProductQuestion,
} from '../types/profile';
import { useAuth } from '../contexts/AuthContext';
import { getSeededProductQuestions } from '../utils/commerceLaunch';

interface ProductQaSectionProps {
  product: Product;
  activeFinishName?: string;
  defaultAuthor: string;
  onQuestionCountChange?: (count: number) => void;
}

const LOCAL_QA_PREFIX = 'wh_local_qa_v1_';
const LOCAL_ANSWERS_PREFIX = 'wh_local_qa_answers_v1_';

const TOPIC_META: Record<ProductQaTopic, { label: string }> = {
  specs: { label: 'Specs & Insulation' },
  finishes: { label: 'Finishes & Coating' },
  care: { label: 'Care & Cleaning' },
  general: { label: 'General' },
};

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

function loadLocalAnswers(questionId: string): ProductAnswer[] {
  try {
    const raw = window.localStorage.getItem(
      `${LOCAL_ANSWERS_PREFIX}${questionId}`
    );
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalAnswers(questionId: string, list: ProductAnswer[]): void {
  try {
    window.localStorage.setItem(
      `${LOCAL_ANSWERS_PREFIX}${questionId}`,
      JSON.stringify(list.slice(0, 20))
    );
  } catch {
    // Ignore quota errors
  }
}

interface QuestionThreadCardProps {
  item: ProductQuestion;
  defaultAuthor: string;
  questionVoted: boolean;
  onUpvoteQuestion: (item: ProductQuestion) => void;
}

function QuestionThreadCard({
  item,
  defaultAuthor,
  questionVoted,
  onUpvoteQuestion,
}: QuestionThreadCardProps) {
  const {
    user,
    subscribeProductAnswers,
    submitProductAnswerToCloud,
    upvoteProductAnswerInCloud,
  } = useAuth();

  const isCloudQuestion = !item.seeded && !item.id.startsWith('local-qa-');

  const [cloudAnswers, setCloudAnswers] = useState<ProductAnswer[]>([]);
  const [localAnswers, setLocalAnswers] = useState<ProductAnswer[]>(() =>
    loadLocalAnswers(item.id)
  );
  const [showReplyForm, setShowReplyForm] = useState(false);
  const [replyDraft, setReplyDraft] = useState('');
  const [replySubmitting, setReplySubmitting] = useState(false);
  const [replyNotice, setReplyNotice] = useState('');
  const [votedAnswerIds, setVotedAnswerIds] = useState<Set<string>>(
    () => new Set()
  );

  useEffect(() => {
    setLocalAnswers(loadLocalAnswers(item.id));
    if (!isCloudQuestion) {
      setCloudAnswers([]);
      return;
    }
    const unsub = subscribeProductAnswers(item.id, (list) => {
      setCloudAnswers(list);
    });
    return () => unsub();
  }, [item.id, isCloudQuestion, subscribeProductAnswers]);

  const mergedAnswers = useMemo<ProductAnswer[]>(() => {
    const seen = new Set<string>();
    const combined: ProductAnswer[] = [];
    const seededList: ProductAnswer[] =
      item.answers && item.answers.length > 0
        ? item.answers
        : item.answer
          ? [
              {
                id: `${item.id}-legacy-ans`,
                questionId: item.id,
                authorName: item.answeredBy || 'Waterholic Product Team',
                answerText: item.answer,
                helpfulCount: 0,
                isOfficial: true,
                createdAt: item.createdAt,
                seeded: true,
              },
            ]
          : [];

    for (const ans of [...cloudAnswers, ...localAnswers, ...seededList]) {
      if (seen.has(ans.id)) continue;
      seen.add(ans.id);
      combined.push(ans);
    }
    return combined;
  }, [cloudAnswers, localAnswers, item]);

  const alreadyUpvotedQuestion =
    questionVoted ||
    Boolean(user && item.upvotedBy && item.upvotedBy.includes(user.uid));

  const displayQuestionHelpful =
    item.helpfulCount +
    (questionVoted && (!isCloudQuestion || !user) ? 1 : 0);

  const handleSubmitAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = replyDraft.trim().slice(0, 500);
    if (cleaned.length < 2) return;
    setReplySubmitting(true);
    setReplyNotice('');

    if (user && isCloudQuestion) {
      const saved = await submitProductAnswerToCloud({
        questionId: item.id,
        answerText: cleaned,
        authorName: defaultAuthor || user.displayName || 'Verified Owner',
      });
      if (saved) {
        setReplyDraft('');
        setShowReplyForm(false);
        setReplyNotice('Answer published to Waterholic Q&A.');
        setReplySubmitting(false);
        return;
      }
    }

    const fallbackAns: ProductAnswer = {
      id: `local-ans-${Date.now()}`,
      questionId: item.id,
      authorName: defaultAuthor || user?.displayName || 'Community Member',
      answerText: cleaned,
      helpfulCount: 0,
      isOfficial: false,
      createdAt: new Date().toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
    };
    const nextLocal = [fallbackAns, ...localAnswers];
    setLocalAnswers(nextLocal);
    saveLocalAnswers(item.id, nextLocal);
    setReplyDraft('');
    setShowReplyForm(false);
    setReplyNotice(
      user && isCloudQuestion
        ? 'Answer saved locally while cloud sync reconnects.'
        : 'Answer added! Sign in to publish community replies across devices.'
    );
    setReplySubmitting(false);
  };

  const handleUpvoteAnswer = async (ans: ProductAnswer) => {
    const alreadyVoted =
      votedAnswerIds.has(ans.id) ||
      Boolean(user && ans.upvotedBy && ans.upvotedBy.includes(user.uid));
    if (alreadyVoted) return;

    setVotedAnswerIds((prev) => new Set(prev).add(ans.id));
    const isCloudAnswer =
      isCloudQuestion && !ans.seeded && !ans.id.startsWith('local-ans-');
    if (user && isCloudAnswer) {
      await upvoteProductAnswerInCloud(item.id, ans.id);
    }
  };

  const topicLabel = item.topic ? TOPIC_META[item.topic]?.label : undefined;

  return (
    <article className="pdp-qa-card">
      <div className="pdp-qa-q-header">
        <div className="pdp-qa-q-row">
          <span className="pdp-qa-badge">Q</span>
          <div className="pdp-qa-q-body">
            {(topicLabel || item.finishName) && (
              <div className="pdp-qa-tags">
                {topicLabel && (
                  <span className="pdp-qa-topic-chip">{topicLabel}</span>
                )}
                {item.finishName && (
                  <span className="pdp-qa-finish-chip">
                    Finish: {item.finishName}
                  </span>
                )}
              </div>
            )}
            <p className="pdp-qa-q-text">{item.question}</p>
            <div className="pdp-qa-meta-row">
              <span>
                Asked by {item.authorName} · {item.createdAt}
              </span>
              <div className="pdp-qa-q-actions">
                <button
                  type="button"
                  className={`review-helpful-btn tabular-nums${alreadyUpvotedQuestion ? ' is-active' : ''}`}
                  aria-pressed={alreadyUpvotedQuestion}
                  onClick={() => onUpvoteQuestion(item)}
                >
                  <ThumbsUp size={12} aria-hidden="true" />
                  <span>
                    Upvote{displayQuestionHelpful > 0 ? ` (${displayQuestionHelpful})` : ''}
                  </span>
                </button>
                <button
                  type="button"
                  className="pdp-qa-reply-toggle"
                  onClick={() => {
                    setShowReplyForm((v) => !v);
                    setReplyNotice('');
                  }}
                >
                  <MessageSquarePlus size={12} aria-hidden="true" />
                  <span>{showReplyForm ? 'Cancel' : 'Answer'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Answers Thread */}
      <div className="pdp-qa-answers-stack">
        {mergedAnswers.length === 0 ? (
          <div className="pdp-qa-a-row">
            <span className="pdp-qa-badge is-answer">A</span>
            <p className="pdp-qa-a-text pdp-qa-awaiting">
              No answers yet — be the first owner to share your experience.
            </p>
          </div>
        ) : (
          mergedAnswers.map((ans) => {
            const isCloudAns =
              isCloudQuestion &&
              !ans.seeded &&
              !ans.id.startsWith('local-ans-');
            const ansVoted =
              votedAnswerIds.has(ans.id) ||
              Boolean(user && ans.upvotedBy && ans.upvotedBy.includes(user.uid));
            const displayAnsHelpful =
              ans.helpfulCount +
              (votedAnswerIds.has(ans.id) && (!isCloudAns || !user) ? 1 : 0);

            return (
              <div key={ans.id} className="pdp-qa-a-row">
                <span className="pdp-qa-badge is-answer">A</span>
                <div className="pdp-qa-a-body">
                  <p className="pdp-qa-a-text">{ans.answerText}</p>
                  <div className="pdp-qa-meta-row">
                    <span className="pdp-qa-answer-author">
                      {ans.isOfficial && (
                        <span className="pdp-qa-official-tag">
                          <CheckCircle2 size={11} aria-hidden="true" />
                          Official
                        </span>
                      )}
                      <span>
                        {ans.authorName} · {ans.createdAt}
                      </span>
                    </span>
                    <button
                      type="button"
                      className={`review-helpful-btn tabular-nums${ansVoted ? ' is-active' : ''}`}
                      aria-pressed={ansVoted}
                      onClick={() => void handleUpvoteAnswer(ans)}
                    >
                      <ThumbsUp size={12} aria-hidden="true" />
                      <span>
                        Helpful{displayAnsHelpful > 0 ? ` (${displayAnsHelpful})` : ''}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Inline Answer Composer */}
      {showReplyForm && (
        <form className="pdp-qa-reply-form" onSubmit={handleSubmitAnswer}>
          <textarea
            rows={2}
            maxLength={500}
            required
            placeholder="Share a helpful answer about fit, insulation, or finish durability..."
            aria-label="Write your answer"
            value={replyDraft}
            onChange={(e) => setReplyDraft(e.target.value)}
          />
          <div className="pdp-qa-form-bar">
            <span className="pdp-qa-char-count tabular-nums">
              {replyDraft.trim().length} / 500
            </span>
            <button
              type="submit"
              className="btn btn-primary pdp-qa-submit-btn"
              disabled={replySubmitting || replyDraft.trim().length < 2}
            >
              <Send size={12} aria-hidden="true" />
              <span>{replySubmitting ? 'Posting…' : 'Post Answer'}</span>
            </button>
          </div>
        </form>
      )}

      {replyNotice && (
        <p className="pdp-qa-status" role="status">
          {replyNotice}
        </p>
      )}
    </article>
  );
}

export function ProductQaSection({
  product,
  activeFinishName,
  defaultAuthor,
  onQuestionCountChange,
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
  const [topicFilter, setTopicFilter] = useState<'all' | ProductQaTopic>('all');
  const [showAskForm, setShowAskForm] = useState(false);
  const [questionTopic, setQuestionTopic] = useState<ProductQaTopic>('specs');
  const [tagCurrentFinish, setTagCurrentFinish] = useState(true);
  const [questionDraft, setQuestionDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [upvotedIds, setUpvotedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setLocalQuestions(loadLocalQuestions(product.id));
    setSearchQuery('');
    setTopicFilter('all');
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

  useEffect(() => {
    onQuestionCountChange?.(mergedQuestions.length);
  }, [mergedQuestions.length, onQuestionCountChange]);

  const filteredQuestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mergedQuestions.filter((item) => {
      if (topicFilter !== 'all' && (item.topic ?? 'general') !== topicFilter) {
        return false;
      }
      if (!q) return true;
      const inAnswers = (item.answers ?? []).some((a) =>
        a.answerText.toLowerCase().includes(q)
      );
      return (
        item.question.toLowerCase().includes(q) ||
        (item.answer ?? '').toLowerCase().includes(q) ||
        (item.finishName ?? '').toLowerCase().includes(q) ||
        inAnswers
      );
    });
  }, [mergedQuestions, searchQuery, topicFilter]);

  const handleAskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = questionDraft.trim().slice(0, 300);
    if (cleaned.length < 5) {
      setStatusMessage('Please enter at least 5 characters for your question.');
      return;
    }
    setSubmitting(true);
    setStatusMessage('');

    const finishContext =
      questionTopic === 'finishes' && tagCurrentFinish && activeFinishName
        ? activeFinishName
        : undefined;

    if (user) {
      const saved = await submitProductQuestionToCloud({
        productId: product.id,
        question: cleaned,
        topic: questionTopic,
        finishName: finishContext,
        authorName: defaultAuthor || user.displayName || 'Waterholic Member',
      });
      if (saved) {
        setQuestionDraft('');
        setShowAskForm(false);
        setTopicFilter('all');
        setStatusMessage(
          'Your question was posted and synced to Waterholic Q&A.'
        );
        setSubmitting(false);
        return;
      }
    }

    const fallbackItem: ProductQuestion = {
      id: `local-qa-${Date.now()}`,
      productId: product.id,
      authorName: defaultAuthor || 'Shopper',
      topic: questionTopic,
      finishName: finishContext,
      question: cleaned,
      answers: [
        {
          id: `local-qa-ans-${Date.now()}`,
          questionId: `local-qa-${Date.now()}`,
          authorName: 'Waterholic Support Queue',
          answerText:
            'Thanks for asking! Our hydration specialists usually answer within a few hours — sign in with Google to publish live for community replies.',
          helpfulCount: 0,
          isOfficial: true,
          createdAt: new Date().toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
        },
      ],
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
    setTopicFilter('all');
    setStatusMessage(
      user
        ? 'Question saved locally while cloud sync reconnects.'
        : 'Question posted! Sign in with Google anytime to sync publicly across devices.'
    );
    setSubmitting(false);
  };

  const handleUpvoteQuestion = async (item: ProductQuestion) => {
    const alreadyVoted =
      upvotedIds.has(item.id) ||
      Boolean(user && item.upvotedBy && item.upvotedBy.includes(user.uid));
    if (alreadyVoted) return;
    setUpvotedIds((prev) => new Set(prev).add(item.id));
    if (user && !item.seeded && !item.id.startsWith('local-qa-')) {
      await upvoteProductQuestionInCloud(item.id, item.helpfulCount);
    }
  };

  return (
    <section
      className="pdp-qa-section"
      aria-label="Customer Questions and Answers"
    >
      <div className="pdp-qa-head">
        <div className="pdp-qa-title-group">
          <span className="config-label pdp-qa-heading">
            <HelpCircle size={14} aria-hidden="true" />
            Questions about Specs &amp; Finishes ({mergedQuestions.length})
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

      {/* Topic Filter Pills */}
      <div
        className="review-filter-bar"
        role="tablist"
        aria-label="Filter Q&A by topic"
      >
        {(
          [
            { key: 'all', label: `All (${mergedQuestions.length})` },
            { key: 'specs', label: 'Specs' },
            { key: 'finishes', label: 'Finishes' },
            { key: 'care', label: 'Care' },
          ] as const
        ).map((tab) => {
          const isActive = topicFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`review-filter-btn tabular-nums${isActive ? ' is-active' : ''}`}
              onClick={() => setTopicFilter(tab.key)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="pdp-qa-search">
        <Search size={14} aria-hidden="true" />
        <input
          type="search"
          placeholder="Search Q&A (e.g. leak-proof, coating, ice, steel, lid)..."
          aria-label="Search customer questions and answers"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      {showAskForm && (
        <form className="pdp-qa-form" onSubmit={handleAskSubmit}>
          <div className="pdp-qa-topic-picker">
            <span className="pdp-qa-topic-label">Topic:</span>
            {(
              [
                { key: 'specs', label: 'Bottle Specs' },
                { key: 'finishes', label: 'Finishes & Coating' },
                { key: 'care', label: 'Care' },
                { key: 'general', label: 'General' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={`pdp-qa-topic-btn${questionTopic === opt.key ? ' is-active' : ''}`}
                onClick={() => setQuestionTopic(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {questionTopic === 'finishes' && activeFinishName && (
            <label className="pdp-qa-finish-toggle">
              <input
                type="checkbox"
                checked={tagCurrentFinish}
                onChange={(e) => setTagCurrentFinish(e.target.checked)}
              />
              <span>Tag current finish ({activeFinishName})</span>
            </label>
          )}

          <textarea
            rows={2}
            maxLength={300}
            required
            placeholder={`Ask about ${product.name} specs, insulation, or ${activeFinishName || 'finish'} durability...`}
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
            No questions match this filter yet. Ask directly above and our team
            or community owners will respond.
          </div>
        ) : (
          filteredQuestions.map((item) => (
            <QuestionThreadCard
              key={item.id}
              item={item}
              defaultAuthor={defaultAuthor}
              questionVoted={upvotedIds.has(item.id)}
              onUpvoteQuestion={handleUpvoteQuestion}
            />
          ))
        )}
      </div>
    </section>
  );
}
