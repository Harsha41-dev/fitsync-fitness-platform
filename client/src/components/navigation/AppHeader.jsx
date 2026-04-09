import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '../../app/hooks.js';
import { authActions } from '../../features/auth/authSlice.js';
import { useLogoutMutation } from '../../services/authApi.js';
import {
  useGetMyNotificationsQuery,
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
} from '../../services/notificationApi.js';
import { formatDateTime, formatStatus } from '../../utils/format.js';
import logo from '../../assets/logo.png';
import './AppHeader.css';

const resolveNotificationLink = (notification, user) => {
  if (notification?.link) {
    return notification.link;
  }

  switch (notification?.type) {
    case 'trainer-message':
      return '/dashboard/trainee/progress';
    case 'trainee-message':
      return '/dashboard/trainer';
    case 'subscription-reminder':
      return '/dashboard/trainee';
    case 'product-offer':
      return '/marketplace';
    case 'admin-announcement':
      if (user?.role === 'admin') {
        return '/dashboard/admin/messages';
      }
      return user?.role ? `/dashboard/${user.role === 'user' ? 'trainee' : user.role}` : '/';
    default:
      return '/';
  }
};

const AppHeader = () => {
  const { user } = useAppSelector((state) => state.auth);
  const cartItemCount = useAppSelector((state) =>
    state.cart.items.reduce((total, item) => total + (item.quantity || 0), 0),
  );
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [isNotificationOpen, setIsNotificationOpen] = useState(false);
  const notificationMenuRef = useRef(null);
  const [logout, { isLoading: isLoggingOut }] = useLogoutMutation();
  const [markNotificationRead] = useMarkNotificationReadMutation();
  const [markAllNotificationsRead, { isLoading: isMarkingAllRead }] = useMarkAllNotificationsReadMutation();
  const {
    data: notificationResponse,
    isFetching: isNotificationsFetching,
    isError: isNotificationsError,
    refetch: refetchNotifications,
  } = useGetMyNotificationsQuery(
    { limit: 10 },
    {
      skip: !user,
      pollingInterval: user ? 60000 : 0,
      refetchOnFocus: true,
      refetchOnReconnect: true,
    },
  );

  const notifications = notificationResponse?.data?.notifications ?? [];
  const unreadCount = Number(notificationResponse?.data?.unreadCount ?? 0);
  const displayName = user?.firstName ?? user?.name ?? user?.email ?? 'Profile';

  const unreadNotifications = notifications.filter((notification) => !notification.read);

  useEffect(() => {
    if (!isNotificationOpen) {
      return undefined;
    }

    const handlePointerDown = (event) => {
      if (!notificationMenuRef.current?.contains(event.target)) {
        setIsNotificationOpen(false);
      }
    };

    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setIsNotificationOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isNotificationOpen]);

  const handleLogout = useCallback(async () => {
    try {
      await logout().unwrap();
    } catch {
      // Sign-out should still clear local auth state even if the API call fails.
    } finally {
      dispatch(authActions.signOut());
      navigate('/', { replace: true });
    }
  }, [dispatch, navigate, logout]);

  const handleNotificationClick = useCallback(async (notification) => {
    if (!notification?.id) {
      return;
    }

    try {
      if (!notification.read) {
        await markNotificationRead(notification.id).unwrap();
      }
    } catch {
      // Header navigation should still work even if read state fails.
    }

    setIsNotificationOpen(false);
    navigate(resolveNotificationLink(notification, user));
  }, [markNotificationRead, navigate, user]);

  const handleMarkAllRead = useCallback(async () => {
    try {
      await markAllNotificationsRead().unwrap();
    } catch {
      // Keep the dropdown open and allow the user to retry.
    }
  }, [markAllNotificationsRead]);

  return (
    <header className="app-header">
      <div className="app-header__brand">
        <Link to="/">
          <img src={logo} alt="FitSync" className="app-logo" />
          <span>FitSync</span>
        </Link>
      </div>

      <nav className="app-header__nav">
        <NavLink to="/gyms">Gyms</NavLink>
        <NavLink to="/about">About Us</NavLink>
        <NavLink to="/marketplace">Marketplace</NavLink>
        <NavLink
          to="/cart"
          className={({ isActive }) => `app-header__cart${isActive ? ' active' : ''}`}
        >
          Cart
          {cartItemCount > 0 ? (
            <span className="app-header__cart-count">{cartItemCount}</span>
          ) : null}
        </NavLink>
        {user?.role === 'gym-owner' && (
          <NavLink to="/dashboard/gym-owner">Owner Console</NavLink>
        )}
        {user?.role === 'trainee' && (
          <NavLink to="/dashboard/trainee">My Dashboard</NavLink>
        )}
        {user?.role === 'seller' && (
          <NavLink to="/dashboard/seller">Seller Console</NavLink>
        )}
        {user?.role === 'trainer' && (
          <NavLink to="/dashboard/trainer">Trainer Console</NavLink>
        )}
        {user?.role === 'admin' && (
          <NavLink to="/dashboard/admin">Admin</NavLink>
        )}
      </nav>

      <div className="app-header__cta">
        {user ? (
          <>
            <div className="app-header__notifications" ref={notificationMenuRef}>
              <button
                type="button"
                className={`app-header__notification-button${isNotificationOpen ? ' is-open' : ''}`}
                onClick={() => setIsNotificationOpen((open) => !open)}
                aria-label="Toggle notifications"
                aria-expanded={isNotificationOpen}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M12 3a5 5 0 0 0-5 5v2.3c0 .7-.2 1.3-.6 1.9L4.8 14.5A1 1 0 0 0 5.6 16h12.8a1 1 0 0 0 .8-1.5l-1.6-2.3a3.4 3.4 0 0 1-.6-1.9V8a5 5 0 0 0-5-5Z"
                    fill="currentColor"
                  />
                  <path
                    d="M9.8 18a2.2 2.2 0 0 0 4.4 0"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                  />
                </svg>
                {unreadCount > 0 ? (
                  <span className="app-header__notification-count">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                ) : null}
              </button>

              {isNotificationOpen ? (
                <div className="app-header__notification-menu">
                  <div className="app-header__notification-menu-head">
                    <div>
                      <strong>Notifications</strong>
                      <small>{unreadCount ? `${unreadCount} unread` : 'All caught up'}</small>
                    </div>
                    <div className="app-header__notification-actions">
                      <button
                        type="button"
                        onClick={() => refetchNotifications()}
                        className="app-header__notification-text"
                      >
                        Refresh
                      </button>
                      <button
                        type="button"
                        onClick={handleMarkAllRead}
                        className="app-header__notification-text"
                        disabled={!unreadNotifications.length || isMarkingAllRead}
                      >
                        {isMarkingAllRead ? 'Saving...' : 'Mark all read'}
                      </button>
                    </div>
                  </div>

                  {isNotificationsError ? (
                    <div className="app-header__notification-state">
                      <p>We could not load notifications right now.</p>
                    </div>
                  ) : notifications.length ? (
                    <div className="app-header__notification-list">
                      {notifications.map((notification) => (
                        <button
                          key={notification.id}
                          type="button"
                          className={`app-header__notification-item${notification.read ? '' : ' is-unread'}`}
                          onClick={() => handleNotificationClick(notification)}
                        >
                          <div className="app-header__notification-item-head">
                            <span className="app-header__notification-type">
                              {formatStatus(notification.type)}
                            </span>
                            <span className="app-header__notification-time">
                              {formatDateTime(notification.createdAt)}
                            </span>
                          </div>
                          <strong>{notification.title}</strong>
                          <p>{notification.message}</p>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="app-header__notification-state">
                      <p>{isNotificationsFetching ? 'Loading notifications...' : 'No notifications yet.'}</p>
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            <NavLink to="/profile" className="app-header__link">
              {displayName}
            </NavLink>
            <button
              type="button"
              className="app-header__logout"
              onClick={handleLogout}
              disabled={isLoggingOut}
            >
              {isLoggingOut ? 'Signing out...' : 'Logout'}
            </button>
          </>
        ) : (
          <NavLink to="/auth/login" className="app-header__button">
            Sign In
          </NavLink>
        )}
      </div>
    </header>
  );
};

export default AppHeader;
