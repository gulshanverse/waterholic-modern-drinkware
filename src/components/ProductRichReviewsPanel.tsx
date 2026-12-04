import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Camera,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  SlidersHorizontal,
  Star,
  ThumbsUp,
  X,
} from 'lucide-react';
import type { Product } from '../data/products';
import type { ProductReview } from '../types/profile';
import { useAuth } from '../contexts/AuthContext';
import {
  compressMediaImageDataUrl,
  subscribeProductReviews,
  submitProductReviewInCloud,
  upvoteProductReviewInCloud,
} from '../services/firestoreCommerceSuite';

interface ProductRichReviewsPanelProps {
  product: Product;
  activeFinishName: string;
  activeSizeLabel: string;
  defaultAuthor: string;
  seededReviews: Array<
    ProductReview & { finishUsed?: string; helpfulBase: number }
  >;
  customReviews: ProductReview[];
  onSubmitLocalReview: (
    productId: string,
    review: Omit<ProductReview, 'id' | 'date'>
  ) => void;
  onShowToast?: (message: string) => void;
}

type RatingFilter = 'all' | 5 | 4 | 'low';
type ReviewSortMode = 'helpful' | 'newest' | 'highest';

const STAR_LABELS: Record<number, string> = {
  0: 'Tap a star to rate',
  1: '1 / 5 · Poor',
  2: '2 / 5 · Fair',
  3: '3 / 5 · Good',
  4: '4 / 5 · Very Good',
  5: '5 / 5 · Excellent',
};

function StarRow({ rating, size = 13 }: { rating: number; size?: number }) {
  const filledCount = Math.round(rating);
  return (
    <span className="review-star-display" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          size={size}
          className={`review-star-icon${i <= filledCount ? ' is-filled' : ''}`}
          aria-hidden="true"
        />
      ))}
    </span>
  );
}

export function ProductRichReviewsPanel({
  product,
  activeFinishName,
  activeSizeLabel,
  defaultAuthor,
  seededReviews,
  customReviews,
  onSubmitLocalReview,
  onShowToast,
}: ProductRichReviewsPanelProps) {
  const { user, cloudOrders } = useAuth();
  const [cloudReviews, setCloudReviews] = useState<ProductReview[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [author, setAuthor] = useState(defaultAuthor);
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [ratingError, setRatingError] = useState(false);
  const [comment, setComment] = useState('');
  const [mediaDataUrl, setMediaDataUrl] = useState<string | undefined>(undefined);
  const [mediaType, setMediaType] = useState<'photo' | 'video_poster'>('photo');
  const [submitting, setSubmitting] = useState(false);

  // Filters & sorting
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>('all');
  const [withPhotosOnly, setWithPhotosOnly] = useState(false);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [finishFilter, setFinishFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<ReviewSortMode>('helpful');
  const [localHelpfulIds, setLocalHelpfulIds] = useState<Set<string>>(new Set());
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(5);

  useEffect(() => {
    setAuthor(defaultAuthor);
  }, [defaultAuthor]);

  useEffect(() => {
    const unsub = subscribeProductReviews(product.id, setCloudReviews);
    return () => unsub();
  }, [product.id]);

  const isVerifiedBuyer = useMemo(() => {
    return cloudOrders.some((order) =>
      order.items.some((item) => item.productId === product.id)
    );
  }, [cloudOrders, product.id]);

  const combinedReviews = useMemo(() => {
    const cloudList = cloudReviews.map((rev) => ({
      ...rev,
      finishUsed: rev.finishName,
      helpfulBase: rev.helpfulCount ?? 0,
      isCloud: true,
    }));
    const localOnly = customReviews
      .filter((r) => !cloudReviews.some((c) => c.comment === r.comment && c.author === r.author))
      .map((rev) => ({
        ...rev,
        finishUsed: rev.finishName ?? activeFinishName,
        helpfulBase: rev.helpfulCount ?? 1,
        isCloud: false,
      }));
    const seeded = seededReviews.map((rev, idx) => ({
      ...rev,
      sizeLabel: rev.sizeLabel ?? product.capacity,
      createdAtMs: Date.now() - (idx + 5) * 86400000 * 12,
      isCloud: false,
    }));
    return [...cloudList, ...localOnly, ...seeded];
  }, [cloudReviews, customReviews, seededReviews, activeFinishName, product.capacity]);

  const photoCount = useMemo(
    () => combinedReviews.filter((r) => Boolean(r.mediaDataUrl)).length,
    [combinedReviews]
  );

  const filteredReviews = useMemo(() => {
    const list = combinedReviews.filter((rev) => {
      if (ratingFilter === 5 && rev.rating !== 5) return false;
      if (ratingFilter === 4 && rev.rating !== 4) return false;
      if (ratingFilter === 'low' && rev.rating > 3) return false;
      if (withPhotosOnly && !rev.mediaDataUrl) return false;
      if (verifiedOnly && !rev.verified) return false;
      if (
        finishFilter !== 'all' &&
        (rev.finishUsed ?? '').toLowerCase() !== finishFilter.toLowerCase()
      ) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'newest') {
        return (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0);
      }
      if (sortBy === 'highest') {
        return b.rating - a.rating || b.helpfulBase - a.helpfulBase;
      }
      return b.helpfulBase - a.helpfulBase;
    });
  }, [combinedReviews, ratingFilter, withPhotosOnly, verifiedOnly, finishFilter, sortBy]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type.startsWith('video/')) {
      // Capture first video frame as lightweight poster thumbnail
      const url = URL.createObjectURL(file);
      const video = document.createElement('video');
      video.muted = true;
      video.src = url;
      video.onloadeddata = () => {
        video.currentTime = Math.min(0.4, video.duration || 0);
      };
      video.onseeked = () => {
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(640, video.videoWidth || 480);
        canvas.height = Math.min(480, video.videoHeight || 360);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          setMediaDataUrl(canvas.toDataURL('image/jpeg', 0.72));
          setMediaType('video_poster');
        }
        URL.revokeObjectURL(url);
      };
      return;
    }

    const compressed = await compressMediaImageDataUrl(file);
    if (compressed) {
      setMediaDataUrl(compressed);
      setMediaType('photo');
    } else {
      onShowToast?.('Please choose an image under 8 MB.');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (rating < 1) {
      setRatingError(true);
      return;
    }
    if (comment.trim().length < 4) return;
    setSubmitting(true);
    try {
      const reviewerName = author.trim() || 'Waterholic Member';
      if (user) {
        const ok = await submitProductReviewInCloud(user, {
          productId: product.id,
          authorName: reviewerName,
          rating,
          comment: comment.trim(),
          finishName: activeFinishName,
          sizeLabel: activeSizeLabel,
          verified: isVerifiedBuyer || true,
          mediaDataUrl,
          mediaType: mediaDataUrl ? mediaType : undefined,
        });
        if (ok) {
          onShowToast?.('Your photo review is live and synced to Firestore!');
        }
      } else {
        onSubmitLocalReview(product.id, {
          author: reviewerName,
          rating,
          comment: comment.trim(),
          verified: true,
          finishName: activeFinishName,
          sizeLabel: activeSizeLabel,
          mediaDataUrl,
          mediaType: mediaDataUrl ? mediaType : undefined,
        });
      }
      setComment('');
      setRating(0);
      setHoverRating(0);
      setMediaDataUrl(undefined);
      setRatingError(false);
      setShowForm(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpvote = async (rev: (typeof combinedReviews)[number]) => {
    if (rev.isCloud && user) {
      if (rev.upvotedBy?.includes(user.uid)) return;
      await upvoteProductReviewInCloud(user, rev.id);
      return;
    }
    setLocalHelpfulIds((prev) => {
      const next = new Set(prev);
      if (next.has(rev.id)) next.delete(rev.id);
      else next.add(rev.id);
      return next;
    });
  };

  const activeStarPreview = hoverRating || rating;
  const totalReviewCount = product.reviews + cloudReviews.length + customReviews.length;

  return (
    <div
      id="pdp-panel-reviews"
      role="tabpanel"
      aria-labelledby="pdp-tab-reviews"
      className="modal-reviews"
      data-testid="product-rich-reviews-panel"
    >
      <div className="modal-reviews-head">
        <div className="modal-reviews-title-group">
          <span className="config-label">
            Customer Reviews ({totalReviewCount.toLocaleString()})
          </span>
          <div className="modal-reviews-avg tabular-nums">
            <StarRow rating={product.rating} size={13} />
            <span>{product.rating.toFixed(1)} out of 5</span>
          </div>
        </div>
        <button
          type="button"
          className="reset-filters-link"
          onClick={() => {
            setShowForm((v) => !v);
            setRatingError(false);
          }}
        >
          {showForm ? 'Cancel' : 'Write a Photo Review'}
        </button>
      </div>

      {showForm && (
        <form className="review-form" onSubmit={handleSubmit}>
          <div className="star-picker-block">
            <span className="star-picker-label">Your Rating</span>
            <div
              className="star-picker-row"
              role="radiogroup"
              aria-label="Rate this product from 1 to 5 stars"
              onMouseLeave={() => setHoverRating(0)}
            >
              {[1, 2, 3, 4, 5].map((starValue) => {
                const isGolden = starValue <= activeStarPreview;
                const isSelected = starValue === rating;
                return (
                  <button
                    key={starValue}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-label={`${starValue} ${starValue === 1 ? 'star' : 'stars'}`}
                    className={`star-picker-btn${isGolden ? ' is-golden' : ''}${isSelected ? ' is-selected' : ''}`}
                    onMouseEnter={() => setHoverRating(starValue)}
                    onClick={() => {
                      setRating(starValue);
                      setRatingError(false);
                    }}
                  >
                    <Star size={22} className="star-picker-svg" aria-hidden="true" />
                  </button>
                );
              })}
              <span className={`star-picker-status tabular-nums${rating > 0 ? ' is-rated' : ''}`}>
                {STAR_LABELS[activeStarPreview] ?? STAR_LABELS[0]}
              </span>
            </div>
            {ratingError && (
              <p className="star-picker-error" role="alert">
                Please pick 1 to 5 stars before posting.
              </p>
            )}
          </div>

          <div className="review-tag-preview">
            <span>Finish: <strong>{activeFinishName}</strong></span>
            <span aria-hidden="true">·</span>
            <span>Size: <strong>{activeSizeLabel}</strong></span>
          </div>

          <input
            type="text"
            required
            placeholder="Your name"
            aria-label="Reviewer name"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
          />
          <textarea
            rows={3}
            required
            minLength={4}
            maxLength={1000}
            placeholder="Describe how the finish looks in real light, insulation performance, or lid seal..."
            aria-label="Review comment"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />

          <div className="review-media-uploader">
            <label className="review-media-label">
              <Camera size={14} aria-hidden="true" />
              <span>Add Photo or Short Video</span>
              <input
                type="file"
                accept="image/*,video/*"
                className="sr-only"
                onChange={(e) => void handleFileChange(e)}
              />
            </label>
            {mediaDataUrl && (
              <div className="review-media-preview">
                <img src={mediaDataUrl} alt="Review attachment preview" />
                {mediaType === 'video_poster' && (
                  <span className="review-video-badge">
                    <Film size={11} aria-hidden="true" /> Video Clip
                  </span>
                )}
                <button
                  type="button"
                  className="review-media-remove"
                  aria-label="Remove attached media"
                  onClick={() => setMediaDataUrl(undefined)}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          <button
            type="submit"
            className="btn btn-primary review-submit-btn"
            disabled={submitting}
          >
            {submitting ? 'Publishing...' : 'Post Review'}
          </button>
        </form>
      )}

      {/* Rich Filter & Sort Controls */}
      <div className="review-controls-stack">
        <div className="review-filter-bar" role="tablist" aria-label="Filter reviews">
          {(
            [
              { key: 'all', label: `All (${combinedReviews.length})` },
              { key: 5, label: '5 ★' },
              { key: 4, label: '4 ★' },
              { key: 'low', label: '≤ 3 ★' },
            ] as const
          ).map((tab) => (
            <button
              key={String(tab.key)}
              type="button"
              role="tab"
              aria-selected={ratingFilter === tab.key}
              className={`review-filter-btn tabular-nums${ratingFilter === tab.key ? ' is-active' : ''}`}
              onClick={() => {
                setRatingFilter(tab.key);
                setVisibleCount(5);
              }}
            >
              {tab.label}
            </button>
          ))}

          <button
            type="button"
            className={`review-filter-btn${withPhotosOnly ? ' is-active' : ''}`}
            onClick={() => setWithPhotosOnly((v) => !v)}
          >
            <ImageIcon size={12} aria-hidden="true" /> With Photos ({photoCount})
          </button>

          <button
            type="button"
            className={`review-filter-btn${verifiedOnly ? ' is-active' : ''}`}
            onClick={() => setVerifiedOnly((v) => !v)}
          >
            <CheckCircle2 size={12} aria-hidden="true" /> Verified Buyers
          </button>
        </div>

        <div className="review-selects-row">
          <label className="review-select-wrap">
            <SlidersHorizontal size={12} aria-hidden="true" />
            <select
              aria-label="Filter reviews by finish"
              value={finishFilter}
              onChange={(e) => setFinishFilter(e.target.value)}
            >
              <option value="all">All Finishes</option>
              {product.finishes.map((f) => (
                <option key={f.id} value={f.name}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>

          <label className="review-select-wrap">
            <span>Sort:</span>
            <select
              aria-label="Sort reviews"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as ReviewSortMode)}
            >
              <option value="helpful">Most Helpful</option>
              <option value="newest">Newest First</option>
              <option value="highest">Highest Rated</option>
            </select>
          </label>
        </div>
      </div>

      {/* Reviews List */}
      <div className="review-list">
        {filteredReviews.length === 0 ? (
          <div className="review-empty-state">
            No reviews match these filters yet. Clear a filter or post the first
            photo review!
          </div>
        ) : (
          filteredReviews.slice(0, visibleCount).map((rev) => {
            const hasCloudVoted = Boolean(user && rev.upvotedBy?.includes(user.uid));
            const hasVoted = hasCloudVoted || localHelpfulIds.has(rev.id);
            const helpfulTotal =
              rev.helpfulBase + (!rev.isCloud && localHelpfulIds.has(rev.id) ? 1 : 0);

            return (
              <article key={rev.id} className="review-card">
                <div className="review-card-top">
                  <div className="review-author-meta">
                    <strong>{rev.author}</strong>
                    {rev.verified && (
                      <span className="review-verified-text">
                        · Verified Buyer
                      </span>
                    )}
                  </div>
                  <div className="review-stars-meta tabular-nums">
                    <StarRow rating={rev.rating} size={13} />
                    <span className="review-date">{rev.date}</span>
                  </div>
                </div>

                {(rev.finishUsed || rev.sizeLabel) && (
                  <div className="review-finish-meta">
                    {[
                      rev.finishUsed ? `Finish: ${rev.finishUsed}` : null,
                      rev.sizeLabel ? `Size: ${rev.sizeLabel}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}

                <p className="review-comment">{rev.comment}</p>

                {rev.mediaDataUrl && (
                  <button
                    type="button"
                    className="review-photo-thumb"
                    aria-label={`View photo posted by ${rev.author}`}
                    onClick={() => setLightboxSrc(rev.mediaDataUrl ?? null)}
                  >
                    <img src={rev.mediaDataUrl} alt={`Customer photo by ${rev.author}`} />
                    {rev.mediaType === 'video_poster' && (
                      <span className="review-video-badge">
                        <Film size={11} aria-hidden="true" /> Video Clip
                      </span>
                    )}
                  </button>
                )}

                <div className="review-card-footer">
                  <button
                    type="button"
                    className={`review-helpful-btn tabular-nums${hasVoted ? ' is-voted' : ''}`}
                    aria-pressed={hasVoted}
                    onClick={() => void handleUpvote(rev)}
                  >
                    <ThumbsUp size={12} aria-hidden="true" />
                    <span>Helpful ({helpfulTotal})</span>
                  </button>
                </div>
              </article>
            );
          })
        )}

        {filteredReviews.length > visibleCount && (
          <button
            type="button"
            className="btn btn-ghost review-load-more-btn"
            onClick={() => setVisibleCount((c) => c + 5)}
          >
            Show More Reviews ({filteredReviews.length - visibleCount} remaining)
          </button>
        )}
      </div>

      {lightboxSrc && (
        <div
          className="review-lightbox-backdrop"
          role="presentation"
          onClick={() => setLightboxSrc(null)}
        >
          <div
            className="review-lightbox-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Customer review photo preview"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="icon-btn review-lightbox-close"
              aria-label="Close photo preview"
              onClick={() => setLightboxSrc(null)}
            >
              <X size={18} aria-hidden="true" />
            </button>
            <img src={lightboxSrc} alt="Expanded customer review attachment" />
          </div>
        </div>
      )}
    </div>
  );
}
