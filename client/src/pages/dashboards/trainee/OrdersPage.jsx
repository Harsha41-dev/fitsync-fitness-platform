import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import DashboardSection from '../components/DashboardSection.jsx';
import EmptyState from '../components/EmptyState.jsx';
import SkeletonPanel from '../../../ui/SkeletonPanel.jsx';
import { useGetTraineeOrdersQuery } from '../../../services/dashboardApi.js';
import {
  useGetMarketplaceRecommendationsQuery,
  useRequestMarketplaceReturnMutation,
  useSubmitProductReviewMutation,
} from '../../../services/marketplaceApi.js';
import {
  formatCurrency,
  formatDate,
  formatDateTime,
  formatStatus,
} from '../../../utils/format.js';
import '../Dashboard.css';

const groupByStatus = (orders = []) =>
  orders.reduce((acc, order) => {
    const key = order.status ?? 'unknown';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});

const calculateTotals = (orders = []) =>
  orders.reduce(
    (acc, order) => {
      const amount = typeof order.total === 'object' ? order.total.amount : order.total;
      return {
        amount: acc.amount + (amount || 0),
        currency: order.total?.currency || acc.currency || 'INR',
      };
    },
    { amount: 0, currency: 'INR' },
  );

const recommendationHeadingByStrategy = {
  'goals-and-history': 'Matched to your goals and recent purchases',
  'purchase-history': 'Inspired by what you have already bought',
  'fitness-goals': 'Recommended for your current fitness goals',
  'popular-now': 'Popular picks from the marketplace',
};

const TraineeOrdersPage = () => {
  const { data, isLoading, isError, refetch } = useGetTraineeOrdersQuery();
  const {
    data: recommendationsResponse,
    isLoading: isRecommendationsLoading,
    isError: isRecommendationsError,
    refetch: refetchRecommendations,
  } = useGetMarketplaceRecommendationsQuery({ limit: 6 });

  const [reviewTarget, setReviewTarget] = useState(null);
  const [reviewForm, setReviewForm] = useState({ rating: 5, title: '', comment: '' });
  const [reviewError, setReviewError] = useState(null);
  const [reviewSuccess, setReviewSuccess] = useState(null);
  const [returnTarget, setReturnTarget] = useState(null);
  const [returnForm, setReturnForm] = useState({ reason: '', note: '' });
  const [returnError, setReturnError] = useState(null);
  const [returnSuccess, setReturnSuccess] = useState(null);

  const [submitReview, { isLoading: isSubmittingReview }] = useSubmitProductReviewMutation();
  const [requestReturn, { isLoading: isSubmittingReturn }] = useRequestMarketplaceReturnMutation();

  const rawOrders = data?.data?.orders;
  const orders = useMemo(() => (Array.isArray(rawOrders) ? rawOrders : []), [rawOrders]);
  const totals = calculateTotals(orders);
  const byStatus = groupByStatus(orders);
  const recommendations = recommendationsResponse?.data?.products ?? [];
  const recommendationStrategy = recommendationsResponse?.data?.strategy ?? 'popular-now';
  const recommendationTitle = recommendationHeadingByStrategy[recommendationStrategy] ?? recommendationHeadingByStrategy['popular-now'];

  const summary = useMemo(() => ({
    deliveredItems: orders.reduce(
      (sum, order) => sum + (order.items || []).filter((item) => item.status === 'delivered').length,
      0,
    ),
    activeReturns: orders.reduce(
      (sum, order) =>
        sum
        + (order.items || []).filter((item) => ['requested', 'approved'].includes(item.returnRequest?.status)).length,
      0,
    ),
  }), [orders]);

  const openReviewModal = (orderId, item) => {
    setReviewTarget({
      orderId,
      productId: item.productId,
      productName: item.name,
      image: item.image ?? null,
    });
    setReviewForm({ rating: 5, title: '', comment: '' });
    setReviewError(null);
    setReviewSuccess(null);
  };

  const closeReviewModal = () => {
    setReviewTarget(null);
    setReviewError(null);
  };

  const openReturnModal = (orderId, item) => {
    setReturnTarget({
      orderId,
      itemId: item.id,
      productName: item.name,
      image: item.image ?? null,
    });
    setReturnForm({ reason: '', note: '' });
    setReturnError(null);
    setReturnSuccess(null);
  };

  const closeReturnModal = () => {
    setReturnTarget(null);
    setReturnError(null);
  };

  const handleSubmitReview = async (event) => {
    event.preventDefault();
    if (!reviewTarget) {
      return;
    }

    try {
      await submitReview({
        productId: reviewTarget.productId,
        orderId: reviewTarget.orderId,
        rating: Number(reviewForm.rating),
        title: reviewForm.title,
        comment: reviewForm.comment,
      }).unwrap();
      setReviewSuccess('Review submitted. It may take a few moments to appear in the marketplace.');
      setReviewTarget(null);
      setReviewForm({ rating: 5, title: '', comment: '' });
      setReviewError(null);
      refetch();
    } catch (error) {
      setReviewError(error?.data?.message ?? 'Unable to submit review. Please try again.');
    }
  };

  const handleSubmitReturn = async (event) => {
    event.preventDefault();
    if (!returnTarget) {
      return;
    }

    try {
      const trimmedReason = returnForm.reason.trim();
      const trimmedNote = returnForm.note.trim();

      await requestReturn({
        orderId: returnTarget.orderId,
        itemId: returnTarget.itemId,
        reason: trimmedReason,
        note: trimmedNote,
      }).unwrap();

      setReturnSuccess('Return request submitted. The seller can now review it.');
      setReturnTarget(null);
      setReturnForm({ reason: '', note: '' });
      setReturnError(null);
      refetch();
    } catch (error) {
      setReturnError(error?.data?.message ?? 'Unable to submit your return request right now.');
    }
  };

  if (isLoading) {
    return (
      <div className="dashboard-grid">
        {['Recent purchases', 'Spending summary', 'Recommended for you'].map((title) => (
          <DashboardSection key={title} title={title}>
            <SkeletonPanel lines={6} />
          </DashboardSection>
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <div className="dashboard-grid">
        <DashboardSection
          title="Orders unavailable"
          action={(
            <button type="button" onClick={() => refetch()}>
              Retry
            </button>
          )}
        >
          <EmptyState message="We could not load your order history right now." />
        </DashboardSection>
      </div>
    );
  }

  return (
    <div className="dashboard-grid">
      <DashboardSection title="Recent purchases">
        {reviewSuccess ? (
          <p className="dashboard-message dashboard-message--success">{reviewSuccess}</p>
        ) : null}
        {returnSuccess ? (
          <p className="dashboard-message dashboard-message--success">{returnSuccess}</p>
        ) : null}
        {orders.length ? (
          <table className="dashboard-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Total</th>
                <th>Status</th>
                <th>Placed</th>
                <th>Items</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <Fragment key={order.id}>
                  <tr>
                    <td>{order.orderNumber ?? '-'}</td>
                    <td>{formatCurrency(order.total)}</td>
                    <td>{formatStatus(order.status)}</td>
                    <td>{formatDateTime(order.createdAt)}</td>
                    <td>{order.itemsCount ?? order.items?.length ?? '-'}</td>
                  </tr>
                  {(order.items?.length ?? 0) > 0 ? (
                    <tr className="order-items-row">
                      <td colSpan={5}>
                        <div className="order-items-list">
                          {order.items.map((item) => {
                            const returnStatus = item.returnRequest?.status ?? 'none';
                            const hasReturnRequest = returnStatus !== 'none';
                            const timeline = (item.statusHistory || []).slice().reverse().slice(0, 3);

                            return (
                              <div key={item.id} className="order-item-card order-item-card--expanded">
                                <div className="order-item-card__primary">
                                  {item.image ? (
                                    <img src={item.image} alt={item.name} />
                                  ) : (
                                    <div className="order-item-card__placeholder">
                                      {(item.name ?? '?').slice(0, 1)}
                                    </div>
                                  )}
                                  <div>
                                    <strong>{item.name}</strong>
                                    <small>Qty {item.quantity ?? 0}</small>
                                    <small>{formatCurrency(item.price)}</small>
                                  </div>
                                </div>

                                <div className="order-item-card__badges">
                                  <span className={`order-item-card__status order-item-card__status--${item.status}`}>
                                    {formatStatus(item.status)}
                                  </span>
                                  {hasReturnRequest ? (
                                    <span className={`status-pill order-item-card__return order-item-card__return--${returnStatus}`}>
                                      Return {formatStatus(returnStatus)}
                                    </span>
                                  ) : null}
                                </div>

                                <div className="order-item-card__meta">
                                  {item.trackingNumber || item.carrier ? (
                                    <p>
                                      Tracking: {[item.carrier, item.trackingNumber].filter(Boolean).join(' · ')}
                                    </p>
                                  ) : (
                                    <p>Tracking details will appear once the seller dispatches this item.</p>
                                  )}
                                  {item.estimatedDeliveryAt ? (
                                    <p>Estimated delivery: {formatDate(item.estimatedDeliveryAt)}</p>
                                  ) : null}
                                  {item.returnWindowEndsAt ? (
                                    <p>Return window closes: {formatDate(item.returnWindowEndsAt)}</p>
                                  ) : null}
                                  {item.returnRequest?.reason ? (
                                    <p>Return reason: {item.returnRequest.reason}</p>
                                  ) : null}
                                  {item.returnRequest?.resolutionNote ? (
                                    <p>Seller note: {item.returnRequest.resolutionNote}</p>
                                  ) : null}
                                </div>

                                {timeline.length ? (
                                  <div className="order-item-card__timeline">
                                    {timeline.map((entry, index) => (
                                      <div key={`${item.id}-timeline-${index}`} className="order-item-card__timeline-entry">
                                        <strong>{formatStatus(entry.status)}</strong>
                                        <span>{formatDateTime(entry.updatedAt)}</span>
                                        {entry.note ? <p>{entry.note}</p> : null}
                                      </div>
                                    ))}
                                  </div>
                                ) : null}

                                <div className="order-item-card__actions">
                                  {item.canReview ? (
                                    <button
                                      type="button"
                                      className="order-item-card__action"
                                      onClick={() => openReviewModal(order.id, item)}
                                    >
                                      Review product
                                    </button>
                                  ) : item.reviewed ? (
                                    <span className="pill pill--muted">Reviewed</span>
                                  ) : (
                                    <span className="pill pill--muted">Pending delivery</span>
                                  )}

                                  {item.canRequestReturn ? (
                                    <button
                                      type="button"
                                      className="order-item-card__action order-item-card__action--secondary"
                                      onClick={() => openReturnModal(order.id, item)}
                                    >
                                      Request return
                                    </button>
                                  ) : hasReturnRequest ? (
                                    <span className="pill pill--muted">Return {formatStatus(returnStatus)}</span>
                                  ) : null}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
            </tbody>
          </table>
        ) : (
          <EmptyState message="You have not placed any marketplace orders yet." />
        )}
      </DashboardSection>

      <DashboardSection title="Spending summary">
        {orders.length ? (
          <div className="stat-grid">
            <div className="stat-card">
              <small>Total spend</small>
              <strong>{formatCurrency(totals)}</strong>
              <small>Across {orders.length} orders</small>
            </div>
            <div className="stat-card">
              <small>Delivered items</small>
              <strong>{summary.deliveredItems}</strong>
              <small>Ready for reviews and return requests</small>
            </div>
            <div className="stat-card">
              <small>Active returns</small>
              <strong>{summary.activeReturns}</strong>
              <small>Seller response pending or approved</small>
            </div>
            {Object.entries(byStatus).map(([status, count]) => (
              <div key={status} className="stat-card">
                <small>{formatStatus(status)}</small>
                <strong>{count}</strong>
                <small>Orders</small>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState message="Order analytics will show once you start shopping." />
        )}
      </DashboardSection>

      <DashboardSection
        title="Recommended for you"
        action={(
          <button type="button" onClick={() => refetchRecommendations()}>
            Refresh
          </button>
        )}
      >
        <p className="recommendation-strip__intro">{recommendationTitle}</p>
        {isRecommendationsLoading ? (
          <SkeletonPanel lines={5} />
        ) : isRecommendationsError ? (
          <EmptyState message="We could not load product recommendations right now." />
        ) : recommendations.length ? (
          <div className="recommendation-strip">
            {recommendations.map((product) => (
              <article key={product.id} className="recommendation-card">
                <Link to={`/marketplace/products/${product.id}`} className="recommendation-card__media">
                  {product.image ? (
                    <img src={product.image} alt={product.name} />
                  ) : (
                    <div className="recommendation-card__placeholder">
                      {(product.name ?? '?').slice(0, 1)}
                    </div>
                  )}
                </Link>
                <div className="recommendation-card__body">
                  <small>{formatStatus(product.category ?? 'product')}</small>
                  <h3>
                    <Link to={`/marketplace/products/${product.id}`}>{product.name}</Link>
                  </h3>
                  <p>{product.description}</p>
                  <div className="recommendation-card__footer">
                    <strong>{formatCurrency(product.price)}</strong>
                    <Link to={`/marketplace/products/${product.id}`} className="recommendation-card__link">
                      View
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState message="Recommendations will appear after we learn more about your preferences." />
        )}
      </DashboardSection>

      {reviewTarget ? (
        <div className="dashboard-overlay" role="dialog" aria-modal="true">
          <div className="dashboard-overlay__panel review-modal">
            <div className="review-modal__header">
              <div>
                <p className="eyebrow">Add review</p>
                <h3>{reviewTarget.productName}</h3>
              </div>
              <button type="button" className="review-modal__close" onClick={closeReviewModal}>
                Close
              </button>
            </div>
            <form className="review-modal__form" onSubmit={handleSubmitReview}>
              <label className="review-modal__field">
                <span>Rating</span>
                <div className="rating-input" role="radiogroup" aria-label="Select rating">
                  {[1, 2, 3, 4, 5].map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={`rating-input__star${reviewForm.rating >= value ? ' rating-input__star--active' : ''}`}
                      onClick={() => setReviewForm((prev) => ({ ...prev, rating: value }))}
                      aria-checked={reviewForm.rating === value}
                      role="radio"
                    >
                      *
                    </button>
                  ))}
                </div>
              </label>
              <label className="review-modal__field">
                <span>Headline (optional)</span>
                <input
                  type="text"
                  value={reviewForm.title}
                  maxLength={120}
                  onChange={(event) => setReviewForm((prev) => ({ ...prev, title: event.target.value }))}
                  placeholder="Summarise your experience"
                  autoComplete="on"
                />
              </label>
              <label className="review-modal__field">
                <span>Share more details</span>
                <textarea
                  value={reviewForm.comment}
                  maxLength={1000}
                  onChange={(event) => setReviewForm((prev) => ({ ...prev, comment: event.target.value }))}
                  placeholder="What did you like or dislike?"
                  rows={4}
                />
              </label>
              {reviewError ? (
                <p className="dashboard-message dashboard-message--error">{reviewError}</p>
              ) : null}
              <div className="review-modal__actions">
                <button type="button" onClick={closeReviewModal} className="review-modal__secondary">
                  Cancel
                </button>
                <button type="submit" className="review-modal__primary" disabled={isSubmittingReview}>
                  {isSubmittingReview ? 'Submitting...' : 'Submit review'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {returnTarget ? (
        <div className="dashboard-overlay" role="dialog" aria-modal="true">
          <div className="dashboard-overlay__panel review-modal">
            <div className="review-modal__header">
              <div>
                <p className="eyebrow">Return request</p>
                <h3>{returnTarget.productName}</h3>
              </div>
              <button type="button" className="review-modal__close" onClick={closeReturnModal}>
                Close
              </button>
            </div>
            <form className="review-modal__form" onSubmit={handleSubmitReturn}>
              <label className="review-modal__field">
                <span>Reason</span>
                <input
                  type="text"
                  value={returnForm.reason}
                  maxLength={160}
                  onChange={(event) => setReturnForm((prev) => ({ ...prev, reason: event.target.value }))}
                  placeholder="Wrong size, damaged item, quality issue..."
                  autoComplete="off"
                  required
                />
              </label>
              <label className="review-modal__field">
                <span>Extra details (optional)</span>
                <textarea
                  value={returnForm.note}
                  maxLength={500}
                  onChange={(event) => setReturnForm((prev) => ({ ...prev, note: event.target.value }))}
                  placeholder="Share anything that will help the seller process your request faster."
                  rows={4}
                />
              </label>
              {returnError ? (
                <p className="dashboard-message dashboard-message--error">{returnError}</p>
              ) : null}
              <div className="review-modal__actions">
                <button type="button" onClick={closeReturnModal} className="review-modal__secondary">
                  Cancel
                </button>
                <button type="submit" className="review-modal__primary" disabled={isSubmittingReturn}>
                  {isSubmittingReturn ? 'Submitting...' : 'Submit return request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default TraineeOrdersPage;
