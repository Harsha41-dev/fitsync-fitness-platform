import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '../../app/hooks.js';
import { cartActions } from '../../features/cart/cartSlice.js';
import {
  useGetMarketplaceAlsoBoughtQuery,
  useGetMarketplaceProductQuery,
  useGetMarketplaceReviewEligibilityQuery,
  useSubmitProductReviewMutation,
} from '../../services/marketplaceApi.js';
import SkeletonBlock from '../../ui/SkeletonBlock.jsx';
import SkeletonPanel from '../../ui/SkeletonPanel.jsx';
import { formatCurrency, formatDate, formatNumber } from '../../utils/format.js';
import { deriveProductPricing, formatRatingLabel, formatSoldCopy } from './utils.js';
import './MarketplaceProductPage.css';

const STAR_ROW = String.fromCharCode(9733).repeat(5);
const DEFAULT_REVIEW_FORM = {
  rating: 5,
  title: '',
  comment: '',
};

const alsoBoughtHeadingByStrategy = {
  'co-purchase': 'Picked from real multi-item orders',
  'co-purchase-plus-fallback': 'Starts with co-purchases, then fills in strong companion picks',
  'same-category': 'No strong bundle data yet, so these come from the same category',
  'fallback': 'Popular alternatives while co-purchase data grows',
};

const customerRoles = new Set(['user', 'trainee']);

const normaliseGalleryImages = (product) => {
  const images = [];
  const seen = new Set();
  const primaryImage = String(product?.image || '').trim();
  const galleryImages = Array.isArray(product?.images) ? product.images : [];

  [primaryImage, ...galleryImages].forEach((value) => {
    const imageUrl = String(value || '').trim();
    if (!imageUrl || seen.has(imageUrl)) {
      return;
    }

    seen.add(imageUrl);
    images.push(imageUrl);
  });

  return images;
};

const MarketplaceProductPage = () => {
  const { productId } = useParams();
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const currentUser = useAppSelector((state) => state.auth.user);
  const [feedback, setFeedback] = useState(null);
  const [reviewForm, setReviewForm] = useState(DEFAULT_REVIEW_FORM);
  const [reviewError, setReviewError] = useState(null);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);

  const {
    data,
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useGetMarketplaceProductQuery(productId, {
    skip: !productId,
  });
  const {
    data: reviewEligibilityResponse,
    isFetching: isReviewEligibilityFetching,
    isError: isReviewEligibilityError,
    error: reviewEligibilityError,
    refetch: refetchReviewEligibility,
  } = useGetMarketplaceReviewEligibilityQuery(productId, {
    skip: !productId || !currentUser || !customerRoles.has(currentUser?.role ?? ''),
  });
  const {
    data: alsoBoughtResponse,
    isFetching: isAlsoBoughtFetching,
    isError: isAlsoBoughtError,
  } = useGetMarketplaceAlsoBoughtQuery(
    { productId, limit: 4 },
    { skip: !productId },
  );
  const [submitProductReview, { isLoading: isSubmittingReview }] = useSubmitProductReviewMutation();

  useEffect(() => {
    if (!feedback) {
      return undefined;
    }

    const timer = setTimeout(() => setFeedback(null), 2800);
    return () => clearTimeout(timer);
  }, [feedback]);

  useEffect(() => {
    setReviewForm(DEFAULT_REVIEW_FORM);
    setReviewError(null);
  }, [productId, currentUser?._id, currentUser?.id]);

  useEffect(() => {
    setActiveImageIndex(0);
    setIsLightboxOpen(false);
  }, [productId]);

  const product = data?.data?.product ?? null;
  const pricing = useMemo(() => deriveProductPricing(product ?? {}), [product]);
  const galleryImages = useMemo(() => normaliseGalleryImages(product), [product]);
  const hasMultipleImages = galleryImages.length > 1;
  const safeActiveImageIndex = galleryImages.length
    ? Math.min(activeImageIndex, galleryImages.length - 1)
    : 0;
  const activeImage = galleryImages[safeActiveImageIndex] ?? null;
  const ratingValue = Number(product?.reviews?.averageRating ?? 0);
  const ratingPercent = Math.min(100, Math.max(0, (ratingValue / 5) * 100));
  const reviewCount = Number(product?.reviews?.count ?? 0);
  const reviewItems = product?.reviews?.items ?? [];
  const soldCopy = formatSoldCopy(product?.stats?.soldLast30Days ?? 0);
  const inStock = product?.stats?.inStock !== false;
  const totalSold = Number(product?.stats?.totalSold ?? 0);
  const alsoBoughtProducts = alsoBoughtResponse?.data?.products ?? [];
  const alsoBoughtStrategy = alsoBoughtResponse?.data?.strategy ?? 'fallback';
  const alsoBoughtHeading = alsoBoughtHeadingByStrategy[alsoBoughtStrategy] ?? alsoBoughtHeadingByStrategy.fallback;
  const reviewEligibility = reviewEligibilityResponse?.data ?? null;
  const reviewEligibilityMessage = reviewEligibility?.message
    ?? (currentUser
      ? customerRoles.has(currentUser?.role ?? '')
        ? 'Buy and receive this item to leave a verified review.'
        : 'Only customer accounts can leave marketplace reviews.'
      : 'Sign in with your customer account after delivery to leave a verified review.');
  const reviewAccessErrorMessage = reviewEligibilityError?.data?.message ?? 'We could not check review access right now.';
  const existingReview = reviewEligibility?.review ?? null;
  const canSubmitReview = Boolean(reviewEligibility?.eligible && reviewEligibility?.reviewOrderId);
  const existingReviewDateLabel = existingReview
    ? existingReview.updatedAt && existingReview.updatedAt !== existingReview.createdAt
      ? `Updated ${formatDate(existingReview.updatedAt)}`
      : `Posted ${formatDate(existingReview.createdAt)}`
    : null;

  const openLightbox = useCallback(() => {
    if (!galleryImages.length) {
      return;
    }

    setIsLightboxOpen(true);
  }, [galleryImages.length]);

  const closeLightbox = useCallback(() => {
    setIsLightboxOpen(false);
  }, []);

  const goToImage = useCallback((index) => {
    if (!galleryImages.length) {
      setActiveImageIndex(0);
      return;
    }

    const boundedIndex = ((index % galleryImages.length) + galleryImages.length) % galleryImages.length;
    setActiveImageIndex(boundedIndex);
  }, [galleryImages.length]);

  const showPreviousImage = useCallback(() => {
    if (!galleryImages.length) {
      return;
    }

    setActiveImageIndex((prevIndex) => (prevIndex - 1 + galleryImages.length) % galleryImages.length);
  }, [galleryImages.length]);

  const showNextImage = useCallback(() => {
    if (!galleryImages.length) {
      return;
    }

    setActiveImageIndex((prevIndex) => (prevIndex + 1) % galleryImages.length);
  }, [galleryImages.length]);

  useEffect(() => {
    if (!isLightboxOpen || typeof window === 'undefined') {
      return undefined;
    }

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        closeLightbox();
        return;
      }

      if (!hasMultipleImages) {
        return;
      }

      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        showPreviousImage();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        showNextImage();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeLightbox, hasMultipleImages, isLightboxOpen, showNextImage, showPreviousImage]);

  useEffect(() => {
    if (!isLightboxOpen || typeof document === 'undefined') {
      return undefined;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isLightboxOpen]);

  const addProductToCart = () => {
    if (!product?.id) {
      return;
    }

    dispatch(cartActions.addItem({
      id: product.id,
      name: product.name,
      price: product.price,
      image: product.image,
      seller: product.seller ?? null,
      quantity: 1,
    }));
    setFeedback(`${product.name ?? 'Product'} added to your cart.`);
  };

  const addRelatedProductToCart = (relatedProduct) => {
    if (!relatedProduct?.id) {
      return;
    }

    dispatch(cartActions.addItem({
      id: relatedProduct.id,
      name: relatedProduct.name,
      price: relatedProduct.price,
      image: relatedProduct.image,
      seller: relatedProduct.seller ?? null,
      quantity: 1,
    }));
    setFeedback(`${relatedProduct.name ?? 'Product'} added to your cart.`);
  };

  const handleBuyNow = () => {
    if (!product?.id) {
      return;
    }

    addProductToCart();
    navigate('/checkout');
  };

  const handleBack = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      navigate(-1);
      return;
    }

    navigate('/marketplace');
  };

  const handleSubmitReview = async (event) => {
    event.preventDefault();

    if (!product?.id || !canSubmitReview) {
      setReviewError(reviewEligibilityMessage);
      return;
    }

    try {
      await submitProductReview({
        productId: product.id,
        orderId: reviewEligibility.reviewOrderId,
        rating: Number(reviewForm.rating),
        title: reviewForm.title,
        comment: reviewForm.comment,
      }).unwrap();

      setReviewForm(DEFAULT_REVIEW_FORM);
      setReviewError(null);
      setFeedback('Review submitted. It may take a few moments to appear in the marketplace.');
      await Promise.allSettled([refetch(), refetchReviewEligibility()]);
    } catch (error) {
      setReviewError(error?.data?.message ?? 'Unable to submit review. Please try again.');
    }
  };

  if (isLoading || (isFetching && !product)) {
    return (
      <div className="product-detail-page">
        <SkeletonBlock className="product-detail__back-skeleton" />

        <section className="product-detail__grid product-detail__grid--loading" aria-hidden="true">
          <div className="product-detail__media product-detail__media--skeleton">
            <SkeletonBlock className="product-detail__media-skeleton" />
          </div>

          <div className="product-detail__content product-detail__content--skeleton">
            <SkeletonBlock className="product-detail__eyebrow-skeleton" />
            <SkeletonBlock className="product-detail__title-skeleton" />
            <SkeletonPanel lines={4} />
            <SkeletonBlock className="product-detail__row-skeleton" />
            <SkeletonBlock className="product-detail__row-skeleton product-detail__row-skeleton--short" />
            <div className="product-detail__actions">
              <SkeletonBlock className="product-detail__action-skeleton" />
              <SkeletonBlock className="product-detail__action-skeleton" />
            </div>
          </div>

          <aside className="product-detail__meta product-detail__meta--skeleton">
            <SkeletonBlock className="product-detail__sidebar-title-skeleton" />
            <SkeletonPanel lines={4} />
          </aside>
        </section>

        <section className="product-detail__section" aria-hidden="true">
          <SkeletonBlock className="product-detail__section-title-skeleton" />
          <div className="product-detail__facts product-detail__facts--skeleton">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={`fact-skeleton-${index}`}>
                <SkeletonBlock className="product-detail__fact-label-skeleton" />
                <SkeletonBlock className="product-detail__fact-value-skeleton" />
              </div>
            ))}
          </div>
        </section>

        <section className="product-detail__section" aria-hidden="true">
          <SkeletonBlock className="product-detail__section-title-skeleton" />
          <div className="product-detail__reviews">
            {Array.from({ length: 3 }).map((_, index) => (
              <article key={`product-review-skeleton-${index}`} className="product-review">
                <SkeletonPanel lines={3} />
              </article>
            ))}
          </div>
        </section>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="product-detail-page">
        <div className="product-detail__state product-detail__state--error">
          <p>We could not load this product right now.</p>
          <button type="button" onClick={() => refetch()}>Retry</button>
        </div>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="product-detail-page">
        <div className="product-detail__state">
          <p>The product is unavailable or no longer published.</p>
          <button type="button" onClick={() => navigate('/marketplace')}>Browse marketplace</button>
        </div>
      </div>
    );
  }

  return (
    <div className="product-detail-page">
      <button type="button" className="product-detail__back" onClick={handleBack}>
        {'<- Back to marketplace'}
      </button>

      {feedback ? (
        <div className="product-detail__feedback" role="status">
          {feedback}
        </div>
      ) : null}

      <section className="product-detail__grid">
        <div className="product-detail__media-stack">
          <div className="product-detail__media">
            {activeImage ? (
              <>
                <button
                  type="button"
                  className="product-detail__media-viewer"
                  onClick={openLightbox}
                  aria-label={`View ${product.name} image ${safeActiveImageIndex + 1} in full screen`}
                >
                  <img src={activeImage} alt={`${product.name} image ${safeActiveImageIndex + 1}`} />
                  <span className="product-detail__media-hint">View full screen</span>
                </button>
                <span className="product-detail__media-count">
                  {hasMultipleImages ? `${safeActiveImageIndex + 1} / ${galleryImages.length}` : 'Tap to enlarge'}
                </span>
                {hasMultipleImages ? (
                  <>
                    <button
                      type="button"
                      className="product-detail__media-nav product-detail__media-nav--prev"
                      onClick={showPreviousImage}
                      aria-label="Show previous image"
                    >
                      {'<'}
                    </button>
                    <button
                      type="button"
                      className="product-detail__media-nav product-detail__media-nav--next"
                      onClick={showNextImage}
                      aria-label="Show next image"
                    >
                      {'>'}
                    </button>
                  </>
                ) : null}
              </>
            ) : (
              <div className="product-detail__placeholder">
                {(product.name ?? '?').slice(0, 1)}
              </div>
            )}
          </div>

          <div className="product-detail__media-toolbar">
            <p className="product-detail__media-copy">
              {hasMultipleImages
                ? `${galleryImages.length} product images available. Choose a thumbnail or open full screen.`
                : 'Open the product image for a closer look.'}
            </p>
            {activeImage ? (
              <button
                type="button"
                className="product-detail__media-expand"
                onClick={openLightbox}
              >
                Open full screen
              </button>
            ) : null}
          </div>

          {hasMultipleImages ? (
            <div className="product-detail__thumbnails" aria-label="Product image gallery">
              {galleryImages.map((imageUrl, index) => {
                const isActive = index === safeActiveImageIndex;

                return (
                  <button
                    key={`${imageUrl}-${index}`}
                    type="button"
                    className={`product-detail__thumbnail${isActive ? ' product-detail__thumbnail--active' : ''}`}
                    onClick={() => goToImage(index)}
                    aria-label={`Show image ${index + 1}`}
                    aria-pressed={isActive}
                  >
                    <img src={imageUrl} alt={`${product.name} thumbnail ${index + 1}`} />
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="product-detail__content">
          <p className="eyebrow">FitSync marketplace</p>
          <h1>{product.name}</h1>
          <p className="product-detail__description">{product.description}</p>

          <div className="product-detail__rating">
            <div className="product-card__stars" style={{ '--rating-fill': `${ratingPercent}%` }} aria-hidden>
              <span className="product-card__stars-base">{STAR_ROW}</span>
              <span className="product-card__stars-fill">{STAR_ROW}</span>
            </div>
            <span className="product-detail__rating-value">{formatRatingLabel(ratingValue)}</span>
            <span className="product-detail__review-count">
              {reviewCount ? `${formatNumber(reviewCount)} reviews` : 'No reviews yet'}
            </span>
          </div>

          <div className="product-detail__price-row">
            <div className="product-detail__price">
              <span className="product-card__price">{formatCurrency(pricing.price)}</span>
              {pricing.hasDiscount ? (
                <>
                  <span className="product-card__mrp">{formatCurrency(pricing.mrp)}</span>
                  <span className="product-card__discount">-{pricing.discountPercentage}%</span>
                </>
              ) : null}
            </div>
            <div className="product-detail__stock" data-in-stock={inStock}>
              {inStock ? 'In stock' : 'Out of stock'}
            </div>
          </div>

          <ul className="product-detail__highlights">
            <li>{soldCopy}</li>
            <li>{totalSold ? `${formatNumber(totalSold)} lifetime units sold` : 'Be the first to buy this item'}</li>
            <li>Category: <strong>{product.category ?? 'N/A'}</strong></li>
          </ul>

          <div className="product-detail__actions">
            <button
              type="button"
              className="product-card__action product-card__action--primary"
              onClick={handleBuyNow}
              disabled={!inStock}
            >
              Buy now
            </button>
            <button
              type="button"
              className="product-card__action product-card__action--secondary"
              onClick={addProductToCart}
              disabled={!inStock}
            >
              Add to cart
            </button>
          </div>
        </div>

        <aside className="product-detail__meta">
          <h2>Seller</h2>
          {product.seller ? (
            <>
              <p className="product-detail__seller-name">{product.seller.name}</p>
              {product.seller.role ? <p className="product-detail__seller-role">{product.seller.role}</p> : null}
            </>
          ) : (
            <p>FitSync inventory partner</p>
          )}
          <dl>
            <div>
              <dt>Status</dt>
              <dd>{inStock ? 'Available to ship' : 'Restocking soon'}</dd>
            </div>
            <div>
              <dt>Updated</dt>
              <dd>{formatDate(product.updatedAt)}</dd>
            </div>
          </dl>
        </aside>
      </section>

      <section className="product-detail__section">
        <h2>Product details</h2>
        <dl className="product-detail__facts">
          <div>
            <dt>Price</dt>
            <dd>{formatCurrency(product.price)}</dd>
          </div>
          <div>
            <dt>MRP</dt>
            <dd>{formatCurrency(product.mrp)}</dd>
          </div>
          <div>
            <dt>Stock</dt>
            <dd>{product.stock ? `${product.stock} units` : 'Not available'}</dd>
          </div>
          <div>
            <dt>Category</dt>
            <dd>{product.category ?? 'N/A'}</dd>
          </div>
        </dl>
      </section>

      <section className="product-detail__section">
        <div className="product-detail__section-header">
          <div>
            <h2>Buyers also bought</h2>
            <p className="product-detail__section-copy">{alsoBoughtHeading}</p>
          </div>
        </div>
        {isAlsoBoughtFetching ? (
          <div className="product-detail__also-bought-skeletons">
            {Array.from({ length: 4 }).map((_, index) => (
              <article key={`also-bought-skeleton-${index}`} className="product-detail__also-bought-card">
                <SkeletonBlock className="product-detail__also-bought-media-skeleton" />
                <SkeletonPanel lines={3} />
              </article>
            ))}
          </div>
        ) : isAlsoBoughtError ? (
          <p className="product-detail__state">We could not load companion products right now.</p>
        ) : alsoBoughtProducts.length ? (
          <div className="product-detail__also-bought-grid">
            {alsoBoughtProducts.map((item) => {
              const sharedOrderCount = Number(item?.alsoBought?.sharedOrderCount ?? 0);
              const insightCopy = sharedOrderCount > 0
                ? `Seen with this item in ${formatNumber(sharedOrderCount)} shared order${sharedOrderCount > 1 ? 's' : ''}`
                : item?.alsoBought?.source === 'same-category'
                  ? 'Same category match'
                  : 'Popular companion pick';

              return (
                <article key={item.id} className="product-detail__also-bought-card">
                  <Link to={`/marketplace/products/${item.id}`} className="product-detail__also-bought-media">
                    {item.image ? (
                      <img src={item.image} alt={item.name} />
                    ) : (
                      <div className="product-detail__also-bought-placeholder">
                        {(item.name ?? '?').slice(0, 1)}
                      </div>
                    )}
                  </Link>
                  <div className="product-detail__also-bought-body">
                    <small>{item.category ?? 'Product'}</small>
                    <h3>
                      <Link to={`/marketplace/products/${item.id}`}>{item.name}</Link>
                    </h3>
                    <p>{insightCopy}</p>
                    <div className="product-detail__also-bought-meta">
                      <strong>{formatCurrency(item.price)}</strong>
                      <span>{formatSoldCopy(item?.stats?.soldLast30Days ?? 0)}</span>
                    </div>
                    <div className="product-detail__also-bought-actions">
                      <button
                        type="button"
                        className="product-card__action product-card__action--secondary"
                        onClick={() => addRelatedProductToCart(item)}
                      >
                        Add to cart
                      </button>
                      <Link to={`/marketplace/products/${item.id}`} className="product-detail__also-bought-link">
                        View
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <p className="product-detail__state">No co-purchase data yet. This section will fill in as more orders come in.</p>
        )}
      </section>

      <section className="product-detail__section">
        <div className="product-detail__reviews-header">
          <h2>Customer reviews</h2>
          <span>{formatRatingLabel(ratingValue)} | {reviewCount ? `${formatNumber(reviewCount)} ratings` : 'New product'}</span>
        </div>

        {!currentUser ? (
          <div className="product-detail__review-panel">
            <div className="product-detail__review-panel-header">
              <div>
                <h3>Write a verified review</h3>
                <p>{reviewEligibilityMessage}</p>
              </div>
              <Link to="/auth/login" className="product-detail__review-link">
                Sign in
              </Link>
            </div>
          </div>
        ) : !customerRoles.has(currentUser?.role ?? '') ? (
          <div className="product-detail__review-panel">
            <h3>Verified reviews are customer-only</h3>
            <p>{reviewEligibilityMessage}</p>
          </div>
        ) : isReviewEligibilityFetching ? (
          <div className="product-detail__review-panel" aria-hidden="true">
            <SkeletonPanel lines={4} />
          </div>
        ) : isReviewEligibilityError ? (
          <div className="product-detail__review-panel product-detail__review-panel--error">
            <div className="product-detail__review-panel-header">
              <div>
                <h3>Review access unavailable</h3>
                <p>{reviewAccessErrorMessage}</p>
              </div>
              <button type="button" className="product-detail__review-link product-detail__review-link--button" onClick={() => refetchReviewEligibility()}>
                Retry
              </button>
            </div>
          </div>
        ) : reviewEligibility?.reviewed ? (
          <div className="product-detail__review-panel product-detail__review-panel--success">
            <div className="product-detail__review-panel-header">
              <div>
                <h3>Your verified review is live</h3>
                <p>{reviewEligibilityMessage}</p>
              </div>
              {existingReview ? <span className="product-detail__review-chip">{existingReview.rating}/5</span> : null}
            </div>
            {existingReviewDateLabel ? (
              <p className="product-detail__review-note">{existingReviewDateLabel}</p>
            ) : null}
            {existingReview?.title ? <h4>{existingReview.title}</h4> : null}
            {existingReview?.comment ? <p>{existingReview.comment}</p> : null}
          </div>
        ) : canSubmitReview ? (
          <div className="product-detail__review-panel">
            <div className="product-detail__review-panel-header">
              <div>
                <h3>Share your experience</h3>
                <p>{reviewEligibilityMessage}</p>
              </div>
              <span className="product-detail__review-chip">Verified buyer</span>
            </div>
            {reviewEligibility?.deliveredAt ? (
              <p className="product-detail__review-note">Delivered on {formatDate(reviewEligibility.deliveredAt)}</p>
            ) : null}

            <form className="product-detail__review-form" onSubmit={handleSubmitReview}>
              <label className="product-detail__review-field">
                <span>Rating</span>
                <div className="product-detail__review-rating" role="radiogroup" aria-label="Select rating">
                  {[1, 2, 3, 4, 5].map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={`product-detail__review-star${reviewForm.rating >= value ? ' product-detail__review-star--active' : ''}`}
                      onClick={() => setReviewForm((prev) => ({ ...prev, rating: value }))}
                      aria-checked={reviewForm.rating === value}
                      role="radio"
                    >
                      *
                    </button>
                  ))}
                </div>
              </label>

              <label className="product-detail__review-field">
                <span>Headline</span>
                <input
                  type="text"
                  value={reviewForm.title}
                  maxLength={120}
                  onChange={(event) => setReviewForm((prev) => ({ ...prev, title: event.target.value }))}
                  placeholder="Summarize your experience"
                  autoComplete="on"
                />
              </label>

              <label className="product-detail__review-field">
                <span>Review</span>
                <textarea
                  value={reviewForm.comment}
                  maxLength={1000}
                  onChange={(event) => setReviewForm((prev) => ({ ...prev, comment: event.target.value }))}
                  placeholder="What worked well, and what should other buyers know?"
                  rows={5}
                />
              </label>

              {reviewError ? (
                <p className="product-detail__review-error">{reviewError}</p>
              ) : null}

              <div className="product-detail__review-actions">
                <p className="product-detail__review-note">Your review will be marked as a verified purchase.</p>
                <button
                  type="submit"
                  className="product-card__action product-card__action--primary product-detail__review-submit"
                  disabled={isSubmittingReview}
                >
                  {isSubmittingReview ? 'Submitting...' : 'Submit review'}
                </button>
              </div>
            </form>
          </div>
        ) : (
          <div className="product-detail__review-panel">
            <div className="product-detail__review-panel-header">
              <div>
                <h3>Verified reviews unlock after delivery</h3>
                <p>{reviewEligibilityMessage}</p>
              </div>
              <Link to="/dashboard/trainee/orders" className="product-detail__review-link">
                View orders
              </Link>
            </div>
          </div>
        )}

        {reviewItems.length ? (
          <div className="product-detail__reviews">
            {reviewItems.map((review) => (
              <article key={review.id} className="product-review">
                <div className="product-review__header">
                  <div>
                    <p className="product-review__author">{review.user?.name ?? 'FitSync member'}</p>
                    <p className="product-review__meta">
                      {formatDate(review.createdAt)} | {review.isVerifiedPurchase ? 'Verified purchase' : 'Community review'}
                    </p>
                  </div>
                  <span className="product-review__rating">{review.rating}/5</span>
                </div>
                {review.title ? <h3>{review.title}</h3> : null}
                <p>{review.comment || 'No comment provided.'}</p>
              </article>
            ))}
          </div>
        ) : (
          <p className="product-detail__state">No reviews yet. Be the first verified buyer to share your experience.</p>
        )}
      </section>

      {isLightboxOpen && activeImage ? (
        <div
          className="product-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`${product.name} product gallery`}
          onClick={closeLightbox}
        >
          <div className="product-lightbox__content" onClick={(event) => event.stopPropagation()}>
            <div className="product-lightbox__header">
              <div>
                <p className="product-lightbox__eyebrow">Product gallery</p>
                <h2>{product.name}</h2>
              </div>
              <div className="product-lightbox__header-actions">
                {hasMultipleImages ? (
                  <span className="product-lightbox__counter">
                    {safeActiveImageIndex + 1} / {galleryImages.length}
                  </span>
                ) : null}
                <button type="button" className="product-lightbox__close" onClick={closeLightbox}>
                  Close
                </button>
              </div>
            </div>

            <div className="product-lightbox__stage">
              {hasMultipleImages ? (
                <button
                  type="button"
                  className="product-lightbox__nav product-lightbox__nav--prev"
                  onClick={showPreviousImage}
                  aria-label="Previous image"
                >
                  {'<'}
                </button>
              ) : null}

              <img
                src={activeImage}
                alt={`${product.name} full size image ${safeActiveImageIndex + 1}`}
                className="product-lightbox__image"
              />

              {hasMultipleImages ? (
                <button
                  type="button"
                  className="product-lightbox__nav product-lightbox__nav--next"
                  onClick={showNextImage}
                  aria-label="Next image"
                >
                  {'>'}
                </button>
              ) : null}
            </div>

            {hasMultipleImages ? (
              <div className="product-lightbox__thumbnails" aria-label="Full screen gallery thumbnails">
                {galleryImages.map((imageUrl, index) => {
                  const isActive = index === safeActiveImageIndex;

                  return (
                    <button
                      key={`lightbox-${imageUrl}-${index}`}
                      type="button"
                      className={`product-lightbox__thumbnail${isActive ? ' product-lightbox__thumbnail--active' : ''}`}
                      onClick={() => goToImage(index)}
                      aria-label={`Show full screen image ${index + 1}`}
                      aria-pressed={isActive}
                    >
                      <img src={imageUrl} alt={`${product.name} gallery preview ${index + 1}`} />
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default MarketplaceProductPage;
