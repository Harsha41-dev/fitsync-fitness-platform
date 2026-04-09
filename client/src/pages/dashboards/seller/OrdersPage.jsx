import { useEffect, useMemo, useState } from 'react';
import DashboardSection from '../components/DashboardSection.jsx';
import EmptyState from '../components/EmptyState.jsx';
import SkeletonPanel from '../../../ui/SkeletonPanel.jsx';
import AutosuggestInput from '../../../ui/AutosuggestInput.jsx';
import {
  useGetSellerOrdersQuery,
  useGetSellerPayoutsQuery,
  useUpdateSellerOrderStatusMutation,
  useUpdateSellerReturnRequestMutation,
} from '../../../services/sellerApi.js';
import { formatCurrency, formatDate, formatDateTime, formatNumber, formatStatus } from '../../../utils/format.js';
import { SELLER_ORDER_STATUSES } from '../../../constants/orderStatuses.js';
import '../Dashboard.css';

const RETURN_RESOLUTION_OPTIONS = [
  { value: 'approved', label: 'Approve return' },
  { value: 'rejected', label: 'Reject return' },
  { value: 'refunded', label: 'Mark refunded' },
];

const getItemDraftKey = (orderId, itemId) => `${orderId}:${itemId}`;

const OrdersPage = () => {
  const {
    data: ordersResponse,
    isLoading,
    isError,
    error,
    refetch,
  } = useGetSellerOrdersQuery();
  const {
    data: payoutsResponse,
    isLoading: isPayoutsLoading,
    isError: isPayoutsError,
    refetch: refetchPayouts,
  } = useGetSellerPayoutsQuery();

  const [updateOrderStatus, { isLoading: isUpdatingStatus }] = useUpdateSellerOrderStatusMutation();
  const [updateReturnRequest, { isLoading: isUpdatingReturn }] = useUpdateSellerReturnRequestMutation();
  const [notice, setNotice] = useState(null);
  const [errorNotice, setErrorNotice] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [returnDrafts, setReturnDrafts] = useState({});
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  const rawOrders = ordersResponse?.data?.orders;
  const rawPayouts = payoutsResponse?.data?.payouts;
  const rawSettlements = payoutsResponse?.data?.settlements;
  const orders = useMemo(() => (Array.isArray(rawOrders) ? rawOrders : []), [rawOrders]);
  const payouts = useMemo(() => (Array.isArray(rawPayouts) ? rawPayouts : []), [rawPayouts]);
  const settlements = useMemo(() => (Array.isArray(rawSettlements) ? rawSettlements : []), [rawSettlements]);
  const payoutSummary = payoutsResponse?.data?.summary ?? null;

  const orderSuggestions = useMemo(() => orders.map((order) => order.orderNumber).filter(Boolean), [orders]);
  const statusOptions = useMemo(() => {
    const allowed = new Set(ordersResponse?.data?.statusOptions ?? SELLER_ORDER_STATUSES.map((option) => option.value));
    return SELLER_ORDER_STATUSES.filter((option) => allowed.has(option.value));
  }, [ordersResponse]);

  const statusFilterOptions = useMemo(
    () => [
      { value: 'all', label: 'All' },
      ...statusOptions.map((option) => ({
        value: option.value.toLowerCase(),
        label: option.label,
      })),
    ],
    [statusOptions],
  );

  const filteredOrders = useMemo(() => {
    return orders.filter((order) => {
      const normalisedStatus = (order.status ?? '').toString().toLowerCase();
      const statusMatch = statusFilter === 'all' ? true : normalisedStatus === statusFilter;

      const query = searchQuery.trim().toLowerCase();
      if (!query) {
        return statusMatch;
      }

      const searchable = [
        order.orderNumber,
        order.id,
        order.buyer?.name,
        order.buyer?.email,
        ...(order.items || []).flatMap((item) => [item.name, item.trackingNumber, item.carrier]),
      ]
        .map((value) => (value ?? '').toString().toLowerCase())
        .some((value) => value.includes(query));

      return statusMatch && searchable;
    });
  }, [orders, searchQuery, statusFilter]);

  const filteredSettlements = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return settlements.filter((settlement) => {
      if (!query) {
        return true;
      }

      return [
        settlement.orderNumber,
        settlement.buyer?.name,
        settlement.buyer?.email,
        settlement.settlementStatus,
      ]
        .map((value) => (value ?? '').toString().toLowerCase())
        .some((value) => value.includes(query));
    });
  }, [searchQuery, settlements]);

  const filteredStats = useMemo(() => ({
    shown: filteredOrders.length,
    delivered: filteredOrders.filter((order) => (order.status ?? '').toString().toLowerCase() === 'delivered').length,
    revenue: filteredOrders.reduce((sum, order) => sum + (Number(order.total) || 0), 0),
  }), [filteredOrders]);

  const approvalError = error?.status === 403 ? error : null;
  const approvalMessage = approvalError?.data?.message
    ?? 'Your seller account is awaiting admin approval. Hang tight, order management will unlock once you are activated.';

  useEffect(() => {
    if (statusFilter === 'all') {
      return;
    }

    const available = statusFilterOptions.some((option) => option.value === statusFilter);
    if (!available) {
      setStatusFilter('all');
    }
  }, [statusFilter, statusFilterOptions]);

  const resolveDraft = (orderId, item) => {
    const key = getItemDraftKey(orderId, item.itemId ?? item.id);
    return {
      status: item.status,
      note: '',
      carrier: item.carrier ?? '',
      trackingNumber: item.trackingNumber ?? '',
      estimatedDeliveryAt: item.estimatedDeliveryAt ? new Date(item.estimatedDeliveryAt).toISOString().slice(0, 10) : '',
      ...(drafts[key] ?? {}),
    };
  };

  const updateDraft = (orderId, itemId, field, value) => {
    const key = getItemDraftKey(orderId, itemId);
    setDrafts((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] ?? {}),
        [field]: value,
      },
    }));
  };

  const resolveReturnDraft = (orderId, item) => {
    const key = getItemDraftKey(orderId, item.itemId ?? item.id);
    return {
      status: item.returnRequest?.status === 'approved' ? 'refunded' : 'approved',
      resolutionNote: '',
      ...(returnDrafts[key] ?? {}),
    };
  };

  const updateReturnDraft = (orderId, itemId, field, value) => {
    const key = getItemDraftKey(orderId, itemId);
    setReturnDrafts((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] ?? {}),
        [field]: value,
      },
    }));
  };

  const handleUpdateStatus = async (orderId, item) => {
    const itemId = item.itemId ?? item.id;
    const draft = resolveDraft(orderId, item);

    setNotice(null);
    setErrorNotice(null);

    try {
      await updateOrderStatus({
        orderId,
        itemId,
        status: draft.status ?? item.status,
        note: draft.note,
        carrier: draft.carrier,
        trackingNumber: draft.trackingNumber,
        estimatedDeliveryAt: draft.estimatedDeliveryAt || undefined,
      }).unwrap();

      setNotice(`Updated ${item.name} with the latest fulfilment details.`);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[getItemDraftKey(orderId, itemId)];
        return next;
      });
      refetch();
      refetchPayouts();
    } catch (mutationError) {
      setErrorNotice(mutationError?.data?.message ?? 'Unable to update this order item.');
    }
  };

  const handleResolveReturn = async (orderId, item) => {
    const itemId = item.itemId ?? item.id;
    const draft = resolveReturnDraft(orderId, item);

    setNotice(null);
    setErrorNotice(null);

    try {
      await updateReturnRequest({
        orderId,
        itemId,
        status: draft.status,
        resolutionNote: draft.resolutionNote,
      }).unwrap();

      setNotice(`Return request for ${item.name} updated to ${formatStatus(draft.status)}.`);
      setReturnDrafts((prev) => {
        const next = { ...prev };
        delete next[getItemDraftKey(orderId, itemId)];
        return next;
      });
      refetch();
      refetchPayouts();
    } catch (mutationError) {
      setErrorNotice(mutationError?.data?.message ?? 'Unable to update this return request.');
    }
  };

  if (isLoading || isPayoutsLoading) {
    return (
      <div className="dashboard-grid">
        <DashboardSection title="Payout overview">
          <SkeletonPanel lines={8} />
        </DashboardSection>
        <DashboardSection title="Settlement report">
          <SkeletonPanel lines={8} />
        </DashboardSection>
        <DashboardSection title="Orders">
          <SkeletonPanel lines={12} />
        </DashboardSection>
      </div>
    );
  }

  if (approvalError) {
    return (
      <div className="dashboard-grid">
        <DashboardSection
          title="Orders"
          action={(
            <button type="button" onClick={() => { refetch(); refetchPayouts(); }}>
              Refresh
            </button>
          )}
        >
          <EmptyState message={approvalMessage} />
        </DashboardSection>
      </div>
    );
  }

  if (isError || isPayoutsError) {
    return (
      <div className="dashboard-grid">
        <DashboardSection
          title="Seller operations unavailable"
          action={(
            <button type="button" onClick={() => { refetch(); refetchPayouts(); }}>
              Retry
            </button>
          )}
        >
          <EmptyState message="We could not load your fulfilment and payout data." />
        </DashboardSection>
      </div>
    );
  }

  return (
    <div className="dashboard-grid">
      <DashboardSection
        title="Payout overview"
        action={(
          <button type="button" onClick={() => refetchPayouts()}>
            Refresh payouts
          </button>
        )}
      >
        {payoutSummary ? (
          <>
            <div className="stat-grid orders-stat-grid">
              <div className="stat-card">
                <small>Net payout</small>
                <strong>{formatCurrency(payoutSummary.netPayout)}</strong>
                <small>{payoutSummary.payoutEvents ?? 0} payout events</small>
              </div>
              <div className="stat-card">
                <small>Pending payout</small>
                <strong>{formatCurrency(payoutSummary.pendingPayout)}</strong>
                <small>Awaiting delivery</small>
              </div>
              <div className="stat-card">
                <small>Return exposure</small>
                <strong>{formatCurrency(payoutSummary.returnExposure)}</strong>
                <small>Open return requests</small>
              </div>
              <div className="stat-card">
                <small>Refund adjustments</small>
                <strong>{formatCurrency(payoutSummary.adjustedAmount)}</strong>
                <small>Reversed from past payouts</small>
              </div>
            </div>

            {payouts.length ? (
              <div className="seller-payout-history">
                <h3>Recent payout activity</h3>
                <table className="dashboard-table">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Order</th>
                      <th>Type</th>
                      <th>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payouts.slice(0, 8).map((event) => (
                      <tr key={event.id}>
                        <td>{formatDateTime(event.createdAt)}</td>
                        <td>{event.orderNumber ?? event.orderId ?? '-'}</td>
                        <td>{formatStatus(event.kind)}</td>
                        <td>
                          <span className={event.amount >= 0 ? 'payout-amount payout-amount--credit' : 'payout-amount payout-amount--debit'}>
                            {formatCurrency(event.amount)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState message="Payout history will appear after delivered orders settle." />
            )}
          </>
        ) : (
          <EmptyState message="Payout insights will appear once orders start moving through fulfilment." />
        )}
      </DashboardSection>

      <DashboardSection title="Settlement report">
        {filteredSettlements.length ? (
          <table className="dashboard-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Buyer</th>
                <th>Status</th>
                <th>Gross</th>
                <th>Net payout</th>
                <th>Pending</th>
                <th>Last payout</th>
              </tr>
            </thead>
            <tbody>
              {filteredSettlements.map((settlement) => (
                <tr key={settlement.id}>
                  <td>
                    <strong>{settlement.orderNumber ?? settlement.id}</strong>
                    <div>
                      <small>{formatDate(settlement.createdAt)}</small>
                    </div>
                  </td>
                  <td>{settlement.buyer?.name ?? settlement.buyer?.email ?? '-'}</td>
                  <td>{formatStatus(settlement.settlementStatus)}</td>
                  <td>{formatCurrency(settlement.grossAmount)}</td>
                  <td>{formatCurrency(settlement.sellerNetPayout)}</td>
                  <td>{formatCurrency(settlement.pendingPayout)}</td>
                  <td>{settlement.lastPayoutAt ? formatDateTime(settlement.lastPayoutAt) : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <EmptyState message="Settlement data will populate once marketplace orders exist." />
        )}
      </DashboardSection>

      <DashboardSection
        title="Orders"
        action={(
          <button type="button" onClick={() => { refetch(); refetchPayouts(); }}>
            Refresh
          </button>
        )}
      >
        <div className="inventory-toolbar orders-toolbar">
          <AutosuggestInput
            className="inventory-toolbar__input"
            placeholder="Search order number"
            value={searchQuery}
            onChange={setSearchQuery}
            suggestions={orderSuggestions}
            ariaLabel="Search orders"
          />
          <select
            className="inventory-toolbar__input inventory-toolbar__input--select"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
          >
            {statusFilterOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="stat-grid orders-stat-grid">
          <div className="stat-card">
            <small>Orders shown</small>
            <strong>{formatNumber(filteredStats.shown)}</strong>
            <small>{formatNumber(orders.length)} total</small>
          </div>
          <div className="stat-card">
            <small>Delivered</small>
            <strong>{formatNumber(filteredStats.delivered)}</strong>
            <small>Within current filters</small>
          </div>
          <div className="stat-card">
            <small>Gross revenue</small>
            <strong>{formatCurrency(filteredStats.revenue)}</strong>
            <small>Filtered selection</small>
          </div>
        </div>

        {(notice || errorNotice) ? (
          <div className={`status-pill ${errorNotice ? 'status-pill--warning' : 'status-pill--success'}`}>
            {errorNotice || notice}
          </div>
        ) : null}

        {filteredOrders.length ? (
          <div className="seller-order-list">
            {filteredOrders.map((order) => (
              <article key={order.id} className="seller-order-card">
                <header className="seller-order-card__header">
                  <div>
                    <h3>{order.orderNumber ?? order.id}</h3>
                    <p>{order.buyer?.name ?? order.buyer?.email ?? 'Buyer details unavailable'}</p>
                  </div>
                  <div className="seller-order-card__summary">
                    <span className="status-pill">{formatStatus(order.status)}</span>
                    <strong>{formatCurrency(order.total)}</strong>
                    <small>{formatDateTime(order.createdAt)}</small>
                  </div>
                </header>

                <div className="seller-order-card__items">
                  {(order.items || []).map((item) => {
                    const draft = resolveDraft(order.id, item);
                    const returnDraft = resolveReturnDraft(order.id, item);
                    const hasOpenReturn = ['requested', 'approved'].includes(item.returnRequest?.status);
                    const isBusy = isUpdatingStatus || isUpdatingReturn;

                    return (
                      <div key={item.itemId ?? item.id} className="seller-order-item">
                        <div className="seller-order-item__identity">
                          <div>
                            <strong>{item.name}</strong>
                            <p>Qty {item.quantity} · {formatCurrency(item.price)}</p>
                          </div>
                          <div className="seller-order-item__identity-badges">
                            <span className={`status-pill status-pill--${item.status === 'delivered' ? 'success' : 'info'}`}>
                              {formatStatus(item.status)}
                            </span>
                            {item.returnRequest?.status && item.returnRequest.status !== 'none' ? (
                              <span className="status-pill status-pill--warning">
                                Return {formatStatus(item.returnRequest.status)}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        <div className="seller-order-item__grid">
                          <label>
                            <span>Status</span>
                            <select
                              value={draft.status ?? item.status}
                              onChange={(event) => updateDraft(order.id, item.itemId ?? item.id, 'status', event.target.value)}
                              disabled={isBusy}
                            >
                              {statusOptions.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            <span>Carrier</span>
                            <input
                              type="text"
                              value={draft.carrier ?? ''}
                              onChange={(event) => updateDraft(order.id, item.itemId ?? item.id, 'carrier', event.target.value)}
                              placeholder="Delhivery"
                              disabled={isBusy}
                            />
                          </label>
                          <label>
                            <span>Tracking #</span>
                            <input
                              type="text"
                              value={draft.trackingNumber ?? ''}
                              onChange={(event) => updateDraft(order.id, item.itemId ?? item.id, 'trackingNumber', event.target.value)}
                              placeholder="AWB123456789"
                              disabled={isBusy}
                            />
                          </label>
                          <label>
                            <span>ETA</span>
                            <input
                              type="date"
                              value={draft.estimatedDeliveryAt ?? ''}
                              onChange={(event) => updateDraft(order.id, item.itemId ?? item.id, 'estimatedDeliveryAt', event.target.value)}
                              disabled={isBusy}
                            />
                          </label>
                        </div>

                        <label className="seller-order-item__note">
                          <span>Status note</span>
                          <textarea
                            rows={2}
                            value={draft.note ?? ''}
                            onChange={(event) => updateDraft(order.id, item.itemId ?? item.id, 'note', event.target.value)}
                            placeholder="Share dispatch details or delivery notes"
                            disabled={isBusy}
                          />
                        </label>

                        <div className="seller-order-item__meta">
                          {item.trackingNumber || item.carrier ? (
                            <small>Current tracking: {[item.carrier, item.trackingNumber].filter(Boolean).join(' · ')}</small>
                          ) : (
                            <small>No tracking details added yet.</small>
                          )}
                          {item.estimatedDeliveryAt ? (
                            <small>ETA {formatDate(item.estimatedDeliveryAt)}</small>
                          ) : null}
                          {item.lastStatusAt ? (
                            <small>Last update {formatDateTime(item.lastStatusAt)}</small>
                          ) : null}
                        </div>

                        <div className="seller-order-item__actions">
                          <button
                            type="button"
                            onClick={() => handleUpdateStatus(order.id, item)}
                            disabled={isBusy}
                          >
                            {isUpdatingStatus ? 'Saving...' : 'Save fulfilment update'}
                          </button>
                        </div>

                        {hasOpenReturn ? (
                          <div className="seller-order-item__return">
                            <div className="seller-order-item__return-copy">
                              <strong>Return request</strong>
                              <p>{item.returnRequest?.reason ?? 'Customer requested a return.'}</p>
                              {item.returnRequest?.customerNote ? (
                                <small>{item.returnRequest.customerNote}</small>
                              ) : null}
                            </div>
                            <div className="seller-order-item__return-controls">
                              <select
                                value={returnDraft.status}
                                onChange={(event) => updateReturnDraft(order.id, item.itemId ?? item.id, 'status', event.target.value)}
                                disabled={isBusy}
                              >
                                {RETURN_RESOLUTION_OPTIONS.map((option) => (
                                  <option key={option.value} value={option.value}>
                                    {option.label}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="text"
                                value={returnDraft.resolutionNote}
                                onChange={(event) => updateReturnDraft(order.id, item.itemId ?? item.id, 'resolutionNote', event.target.value)}
                                placeholder="Optional note to the buyer"
                                disabled={isBusy}
                              />
                              <button
                                type="button"
                                onClick={() => handleResolveReturn(order.id, item)}
                                disabled={isBusy}
                              >
                                {isUpdatingReturn ? 'Saving...' : 'Resolve return'}
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState
            message={
              searchQuery || statusFilter !== 'all'
                ? 'No orders match the current filters.'
                : 'No orders yet. Start promoting your listings to boost sales.'
            }
          />
        )}
      </DashboardSection>
    </div>
  );
};

export default OrdersPage;
