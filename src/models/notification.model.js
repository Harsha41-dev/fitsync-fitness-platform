import mongoose from 'mongoose';

const NOTIFICATION_TYPES = [
  'admin-announcement',
  'trainer-message',
  'trainee-message',
  'product-offer',
  'subscription-reminder',
];

const NOTIFICATION_ROLES = [
  'user',
  'member',
  'trainee',
  'trainer',
  'gym-owner',
  'seller',
  'admin',
];

const notificationReadSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    readAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false },
);

const notificationSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: NOTIFICATION_TYPES,
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },
    link: {
      type: String,
      trim: true,
      maxlength: 240,
    },
    recipientUsers: {
      type: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      }],
      default: [],
      index: true,
    },
    recipientRoles: {
      type: [{
        type: String,
        enum: NOTIFICATION_ROLES,
      }],
      default: [],
      index: true,
    },
    readBy: {
      type: [notificationReadSchema],
      default: [],
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    dedupeKey: {
      type: String,
      trim: true,
      sparse: true,
      unique: true,
    },
    expiresAt: {
      type: Date,
      default: null,
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  { timestamps: true },
);

notificationSchema.index({ createdAt: -1, isActive: 1 });
notificationSchema.index({ recipientUsers: 1, createdAt: -1 });
notificationSchema.index({ recipientRoles: 1, createdAt: -1 });

const Notification = mongoose.model('Notification', notificationSchema);

export default Notification;
export { Notification, NOTIFICATION_TYPES, NOTIFICATION_ROLES };
