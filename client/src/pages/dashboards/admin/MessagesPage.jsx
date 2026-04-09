import { useState } from 'react';
import {
  useGetContactMessagesQuery,
  useUpdateMessageStatusMutation,
} from '../../../services/contactApi.js';
import {
  useCreateAdminBroadcastMutation,
  useGetAdminBroadcastsQuery,
} from '../../../services/notificationApi.js';
import DashboardSection from '../components/DashboardSection.jsx';
import EmptyState from '../components/EmptyState.jsx';
import SkeletonPanel from '../../../ui/SkeletonPanel.jsx';
import { formatDateTime, formatStatus } from '../../../utils/format.js';
import '../Dashboard.css';
import './MessagesPage.css';

const BROADCAST_ROLE_OPTIONS = [
  { value: 'trainee', label: 'Trainees' },
  { value: 'trainer', label: 'Trainers' },
  { value: 'user', label: 'Customers' },
  { value: 'gym-owner', label: 'Gym owners' },
  { value: 'seller', label: 'Sellers' },
];

const DEFAULT_BROADCAST_FORM = {
  title: '',
  message: '',
  link: '',
  targetRoles: ['trainee', 'trainer'],
  expiresDays: '7',
};

const MessagesPage = () => {
  const [statusFilter, setStatusFilter] = useState('');
  const [broadcastForm, setBroadcastForm] = useState(DEFAULT_BROADCAST_FORM);
  const [broadcastNotice, setBroadcastNotice] = useState(null);
  const [broadcastError, setBroadcastError] = useState(null);

  const { data, isLoading, isError, refetch } = useGetContactMessagesQuery({
    status: statusFilter || undefined,
  });
  const {
    data: broadcastData,
    isLoading: isBroadcastsLoading,
    isError: isBroadcastsError,
    refetch: refetchBroadcasts,
  } = useGetAdminBroadcastsQuery({ limit: 10 });
  const [updateMessageStatus] = useUpdateMessageStatusMutation();
  const [createBroadcast, { isLoading: isCreatingBroadcast }] = useCreateAdminBroadcastMutation();

  const handleStatusChange = async (id, newStatus) => {
    try {
      await updateMessageStatus({ id, status: newStatus }).unwrap();
    } catch {
      // Keep the page stable even if the contact status update fails.
    }
  };

  const handleTargetRoleToggle = (role) => {
    setBroadcastForm((prev) => {
      const nextRoles = prev.targetRoles.includes(role)
        ? prev.targetRoles.filter((entry) => entry !== role)
        : [...prev.targetRoles, role];

      return {
        ...prev,
        targetRoles: nextRoles,
      };
    });
  };

  const handleBroadcastSubmit = async (event) => {
    event.preventDefault();
    setBroadcastNotice(null);
    setBroadcastError(null);

    if (!broadcastForm.targetRoles.length) {
      setBroadcastError('Select at least one audience for this broadcast.');
      return;
    }

    const expiresDays = Number(broadcastForm.expiresDays);
    const expiresAt = Number.isFinite(expiresDays) && expiresDays > 0
      ? new Date(Date.now() + Math.floor(expiresDays) * 24 * 60 * 60 * 1000).toISOString()
      : null;

    try {
      await createBroadcast({
        title: broadcastForm.title,
        message: broadcastForm.message,
        link: broadcastForm.link,
        targetRoles: broadcastForm.targetRoles,
        expiresAt,
      }).unwrap();

      setBroadcastNotice('Broadcast notification sent.');
      setBroadcastForm(DEFAULT_BROADCAST_FORM);
      refetchBroadcasts();
    } catch (error) {
      setBroadcastError(error?.data?.message ?? 'Unable to send this broadcast right now.');
    }
  };

  const messages = data?.data || [];
  const broadcasts = broadcastData?.data?.broadcasts ?? [];

  if (isLoading) {
    return (
      <div className="dashboard-grid dashboard-grid--stacked">
        <DashboardSection title="Admin Broadcasts">
          <SkeletonPanel lines={8} />
        </DashboardSection>
        <DashboardSection title="Contact Messages">
          <SkeletonPanel lines={10} />
        </DashboardSection>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="dashboard-grid dashboard-grid--stacked">
        <DashboardSection
          title="Contact Messages"
          action={<button type="button" onClick={() => refetch()}>Retry</button>}
        >
          <EmptyState message="Failed to load messages." />
        </DashboardSection>
      </div>
    );
  }

  return (
    <div className="dashboard-grid dashboard-grid--stacked">
      <div className="admin-page-header">
        <h1>Messages and Broadcasts</h1>
        <p>Respond to contact requests and send role-based notifications to trainees, trainers, and other user groups.</p>
      </div>

      <DashboardSection
        title="Broadcast Notifications"
        action={(
          <button type="button" className="users-toolbar__refresh" onClick={() => refetchBroadcasts()}>
            Refresh
          </button>
        )}
      >
        <div className="messages-broadcast-grid">
          <form className="broadcast-form" onSubmit={handleBroadcastSubmit}>
            <label>
              <span>Title</span>
              <input
                type="text"
                value={broadcastForm.title}
                maxLength={120}
                onChange={(event) => setBroadcastForm((prev) => ({ ...prev, title: event.target.value }))}
                placeholder="Membership renewal offer"
                required
              />
            </label>

            <label>
              <span>Message</span>
              <textarea
                value={broadcastForm.message}
                maxLength={500}
                rows={5}
                onChange={(event) => setBroadcastForm((prev) => ({ ...prev, message: event.target.value }))}
                placeholder="Share an announcement, offer, or reminder."
                required
              />
            </label>

            <label>
              <span>Optional link</span>
              <input
                type="text"
                value={broadcastForm.link}
                maxLength={240}
                onChange={(event) => setBroadcastForm((prev) => ({ ...prev, link: event.target.value }))}
                placeholder="/marketplace or /dashboard/trainee"
              />
            </label>

            <label>
              <span>Expire after</span>
              <select
                value={broadcastForm.expiresDays}
                onChange={(event) => setBroadcastForm((prev) => ({ ...prev, expiresDays: event.target.value }))}
              >
                <option value="3">3 days</option>
                <option value="7">7 days</option>
                <option value="14">14 days</option>
                <option value="30">30 days</option>
                <option value="">No expiry</option>
              </select>
            </label>

            <div className="broadcast-form__targets">
              <span>Audience</span>
              <div className="broadcast-form__chips">
                {BROADCAST_ROLE_OPTIONS.map((option) => (
                  <label key={option.value} className={`broadcast-chip${broadcastForm.targetRoles.includes(option.value) ? ' is-selected' : ''}`}>
                    <input
                      type="checkbox"
                      checked={broadcastForm.targetRoles.includes(option.value)}
                      onChange={() => handleTargetRoleToggle(option.value)}
                    />
                    <span>{option.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {broadcastError ? (
              <p className="form-error">{broadcastError}</p>
            ) : null}
            {broadcastNotice ? (
              <p className="dashboard-message dashboard-message--success">{broadcastNotice}</p>
            ) : null}

            <div className="broadcast-form__actions">
              <button type="submit" className="primary-button" disabled={isCreatingBroadcast}>
                {isCreatingBroadcast ? 'Sending...' : 'Send broadcast'}
              </button>
            </div>
          </form>

          <div className="broadcast-history">
            <div className="broadcast-history__header">
              <h3>Recent broadcasts</h3>
              <p>These appear in the header notification bell for matching roles.</p>
            </div>

            {isBroadcastsLoading ? (
              <SkeletonPanel lines={6} />
            ) : isBroadcastsError ? (
              <EmptyState message="Could not load broadcast history." />
            ) : broadcasts.length ? (
              <div className="messages-list">
                {broadcasts.map((broadcast) => (
                  <article key={broadcast.id} className="message-card message-card--broadcast">
                    <div className="message-header">
                      <div className="sender-info">
                        <h3>{broadcast.title}</h3>
                        <span className="email">
                          {broadcast.createdBy?.name ?? 'Admin'} | {formatDateTime(broadcast.createdAt)}
                        </span>
                      </div>
                      <div className="message-meta">
                        <span className="date">
                          {broadcast.expiresAt ? `Expires ${formatDateTime(broadcast.expiresAt)}` : 'No expiry'}
                        </span>
                        <div className="message-role-list">
                          {broadcast.recipientRoles.map((role) => (
                            <span key={`${broadcast.id}-${role}`} className="message-role-pill">
                              {formatStatus(role)}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="message-body">
                      <p>{broadcast.message}</p>
                      {broadcast.link ? <small>Link: {broadcast.link}</small> : null}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <EmptyState message="No broadcasts sent yet." />
            )}
          </div>
        </div>
      </DashboardSection>

      <DashboardSection
        title="Contact Messages"
        action={(
          <div className="users-toolbar">
            <select
              className="inventory-toolbar__input inventory-toolbar__input--select"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              aria-label="Filter by status"
            >
              <option value="">All statuses</option>
              <option value="new">New</option>
              <option value="read">Read</option>
              <option value="responded">Responded</option>
            </select>
            <button type="button" className="users-toolbar__refresh" onClick={() => refetch()}>
              Refresh
            </button>
          </div>
        )}
      >
        {messages.length === 0 ? (
          <EmptyState message="No messages found." />
        ) : (
          <div className="messages-list">
            {messages.map((msg) => (
              <div key={msg._id} className={`message-card ${msg.status}`}>
                <div className="message-header">
                  <div className="sender-info">
                    <h3>{msg.name}</h3>
                    <span className="email">{msg.email}</span>
                  </div>
                  <div className="message-meta">
                    <span className="date">
                      {new Date(msg.createdAt).toLocaleDateString()}
                    </span>
                    <select
                      value={msg.status}
                      onChange={(event) => handleStatusChange(msg._id, event.target.value)}
                      className={`status-select status-${msg.status}`}
                    >
                      <option value="new">New</option>
                      <option value="read">Read</option>
                      <option value="responded">Responded</option>
                    </select>
                  </div>
                </div>
                <div className="message-body">
                  <p>{msg.message}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </DashboardSection>
    </div>
  );
};

export default MessagesPage;
