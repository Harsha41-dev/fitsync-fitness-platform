import mongoose from 'mongoose';
import GymMembership from '../models/gymMembership.model.js';
import Notification, { NOTIFICATION_ROLES, NOTIFICATION_TYPES } from '../models/notification.model.js';
import Product from '../models/product.model.js';
import { ApiError } from '../utils/ApiError.js';

const CUSTOMER_NOTIFICATION_ROLES = ['user', 'member', 'trainee'];
const SUBSCRIPTION_NOTICE_WINDOW_DAYS = 14;
const DEFAULT_PRODUCT_OFFER_LIMIT = 3;
const DEFAULT_NOTIFICATION_LIMIT = 12;

const toIdString = (value) => {
  if (!value) {
    return null;
  }

  if (value instanceof mongoose.Types.ObjectId) {
    return value.toString();
  }

  if (typeof value === 'object' && value._id) {
    return String(value._id);
  }

  return String(value);
};

const clampText = (value, maxLength, fallback = '') => {
  const text = String(value || '').trim();
  if (!text) {
    return fallback;
  }
  return text.slice(0, maxLength);
};

const normaliseLink = (value) => {
  const link = String(value || '').trim();
  if (!link) {
    return undefined;
  }
  if (link.startsWith('/')) {
    return link.slice(0, 240);
  }
  return `/${link.replace(/^\/+/, '')}`.slice(0, 240);
};

const normaliseRoles = (roles = []) => {
  const values = Array.isArray(roles) ? roles : [roles];
  const uniqueRoles = Array.from(new Set(
    values
      .map((role) => String(role || '').trim())
      .filter(Boolean),
  ));

  return uniqueRoles.filter((role) => NOTIFICATION_ROLES.includes(role));
};

const normaliseUsers = (users = []) => {
  const values = Array.isArray(users) ? users : [users];
  const seen = new Set();

  return values
    .map((value) => {
      if (!value) {
        return null;
      }

      const id = toIdString(value);
      if (!id || !mongoose.Types.ObjectId.isValid(id) || seen.has(id)) {
        return null;
      }

      seen.add(id);
      return new mongoose.Types.ObjectId(id);
    })
    .filter(Boolean);
};

const resolveUserName = (user) => {
  const explicitName = String(user?.name || '').trim();
  if (explicitName) {
    return explicitName;
  }

  const joined = [user?.firstName, user?.lastName]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(' ');
  if (joined) {
    return joined;
  }

  return user?.email || 'FitSync';
};

const buildAudienceFilter = (userId, role) => {
  const roleTargets = new Set([String(role || '').trim()]);

  if (role === 'trainee') {
    roleTargets.add('member');
    roleTargets.add('user');
  }

  if (role === 'user') {
    roleTargets.add('member');
  }

  return {
    isActive: true,
    $and: [
      {
        $or: [
          { expiresAt: null },
          { expiresAt: { $gt: new Date() } },
        ],
      },
      {
        $or: [
          { recipientUsers: new mongoose.Types.ObjectId(userId) },
          { recipientRoles: { $in: Array.from(roleTargets).filter(Boolean) } },
        ],
      },
    ],
  };
};

const daysUntil = (targetDate) => {
  const now = new Date();
  const end = targetDate instanceof Date ? targetDate : new Date(targetDate);
  const diff = end.getTime() - now.getTime();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
};

const computeDiscountPercentage = (mrp, price) => {
  const mrpValue = Number(mrp);
  const priceValue = Number(price);

  if (!Number.isFinite(mrpValue) || !Number.isFinite(priceValue) || mrpValue <= 0 || priceValue >= mrpValue) {
    return 0;
  }

  return Math.round(((mrpValue - priceValue) / mrpValue) * 100);
};

const formatNotificationPayload = (notification, userId) => {
  const read = Array.isArray(notification?.readBy)
    ? notification.readBy.some((entry) => toIdString(entry?.user) === String(userId))
    : false;

  return {
    id: toIdString(notification?._id),
    type: notification?.type ?? 'admin-announcement',
    title: notification?.title ?? 'Notification',
    message: notification?.message ?? '',
    link: notification?.link ?? null,
    createdAt: notification?.createdAt ?? null,
    expiresAt: notification?.expiresAt ?? null,
    read,
    metadata: notification?.metadata ?? {},
  };
};

export const createNotification = async ({
  type,
  title,
  message,
  link,
  recipientUsers = [],
  recipientRoles = [],
  createdBy = null,
  metadata = {},
  expiresAt = null,
  dedupeKey = null,
} = {}) => {
  if (!NOTIFICATION_TYPES.includes(type)) {
    throw new ApiError(400, 'Unsupported notification type.');
  }

  const resolvedTitle = clampText(title, 120);
  const resolvedMessage = clampText(message, 500);
  if (!resolvedTitle || !resolvedMessage) {
    throw new ApiError(400, 'Notification title and message are required.');
  }

  const resolvedUsers = normaliseUsers(recipientUsers);
  const resolvedRoles = normaliseRoles(recipientRoles);

  if (!resolvedUsers.length && !resolvedRoles.length) {
    throw new ApiError(400, 'Notification audience is required.');
  }

  const payload = {
    type,
    title: resolvedTitle,
    message: resolvedMessage,
    link: normaliseLink(link),
    recipientUsers: resolvedUsers,
    recipientRoles: resolvedRoles,
    createdBy: createdBy && mongoose.Types.ObjectId.isValid(createdBy) ? new mongoose.Types.ObjectId(createdBy) : createdBy ?? undefined,
    metadata: metadata && typeof metadata === 'object' ? metadata : {},
    expiresAt: expiresAt ? new Date(expiresAt) : null,
  };

  if (!dedupeKey) {
    return Notification.create(payload);
  }

  return Notification.findOneAndUpdate(
    { dedupeKey: String(dedupeKey).trim() },
    {
      $setOnInsert: {
        ...payload,
        dedupeKey: String(dedupeKey).trim(),
      },
    },
    {
      upsert: true,
      new: true,
      setDefaultsOnInsert: true,
    },
  );
};

const ensureProductOfferNotifications = async () => {
  const discountedProducts = await Product.aggregate([
    {
      $match: {
        isPublished: true,
        status: 'available',
        stock: { $gt: 0 },
        mrp: { $gt: 0 },
      },
    },
    {
      $addFields: {
        discountPercentage: {
          $round: [
            {
              $multiply: [
                {
                  $divide: [
                    { $subtract: ['$mrp', '$price'] },
                    '$mrp',
                  ],
                },
                100,
              ],
            },
            0,
          ],
        },
      },
    },
    {
      $match: {
        discountPercentage: { $gte: 10 },
      },
    },
    {
      $sort: {
        discountPercentage: -1,
        updatedAt: -1,
      },
    },
    {
      $limit: DEFAULT_PRODUCT_OFFER_LIMIT,
    },
    {
      $project: {
        _id: 1,
        name: 1,
        price: 1,
        mrp: 1,
        updatedAt: 1,
        discountPercentage: 1,
      },
    },
  ]);

  await Promise.all(discountedProducts.map((product) => {
    const discountPercentage = computeDiscountPercentage(product?.mrp, product?.price) || Number(product?.discountPercentage) || 0;
    const productId = toIdString(product?._id);
    if (!productId || discountPercentage <= 0) {
      return Promise.resolve(null);
    }

    const createdAt = product?.updatedAt ? new Date(product.updatedAt) : new Date();
    const expiresAt = new Date(createdAt.getTime() + 14 * 24 * 60 * 60 * 1000);

    return createNotification({
      type: 'product-offer',
      title: `Offer on ${product.name}`,
      message: `Save ${discountPercentage}% on ${product.name}. Limited-time marketplace deal.`,
      link: `/marketplace/products/${productId}`,
      recipientRoles: CUSTOMER_NOTIFICATION_ROLES,
      metadata: {
        productId,
        price: Number(product?.price) || 0,
        mrp: Number(product?.mrp) || 0,
        discountPercentage,
      },
      expiresAt,
      dedupeKey: `product-offer:${productId}:${createdAt.toISOString()}`,
    });
  }));
};

const ensureMembershipExpiryNotifications = async (userId) => {
  const memberships = await GymMembership.find({
    trainee: userId,
    status: { $in: ['pending', 'active', 'paused'] },
    endDate: {
      $gte: new Date(),
      $lte: new Date(Date.now() + SUBSCRIPTION_NOTICE_WINDOW_DAYS * 24 * 60 * 60 * 1000),
    },
  })
    .select('endDate autoRenew gym')
    .populate({ path: 'gym', select: 'name' })
    .lean();

  await Promise.all(memberships.map((membership) => {
    const membershipId = toIdString(membership?._id);
    if (!membershipId) {
      return Promise.resolve(null);
    }

    const daysRemaining = Math.max(0, daysUntil(membership.endDate));
    const gymName = membership?.gym?.name ?? 'your gym plan';
    const title = daysRemaining <= 1
      ? 'Membership ending soon'
      : `Membership expires in ${daysRemaining} days`;
    const message = membership?.autoRenew
      ? `${gymName} renews soon. Review your plan and lock in any renewal offers before the billing date.`
      : `${gymName} ends soon. Renew now to keep your schedule active and catch renewal offers.`;

    return createNotification({
      type: 'subscription-reminder',
      title,
      message,
      link: '/dashboard/trainee',
      recipientUsers: [userId],
      metadata: {
        membershipId,
        gymId: toIdString(membership?.gym?._id ?? membership?.gym),
        gymName,
        endDate: membership?.endDate ?? null,
        autoRenew: Boolean(membership?.autoRenew),
        daysRemaining,
      },
      expiresAt: membership?.endDate
        ? new Date(new Date(membership.endDate).getTime() + 3 * 24 * 60 * 60 * 1000)
        : null,
      dedupeKey: `membership-expiry:${membershipId}:${new Date(membership.endDate).toISOString().slice(0, 10)}`,
    });
  }));
};

export const ensureNotificationFeed = async (user) => {
  if (!user?._id) {
    return;
  }

  const role = String(user.role || '').trim();
  if (CUSTOMER_NOTIFICATION_ROLES.includes(role)) {
    await Promise.all([
      ensureProductOfferNotifications(),
      ensureMembershipExpiryNotifications(user._id),
    ]);
  }
};

export const listUserNotifications = async (user, { limit = DEFAULT_NOTIFICATION_LIMIT } = {}) => {
  if (!user?._id) {
    throw new ApiError(401, 'Sign in to view notifications.');
  }

  await ensureNotificationFeed(user);

  const resolvedLimit = Math.min(Math.max(Number(limit) || DEFAULT_NOTIFICATION_LIMIT, 1), 30);
  const userId = new mongoose.Types.ObjectId(user._id);
  const filter = buildAudienceFilter(user._id, user.role);

  const [notifications, unreadCount] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1 })
      .limit(resolvedLimit)
      .lean(),
    Notification.countDocuments({
      ...filter,
      $nor: [{ 'readBy.user': userId }],
    }),
  ]);

  return {
    notifications: notifications.map((notification) => formatNotificationPayload(notification, user._id)),
    unreadCount,
  };
};

const findAccessibleNotification = async (notificationId, user) => {
  if (!mongoose.Types.ObjectId.isValid(notificationId)) {
    throw new ApiError(400, 'Notification id is invalid.');
  }

  const userId = new mongoose.Types.ObjectId(user._id);
  const filter = {
    ...buildAudienceFilter(user._id, user.role),
    _id: new mongoose.Types.ObjectId(notificationId),
  };

  const notification = await Notification.findOne(filter);
  if (!notification) {
    throw new ApiError(404, 'Notification not found.');
  }

  return { notification, userId };
};

export const markNotificationAsRead = async (notificationId, user) => {
  const { notification, userId } = await findAccessibleNotification(notificationId, user);

  if (!notification.readBy.some((entry) => toIdString(entry.user) === String(userId))) {
    notification.readBy.push({ user: userId, readAt: new Date() });
    notification.markModified('readBy');
    await notification.save();
  }

  return formatNotificationPayload(notification.toObject(), user._id);
};

export const markAllNotificationsAsRead = async (user) => {
  if (!user?._id) {
    throw new ApiError(401, 'Sign in to update notifications.');
  }

  const userId = new mongoose.Types.ObjectId(user._id);
  const filter = {
    ...buildAudienceFilter(user._id, user.role),
    $nor: [{ 'readBy.user': userId }],
  };

  const notifications = await Notification.find(filter);
  if (!notifications.length) {
    return { updated: 0 };
  }

  const now = new Date();
  await Promise.all(notifications.map(async (notification) => {
    notification.readBy.push({ user: userId, readAt: now });
    notification.markModified('readBy');
    await notification.save();
  }));

  return { updated: notifications.length };
};

export const listAdminBroadcasts = async ({ limit = 20 } = {}) => {
  const resolvedLimit = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const broadcasts = await Notification.find({ type: 'admin-announcement' })
    .sort({ createdAt: -1 })
    .limit(resolvedLimit)
    .populate({ path: 'createdBy', select: 'name firstName lastName email' })
    .lean();

  return broadcasts.map((broadcast) => ({
    id: toIdString(broadcast?._id),
    type: broadcast?.type ?? 'admin-announcement',
    title: broadcast?.title ?? 'Admin update',
    message: broadcast?.message ?? '',
    link: broadcast?.link ?? null,
    createdAt: broadcast?.createdAt ?? null,
    expiresAt: broadcast?.expiresAt ?? null,
    recipientRoles: Array.isArray(broadcast?.recipientRoles) ? broadcast.recipientRoles : [],
    createdBy: broadcast?.createdBy
      ? {
        id: toIdString(broadcast.createdBy._id),
        name: resolveUserName(broadcast.createdBy),
      }
      : null,
  }));
};
