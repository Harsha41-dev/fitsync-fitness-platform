import { NOTIFICATION_ROLES } from '../../models/notification.model.js';
import {
  createNotification,
  listAdminBroadcasts,
  listUserNotifications,
  markAllNotificationsAsRead,
  markNotificationAsRead,
} from '../../services/notification.service.js';
import { ApiError } from '../../utils/ApiError.js';
import { ApiResponse } from '../../utils/ApiResponse.js';
import { asyncHandler } from '../../utils/asyncHandler.js';

const USER_FACING_ROLES = NOTIFICATION_ROLES.filter((role) => role !== 'admin');

const toSafeDate = (value) => {
  if (!value) {
    return null;
  }

  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const normaliseTargetRoles = (roles = []) => {
  const values = Array.isArray(roles) ? roles : [roles];
  const requestedRoles = values
    .map((role) => String(role || '').trim())
    .filter(Boolean);

  if (!requestedRoles.length || requestedRoles.includes('all')) {
    return USER_FACING_ROLES;
  }

  const unique = Array.from(new Set(requestedRoles));
  return unique.filter((role) => USER_FACING_ROLES.includes(role));
};

export const getMyNotifications = asyncHandler(async (req, res) => {
  const requestedLimit = Number(req.query?.limit);
  const payload = await listUserNotifications(req.user, {
    limit: Number.isFinite(requestedLimit) ? requestedLimit : undefined,
  });

  return res
    .status(200)
    .json(new ApiResponse(200, payload, 'Notifications fetched successfully.'));
});

export const readNotification = asyncHandler(async (req, res) => {
  const notification = await markNotificationAsRead(req.params.notificationId, req.user);

  return res
    .status(200)
    .json(new ApiResponse(200, { notification }, 'Notification marked as read.'));
});

export const readAllNotifications = asyncHandler(async (req, res) => {
  const result = await markAllNotificationsAsRead(req.user);

  return res
    .status(200)
    .json(new ApiResponse(200, result, 'Notifications marked as read.'));
});

export const createAdminBroadcastNotification = asyncHandler(async (req, res) => {
  const title = String(req.body?.title || '').trim();
  const message = String(req.body?.message || '').trim();
  const link = req.body?.link;
  const targetRoles = normaliseTargetRoles(req.body?.targetRoles);
  const expiresAt = toSafeDate(req.body?.expiresAt);

  if (!title) {
    throw new ApiError(400, 'Broadcast title is required.');
  }

  if (!message) {
    throw new ApiError(400, 'Broadcast message is required.');
  }

  if (!targetRoles.length) {
    throw new ApiError(400, 'Select at least one target role.');
  }

  if (req.body?.expiresAt && !expiresAt) {
    throw new ApiError(400, 'Expiry date is invalid.');
  }

  const notification = await createNotification({
    type: 'admin-announcement',
    title,
    message,
    link,
    recipientRoles: targetRoles,
    createdBy: req.user?._id,
    metadata: {
      source: 'admin-broadcast',
    },
    expiresAt,
  });

  return res
    .status(201)
    .json(new ApiResponse(201, { notification }, 'Broadcast notification created successfully.'));
});

export const getAdminBroadcastNotifications = asyncHandler(async (req, res) => {
  const requestedLimit = Number(req.query?.limit);
  const broadcasts = await listAdminBroadcasts({
    limit: Number.isFinite(requestedLimit) ? requestedLimit : undefined,
  });

  return res
    .status(200)
    .json(new ApiResponse(200, { broadcasts }, 'Broadcast notifications fetched successfully.'));
});
