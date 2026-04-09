import mongoose from 'mongoose';
import Gym from '../../models/gym.model.js';
import GymMembership from '../../models/gymMembership.model.js';
import TrainerProgress from '../../models/trainerProgress.model.js';
import TrainerAssignment from '../../models/trainerAssignment.model.js';
import GymListingSubscription from '../../models/gymListingSubscription.model.js';
import Revenue from '../../models/revenue.model.js';
import Order from '../../models/order.model.js';
import Product from '../../models/product.model.js';
import ProductReview from '../../models/productReview.model.js';
import Booking from '../../models/booking.model.js';
import Review from '../../models/review.model.js';
import User from '../../models/user.model.js';
import {
  loadAdminToggles,
} from '../../services/systemSettings.service.js';
import { createNotification } from '../../services/notification.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { ApiResponse } from '../../utils/ApiResponse.js';

const toObjectId = (value) => {
  try {
    return new mongoose.Types.ObjectId(value);
  } catch (_error) {
    return null;
  }
};

const daysBetween = (from, to) => {
  const start = from instanceof Date ? from : new Date(from);
  const end = to instanceof Date ? to : new Date(to);
  return Math.round((end - start) / (1000 * 60 * 60 * 24));
};

const formatCurrency = (amount = 0, currency = 'INR') => ({ amount, currency });

const toDate = (value) => {
  if (value instanceof Date) {
    return value;
  }
  if (!value) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const OWNER_REVENUE_SHARE = 0.5;
const TRAINER_REVENUE_SHARE = 0.5;
const DIET_MEAL_SLOTS = [
  { key: 'breakfast', label: 'Breakfast' },
  { key: 'lunch', label: 'Lunch' },
  { key: 'snack', label: 'Snack' },
  { key: 'dinner', label: 'Dinner' },
];

const calculateRevenueShare = (amount = 0, ratio = OWNER_REVENUE_SHARE) => {
  const value = Number(amount) || 0;
  if (value <= 0) {
    return 0;
  }
  const clampedRatio = Number.isFinite(ratio) ? Math.min(Math.max(ratio, 0), 1) : OWNER_REVENUE_SHARE;
  return Math.max(Math.round(value * clampedRatio), 0);
};

const buildSubscriptionExpenseEntries = (subscriptions = []) => {
  const entries = [];

  subscriptions.forEach((subscription) => {
    const invoices = Array.isArray(subscription?.invoices) ? subscription.invoices : [];

    if (invoices.length) {
      invoices.forEach((invoice) => {
        const when = toDate(invoice?.paidOn) || toDate(invoice?.createdAt) || toDate(subscription?.periodStart);
        if (!when) {
          return;
        }
        entries.push({ amount: Number(invoice?.amount) || 0, date: when, source: 'listing' });
      });
      return;
    }

    const fallbackDate = toDate(subscription?.periodStart) || toDate(subscription?.createdAt);
    if (!fallbackDate) {
      return;
    }
    entries.push({ amount: Number(subscription?.amount) || 0, date: fallbackDate, source: 'listing' });
  });

  return entries;
};

const buildSponsorshipExpenseEntries = (gyms = []) => {
  const entries = [];

  gyms.forEach((gym) => {
    const sponsorship = gym?.sponsorship;
    if (!sponsorship) {
      return;
    }

    const when = toDate(sponsorship.startDate) || toDate(gym?.createdAt);
    if (!when) {
      return;
    }

    const paidAmount = Number(sponsorship.amount ?? sponsorship.monthlyBudget) || 0;
    if (paidAmount <= 0) {
      return;
    }

    entries.push({ amount: paidAmount, date: when, source: 'sponsorship' });
  });

  return entries;
};

const collectOwnerExpenseEntries = ({ subscriptions = [], gyms = [] } = {}) => {
  const entries = [
    ...buildSubscriptionExpenseEntries(subscriptions),
    ...buildSponsorshipExpenseEntries(gyms),
  ];

  return entries.filter((entry) => entry.amount > 0 && entry.date instanceof Date);
};

const mapDietMeals = (meals = []) => {
  const lookup = meals.reduce((acc, meal) => {
    if (!meal?.mealType) {
      return acc;
    }
    acc[meal.mealType] = meal;
    return acc;
  }, {});

  return DIET_MEAL_SLOTS.map((slot) => {
    const entry = lookup[slot.key] ?? null;
    return {
      mealType: slot.key,
      label: slot.label,
      item: entry?.item ?? null,
      calories: entry?.calories ?? null,
      protein: entry?.protein ?? null,
      fat: entry?.fat ?? null,
      notes: entry?.notes ?? null,
    };
  });
};

const createMonthlyTimeline = (months, referenceDate = new Date()) => {
  const timeline = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const date = new Date(referenceDate.getFullYear(), referenceDate.getMonth() - i, 1);
    const id = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    timeline.push({
      id,
      label: date.toLocaleDateString('en-IN', { month: 'short' }),
      fullLabel: date.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
      referenceDate: date,
      revenue: 0,
      expenses: 0,
      memberships: 0,
    });
  }
  return timeline;
};

const createWeeklyTimeline = (weeks, referenceDate = new Date()) => {
  const timeline = [];
  const end = new Date(referenceDate);
  end.setHours(23, 59, 59, 999);

  for (let i = weeks - 1; i >= 0; i -= 1) {
    const weekEnd = new Date(end);
    weekEnd.setDate(end.getDate() - (weeks - 1 - i) * 7);
    const weekStart = new Date(weekEnd);
    weekStart.setDate(weekEnd.getDate() - 6);
    weekStart.setHours(0, 0, 0, 0);
    weekEnd.setHours(23, 59, 59, 999);

    const label = `${weekEnd.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
    const fullLabel = `${weekStart.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'long',
    })} – ${weekEnd.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })}`;

    timeline.push({
      id: weekStart.toISOString().slice(0, 10),
      label,
      fullLabel,
      start: weekStart,
      end: weekEnd,
      revenue: 0,
      expenses: 0,
      memberships: 0,
    });
  }

  return timeline.reverse();
};

const applyMonthlyAmount = (timeline, date, key, amount) => {
  const targetDate = toDate(date);
  if (!targetDate) {
    return;
  }

  const id = `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, '0')}`;
  const bucket = timeline.find((entry) => entry.id === id);
  if (!bucket) {
    return;
  }
  bucket[key] = (bucket[key] || 0) + (Number(amount) || 0);
};

const applyWeeklyAmount = (timeline, date, key, amount) => {
  const targetDate = toDate(date);
  if (!targetDate) {
    return;
  }

  const bucket = timeline.find((entry) => targetDate >= entry.start && targetDate <= entry.end);
  if (!bucket) {
    return;
  }
  bucket[key] = (bucket[key] || 0) + (Number(amount) || 0);
};

const ORDER_STATUS_KEYS = ['processing', 'in-transit', 'out-for-delivery', 'delivered'];
const RETURN_REQUEST_WINDOW_DAYS = 7;
const RETURN_STATUS_KEYS = ['none', 'requested', 'approved', 'rejected', 'refunded'];

const REVENUE_EARNING_TYPES = ['membership', 'enrollment', 'renewal'];
const TRAINER_PLAN_CODES = ['trainer-access', 'trainerAccess', 'trainer'];

const normaliseOrderItemStatus = (status) => {
  if (!status) {
    return 'processing';
  }
  const value = status.toString().toLowerCase();
  if (ORDER_STATUS_KEYS.includes(value)) {
    return value;
  }
  if (value === 'shipped') {
    return 'in-transit';
  }
  if (value === 'placed' || value === 'cancelled') {
    return 'processing';
  }
  return 'processing';
};


const summariseOrderStatus = (order) => {
  const items = order?.orderItems || [];
  if (!items.length) {
    return 'processing';
  }

  const statuses = items.map((item) => normaliseOrderItemStatus(item.status));

  if (statuses.every((status) => status === 'delivered')) {
    return 'delivered';
  }
  if (statuses.some((status) => status === 'out-for-delivery')) {
    return 'out-for-delivery';
  }
  if (statuses.some((status) => status === 'in-transit')) {
    return 'in-transit';
  }
  return 'processing';
};

const buildOrderSummary = (orders = []) =>
  orders.map((order) => ({
    id: order._id,
    orderNumber: order.orderNumber,
    total: formatCurrency(order.total, 'INR'),
    status: summariseOrderStatus(order),
    createdAt: order.createdAt,
    itemsCount: order.orderItems?.reduce((total, item) => total + (item.quantity || 0), 0) ?? 0,
    items: (order.orderItems || []).map((item, index) => ({
      id: item?._id ?? `${order?._id ?? 'order'}-${index}`,
      name: item?.name || `Item ${index + 1}`,
      quantity: Number(item?.quantity) || 0,
      status: normaliseOrderItemStatus(item?.status),
    })),
  }));

const normaliseReturnStatus = (status) => {
  if (!status) {
    return 'none';
  }

  const value = status.toString().toLowerCase();
  return RETURN_STATUS_KEYS.includes(value) ? value : 'none';
};

const mapOrderStatusHistory = (entries = []) =>
  (Array.isArray(entries) ? entries : []).map((entry) => ({
    status: normaliseOrderItemStatus(entry?.status),
    note: entry?.note ?? null,
    updatedAt: entry?.updatedAt ?? null,
  }));

const getOrderItemDeliveredAt = (item) => {
  const deliveredEntry = (item?.statusHistory || [])
    .slice()
    .reverse()
    .find((entry) => normaliseOrderItemStatus(entry?.status) === 'delivered');

  if (deliveredEntry?.updatedAt) {
    return toDate(deliveredEntry.updatedAt);
  }

  if (normaliseOrderItemStatus(item?.status) === 'delivered') {
    return toDate(item?.lastStatusAt);
  }

  return null;
};

const getReturnWindowEndsAt = (item) => {
  const deliveredAt = getOrderItemDeliveredAt(item);
  if (!deliveredAt) {
    return null;
  }

  return new Date(deliveredAt.getTime() + RETURN_REQUEST_WINDOW_DAYS * 24 * 60 * 60 * 1000);
};

const computeAttendanceStreak = (attendance = []) => {
  if (!attendance.length) return 0;
  const sorted = [...attendance].sort((a, b) => new Date(b.date) - new Date(a.date));
  let streak = 0;
  for (const entry of sorted) {
    if (entry.status === 'present') {
      streak += 1;
    } else {
      break;
    }
  }
  return streak;
};

const buildAttendanceSummary = (attendance = []) => {
  const today = new Date();
  const last30 = attendance.filter((record) => daysBetween(record.date, today) <= 30);
  const counters = last30.reduce(
    (acc, record) => {
      acc[record.status] = (acc[record.status] || 0) + 1;
      return acc;
    },
    { present: 0, late: 0, absent: 0 },
  );

  const total = last30.length || 1;

  return {
    streak: computeAttendanceStreak(attendance),
    presentPercentage: Math.round((counters.present / total) * 100),
    latePercentage: Math.round((counters.late / total) * 100),
    absentPercentage: Math.round((counters.absent / total) * 100),
    records: last30
      .sort((a, b) => new Date(b.date) - new Date(a.date))
      .slice(0, 30)
      .map((record) => ({
        date: record.date,
        status: record.status,
        notes: record.notes,
      })),
  };
};

const buildBodyMetricSummaries = (bodyMetrics = []) => {
  if (!Array.isArray(bodyMetrics) || !bodyMetrics.length) {
    return [];
  }

  const sorted = [...bodyMetrics].sort((a, b) => new Date(b.recordedAt) - new Date(a.recordedAt));
  const limitedHistory = sorted.slice(0, 20);

  const toHistory = (selector, unit) =>
    limitedHistory
      .filter((entry) => selector(entry) !== undefined && selector(entry) !== null)
      .map((entry) => ({
        value: selector(entry),
        unit,
        recordedAt: entry.recordedAt,
      }));

  const latest = sorted[0];

  const summaries = [
    {
      metric: 'weight',
      latestValue: latest?.weightKg,
      unit: 'kg',
      recordedAt: latest?.recordedAt,
      history: toHistory((entry) => entry.weightKg, 'kg'),
    },
    {
      metric: 'height',
      latestValue: latest?.heightCm,
      unit: 'cm',
      recordedAt: latest?.recordedAt,
      history: toHistory((entry) => entry.heightCm, 'cm'),
    },
    {
      metric: 'bmi',
      latestValue: latest?.bmi,
      unit: '',
      recordedAt: latest?.recordedAt,
      history: toHistory((entry) => entry.bmi, ''),
    },
  ];

  return summaries.filter((summary) => summary.latestValue !== undefined && summary.latestValue !== null);
};

const serializeBodyMetrics = (bodyMetrics = []) => {
  if (!Array.isArray(bodyMetrics) || !bodyMetrics.length) {
    return [];
  }

  return [...bodyMetrics]
    .filter((entry) => entry?.recordedAt)
    .sort((a, b) => new Date(a.recordedAt) - new Date(b.recordedAt))
    .map((entry) => ({
      weightKg: entry.weightKg,
      heightCm: entry.heightCm,
      bmi: entry.bmi,
      recordedAt: entry.recordedAt,
    }));
};

const groupProgressMetrics = (metrics = [], bodyMetrics = []) => {
  const grouped = metrics.reduce((acc, metricEntry) => {
    if (!metricEntry.metric) return acc;
    const key = metricEntry.metric.toLowerCase();
    if (!acc[key]) {
      acc[key] = { metric: metricEntry.metric, entries: [] };
    }
    acc[key].entries.push(metricEntry);
    return acc;
  }, {});

  const summaries = Object.values(grouped).map((group) => {
    const sorted = group.entries.sort((a, b) => new Date(b.recordedAt) - new Date(a.recordedAt));
    const latest = sorted[0];
    return {
      metric: group.metric,
      latestValue: latest?.value ?? 0,
      unit: latest?.unit ?? '',
      recordedAt: latest?.recordedAt,
      history: sorted.slice(0, 10),
    };
  });

  const upsertSummary = (entry) => {
    if (!entry?.metric) {
      return;
    }
    const key = entry.metric.toLowerCase();
    const existingIndex = summaries.findIndex((item) => item.metric?.toLowerCase() === key);
    if (existingIndex >= 0) {
      summaries[existingIndex] = entry;
    } else {
      summaries.push(entry);
    }
  };

  buildBodyMetricSummaries(bodyMetrics).forEach(upsertSummary);

  return summaries;
};

export const getTraineeOverview = asyncHandler(async (req, res) => {
  const userId = req.user?._id;

  const membershipPromise = GymMembership.findOne({
    trainee: userId,
    status: { $in: ['active', 'paused'] },
  })
    .sort({ endDate: -1 })
    .populate({ path: 'gym', select: 'name location pricing sponsorship analytics' })
    .populate({ path: 'trainer', select: 'name profilePicture role' })
    .lean();

  const progressPromise = TrainerProgress.findOne({ trainee: userId })
    .populate({ path: 'trainer', select: 'name profilePicture role' })
    .lean();

  const ordersPromise = Order.find({ user: userId })
    .sort({ createdAt: -1 })
    .limit(5)
    .lean();

  const [membershipDoc, progressDoc, orders] = await Promise.all([
    membershipPromise,
    progressPromise,
    ordersPromise,
  ]);

  const membership = membershipDoc
    ? {
      id: membershipDoc._id,
      plan: membershipDoc.plan,
      status: membershipDoc.status,
      startDate: membershipDoc.startDate,
      endDate: membershipDoc.endDate,
      daysRemaining: Math.max(0, daysBetween(new Date(), membershipDoc.endDate)),
      autoRenew: membershipDoc.autoRenew,
      benefits: membershipDoc.benefits ?? [],
      trainer: membershipDoc.trainer
        ? {
          id: membershipDoc.trainer._id,
          name: membershipDoc.trainer.name,
          profilePicture: membershipDoc.trainer.profilePicture,
        }
        : null,
      gym: membershipDoc.gym
        ? {
          id: membershipDoc.gym._id,
          name: membershipDoc.gym.name,
          city: membershipDoc.gym.location?.city,
          pricing: membershipDoc.gym.pricing,
          sponsorship: membershipDoc.gym.sponsorship,
          analytics: membershipDoc.gym.analytics,
        }
        : null,
      billing: membershipDoc.billing
        ? formatCurrency(membershipDoc.billing.amount, membershipDoc.billing.currency)
        : null,
    }
    : null;

  const attendanceSummary = progressDoc ? buildAttendanceSummary(progressDoc.attendance) : null;

  const progressSummary = progressDoc
    ? {
      streak: attendanceSummary?.streak ?? 0,
      lastCheckIn: progressDoc.attendance?.length
        ? [...progressDoc.attendance].sort((a, b) => new Date(b.date) - new Date(a.date))[0].date
        : null,
      attendance: attendanceSummary,
      metrics: groupProgressMetrics(progressDoc.progressMetrics || [], progressDoc.bodyMetrics || []).slice(0, 3),
      bodyMetrics: serializeBodyMetrics(progressDoc.bodyMetrics || []),
      feedback: progressDoc.feedback
        ?.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .slice(0, 3),
    }
    : null;

  const latestDiet = progressDoc?.dietPlans
    ?.slice()
    .sort((a, b) => new Date(b.weekOf) - new Date(a.weekOf))[0];

  const data = {
    membership,
    progress: progressSummary,
    diet: latestDiet
      ? {
        weekOf: latestDiet.weekOf,
        meals: mapDietMeals(latestDiet.meals || []),
        notes: latestDiet.notes,
      }
      : null,
    recentOrders: buildOrderSummary(orders),
  };

  return res
    .status(200)
    .json(new ApiResponse(200, data, 'Trainee overview fetched successfully'));
});

export const getTraineeProgress = asyncHandler(async (req, res) => {
  const userId = req.user?._id;
  const progressDocs = await TrainerProgress.find({ trainee: userId })
    .sort({ updatedAt: -1 })
    .populate({ path: 'trainer', select: 'name profilePicture' })
    .populate({ path: 'gym', select: 'name location.city' })
    .lean();

  if (!progressDocs.length) {
    return res
      .status(200)
      .json(new ApiResponse(200, { attendance: null, metrics: [], feedback: [], trainerFeedbackTargets: [], trainerFeedbackHistory: [] }, 'No progress data yet.'));
  }

  const primaryProgress = progressDocs[0];

  const attendance = buildAttendanceSummary(primaryProgress.attendance || []);
  const metrics = groupProgressMetrics(primaryProgress.progressMetrics || [], primaryProgress.bodyMetrics || []);
  const bodyMetrics = serializeBodyMetrics(primaryProgress.bodyMetrics || []);
  const feedback = (primaryProgress.feedback || [])
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map((entry) => ({ message: entry.message, category: entry.category, createdAt: entry.createdAt }))
    .slice(0, 10);

  const trainerFeedbackTargets = progressDocs
    .filter((doc) => doc.trainer)
    .map((doc) => ({
      trainerId: doc.trainer?._id ? String(doc.trainer._id) : doc.trainer ? String(doc.trainer) : null,
      trainerName: doc.trainer?.name ?? 'Trainer',
      gymId: doc.gym?._id ? String(doc.gym._id) : doc.gym ? String(doc.gym) : null,
      gymName: doc.gym?.name ?? null,
    }))
    .filter((entry) => entry.trainerId);

  const trainerFeedbackHistory = progressDocs
    .flatMap((doc) => {
      const trainerId = doc.trainer?._id ? String(doc.trainer._id) : doc.trainer ? String(doc.trainer) : null;
      const trainerName = doc.trainer?.name ?? 'Trainer';
      const gymName = doc.gym?.name ?? null;
      if (!trainerId || !Array.isArray(doc.traineeFeedback)) {
        return [];
      }
      return doc.traineeFeedback.map((entry) => ({
        id: entry._id ? String(entry._id) : `${trainerId}-${entry.createdAt?.toISOString?.() ?? Date.now()}`,
        trainerId,
        trainerName,
        gymName,
        message: entry.message,
        createdAt: entry.createdAt,
      }));
    })
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 20);

  const response = {
    attendance,
    metrics,
    bodyMetrics,
    rawAttendance: (primaryProgress.attendance || []).sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 60),
    feedback,
    trainerFeedbackTargets,
    trainerFeedbackHistory,
  };

  return res.status(200).json(new ApiResponse(200, response, 'Trainee progress fetched successfully'));
});

export const getTraineeDiet = asyncHandler(async (req, res) => {
  const userId = req.user?._id;
  const progress = await TrainerProgress.findOne({ trainee: userId }).lean();

  if (!progress || !(progress.dietPlans?.length)) {
    return res.status(200).json(
      new ApiResponse(200, { latest: null, history: [] }, 'No diet plans assigned yet.'),
    );
  }

  const sorted = [...progress.dietPlans].sort((a, b) => new Date(b.weekOf) - new Date(a.weekOf));
  const latest = sorted[0];

  const history = sorted.slice(1, 6).map((plan) => ({
    weekOf: plan.weekOf,
    meals: mapDietMeals(plan.meals || []),
    notes: plan.notes,
  }));

  return res.status(200).json(
    new ApiResponse(200, {
      latest: latest
        ? {
          weekOf: latest.weekOf,
          meals: mapDietMeals(latest.meals || []),
          notes: latest.notes,
        }
        : null,
      history,
    }, 'Diet plans fetched successfully'),
  );
});

export const getTraineeOrders = asyncHandler(async (req, res) => {
  const userId = req.user?._id;
  const now = new Date();
  const orders = await Order.find({ user: userId })
    .sort({ createdAt: -1 })
    .limit(20)
    .populate({ path: 'orderItems.product', select: 'name image' })
    .lean();

  const productIds = orders.flatMap((order) => (order.orderItems || [])
    .map((item) => (item.product?._id ?? item.product))
    .filter(Boolean));

  const reviewedProducts = productIds.length
    ? await ProductReview.find({ user: userId, product: { $in: productIds } })
      .select('product')
      .lean()
    : [];

  const reviewedSet = new Set(reviewedProducts.map((review) => String(review.product)));

  const detailedOrders = orders.map((order) => {
    const items = (order.orderItems || []).map((item) => {
      const productId = item.product?._id ?? item.product;
      const status = normaliseOrderItemStatus(item.status);
      const reviewed = productId ? reviewedSet.has(String(productId)) : false;
      const canReview = Boolean(productId) && status === 'delivered' && !reviewed;
      const returnStatus = normaliseReturnStatus(item?.returnRequest?.status);
      const returnWindowEndsAt = getReturnWindowEndsAt(item);
      const canRequestReturn = status === 'delivered'
        && ['none', 'rejected'].includes(returnStatus)
        && Boolean(returnWindowEndsAt)
        && returnWindowEndsAt >= now;

      return {
        id: item._id ?? `${order._id}-${productId}`,
        productId,
        name: item.name ?? item.product?.name ?? 'Marketplace item',
        image: item.image ?? item.product?.image ?? null,
        quantity: item.quantity ?? 0,
        price: Number(item.price) || 0,
        status,
        lastStatusAt: item.lastStatusAt ?? null,
        statusHistory: mapOrderStatusHistory(item.statusHistory),
        carrier: item.carrier ?? null,
        trackingNumber: item.trackingNumber ?? null,
        estimatedDeliveryAt: item.estimatedDeliveryAt ?? null,
        returnRequest: {
          status: returnStatus,
          reason: item?.returnRequest?.reason ?? null,
          customerNote: item?.returnRequest?.customerNote ?? null,
          requestedAt: item?.returnRequest?.requestedAt ?? null,
          reviewedAt: item?.returnRequest?.reviewedAt ?? null,
          resolutionNote: item?.returnRequest?.resolutionNote ?? null,
          refundAmount: Number(item?.returnRequest?.refundAmount || 0),
          refundedAt: item?.returnRequest?.refundedAt ?? null,
        },
        returnWindowEndsAt,
        canRequestReturn,
        reviewed,
        canReview,
      };
    });

    return {
      id: order._id,
      orderNumber: order.orderNumber,
      total: formatCurrency(order.total, 'INR'),
      status: summariseOrderStatus(order),
      createdAt: order.createdAt,
      itemsCount: items.reduce((total, item) => total + (item.quantity || 0), 0),
      items,
    };
  });

  return res
    .status(200)
    .json(new ApiResponse(200, { orders: detailedOrders }, 'Orders fetched successfully'));
});

export const submitTrainerFeedback = asyncHandler(async (req, res) => {
  const traineeId = req.user?._id;
  const { trainerId, message } = req.body ?? {};

  if (!trainerId || !mongoose.Types.ObjectId.isValid(trainerId)) {
    throw new ApiError(400, 'A valid trainer id is required.');
  }

  const trimmedMessage = (message ?? '').trim();
  if (!trimmedMessage) {
    throw new ApiError(400, 'Feedback message is required.');
  }

  const membership = await GymMembership.findOne({
    trainee: traineeId,
    trainer: trainerId,
    status: { $in: ['pending', 'active', 'paused', 'expired'] },
  })
    .populate({ path: 'trainer', select: 'name profilePicture' })
    .populate({ path: 'gym', select: 'name location.city' })
    .lean();

  if (!membership) {
    throw new ApiError(403, 'You can only share feedback with trainers you are assigned to.');
  }

  const progress = await TrainerProgress.findOneAndUpdate(
    { trainee: traineeId, trainer: trainerId },
    {
      $setOnInsert: { trainee: traineeId, trainer: trainerId },
      $set: { gym: membership.gym?._id ?? membership.gym },
    },
    { new: true, upsert: true },
  );

  if (!Array.isArray(progress.traineeFeedback)) {
    progress.traineeFeedback = [];
  }

  const feedbackEntry = {
    message: trimmedMessage,
    createdAt: new Date(),
  };

  progress.traineeFeedback.push(feedbackEntry);
  progress.markModified('traineeFeedback');
  await progress.save();

  const savedEntry = progress.traineeFeedback[progress.traineeFeedback.length - 1];
  const traineeName = req.user?.name
    || [req.user?.firstName, req.user?.lastName].map((value) => String(value || '').trim()).filter(Boolean).join(' ')
    || 'Your trainee';

  await createNotification({
    type: 'trainee-message',
    title: `New message from ${traineeName}`,
    message: savedEntry.message,
    link: '/dashboard/trainer',
    recipientUsers: [trainerId],
    createdBy: traineeId,
    metadata: {
      trainerId: String(trainerId),
      traineeId: String(traineeId),
      feedbackId: savedEntry?._id ? String(savedEntry._id) : null,
      gymId: membership.gym?._id ? String(membership.gym._id) : membership.gym ? String(membership.gym) : null,
      gymName: membership.gym?.name ?? null,
    },
  });

  return res.status(201).json(
    new ApiResponse(
      201,
      {
        feedback: {
          id: savedEntry._id,
          trainer: {
            id: membership.trainer?._id ? String(membership.trainer._id) : String(trainerId),
            name: membership.trainer?.name ?? 'Trainer',
          },
          gym: membership.gym
            ? {
              id: membership.gym._id ? String(membership.gym._id) : String(membership.gym),
              name: membership.gym.name,
            }
            : null,
          message: savedEntry.message,
          createdAt: savedEntry.createdAt,
        },
      },
      'Feedback shared with your trainer.',
    ),
  );
});

export const getTrainerFeedbackInbox = asyncHandler(async (req, res) => {
  const trainerId = req.user?._id;
  const progressDocs = await TrainerProgress.find({ trainer: trainerId, 'traineeFeedback.0': { $exists: true } })
    .select('traineeFeedback trainee gym')
    .populate({ path: 'trainee', select: 'name email profilePicture' })
    .populate({ path: 'gym', select: 'name location.city' })
    .lean();

  const feedback = progressDocs
    .flatMap((doc) => {
      const traineeId = doc.trainee?._id ? String(doc.trainee._id) : doc.trainee ? String(doc.trainee) : null;
      const traineeName = doc.trainee?.name ?? 'Trainee';
      const gymName = doc.gym?.name ?? '—';
      const gymId = doc.gym?._id ? String(doc.gym._id) : doc.gym ? String(doc.gym) : null;

      if (!traineeId || !Array.isArray(doc.traineeFeedback)) {
        return [];
      }

      return doc.traineeFeedback.map((entry) => ({
        id: entry._id ? String(entry._id) : `${traineeId}-${entry.createdAt?.toISOString?.() ?? Date.now()}`,
        trainee: {
          id: traineeId,
          name: traineeName,
        },
        gym: {
          id: gymId,
          name: gymName,
        },
        message: entry.message,
        createdAt: entry.createdAt,
      }));
    })
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  return res
    .status(200)
    .json(new ApiResponse(200, { feedback }, 'Trainer feedback inbox fetched successfully'));
});


export const getGymOwnerOverview = asyncHandler(async (req, res) => {
  const ownerId = req.user?._id;
  const ownerObjectId = toObjectId(ownerId);
  const ownerFilter = ownerObjectId ?? ownerId;

  const gyms = await Gym.find({ owner: ownerFilter })
    .select('name location status isPublished analytics sponsorship pricing updatedAt')
    .lean();

  if (!gyms.length) {
    return res.status(200).json(
      new ApiResponse(200, {
        stats: {
          totalGyms: 0,
          publishedGyms: 0,
          pendingGyms: 0,
          activeMemberships: 0,
          revenue30d: formatCurrency(0),
          expenses30d: formatCurrency(0),
          profit30d: formatCurrency(0),
          impressions30d: 0,
          sponsoredGyms: 0,
        },
        gyms: [],
        expiringSubscriptions: [],
      }, 'No gyms found for this owner.'),
    );
  }

  const gymIds = gyms.map((gym) => gym._id);
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [
    membershipAggregates,
    subscriptionDocs,
    revenueAggregate,
    recentJoiners,
    membershipBillings,
  ] = await Promise.all([
    GymMembership.aggregate([
      { $match: { gym: { $in: gymIds }, status: 'active', plan: { $nin: TRAINER_PLAN_CODES } } },
      { $group: { _id: '$gym', activeMembers: { $sum: 1 } } },
    ]),
    GymListingSubscription.find({ owner: ownerFilter, status: { $in: ['active', 'grace'] } })
      .populate({ path: 'gym', select: 'name location' })
      .lean(),
    Revenue.aggregate([
      {
        $match: {
          user: ownerFilter,
          type: { $in: REVENUE_EARNING_TYPES },
          createdAt: { $gte: thirtyDaysAgo },
        },
      },
      { $group: { _id: null, totalAmount: { $sum: '$amount' } } },
    ]),
    GymMembership.find({ gym: { $in: gymIds }, status: 'active', plan: { $nin: TRAINER_PLAN_CODES } })
      .sort({ createdAt: -1 })
      .limit(10)
      .populate({ path: 'trainee', select: 'name email profilePicture' })
      .populate({ path: 'gym', select: 'name' })
      .lean(),
    GymMembership.find({
      gym: { $in: gymIds },
      status: { $in: ['active', 'paused'] },
      createdAt: { $gte: thirtyDaysAgo },

      plan: { $nin: TRAINER_PLAN_CODES },
      'billing.status': 'paid',
      'billing.amount': { $gt: 0 },
    })
      .select('billing')
      .lean(),
  ]);

  const membershipMap = membershipAggregates.reduce((acc, item) => {
    acc[item._id.toString()] = item.activeMembers;
    return acc;
  }, {});

  const derivedOwnerRevenue30d = membershipBillings.reduce((sum, membership) => {
    const amount = membership?.billing?.amount;
    return sum + calculateRevenueShare(amount, OWNER_REVENUE_SHARE);
  }, 0);

  let revenue30d = revenueAggregate?.[0]?.totalAmount ?? 0;
  if (revenue30d <= 0 && derivedOwnerRevenue30d > 0) {
    revenue30d = derivedOwnerRevenue30d;
  }

  const enrichedGyms = gyms.map((gym) => {
    const members = membershipMap[gym._id.toString()] ?? 0;
    const impressions30d = gym.analytics?.impressions ?? 0;
    return {
      id: gym._id,
      name: gym.name,
      city: gym.location?.city,
      status: gym.status,
      isPublished: gym.isPublished,
      members,
      impressions: impressions30d,
      sponsorship: gym.sponsorship,
      pricing: gym.pricing,
      updatedAt: gym.updatedAt,
    };
  });

  const expiringSubscriptions = subscriptionDocs
    .filter((subscription) => daysBetween(new Date(), subscription.periodEnd) <= 14)
    .map((subscription) => ({
      id: subscription._id,
      planCode: subscription.planCode,
      periodEnd: subscription.periodEnd,
      gym: subscription.gym
        ? { id: subscription.gym._id, name: subscription.gym.name, city: subscription.gym.location?.city }
        : null,
    }));

  const sponsoredGyms = gyms.filter((gym) => gym.sponsorship?.tier && gym.sponsorship.tier !== 'none').length;
  const expenseEntries = collectOwnerExpenseEntries({ subscriptions: subscriptionDocs, gyms });
  const expenses30d = expenseEntries
    .filter((entry) => entry.date >= thirtyDaysAgo)
    .reduce((sum, entry) => sum + entry.amount, 0);
  const profit30d = revenue30d - expenses30d;

  const stats = {
    totalGyms: gyms.length,
    publishedGyms: gyms.filter((gym) => gym.isPublished).length,
    pendingGyms: gyms.filter((gym) => gym.status !== 'active').length,
    activeMemberships: membershipAggregates.reduce((sum, item) => sum + item.activeMembers, 0),
    revenue30d: formatCurrency(revenue30d),
    expenses30d: formatCurrency(expenses30d),
    profit30d: formatCurrency(profit30d),
    impressions30d: enrichedGyms.reduce((sum, gym) => sum + (gym.impressions ?? 0), 0),
    sponsoredGyms,
  };

  const recentMembers = recentJoiners.map((membership) => ({
    id: membership._id,
    user: membership.trainee
      ? {
        id: membership.trainee._id,
        name: membership.trainee.name,
        email: membership.trainee.email,
        profilePicture: membership.trainee.profilePicture,
      }
      : null,
    gym: membership.gym ? { id: membership.gym._id, name: membership.gym.name } : null,
    joinedAt: membership.createdAt,
    planType: membership.planType,
  }));

  return res
    .status(200)
    .json(new ApiResponse(200, { stats, gyms: enrichedGyms, expiringSubscriptions, recentMembers }, 'Gym owner overview fetched successfully'));
});

export const getGymOwnerGyms = asyncHandler(async (req, res) => {
  const ownerId = req.user?._id;

  const gyms = await Gym.find({ owner: ownerId })
    .select('name location status isPublished analytics sponsorship pricing createdAt updatedAt tags keyFeatures')
    .lean();

  const gymIds = gyms.map((gym) => gym._id);

  const membershipAggregates = await GymMembership.aggregate([
    { $match: { gym: { $in: gymIds }, status: { $in: ['active', 'paused'] }, plan: { $nin: TRAINER_PLAN_CODES } } },
    {
      $group: {
        _id: '$gym',
        activeMembers: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
        pausedMembers: { $sum: { $cond: [{ $eq: ['$status', 'paused'] }, 1, 0] } },
        expiringSoon: {
          $sum: {
            $cond: [
              {
                $lte: [
                  '$endDate',
                  new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
                ],
              },
              1,
              0,
            ],
          },
        },
      },
    },
  ]);

  const membershipMap = membershipAggregates.reduce((acc, item) => {
    acc[item._id.toString()] = item;
    return acc;
  }, {});

  const data = gyms.map((gym) => {
    const membershipInfo = membershipMap[gym._id.toString()] ?? {};
    return {
      id: gym._id,
      name: gym.name,
      city: gym.location?.city,
      status: gym.status,
      isPublished: gym.isPublished,
      tags: gym.tags,
      keyFeatures: gym.keyFeatures,
      analytics: gym.analytics,
      sponsorship: gym.sponsorship,
      pricing: gym.pricing,
      createdAt: gym.createdAt,
      updatedAt: gym.updatedAt,
      members: {
        active: membershipInfo.activeMembers ?? 0,
        paused: membershipInfo.pausedMembers ?? 0,
        expiringSoon: membershipInfo.expiringSoon ?? 0,
      },
    };
  });

  return res
    .status(200)
    .json(new ApiResponse(200, { gyms: data }, 'Gym list fetched successfully'));
});

export const getGymOwnerRoster = asyncHandler(async (req, res) => {
  const ownerId = req.user?._id;
  const ownerObjectId = toObjectId(ownerId);
  const ownerFilter = ownerObjectId ?? ownerId;

  const gyms = await Gym.find({ owner: ownerFilter })
    .select('name location status isPublished createdAt')
    .lean();

  if (!gyms.length) {
    return res
      .status(200)
      .json(new ApiResponse(200, { gyms: [] }, 'No gyms found for this owner.'));
  }

  const gymIds = gyms.map((gym) => gym._id);

  const [assignmentDocs, membershipDocs] = await Promise.all([
    TrainerAssignment.find({ gym: { $in: gymIds }, status: { $in: ['pending', 'active'] } })
      .populate({ path: 'trainer', select: 'name email profilePicture status role' })
      .lean(),

    GymMembership.find({
      gym: { $in: gymIds },
      status: { $in: ['pending', 'active', 'paused'] },
      plan: { $nin: TRAINER_PLAN_CODES },
    })
      .populate({ path: 'trainee', select: 'name email profilePicture role' })
      .populate({ path: 'trainer', select: 'name email profilePicture role' })
      .lean(),
  ]);

  const rosterMap = gyms.reduce((acc, gym) => {
    acc[gym._id.toString()] = {
      id: gym._id,
      name: gym.name,
      city: gym.location?.city ?? '',
      status: gym.status,
      isPublished: gym.isPublished,
      trainers: [],
      trainees: [],
    };
    return acc;
  }, {});

  assignmentDocs.forEach((assignment) => {
    const gymId = assignment.gym ? assignment.gym.toString() : null;
    if (!gymId || !rosterMap[gymId]) {
      return;
    }

    rosterMap[gymId].trainers.push({
      assignmentId: assignment._id,
      id: assignment.trainer?._id ?? null,
      name: assignment.trainer?.name ?? 'Trainer',
      email: assignment.trainer?.email ?? '',
      status: assignment.status,
      profilePicture: assignment.trainer?.profilePicture ?? null,
      requestedAt: assignment.requestedAt,
      approvedAt: assignment.approvedAt,
    });
  });

  membershipDocs.forEach((membership) => {
    const gymId = membership.gym ? membership.gym.toString() : null;
    if (!gymId || !rosterMap[gymId]) {
      return;
    }

    rosterMap[gymId].trainees.push({
      membershipId: membership._id,
      id: membership.trainee?._id ?? null,
      name: membership.trainee?.name ?? 'Member',
      email: membership.trainee?.email ?? '',
      status: membership.status,
      plan: membership.plan,
      startDate: membership.startDate,
      endDate: membership.endDate,
      autoRenew: membership.autoRenew,
      trainer: membership.trainer
        ? {
          id: membership.trainer._id,
          name: membership.trainer.name,
        }
        : null,
    });
  });

  const roster = Object.values(rosterMap).map((gym) => ({
    ...gym,
    trainers: gym.trainers.sort((a, b) => new Date(b.approvedAt || b.requestedAt) - new Date(a.approvedAt || a.requestedAt)),
    trainees: gym.trainees.sort((a, b) => new Date(b.startDate) - new Date(a.startDate)),
  }));

  return res
    .status(200)
    .json(new ApiResponse(200, { gyms: roster }, 'Gym roster fetched successfully'));
});

export const getGymOwnerSubscriptions = asyncHandler(async (req, res) => {
  const ownerId = req.user?._id;

  const subscriptions = await GymListingSubscription.find({ owner: ownerId })
    .sort({ periodEnd: 1 })
    .populate({ path: 'gym', select: 'name location status' })
    .lean();

  const data = subscriptions.map((subscription) => ({
    id: subscription._id,
    planCode: subscription.planCode,
    amount: formatCurrency(subscription.amount, subscription.currency),
    periodStart: subscription.periodStart,
    periodEnd: subscription.periodEnd,
    status: subscription.status,
    autoRenew: subscription.autoRenew,
    invoices: subscription.invoices ?? [],
    gym: subscription.gym
      ? {
        id: subscription.gym._id,
        name: subscription.gym.name,
        city: subscription.gym.location?.city,
        status: subscription.gym.status,
      }
      : null,
  }));

  return res
    .status(200)
    .json(new ApiResponse(200, { subscriptions: data }, 'Subscriptions fetched successfully'));
});

export const getGymOwnerSponsorship = asyncHandler(async (req, res) => {
  const ownerId = req.user?._id;
  const gyms = await Gym.find({ owner: ownerId })
    .select('name sponsorship location analytics')
    .lean();

  const data = gyms
    .filter((gym) => gym.sponsorship && gym.sponsorship.tier && gym.sponsorship.tier !== 'none')
    .map((gym) => ({
      id: gym._id,
      name: gym.name,
      city: gym.location?.city,
      impressions: gym.analytics?.impressions ?? 0,
      sponsorship: gym.sponsorship,
    }));

  return res
    .status(200)
    .json(new ApiResponse(200, { sponsorships: data }, 'Sponsorship data fetched successfully'));
});

export const getGymOwnerAnalytics = asyncHandler(async (req, res) => {
  const ownerId = req.user?._id;
  const ownerObjectId = toObjectId(ownerId);
  const ownerFilter = ownerObjectId ?? ownerId;
  const referenceDate = new Date();
  referenceDate.setHours(23, 59, 59, 999);

  const gyms = await Gym.find({ owner: ownerFilter })
    .select('_id name analytics sponsorship createdAt')
    .lean();

  const gymIds = gyms.map((gym) => gym._id);

  const monthlyTimeline = createMonthlyTimeline(12, referenceDate);
  const weeklyTimeline = createWeeklyTimeline(12, referenceDate);

  const earliestMonthly = monthlyTimeline[0]?.referenceDate ?? referenceDate;
  const earliestWeekly = weeklyTimeline[0]?.start ?? referenceDate;
  const earliestDate = earliestMonthly < earliestWeekly ? earliestMonthly : earliestWeekly;

  const [membershipDocs, revenueEvents, subscriptions] = await Promise.all([
    GymMembership.find({
      gym: { $in: gymIds },
      status: { $in: ['active', 'paused'] },
      startDate: { $gte: earliestDate },
      plan: { $nin: TRAINER_PLAN_CODES },
    })
      .select('startDate createdAt billing')
      .lean(),
    Revenue.find({
      user: ownerFilter,
      type: { $in: REVENUE_EARNING_TYPES },
      createdAt: { $gte: earliestDate },
    })
      .select('amount createdAt type')
      .lean(),
    GymListingSubscription.find({
      owner: ownerFilter,
      periodEnd: { $gte: earliestDate },
    })
      .select('amount periodStart periodEnd createdAt invoices')
      .lean(),
  ]);

  const fallbackRevenueEntries = [];

  membershipDocs.forEach((membership) => {
    const when = membership.startDate || membership.createdAt;
    applyMonthlyAmount(monthlyTimeline, when, 'memberships', 1);
    applyWeeklyAmount(weeklyTimeline, when, 'memberships', 1);

    const ownerShareAmount = calculateRevenueShare(membership?.billing?.amount, OWNER_REVENUE_SHARE);
    if (ownerShareAmount > 0) {
      fallbackRevenueEntries.push({ amount: ownerShareAmount, date: when });
    }
  });

  revenueEvents.forEach((event) => {
    applyMonthlyAmount(monthlyTimeline, event.createdAt, 'revenue', event.amount);
    applyWeeklyAmount(weeklyTimeline, event.createdAt, 'revenue', event.amount);
  });

  if (!revenueEvents.length && fallbackRevenueEntries.length) {
    fallbackRevenueEntries.forEach((entry) => {
      applyMonthlyAmount(monthlyTimeline, entry.date, 'revenue', entry.amount);
      applyWeeklyAmount(weeklyTimeline, entry.date, 'revenue', entry.amount);
    });
  }

  const expenseEntries = collectOwnerExpenseEntries({ subscriptions, gyms });
  expenseEntries.forEach((entry) => {
    applyMonthlyAmount(monthlyTimeline, entry.date, 'expenses', entry.amount);
    applyWeeklyAmount(weeklyTimeline, entry.date, 'expenses', entry.amount);
  });

  const shapeTimeline = (timeline) =>
    timeline.map((entry) => {
      const revenue = Number(entry.revenue) || 0;
      const expenses = Number(entry.expenses) || 0;
      const profit = revenue - expenses;
      return {
        id: entry.id,
        label: entry.label,
        fullLabel: entry.fullLabel,
        revenue,
        expenses,
        profit,
        memberships: Number(entry.memberships) || 0,
      };
    });

  const monthlyTrend = shapeTimeline(monthlyTimeline);
  const weeklyTrend = shapeTimeline(weeklyTimeline);

  const summarise = (timeline) => {
    if (!timeline.length) {
      return {
        totalRevenue: 0,
        totalExpenses: 0,
        totalProfit: 0,
        bestPeriod: null,
      };
    }

    return timeline.reduce(
      (acc, entry) => {
        const revenue = entry.revenue;
        const expenses = entry.expenses;
        const profit = entry.profit;

        const cumRevenue = acc.totalRevenue + revenue;
        const cumExpenses = acc.totalExpenses + expenses;
        const cumProfit = acc.totalProfit + profit;

        const best =
          profit > (acc.bestPeriod?.profit ?? Number.NEGATIVE_INFINITY)
            ? { label: entry.fullLabel, profit }
            : acc.bestPeriod;

        return {
          totalRevenue: cumRevenue,
          totalExpenses: cumExpenses,
          totalProfit: cumProfit,
          bestPeriod: best,
        };
      },
      { totalRevenue: 0, totalExpenses: 0, totalProfit: 0, bestPeriod: null },
    );
  };

  const monthlySummary = summarise(monthlyTrend);
  const weeklySummary = summarise(weeklyTrend);

  const membershipTrend = {
    monthly: monthlyTrend.map((entry) => ({
      id: entry.id,
      label: entry.label,
      fullLabel: entry.fullLabel,
      value: entry.memberships,
    })),
    weekly: weeklyTrend.map((entry) => ({
      id: entry.id,
      label: entry.label,
      fullLabel: entry.fullLabel,
      value: entry.memberships,
    })),
  };

  const revenueTrend = {
    monthly: monthlyTrend.map(({ id, label, fullLabel, revenue, expenses, profit }) => ({
      id,
      label,
      fullLabel,
      revenue,
      expenses,
      profit,
    })),
    weekly: weeklyTrend.map(({ id, label, fullLabel, revenue, expenses, profit }) => ({
      id,
      label,
      fullLabel,
      revenue,
      expenses,
      profit,
    })),
  };

  const expenseAggregate = expenseEntries.reduce((acc, entry) => {
    const key = entry.source || 'other';
    acc[key] = (acc[key] || 0) + (Number(entry.amount) || 0);
    return acc;
  }, {});

  const expenseBreakdown = Object.entries(expenseAggregate).map(([key, value]) => {
    let label = 'Other';
    if (key === 'listing') {
      label = 'Listing plans';
    } else if (key === 'sponsorship') {
      label = 'Sponsorship campaigns';
    }

    return {
      id: key,
      label,
      value,
    };
  });

  const analytics = {
    revenueTrend,
    revenueSummary: {
      monthly: monthlySummary,
      weekly: weeklySummary,
    },
    membershipTrend,
    expenseBreakdown,
    gyms: gyms.map((gym) => ({
      id: gym._id,
      name: gym.name,
      impressions: gym.analytics?.impressions ?? 0,
      memberships: gym.analytics?.memberships ?? 0,
      trainers: gym.analytics?.trainers ?? 0,
    })),
  };

  return res
    .status(200)
    .json(new ApiResponse(200, analytics, 'Analytics fetched successfully'));
});

export const getTrainerOverview = asyncHandler(async (req, res) => {
  const trainerId = req.user?._id;
  const trainerObjectId = toObjectId(trainerId);
  const trainerFilter = trainerObjectId ?? trainerId;
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [memberships, assignmentDocs, progressDocs, revenueAggregate] = await Promise.all([
    GymMembership.find({ trainer: trainerId, status: { $in: ['active', 'paused'] } })
      .populate({ path: 'gym', select: 'name location' })
      .populate({ path: 'trainee', select: 'name profilePicture role' })
      .lean(),
    TrainerAssignment.find({ trainer: trainerId }).lean(),
    TrainerProgress.find({ trainer: trainerId })
      .populate({ path: 'trainee', select: 'name profilePicture role' })
      .lean(),
    Revenue.aggregate([
      {
        $match: {
          user: trainerFilter,
          type: { $in: REVENUE_EARNING_TYPES },
          createdAt: { $gte: thirtyDaysAgo },
        },
      },
      { $group: { _id: null, totalAmount: { $sum: '$amount' } } },
    ]),
  ]);

  const assignmentByGym = assignmentDocs.reduce((acc, doc) => {
    if (doc?.gym) {
      acc[String(doc.gym)] = doc;
    }
    return acc;
  }, {});

  const activeTrainees = memberships.map((membership) => {
    const gymInfo = membership.gym
      ? {
        id: membership.gym._id,
        name: membership.gym.name,
        city: membership.gym.location?.city,
      }
      : null;

    const assignment = assignmentByGym[String(membership.gym?._id)] ?? null;
    const record = assignment?.trainees?.find(
      (entry) => String(entry.trainee) === String(membership.trainee?._id),
    );
    const goals = record?.goals ?? [];
    const sessionsPerWeek = record?.sessionsPerWeek ?? record?.trainingPlan?.sessionsPerWeek ?? null;
    const trainingPlan = record?.trainingPlan ?? null;

    return {
      trainee: membership.trainee
        ? {
          id: membership.trainee._id,
          name: membership.trainee.name,
          profilePicture: membership.trainee.profilePicture,
        }
        : null,
      gym: gymInfo,
      assignedAt: membership.startDate,
      goals,
      sessionsPerWeek,
      trainingPlan,
      status: membership.status,
    };
  });

  const upcomingCheckIns = progressDocs
    .map((doc) => {
      const nextFeedback = (doc.feedback || [])
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
      const latestAttendance = (doc.attendance || [])
        .sort((a, b) => new Date(b.date) - new Date(a.date))[0];
      return {
        trainee: doc.trainee,
        nextFeedback,
        latestAttendance,
        summary: doc.summary,
      };
    })
    .filter(Boolean);

  const derivedTrainerRevenue30d = memberships.reduce((sum, membership) => {
    const referenceDate = membership.startDate || membership.createdAt;
    if (!referenceDate || new Date(referenceDate) < thirtyDaysAgo) {
      return sum;
    }
    return sum + calculateRevenueShare(membership?.billing?.amount, TRAINER_REVENUE_SHARE);
  }, 0);

  let trainerRevenue30d = revenueAggregate?.[0]?.totalAmount ?? 0;
  if (trainerRevenue30d <= 0 && derivedTrainerRevenue30d > 0) {
    trainerRevenue30d = derivedTrainerRevenue30d;
  }

  const response = {
    totals: {
      gyms: new Set(memberships.map((membership) => String(membership.gym?._id))).size,
      activeTrainees: activeTrainees.length,
      pendingUpdates: upcomingCheckIns.filter((item) => !item.nextFeedback).length,
      earnings30d: formatCurrency(trainerRevenue30d),
    },
    activeAssignments: activeTrainees,
    upcomingCheckIns,
  };

  return res
    .status(200)
    .json(new ApiResponse(200, response, 'Trainer overview fetched successfully'));
});

export const getTrainerTrainees = asyncHandler(async (req, res) => {
  const trainerId = req.user?._id;
  const [memberships, assignmentDocs] = await Promise.all([
    GymMembership.find({ trainer: trainerId, status: { $in: ['active', 'paused'] } })
      .populate({ path: 'gym', select: 'name location' })
      .populate({ path: 'trainee', select: 'name email profilePicture role' })
      .lean(),
    TrainerAssignment.find({ trainer: trainerId }).lean(),
  ]);

  const assignmentByGym = assignmentDocs.reduce((acc, doc) => {
    if (doc?.gym) {
      acc[String(doc.gym)] = doc;
    }
    return acc;
  }, {});

  const grouped = new Map();

  memberships.forEach((membership) => {
    const gymId = membership.gym?._id ? String(membership.gym._id) : `membership-${membership._id}`;
    const assignment = assignmentByGym[gymId] ?? null;

    if (!grouped.has(gymId)) {
      grouped.set(gymId, {
        id: assignment?._id ?? gymId,
        gym: membership.gym
          ? { id: membership.gym._id, name: membership.gym.name, city: membership.gym.location?.city }
          : null,
        status: assignment?.status ?? membership.status,
        trainees: [],
      });
    }

    const container = grouped.get(gymId);
    const record = assignment?.trainees?.find(
      (entry) => String(entry.trainee) === String(membership.trainee?._id),
    );
    const goals = record?.goals ?? [];
    const sessionsPerWeek = record?.sessionsPerWeek ?? record?.trainingPlan?.sessionsPerWeek ?? null;
    const trainingPlan = record?.trainingPlan ?? null;

    container.trainees.push({
      id: membership.trainee?._id ?? membership.trainee,
      name: membership.trainee?.name,
      email: membership.trainee?.email,
      status: membership.status,
      assignedAt: membership.startDate,
      goals,
      sessionsPerWeek,
      trainingPlan,
      membershipId: membership._id,
    });
  });

  const data = Array.from(grouped.values());

  return res
    .status(200)
    .json(new ApiResponse(200, { assignments: data }, 'Trainer trainees fetched successfully'));
});

export const getTrainerUpdates = asyncHandler(async (req, res) => {
  const trainerId = req.user?._id;

  const progressDocs = await TrainerProgress.find({ trainer: trainerId })
    .populate({ path: 'trainee', select: 'name email' })
    .lean();

  const updates = progressDocs.map((doc) => ({
    trainee: doc.trainee,
    pendingFeedback: (doc.feedback || []).filter((feedback) => !feedback.reviewedAt),
    attendance: doc.attendance?.slice(-5) ?? [],
    metrics: groupProgressMetrics(doc.progressMetrics || [], doc.bodyMetrics || []).slice(0, 5),
  }));

  return res
    .status(200)
    .json(new ApiResponse(200, { updates }, 'Trainer updates fetched successfully'));
});

export const getAdminOverview = asyncHandler(async (_req, res) => {
  const [userCounts, gyms, orders, revenue, productCount, adminToggles] = await Promise.all([
    User.aggregate([
      { $group: { _id: '$role', count: { $sum: 1 } } },
    ]),
    Gym.find().select('status isPublished analytics sponsorship').lean(),
    Order.aggregate([
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          totalRevenue: { $sum: '$total' },
        },
      },
    ]),
    Revenue.aggregate([
      { $match: { type: { $ne: 'seller' } } },
      {
        $group: {
          _id: '$type',
          amount: { $sum: '$amount' },
        },
      },
    ]),
    Product.countDocuments(),
    loadAdminToggles(),
  ]);

  const roleCounts = userCounts.reduce((acc, item) => {
    acc[item._id] = item.count;
    return acc;
  }, {});

  const gymStats = {
    total: gyms.length,
    published: gyms.filter((gym) => gym.isPublished).length,
    sponsored: gyms.filter((gym) => gym.sponsorship?.status === 'active').length,
    totalImpressions: gyms.reduce((sum, gym) => sum + (gym.analytics?.impressions ?? 0), 0),
  };

  const marketplaceRevenue = revenue.find((r) => r._id === 'marketplace')?.amount || 0;

  const orderStats = {
    totalOrders: orders?.[0]?.totalOrders ?? 0,
    totalRevenue: formatCurrency(marketplaceRevenue),
    totalItems: productCount,
  };

  const revenueBreakdown = revenue.map((entry) => ({ type: entry._id, amount: formatCurrency(entry.amount) }));

  return res.status(200).json(
    new ApiResponse(200, {
      users: roleCounts,
      gyms: gymStats,
      marketplace: orderStats,
      revenue: revenueBreakdown,
      adminToggles,
    }, 'Admin overview fetched successfully'),
  );
});

export const getAdminUsers = asyncHandler(async (_req, res) => {
  const pendingQuery = User.find({ status: 'pending', role: 'seller' })
    .select('name email role createdAt profile.location profile.headline')
    .lean();

  const recentQuery = User.find()
    .sort({ createdAt: -1 })
    .limit(200)
    .select(
      'name email role status createdAt profilePicture profile bio address ownerMetrics traineeMetrics trainerMetrics',
    )
    .lean();

  const [pending, recent, adminToggles] = await Promise.all([
    pendingQuery,
    recentQuery,
    loadAdminToggles(),
  ]);

  const recentUserIds = recent
    .map((user) => user?._id)
    .filter(Boolean);

  const [membershipCounts, orderCounts, gymsOwnedCounts, trainerTraineeCounts] = recentUserIds.length
    ? await Promise.all([
      GymMembership.aggregate([
        {
          $match: {
            trainee: { $in: recentUserIds },
            status: { $in: ['active', 'pending', 'paused'] },
          },
        },
        { $group: { _id: '$trainee', count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { user: { $in: recentUserIds } } },
        { $group: { _id: '$user', count: { $sum: 1 } } },
      ]),
      Gym.aggregate([
        { $match: { owner: { $in: recentUserIds } } },
        { $group: { _id: '$owner', count: { $sum: 1 } } },
      ]),
      TrainerAssignment.aggregate([
        {
          $match: {
            trainer: { $in: recentUserIds },
            status: { $in: ['active', 'pending'] },
          },
        },
        { $unwind: { path: '$trainees', preserveNullAndEmptyArrays: false } },
        { $match: { 'trainees.status': 'active' } },
        {
          $group: {
            _id: '$trainer',
            traineeIds: { $addToSet: '$trainees.trainee' },
          },
        },
        { $project: { count: { $size: '$traineeIds' } } },
      ]),
    ])
    : [[], [], [], []];

  const toCountMap = (rows = []) =>
    rows.reduce((acc, row) => {
      acc[String(row._id)] = Number(row.count) || 0;
      return acc;
    }, {});

  const membershipByUser = toCountMap(membershipCounts);
  const ordersByUser = toCountMap(orderCounts);
  const gymsOwnedByUser = toCountMap(gymsOwnedCounts);
  const traineesByTrainer = toCountMap(trainerTraineeCounts);

  const enrichedRecent = recent.map((user) => {
    const id = String(user._id);

    return {
      ...user,
      memberships: membershipByUser[id] ?? user?.traineeMetrics?.activeMemberships ?? 0,
      orders: ordersByUser[id] ?? 0,
      gymsOwned: gymsOwnedByUser[id] ?? user?.ownerMetrics?.totalGyms ?? 0,
      trainerMetrics: {
        ...(user?.trainerMetrics ?? {}),
        activeTrainees: traineesByTrainer[id] ?? user?.trainerMetrics?.activeTrainees ?? 0,
      },
    };
  });

  return res.status(200).json(
    new ApiResponse(200, { pending, recent: enrichedRecent, adminToggles }, 'Admin user backlog fetched successfully'),
  );
});

export const getAdminUserDetails = asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const parsedUserId = toObjectId(userId);

  if (!parsedUserId) {
    throw new ApiError(400, 'Invalid user id.');
  }

  const [user, adminToggles] = await Promise.all([
    User.findById(parsedUserId)
      .select('-password -refreshToken')
      .lean(),
    loadAdminToggles(),
  ]);

  if (!user) {
    throw new ApiError(404, 'User not found.');
  }

  const toUserSummary = (entity) => (entity?._id
    ? {
      id: entity._id,
      name: entity.name,
      email: entity.email,
      role: entity.role,
      status: entity.status,
      profilePicture: entity.profilePicture || '',
    }
    : null);

  const toGymSummary = (gym) => (gym?._id
    ? {
      id: gym._id,
      name: gym.name,
      city: gym.location?.city || '',
      state: gym.location?.state || '',
    }
    : null);

  const primaryGymId = user?.traineeMetrics?.primaryGym;

  const [
    membershipCount,
    orderCount,
    recentOrders,
    gymsOwnedCount,
    trainerTraineeRows,
    traineeMembershipDocs,
    trainerAssignmentDocs,
    trainerMembershipDocs,
    primaryGymDoc,
  ] = await Promise.all([
    GymMembership.countDocuments({
      trainee: parsedUserId,
      status: { $in: ['active', 'pending', 'paused'] },
    }),
    Order.countDocuments({ user: parsedUserId }),
    Order.find({ user: parsedUserId })
      .sort({ createdAt: -1 })
      .limit(25)
      .select('orderNumber total status createdAt orderItems.name orderItems.quantity orderItems.status')
      .lean(),
    Gym.countDocuments({ owner: parsedUserId }),
    TrainerAssignment.aggregate([
      {
        $match: {
          trainer: parsedUserId,
          status: { $in: ['active', 'pending'] },
        },
      },
      { $unwind: { path: '$trainees', preserveNullAndEmptyArrays: false } },
      { $match: { 'trainees.status': 'active' } },
      {
        $group: {
          _id: '$trainer',
          traineeIds: { $addToSet: '$trainees.trainee' },
        },
      },
      { $project: { count: { $size: '$traineeIds' } } },
    ]),
    GymMembership.find({
      trainee: parsedUserId,
      status: { $in: ['active', 'pending', 'paused'] },
    })
      .sort({ createdAt: -1 })
      .populate({ path: 'gym', select: 'name location' })
      .populate({ path: 'trainer', select: 'name email role status profilePicture' })
      .lean(),
    TrainerAssignment.find({
      trainer: parsedUserId,
      status: { $in: ['active', 'pending', 'inactive'] },
    })
      .sort({ updatedAt: -1, createdAt: -1 })
      .populate({ path: 'gym', select: 'name location' })
      .populate({ path: 'trainees.trainee', select: 'name email role status profilePicture' })
      .lean(),
    GymMembership.find({
      trainer: parsedUserId,
      status: { $in: ['active', 'pending', 'paused'] },
    })
      .sort({ createdAt: -1 })
      .populate({ path: 'gym', select: 'name location' })
      .populate({ path: 'trainee', select: 'name email role status profilePicture' })
      .lean(),
    primaryGymId
      ? Gym.findById(primaryGymId).select('name location').lean()
      : Promise.resolve(null),
  ]);

  const activeTrainees = Number(trainerTraineeRows?.[0]?.count) || 0;

  const traineeMemberships = (traineeMembershipDocs ?? []).map((membership) => ({
    id: membership._id,
    gym: toGymSummary(membership.gym),
    trainer: toUserSummary(membership.trainer),
    plan: membership.plan || 'monthly',
    status: membership.status,
    startDate: membership.startDate,
    endDate: membership.endDate,
  }));

  const trainerAssignments = (trainerAssignmentDocs ?? []).map((assignment) => ({
    id: assignment._id,
    gym: toGymSummary(assignment.gym),
    status: assignment.status || 'pending',
    requestedAt: assignment.requestedAt || assignment.createdAt,
    approvedAt: assignment.approvedAt || null,
    trainees: (assignment.trainees ?? []).map((entry) => ({
      trainee: toUserSummary(entry.trainee),
      status: entry.status || 'active',
      assignedAt: entry.assignedAt,
    })),
  }));

  const trainerGymsMap = {};
  trainerAssignments.forEach((assignment) => {
    if (!assignment.gym?.id) {
      return;
    }
    trainerGymsMap[String(assignment.gym.id)] = assignment.gym;
  });
  (trainerMembershipDocs ?? []).forEach((membership) => {
    const gymSummary = toGymSummary(membership.gym);
    if (!gymSummary?.id) {
      return;
    }
    trainerGymsMap[String(gymSummary.id)] = gymSummary;
  });
  const trainerGyms = Object.values(trainerGymsMap);

  const trainerTraineesMap = {};
  trainerAssignments.forEach((assignment) => {
    (assignment.trainees ?? []).forEach((entry) => {
      if (!entry.trainee?.id) {
        return;
      }
      const key = String(entry.trainee.id);
      if (!trainerTraineesMap[key]) {
        trainerTraineesMap[key] = {
          ...entry.trainee,
          assignmentCount: 0,
        };
      }
      trainerTraineesMap[key].assignmentCount += 1;
    });
  });
  (trainerMembershipDocs ?? []).forEach((membership) => {
    const traineeSummary = toUserSummary(membership.trainee);
    if (!traineeSummary?.id) {
      return;
    }
    const key = String(traineeSummary.id);
    if (!trainerTraineesMap[key]) {
      trainerTraineesMap[key] = {
        ...traineeSummary,
        assignmentCount: 0,
      };
    }
  });
  const trainerTrainees = Object.values(trainerTraineesMap);

  const enrichedUser = {
    ...user,
    id: user._id,
    memberships: Number(membershipCount) || user?.traineeMetrics?.activeMemberships || 0,
    orders: Number(orderCount) || 0,
    gymsOwned: Number(gymsOwnedCount) || user?.ownerMetrics?.totalGyms || 0,
    trainerMetrics: {
      ...(user?.trainerMetrics ?? {}),
      activeTrainees: activeTrainees || user?.trainerMetrics?.activeTrainees || 0,
    },
    relationships: {
      primaryGym: toGymSummary(primaryGymDoc),
      traineeMemberships,
      trainerAssignments,
      trainerGyms,
      trainerTrainees,
      orderHistory: buildOrderSummary(recentOrders ?? []),
    },
  };

  return res.status(200).json(
    new ApiResponse(200, { user: enrichedUser, adminToggles }, 'Admin user details fetched successfully'),
  );
});

export const getAdminGyms = asyncHandler(async (_req, res) => {
  const gymsQuery = Gym.find()
    .sort({ createdAt: -1 })
    .limit(25)
    .populate({ path: 'owner', select: 'name email' })
    .lean();

  const [gyms, adminToggles] = await Promise.all([
    gymsQuery,
    loadAdminToggles(),
  ]);

  const gymIds = gyms.map((gym) => gym?._id).filter(Boolean);

  const [memberCounts, trainerCounts] = gymIds.length
    ? await Promise.all([
      GymMembership.aggregate([
        {
          $match: {
            gym: { $in: gymIds },
            status: { $in: ['active', 'pending', 'paused'] },
          },
        },
        {
          $group: {
            _id: '$gym',
            count: { $sum: 1 },
          },
        },
      ]),
      TrainerAssignment.aggregate([
        {
          $match: {
            gym: { $in: gymIds },
            status: { $in: ['active', 'pending'] },
          },
        },
        {
          $group: {
            _id: '$gym',
            trainerIds: { $addToSet: '$trainer' },
          },
        },
        {
          $project: {
            count: { $size: '$trainerIds' },
          },
        },
      ]),
    ])
    : [[], []];

  const toCountMap = (rows = []) =>
    rows.reduce((acc, row) => {
      acc[String(row._id)] = Number(row.count) || 0;
      return acc;
    }, {});

  const membersByGym = toCountMap(memberCounts);
  const trainersByGym = toCountMap(trainerCounts);

  const data = gyms.map((gym) => ({
    id: gym._id,
    name: gym.name,
    status: gym.status,
    isPublished: gym.isPublished,
    city: gym.location?.city,
    state: gym.location?.state,
    owner: gym.owner ? { id: gym.owner._id, name: gym.owner.name, email: gym.owner.email } : null,
    sponsorship: gym.sponsorship,
    analytics: gym.analytics,
    activeMembers: membersByGym[String(gym._id)] ?? gym.analytics?.memberships ?? 0,
    activeTrainers: trainersByGym[String(gym._id)] ?? (Array.isArray(gym.trainers) ? gym.trainers.length : 0),
    createdAt: gym.createdAt,
  }));

  return res
    .status(200)
    .json(new ApiResponse(200, { gyms: data, adminToggles }, 'Admin gym list fetched successfully'));
});

export const getAdminGymDetails = asyncHandler(async (req, res) => {
  const { gymId } = req.params;
  const parsedGymId = toObjectId(gymId);

  if (!parsedGymId) {
    throw new ApiError(400, 'Invalid gym id.');
  }

  const [gym, latestListingSubscription, adminToggles] = await Promise.all([
    Gym.findById(parsedGymId)
      .populate({ path: 'owner', select: 'name email contactNumber role status profile' })
      .populate({ path: 'trainers', select: 'name email role status' })
      .lean(),
    GymListingSubscription.findOne({ gym: parsedGymId }).sort({ createdAt: -1 }).lean(),
    loadAdminToggles(),
  ]);

  if (!gym) {
    throw new ApiError(404, 'Gym not found.');
  }

  const [membershipDocs, assignmentDocs, reviewCount] = await Promise.all([
    GymMembership.find({
      gym: parsedGymId,
      status: { $in: ['active', 'pending', 'paused'] },
    })
      .sort({ createdAt: -1 })
      .populate({ path: 'trainee', select: 'name email role status profilePicture' })
      .populate({ path: 'trainer', select: 'name email role status profilePicture' })
      .lean(),
    TrainerAssignment.find({ gym: parsedGymId })
      .sort({ updatedAt: -1, createdAt: -1 })
      .populate({ path: 'trainer', select: 'name email role status profilePicture' })
      .populate({ path: 'trainees.trainee', select: 'name email role status profilePicture' })
      .lean(),
    Review.countDocuments({ gym: parsedGymId }),
  ]);

  const toUserSummary = (entity) => (entity?._id
    ? {
      id: entity._id,
      name: entity.name,
      email: entity.email,
      role: entity.role,
      status: entity.status,
      profilePicture: entity.profilePicture || '',
    }
    : null);

  const memberships = membershipDocs.map((membership) => ({
    id: membership._id,
    trainee: toUserSummary(membership.trainee),
    trainer: toUserSummary(membership.trainer),
    plan: membership.plan || 'monthly',
    status: membership.status,
    startDate: membership.startDate,
    endDate: membership.endDate,
    createdAt: membership.createdAt,
  }));

  const isTraineeRole = (role) => {
    const normalised = String(role || '').toLowerCase();
    if (!normalised) {
      return true;
    }
    return ['trainee', 'user', 'member'].includes(normalised);
  };

  const assignments = assignmentDocs.map((assignment) => {
    const trainees = (assignment.trainees ?? []).map((entry) => ({
      trainee: toUserSummary(entry.trainee),
      status: entry.status || 'active',
      assignedAt: entry.assignedAt,
      goals: Array.isArray(entry.goals) ? entry.goals : [],
    }));

    return {
      id: assignment._id,
      trainer: toUserSummary(assignment.trainer),
      status: assignment.status || 'pending',
      requestedAt: assignment.requestedAt || assignment.createdAt,
      approvedAt: assignment.approvedAt || null,
      totalTrainees: trainees.filter((entry) => entry.trainee).length,
      activeTrainees: trainees.filter((entry) => entry.trainee && entry.status === 'active').length,
      trainees,
    };
  });

  const activeAssignments = assignments.filter((assignment) => ['active', 'pending'].includes(assignment.status));

  const assignedTrainerMap = {};
  activeAssignments.forEach((assignment) => {
    if (!assignment.trainer?.id) {
      return;
    }
    const key = String(assignment.trainer.id);
    if (!assignedTrainerMap[key]) {
      assignedTrainerMap[key] = assignment.trainer;
    }
  });

  const assignedTraineeMap = {};
  activeAssignments.forEach((assignment) => {
    (assignment.trainees ?? []).forEach((entry) => {
      if (!entry.trainee?.id || entry.status !== 'active' || !isTraineeRole(entry.trainee.role)) {
        return;
      }

      const key = String(entry.trainee.id);
      if (!assignedTraineeMap[key]) {
        assignedTraineeMap[key] = {
          ...entry.trainee,
          assignmentCount: 0,
        };
      }
      assignedTraineeMap[key].assignmentCount += 1;
    });
  });

  const traineeMap = {};
  memberships.forEach((membership) => {
    if (!membership.trainee?.id || !isTraineeRole(membership.trainee.role)) {
      return;
    }
    const key = String(membership.trainee.id);
    if (!traineeMap[key]) {
      traineeMap[key] = membership.trainee;
    }
  });

  const trainerMap = {};
  (Array.isArray(gym.trainers) ? gym.trainers : []).forEach((trainer) => {
    const summary = toUserSummary(trainer);
    if (!summary?.id) {
      return;
    }
    trainerMap[String(summary.id)] = summary;
  });
  memberships.forEach((membership) => {
    if (!membership.trainer?.id) {
      return;
    }
    trainerMap[String(membership.trainer.id)] = membership.trainer;
  });
  Object.values(assignedTrainerMap).forEach((trainer) => {
    if (!trainer?.id) {
      return;
    }
    trainerMap[String(trainer.id)] = trainer;
  });
  const resolvedTrainers = Object.values(trainerMap);

  const activeMembersCount = memberships.length;
  const activeAssignmentsCount = activeAssignments.length;
  const activeTrainersCount = resolvedTrainers.length;
  const activeTraineesCount = Object.keys(assignedTraineeMap).length;
  const totalTraineesCount = Object.keys(traineeMap).length;

  const analyticsRating = Number(gym.analytics?.rating ?? 0);
  const analyticsRatingCount = Number(gym.analytics?.ratingCount ?? 0);

  const details = {
    id: gym._id,
    name: gym.name,
    description: gym.description || '',
    status: gym.status,
    isPublished: Boolean(gym.isPublished),
    isActive: Boolean(gym.isActive),
    approvalStatus: gym.approvalStatus || 'approved',
    createdAt: gym.createdAt,
    updatedAt: gym.updatedAt,
    owner: gym.owner
      ? {
        id: gym.owner._id,
        name: gym.owner.name,
        email: gym.owner.email,
        contactNumber: gym.owner.contactNumber || '',
        role: gym.owner.role,
        status: gym.owner.status,
      }
      : null,
    trainers: resolvedTrainers,
    members: memberships,
    trainees: Object.values(traineeMap),
    assignments,
    assignedTrainers: Object.values(assignedTrainerMap),
    assignedTrainees: Object.values(assignedTraineeMap),
    location: {
      address: gym.location?.address || '',
      city: gym.location?.city || '',
      state: gym.location?.state || '',
      postalCode: gym.location?.postalCode || '',
      coordinates: gym.location?.coordinates || null,
    },
    contact: {
      phone: gym.contact?.phone || '',
      email: gym.contact?.email || '',
      website: gym.contact?.website || '',
      whatsapp: gym.contact?.whatsapp || '',
    },
    pricing: {
      monthlyMrp: Number(gym.pricing?.monthlyMrp) || 0,
      monthlyPrice: Number(gym.pricing?.monthlyPrice) || 0,
      currency: gym.pricing?.currency || 'INR',
    },
    schedule: {
      openTime: gym.schedule?.openTime || '',
      closeTime: gym.schedule?.closeTime || '',
      workingDays: Array.isArray(gym.schedule?.workingDays) ? gym.schedule.workingDays : [],
    },
    amenities: Array.isArray(gym.amenities) ? gym.amenities : [],
    features: Array.isArray(gym.features) ? gym.features : [],
    keyFeatures: Array.isArray(gym.keyFeatures) ? gym.keyFeatures : [],
    tags: Array.isArray(gym.tags) ? gym.tags : [],
    images: Array.isArray(gym.images) ? gym.images : [],
    gallery: Array.isArray(gym.gallery) ? gym.gallery : [],
    sponsorship: {
      status: gym.sponsorship?.status || 'none',
      package: gym.sponsorship?.package || gym.sponsorship?.tier || null,
      amount: Number(gym.sponsorship?.amount ?? gym.sponsorship?.monthlyBudget) || 0,
      startDate: gym.sponsorship?.startDate || null,
      expiresAt: gym.sponsorship?.expiresAt || gym.sponsorExpiresAt || null,
    },
    listingSubscription: latestListingSubscription
      ? {
        id: latestListingSubscription._id,
        planCode: latestListingSubscription.planCode,
        amount: Number(latestListingSubscription.amount) || 0,
        currency: latestListingSubscription.currency || 'INR',
        status: latestListingSubscription.status,
        periodStart: latestListingSubscription.periodStart,
        periodEnd: latestListingSubscription.periodEnd,
        autoRenew: Boolean(latestListingSubscription.autoRenew),
        invoiceCount: Array.isArray(latestListingSubscription.invoices)
          ? latestListingSubscription.invoices.length
          : 0,
        updatedAt: latestListingSubscription.updatedAt,
      }
      : null,
    analytics: {
      impressions: Number(gym.analytics?.impressions) || 0,
      rating: Number(analyticsRating.toFixed(1)),
      ratingCount: analyticsRatingCount || Number(reviewCount) || 0,
      lastImpressionAt: gym.analytics?.lastImpressionAt || null,
      lastReviewAt: gym.analytics?.lastReviewAt || null,
    },
    metrics: {
      activeMembers: Number(activeMembersCount) || 0,
      activeTrainers: Number(activeTrainersCount) || 0,
      totalTrainees: Number(totalTraineesCount) || 0,
      activeAssignments: Number(activeAssignmentsCount) || 0,
      assignedTrainers: Object.keys(assignedTrainerMap).length || 0,
      activeTrainees: Number(activeTraineesCount) || 0,
    },
  };

  return res.status(200).json(
    new ApiResponse(200, { gym: details, adminToggles }, 'Admin gym details fetched successfully'),
  );
});

export const getAdminRevenue = asyncHandler(async (_req, res) => {
  const referenceDate = new Date();
  referenceDate.setHours(23, 59, 59, 999);

  const monthlyTimeline = createMonthlyTimeline(12, referenceDate);
  const weeklyTimeline = createWeeklyTimeline(12, referenceDate);

  const earliestMonthly = monthlyTimeline[0]?.referenceDate ?? referenceDate;
  const earliestWeekly = weeklyTimeline[0]?.start ?? referenceDate;
  const earliestDate = earliestMonthly < earliestWeekly ? earliestMonthly : earliestWeekly;

  const [revenueEvents, adminToggles, marketplaceOrders] = await Promise.all([
    Revenue.find({
      createdAt: { $gte: earliestDate },
      type: { $ne: 'seller' },
    })
      .select('amount createdAt type')
      .lean(),
    loadAdminToggles(),
    Order.find({
      createdAt: { $gte: earliestDate },
    })
      .select('orderItems createdAt')
      .populate({
        path: 'orderItems.product',
        select: 'category',
      })
      .lean(),
  ]);

  revenueEvents.forEach((event) => {
    const type = event.type || 'other';
    applyMonthlyAmount(monthlyTimeline, event.createdAt, 'revenue', event.amount);
    applyWeeklyAmount(weeklyTimeline, event.createdAt, 'revenue', event.amount);

    applyMonthlyAmount(monthlyTimeline, event.createdAt, type, event.amount);
    applyWeeklyAmount(weeklyTimeline, event.createdAt, type, event.amount);
  });

  const categoryMapMonthly = {};
  const categoryMapWeekly = {};

  marketplaceOrders.forEach((order) => {
    if (!Array.isArray(order.orderItems) || !order.orderItems.length) {
      return;
    }

    const orderDate = new Date(order.createdAt);
    const isMonthly = orderDate >= earliestMonthly;
    const isWeekly = orderDate >= earliestWeekly;

    order.orderItems.forEach((item) => {
      const status = normaliseOrderItemStatus(item.status);
      if (status !== 'delivered') {
        return;
      }

      const category = item.product?.category;
      if (!category) {
        return;
      }

      const price = Number(item.price) || 0;
      const quantity = Number(item.quantity) || 0;
      if (price <= 0 || quantity <= 0) {
        return;
      }

      const commission = price * quantity * 0.15;

      if (isMonthly) {
        categoryMapMonthly[category] = (categoryMapMonthly[category] || 0) + commission;
      }
      if (isWeekly) {
        categoryMapWeekly[category] = (categoryMapWeekly[category] || 0) + commission;
      }
    });
  });

  const marketplaceDistribution = {
    monthly: Object.entries(categoryMapMonthly).map(([name, value]) => ({ name, value })),
    weekly: Object.entries(categoryMapWeekly).map(([name, value]) => ({ name, value })),
  };

  const shapeTimeline = (timeline) =>
    timeline.map((entry) => ({
      id: entry.id,
      label: entry.label,
      fullLabel: entry.fullLabel,
      value: Number(entry.revenue) || 0,
      listing: Number(entry.listing) || 0,
      sponsorship: Number(entry.sponsorship) || 0,
      marketplace: Number(entry.marketplace) || 0,
    }));

  const trend = {
    monthly: shapeTimeline(monthlyTimeline),
    weekly: shapeTimeline(weeklyTimeline),
  };

  return res
    .status(200)
    .json(new ApiResponse(200, { trend, marketplaceDistribution, adminToggles }, 'Admin revenue trend fetched successfully'));
});

export const getAdminMarketplace = asyncHandler(async (_req, res) => {
  const ordersQuery = Order.find()
    .sort({ createdAt: -1 })
    .limit(20)
    .populate({ path: 'user', select: 'name email' })
    .populate({ path: 'seller', select: 'name email' })
    .populate({ path: 'orderItems.seller', select: 'name email' })
    .populate({ path: 'orderItems.product', select: 'category' })
    .lean();

  const [orders, adminToggles] = await Promise.all([
    ordersQuery,
    loadAdminToggles(),
  ]);

  const toContact = (entity) => (entity?._id
    ? { id: entity._id, name: entity.name, email: entity.email }
    : null);

  const data = orders.map((order) => {
    const fallbackSeller = order.orderItems?.find((item) => item.seller?._id)?.seller;
    const sellerEntity = order.seller?._id ? order.seller : fallbackSeller;

    return {
      id: order._id,
      orderNumber: order.orderNumber,
      total: formatCurrency(order.total, 'INR'),
      status: summariseOrderStatus(order),
      createdAt: order.createdAt,
      user: toContact(order.user),
      seller: toContact(sellerEntity),
      items: order.orderItems?.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        price: item.price,
        category: item.product?.category,
        seller: toContact(item.seller),
      })) ?? [],
    };
  });

  return res
    .status(200)
    .json(new ApiResponse(200, { orders: data, adminToggles }, 'Admin marketplace activity fetched successfully'));
});

export const getAdminBookings = asyncHandler(async (_req, res) => {
  const [bookings, adminToggles] = await Promise.all([
    Booking.find()
      .sort({ bookingDate: -1, createdAt: -1 })
      .limit(500)
      .populate({ path: 'user', select: 'name email profilePicture contactNumber' })
      .populate({ path: 'trainer', select: 'name email profilePicture contactNumber' })
      .populate({ path: 'gym', select: 'name location' })
      .lean(),
    loadAdminToggles(),
  ]);

  const toContact = (entity) => (entity?._id
    ? {
      id: entity._id,
      name: entity.name,
      email: entity.email,
      profilePicture: entity.profilePicture,
      contactNumber: entity.contactNumber,
    }
    : null);

  const data = bookings.map((booking) => ({
    id: booking._id,
    user: toContact(booking.user),
    trainer: toContact(booking.trainer),
    gym: booking.gym
      ? {
        id: booking.gym._id,
        name: booking.gym.name,
        city: booking.gym.location?.city,
      }
      : null,
    gymName: booking.gymName,
    bookingDate: booking.bookingDate,
    startTime: booking.startTime,
    endTime: booking.endTime,
    status: booking.status,
    type: booking.type,
    paymentStatus: booking.paymentStatus,
    price: Number(booking.price) || 0,
    createdAt: booking.createdAt,
  }));

  return res
    .status(200)
    .json(new ApiResponse(200, { bookings: data, adminToggles }, 'Admin bookings fetched successfully'));
});

export const getAdminMemberships = asyncHandler(async (_req, res) => {
  const [memberships, adminToggles] = await Promise.all([
    GymMembership.find()
      .sort({ createdAt: -1 })
      .limit(500)
      .populate({ path: 'trainee', select: 'name email profilePicture contactNumber' })
      .populate({ path: 'trainer', select: 'name email profilePicture contactNumber' })
      .populate({ path: 'gym', select: 'name location' })
      .lean(),
    loadAdminToggles(),
  ]);

  const toContact = (entity) => (entity?._id
    ? {
      id: entity._id,
      name: entity.name,
      email: entity.email,
      profilePicture: entity.profilePicture,
      contactNumber: entity.contactNumber,
    }
    : null);

  const data = memberships.map((membership) => ({
    id: membership._id,
    trainee: toContact(membership.trainee),
    trainer: toContact(membership.trainer),
    gym: membership.gym
      ? {
        id: membership.gym._id,
        name: membership.gym.name,
        city: membership.gym.location?.city,
      }
      : null,
    plan: membership.plan,
    status: membership.status,
    startDate: membership.startDate,
    endDate: membership.endDate,
    billing: membership.billing
      ? {
        amount: Number(membership.billing.amount) || 0,
        currency: membership.billing.currency || 'INR',
        status: membership.billing.status || 'paid',
      }
      : null,
    autoRenew: Boolean(membership.autoRenew),
    createdAt: membership.createdAt,
  }));

  return res
    .status(200)
    .json(new ApiResponse(200, { memberships: data, adminToggles }, 'Admin memberships fetched successfully'));
});

export const getAdminTrainerAssignments = asyncHandler(async (_req, res) => {
  const [assignments, adminToggles] = await Promise.all([
    TrainerAssignment.find()
      .sort({ updatedAt: -1, createdAt: -1 })
      .limit(500)
      .populate({ path: 'trainer', select: 'name email profilePicture contactNumber' })
      .populate({ path: 'gym', select: 'name location' })
      .populate({ path: 'trainees.trainee', select: 'name email profilePicture contactNumber' })
      .lean(),
    loadAdminToggles(),
  ]);

  const toContact = (entity) => (entity?._id
    ? {
      id: entity._id,
      name: entity.name,
      email: entity.email,
      profilePicture: entity.profilePicture,
      contactNumber: entity.contactNumber,
    }
    : null);

  const data = assignments.map((assignment) => ({
    id: assignment._id,
    trainer: toContact(assignment.trainer),
    gym: assignment.gym
      ? {
        id: assignment.gym._id,
        name: assignment.gym.name,
        city: assignment.gym.location?.city,
      }
      : null,
    status: assignment.status,
    trainees: (assignment.trainees ?? []).map((entry) => ({
      trainee: toContact(entry.trainee),
      status: entry.status || 'active',
      assignedAt: entry.assignedAt,
      goals: entry.goals ?? [],
    })),
    requestedAt: assignment.requestedAt || assignment.createdAt,
    approvedAt: assignment.approvedAt || null,
    createdAt: assignment.createdAt,
  }));

  return res
    .status(200)
    .json(new ApiResponse(200, { assignments: data, adminToggles }, 'Admin trainer assignments fetched successfully'));
});

export const getAdminProducts = asyncHandler(async (_req, res) => {
  const [products, reviewStats, adminToggles] = await Promise.all([
    Product.find()
      .sort({ createdAt: -1 })
      .limit(500)
      .populate({ path: 'seller', select: 'name email profilePicture contactNumber' })
      .lean(),
    ProductReview.aggregate([
      {
        $group: {
          _id: '$product',
          avgRating: { $avg: '$rating' },
          reviewCount: { $sum: 1 },
        },
      },
    ]),
    loadAdminToggles(),
  ]);

  const reviewMap = reviewStats.reduce((acc, entry) => {
    acc[String(entry._id)] = {
      avgRating: Number((entry.avgRating ?? 0).toFixed(1)),
      reviewCount: Number(entry.reviewCount) || 0,
    };
    return acc;
  }, {});

  const data = products.map((product) => ({
    id: product._id,
    seller: product.seller
      ? {
        id: product.seller._id,
        name: product.seller.name,
        email: product.seller.email,
        profilePicture: product.seller.profilePicture,
        contactNumber: product.seller.contactNumber,
      }
      : null,
    name: product.name,
    description: product.description,
    category: product.category,
    price: Number(product.price) || 0,
    mrp: Number(product.mrp ?? product.price) || 0,
    image: product.image,
    stock: Number(product.stock) || 0,
    status: product.status || (Number(product.stock) > 0 ? 'available' : 'out-of-stock'),
    isPublished: Boolean(product.isPublished),
    reviews: reviewMap[String(product._id)] ?? { avgRating: 0, reviewCount: 0 },
    createdAt: product.createdAt,
  }));

  return res
    .status(200)
    .json(new ApiResponse(200, { products: data, adminToggles }, 'Admin products fetched successfully'));
});

export const getAdminProductBuyers = asyncHandler(async (req, res) => {
  const { productId } = req.params;
  const parsedProductId = toObjectId(productId);

  if (!parsedProductId) {
    throw new ApiError(400, 'Invalid product id.');
  }

  const [product, reviewStats, orders, adminToggles] = await Promise.all([
    Product.findById(parsedProductId)
      .populate({ path: 'seller', select: 'name email profilePicture contactNumber' })
      .lean(),
    ProductReview.aggregate([
      { $match: { product: parsedProductId } },
      {
        $group: {
          _id: '$product',
          avgRating: { $avg: '$rating' },
          reviewCount: { $sum: 1 },
        },
      },
    ]),
    Order.find({ 'orderItems.product': parsedProductId })
      .sort({ createdAt: -1 })
      .populate({ path: 'user', select: 'name email profilePicture contactNumber' })
      .lean(),
    loadAdminToggles(),
  ]);

  if (!product) {
    throw new ApiError(404, 'Product not found.');
  }

  const reviewSummary = reviewStats[0]
    ? {
      avgRating: Number((reviewStats[0].avgRating ?? 0).toFixed(1)),
      reviewCount: Number(reviewStats[0].reviewCount) || 0,
    }
    : { avgRating: 0, reviewCount: 0 };

  const buyers = [];
  orders.forEach((order) => {
    (order.orderItems ?? []).forEach((item) => {
      if (String(item.product) !== String(parsedProductId)) {
        return;
      }

      buyers.push({
        orderId: order._id,
        orderNumber: order.orderNumber,
        user: order.user
          ? {
            id: order.user._id,
            name: order.user.name,
            email: order.user.email,
            profilePicture: order.user.profilePicture,
            contactNumber: order.user.contactNumber,
          }
          : null,
        quantity: Number(item.quantity) || 0,
        price: Number(item.price) || 0,
        itemStatus: item.status || order.status || 'processing',
        shippingAddress: {
          city: order.shippingAddress?.city,
          state: order.shippingAddress?.state,
        },
        total: Number(order.total) || 0,
        orderDate: order.createdAt,
      });
    });
  });

  const shapedProduct = {
    id: product._id,
    seller: product.seller
      ? {
        id: product.seller._id,
        name: product.seller.name,
        email: product.seller.email,
        profilePicture: product.seller.profilePicture,
        contactNumber: product.seller.contactNumber,
      }
      : null,
    name: product.name,
    description: product.description,
    category: product.category,
    price: Number(product.price) || 0,
    mrp: Number(product.mrp ?? product.price) || 0,
    image: product.image,
    stock: Number(product.stock) || 0,
    status: product.status || (Number(product.stock) > 0 ? 'available' : 'out-of-stock'),
    isPublished: Boolean(product.isPublished),
    reviews: reviewSummary,
    createdAt: product.createdAt,
  };

  return res
    .status(200)
    .json(new ApiResponse(200, { product: shapedProduct, buyers, adminToggles }, 'Admin product buyers fetched successfully'));
});

export const getAdminReviews = asyncHandler(async (_req, res) => {
  const [gymReviewDocs, productReviewDocs, adminToggles] = await Promise.all([
    Review.find()
      .sort({ createdAt: -1 })
      .limit(500)
      .populate({ path: 'user', select: 'name email' })
      .populate({ path: 'gym', select: 'name location' })
      .lean(),
    ProductReview.find()
      .sort({ createdAt: -1 })
      .limit(500)
      .populate({ path: 'user', select: 'name email' })
      .populate({ path: 'product', select: 'name category' })
      .lean(),
    loadAdminToggles(),
  ]);

  const gymReviews = gymReviewDocs.map((review) => ({
    id: review._id,
    user: review.user
      ? {
        id: review.user._id,
        name: review.user.name,
        email: review.user.email,
      }
      : null,
    gym: review.gym
      ? {
        id: review.gym._id,
        name: review.gym.name,
        city: review.gym.location?.city,
      }
      : null,
    rating: Number(review.rating) || 0,
    comment: review.comment,
    createdAt: review.createdAt,
  }));

  const productReviews = productReviewDocs.map((review) => ({
    id: review._id,
    user: review.user
      ? {
        id: review.user._id,
        name: review.user.name,
        email: review.user.email,
      }
      : null,
    product: review.product
      ? {
        id: review.product._id,
        name: review.product.name,
        category: review.product.category,
      }
      : null,
    rating: Number(review.rating) || 0,
    title: review.title,
    comment: review.comment,
    isVerifiedPurchase: Boolean(review.isVerifiedPurchase),
    createdAt: review.createdAt,
  }));

  return res
    .status(200)
    .json(new ApiResponse(200, { gymReviews, productReviews, adminToggles }, 'Admin reviews fetched successfully'));
});

export const getAdminSubscriptions = asyncHandler(async (_req, res) => {
  const [subscriptionDocs, sponsoredGyms, adminToggles] = await Promise.all([
    GymListingSubscription.find()
      .sort({ createdAt: -1 })
      .populate({ path: 'gym', select: 'name location' })
      .populate({ path: 'owner', select: 'name email' })
      .lean(),
    Gym.find({
      'sponsorship.status': { $in: ['active', 'expired'] },
      'sponsorship.package': { $exists: true, $ne: null },
    })
      .sort({ 'sponsorship.expiresAt': -1, updatedAt: -1 })
      .select('name location sponsorship owner createdAt updatedAt')
      .populate({ path: 'owner', select: 'name email' })
      .lean(),
    loadAdminToggles(),
  ]);

  const listingSubscriptions = subscriptionDocs.map((subscription) => ({
    id: subscription._id,
    owner: subscription.owner
      ? {
        id: subscription.owner._id,
        name: subscription.owner.name,
        email: subscription.owner.email,
      }
      : null,
    gym: subscription.gym
      ? {
        id: subscription.gym._id,
        name: subscription.gym.name,
        city: subscription.gym.location?.city,
      }
      : null,
    planCode: subscription.planCode,
    amount: Number(subscription.amount) || 0,
    currency: subscription.currency || 'INR',
    status: subscription.status,
    periodStart: subscription.periodStart,
    periodEnd: subscription.periodEnd,
    autoRenew: Boolean(subscription.autoRenew),
    invoiceCount: Array.isArray(subscription.invoices) ? subscription.invoices.length : 0,
    createdAt: subscription.createdAt,
  }));

  const sponsorships = sponsoredGyms.map((gym) => {
    const sponsorship = gym.sponsorship || {};
    return {
      id: gym._id,
      owner: gym.owner
        ? {
          id: gym.owner._id,
          name: gym.owner.name,
          email: gym.owner.email,
        }
        : null,
      gym: {
        id: gym._id,
        name: gym.name,
        city: gym.location?.city,
      },
      package: sponsorship.package || null,
      amount: Number(sponsorship.amount ?? sponsorship.monthlyBudget) || 0,
      status: sponsorship.status || 'none',
      expiresAt: sponsorship.expiresAt || null,
      createdAt: sponsorship.startDate || gym.updatedAt || gym.createdAt,
    };
  });

  return res.status(200).json(
    new ApiResponse(
      200,
      { listingSubscriptions, sponsorships, adminToggles },
      'Admin subscriptions fetched successfully',
    ),
  );
});
export const getAdminInsights = asyncHandler(async (_req, res) => {
  const now = new Date();

  const [geoAggregation, genderAggregation, ageAggregation, revenueEvents, adminToggles] = await Promise.all([
    Gym.aggregate([
      {
        $match: {
          status: { $in: ['active'] },
          isPublished: true,
          'location.country': 'India',
        },
      },
      {
        $group: {
          _id: {
            city: '$location.city',
            state: '$location.state',
            coordinates: '$location.coordinates.coordinates',
          },
          gyms: { $sum: 1 },
          impressions: { $sum: { $ifNull: ['$analytics.impressions', 0] } },
          memberships: { $sum: { $ifNull: ['$analytics.memberships', 0] } },
        },
      },
      { $sort: { gyms: -1 } },
    ]),
    User.aggregate([
      {
        $match: {
          role: { $in: ['trainee', 'gym-owner'] },
        },
      },
      {
        $group: {
          _id: { $ifNull: ['$gender', 'unspecified'] },
          count: { $sum: 1 },
        },
      },
    ]),
    User.aggregate([
      {
        $match: {
          age: { $ne: null },
        },
      },
      {
        $group: {
          _id: {
            $switch: {
              branches: [
                { case: { $lt: ['$age', 18] }, then: '<18' },
                { case: { $and: [{ $gte: ['$age', 18] }, { $lt: ['$age', 25] }] }, then: '18-24' },
                { case: { $and: [{ $gte: ['$age', 25] }, { $lt: ['$age', 35] }] }, then: '25-34' },
                { case: { $and: [{ $gte: ['$age', 35] }, { $lt: ['$age', 45] }] }, then: '35-44' },
                { case: { $and: [{ $gte: ['$age', 45] }, { $lt: ['$age', 60] }] }, then: '45-59' },
              ],
              default: '60+',
            },
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { count: -1 } },
    ]),
    Revenue.find()
      .sort({ createdAt: -1 })
      .limit(12)
      .lean(),
    loadAdminToggles(),
  ]);

  const geoPoints = geoAggregation
    .filter((entry) => Array.isArray(entry._id.coordinates) && entry._id.coordinates.length === 2)
    .map((entry) => ({
      city: entry._id.city,
      state: entry._id.state,
      latitude: entry._id.coordinates[1],
      longitude: entry._id.coordinates[0],
      gyms: entry.gyms,
      impressions: entry.impressions,
      memberships: entry.memberships,
    }));

  const totalGyms = geoAggregation.reduce((sum, entry) => sum + entry.gyms, 0);
  const totalImpressions = geoAggregation.reduce((sum, entry) => sum + (entry.impressions ?? 0), 0);

  const topLocations = geoAggregation
    .slice(0, 8)
    .map((entry) => ({
      city: entry._id.city,
      state: entry._id.state,
      gyms: entry.gyms,
      impressions: entry.impressions,
    }));

  const genderDistribution = genderAggregation.map((entry) => ({
    label: entry._id === 'unspecified' ? 'Unspecified' : entry._id,
    value: entry.count,
  }));

  const ageBucketOrder = ['<18', '18-24', '25-34', '35-44', '45-59', '60+'];
  const ageBucketMap = ageAggregation.reduce((acc, entry) => {
    acc[entry._id] = entry.count;
    return acc;
  }, {});

  const ageDistribution = ageBucketOrder
    .map((label) => ({
      label,
      value: ageBucketMap[label] ?? 0,
    }))
    .filter((bucket) => bucket.value > 0);

  const notifications = revenueEvents.map((event) => {
    const amount = event.amount ?? 0;
    let message = '';

    if (event.type === 'listing') {
      message = `New gym listing plan purchased for ₹${amount}`;
    } else if (event.type === 'sponsorship') {
      message = `Sponsorship activated worth ₹${amount}`;
    } else if (event.type === 'marketplace') {
      message = `Marketplace order settled for ₹${amount}`;
    } else if (event.type === 'seller') {
      message = `Seller payout recorded for ₹${amount}`;
    } else {
      message = `Revenue event (${event.type}) recorded`;
    }

    return {
      id: event._id,
      type: event.type,
      amount,
      message,
      createdAt: event.createdAt,
      metadata: event.metadata,
    };
  });

  const insights = {
    capturedAt: now,
    geoDensity: {
      totalGyms,
      totalImpressions,
      points: geoPoints,
      topLocations,
    },
    demographics: {
      gender: genderDistribution,
      ageBuckets: ageDistribution,
    },
    notifications,
    adminToggles,
  };

  return res
    .status(200)
    .json(new ApiResponse(200, insights, 'Admin insights fetched successfully'));
});

