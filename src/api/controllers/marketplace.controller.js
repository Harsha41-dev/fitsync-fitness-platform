import mongoose from 'mongoose';
import Product from '../../models/product.model.js';
import Order from '../../models/order.model.js';
import Revenue from '../../models/revenue.model.js';
import ProductReview from '../../models/productReview.model.js';
import User from '../../models/user.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { ApiResponse } from '../../utils/ApiResponse.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { uploadOnCloudinary } from '../../utils/fileUpload.js';

const toObjectId = (value, label) => {
  if (!value) {
    throw new ApiError(400, `${label} is required.`);
  }
  try {
    return new mongoose.Types.ObjectId(value);
  } catch (_error) {
    throw new ApiError(400, `${label} is invalid.`);
  }
};

const SELLER_PAYOUT_RATE = 0.85;
const PLATFORM_COMMISSION_RATE = 1 - SELLER_PAYOUT_RATE;
const RETURN_REQUEST_WINDOW_DAYS = 7;

const MODERN_ITEM_STATUSES = ['processing', 'in-transit', 'out-for-delivery', 'delivered'];
const RETURN_STATUSES = ['none', 'requested', 'approved', 'rejected', 'refunded'];
const SELLER_RETURN_RESOLUTION_STATUSES = new Set(['approved', 'rejected', 'refunded']);
const LEGACY_STATUS_FALLBACKS = new Map([
  ['placed', 'processing'],
  ['cancelled', 'processing'],
  ['shipped', 'in-transit'],
]);

const normaliseItemStatus = (status) => {
  if (!status) {
    return 'processing';
  }

  const lower = String(status).trim().toLowerCase();
  if (MODERN_ITEM_STATUSES.includes(lower)) {
    return lower;
  }

  if (LEGACY_STATUS_FALLBACKS.has(lower)) {
    return LEGACY_STATUS_FALLBACKS.get(lower);
  }

  return 'processing';
};

const SELLER_STATUS_FLAGS = new Set(MODERN_ITEM_STATUSES);
const STATUS_SEQUENCE = [...MODERN_ITEM_STATUSES];
const STATUS_INDEX = STATUS_SEQUENCE.reduce((acc, status, index) => {
  acc[status] = index;
  return acc;
}, {});

const ORDER_NUMBER_PREFIX = 'FS';
const COD_PAYMENT_METHOD = 'Cash on Delivery';
const DEFAULT_COD_MAX_ORDER_AMOUNT = 2500;
const DEFAULT_COD_FEE = 49;
const DEFAULT_COD_CONFIRMATION_MINUTES = 30;
const DEFAULT_COD_AUTO_CANCEL_REASON = 'Auto-canceled because COD confirmation was not completed in time.';
const ORDER_CANCELED_STATUS = 'canceled';
const RECOMMENDATION_FALLBACK_LIMIT = 6;
const ALSO_BOUGHT_FALLBACK_LIMIT = 4;
const MAX_PRODUCT_IMAGES = 6;

const GOAL_CATEGORY_HINTS = [
  {
    keywords: ['muscle', 'strength', 'bulk', 'hypertrophy', 'power', 'gain'],
    categories: ['supplements', 'equipment'],
  },
  {
    keywords: ['weight loss', 'fat loss', 'cardio', 'endurance', 'stamina'],
    categories: ['equipment', 'accessories'],
  },
  {
    keywords: ['flexibility', 'mobility', 'yoga', 'recovery', 'stretch'],
    categories: ['accessories', 'clothing'],
  },
  {
    keywords: ['general fitness', 'wellness', 'health', 'conditioning'],
    categories: ['supplements', 'accessories', 'equipment'],
  },
];

const ensureSellerActive = (user) => {
  if (!user) {
    throw new ApiError(401, 'Sign in to view your seller workspace.');
  }

  if (user.role === 'admin') {
    return;
  }

  if (user.status !== 'active') {
    throw new ApiError(403, 'Your seller account is awaiting admin approval.');
  }
};

const CUSTOMER_ROLES = new Set(['user', 'trainee']);

const ensureMarketplaceBuyerEligible = (user) => {
  if (!user) {
    throw new ApiError(401, 'Sign in to place marketplace orders.');
  }

  if (!CUSTOMER_ROLES.has(user.role)) {
    throw new ApiError(403, 'Only customer accounts can place marketplace orders.');
  }

  if (user.status !== 'active') {
    throw new ApiError(403, 'Activate your account before placing marketplace orders.');
  }
};

const parseBoolean = (value, defaultValue = false) => {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const normalised = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(normalised)) {
      return true;
    }
    if (['false', '0', 'no', 'off'].includes(normalised)) {
      return false;
    }
    return defaultValue;
  }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) {
      return defaultValue;
    }
    if (value === 0) {
      return false;
    }
    return value !== 0;
  }
  return defaultValue;
};

const normalisePinCode = (value) => String(value ?? '').replace(/\D/g, '').trim();

const parseCsvValues = (value) => String(value || '')
  .split(',')
  .map((entry) => entry.trim())
  .filter(Boolean);

const toPositiveNumber = (value, fallback) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return parsed >= 0 ? parsed : fallback;
};

const isCashOnDeliveryMethod = (paymentMethod) =>
  String(paymentMethod || '').trim().toLowerCase() === COD_PAYMENT_METHOD.toLowerCase();

const resolveCodPolicy = () => {
  const allowedPincodesRaw = parseCsvValues(process.env.COD_ALLOWED_PINCODES)
    .map((value) => normalisePinCode(value))
    .filter(Boolean);

  return {
    maxOrderAmount: toPositiveNumber(process.env.COD_MAX_ORDER_AMOUNT, DEFAULT_COD_MAX_ORDER_AMOUNT),
    fee: toPositiveNumber(process.env.COD_FEE, DEFAULT_COD_FEE),
    confirmationMinutes: Math.max(
      1,
      Math.floor(toPositiveNumber(process.env.COD_CONFIRMATION_MINUTES, DEFAULT_COD_CONFIRMATION_MINUTES)),
    ),
    allowedPincodes: new Set(allowedPincodesRaw),
    autoCancelReason: process.env.COD_AUTO_CANCEL_REASON || DEFAULT_COD_AUTO_CANCEL_REASON,
  };
};

const toNumber = (value, fallback) => {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? numericValue : fallback;
};

const toIsoDate = (value) => {
  if (!value) {
    return null;
  }

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return date;
};

const trimText = (value, maxLength) => {
  if (value === undefined || value === null) {
    return undefined;
  }

  const text = String(value).trim();
  if (!text) {
    return '';
  }

  return text.slice(0, maxLength);
};

const normaliseReturnStatus = (value, fallback = 'none') => {
  const lower = String(value || '').trim().toLowerCase();
  return RETURN_STATUSES.includes(lower) ? lower : fallback;
};

const PRODUCT_CATEGORIES = new Set(['supplements', 'equipment', 'clothing', 'accessories']);

const normaliseCategory = (value) => {
  if (typeof value !== 'string') {
    return value;
  }

  const lower = value.trim().toLowerCase();
  if (lower === 'apparel') {
    return 'clothing';
  }
  if (lower === 'nutrition') {
    return 'supplements';
  }
  return lower;
};

const escapeRegex = (value = '') => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const canTransitionStatus = (currentStatus, nextStatus) => {
  const current = normaliseItemStatus(currentStatus);
  const next = normaliseItemStatus(nextStatus);

  if (current === next) {
    return true;
  }

  if (current === 'delivered') {
    return false;
  }

  const currentIndex = STATUS_INDEX[current] ?? -1;
  const nextIndex = STATUS_INDEX[next] ?? -1;

  return nextIndex >= currentIndex && nextIndex !== -1;
};

// Returns an integer discount percentage bounded between 0 and 100.
const computeDiscountPercentage = (mrp, price) => {
  const mrpValue = Number(mrp);
  const priceValue = Number(price);

  if (!Number.isFinite(mrpValue) || mrpValue <= 0) {
    return 0;
  }

  if (!Number.isFinite(priceValue) || priceValue <= 0) {
    return 0;
  }

  if (priceValue >= mrpValue) {
    return 0;
  }

  const discount = Math.round(((mrpValue - priceValue) / mrpValue) * 100);
  return Math.min(100, Math.max(0, discount));
};

const normaliseProductImages = (product) => {
  const images = [];
  const seen = new Set();
  const primaryImage = String(product?.image || '').trim();
  const rawGallery = Array.isArray(product?.images) ? product.images : [];

  [primaryImage, ...rawGallery].forEach((value) => {
    const url = String(value || '').trim();
    if (!url || seen.has(url)) {
      return;
    }

    seen.add(url);
    images.push(url);
  });

  return images;
};

const getPrimaryProductImage = (product) => normaliseProductImages(product)[0] ?? null;

const collectProductUploadFiles = (req) => {
  const files = [];

  if (Array.isArray(req?.files)) {
    files.push(...req.files);
  } else if (req?.files && typeof req.files === 'object') {
    Object.values(req.files).forEach((group) => {
      if (Array.isArray(group)) {
        files.push(...group);
      }
    });
  }

  if (req?.file) {
    files.push(req.file);
  }

  return files.filter(Boolean);
};

const uploadProductImages = async (files = []) => {
  if (!files.length) {
    return [];
  }

  const uploadedImages = await Promise.all(files.map(async (file) => {
    const uploadResult = await uploadOnCloudinary(file.path, {
      folder: 'fitsync/products',
      resourceType: 'image',
    });

    if (!uploadResult?.url) {
      throw new ApiError(500, 'Product image upload failed.');
    }

    return uploadResult;
  }));

  return uploadedImages;
};

const parseRetainedImages = (value) => {
  if (value === undefined) {
    return undefined;
  }

  if (Array.isArray(value)) {
    return value.map((entry) => String(entry || '').trim()).filter(Boolean);
  }

  const raw = String(value || '').trim();
  if (!raw) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((entry) => String(entry || '').trim()).filter(Boolean);
    }
  } catch (_error) {
    // Fall back to comma-separated support below.
  }

  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
};

const applyProductGalleryMetadata = (product, uploadedImages = []) => {
  const gallery = normaliseProductImages(product);

  let metadataMap;
  if (product.metadata instanceof Map) {
    metadataMap = product.metadata;
  } else if (product.metadata && typeof product.metadata === 'object') {
    metadataMap = new Map(Object.entries(product.metadata));
  } else {
    metadataMap = new Map();
  }

  metadataMap.set('galleryImageCount', String(gallery.length));

  const firstUploaded = uploadedImages[0] ?? null;
  if (firstUploaded?.provider) {
    metadataMap.set('imageProvider', firstUploaded.provider);
  }
  if (firstUploaded?.publicId) {
    metadataMap.set('imagePublicId', firstUploaded.publicId);
  }
  if (firstUploaded?.format) {
    metadataMap.set('imageFormat', firstUploaded.format);
  }
  if (firstUploaded?.bytes) {
    metadataMap.set('imageBytes', String(firstUploaded.bytes));
  }
  if (firstUploaded?.width && firstUploaded?.height) {
    metadataMap.set('imageSize', `${firstUploaded.width}x${firstUploaded.height}`);
  }

  product.metadata = metadataMap;
  if (typeof product.markModified === 'function') {
    product.markModified('metadata');
  }
};

const mapProduct = (product) => ({
  id: product._id,
  name: product.name,
  description: product.description,
  price: product.price,
  mrp: product.mrp ?? product.price,
  discountPercentage: computeDiscountPercentage(product.mrp ?? product.price, product.price),
  image: getPrimaryProductImage(product),
  images: normaliseProductImages(product),
  imageCount: normaliseProductImages(product).length,
  category: product.category,
  stock: product.stock,
  status: product.status,
  isPublished: product.isPublished,
  createdAt: product.createdAt,
  updatedAt: product.updatedAt,
});

const resolveSellerName = (sellerDoc) => {
  if (!sellerDoc) {
    return null;
  }

  const fullName = [sellerDoc.firstName, sellerDoc.lastName].filter(Boolean).join(' ').trim();
  return sellerDoc.name ?? (fullName || null) ?? sellerDoc.email ?? null;
};

const findMatchingSellerIds = async (escapedTerm, limit = 30) => {
  const sellerMatches = await User.find({
    $or: [
      { name: { $regex: escapedTerm, $options: 'i' } },
      { firstName: { $regex: escapedTerm, $options: 'i' } },
      { lastName: { $regex: escapedTerm, $options: 'i' } },
      { email: { $regex: escapedTerm, $options: 'i' } },
    ],
  })
    .select('_id')
    .limit(limit)
    .lean();

  return sellerMatches
    .map((seller) => seller?._id)
    .filter(Boolean);
};

const mapCatalogueProduct = (product) => {
  const sellerDoc = product.seller ?? null;

  return {
    id: product._id,
    name: product.name,
    description: product.description,
    price: product.price,
    mrp: product.mrp ?? product.price,
    discountPercentage: computeDiscountPercentage(product.mrp ?? product.price, product.price),
    image: getPrimaryProductImage(product),
    images: normaliseProductImages(product),
    imageCount: normaliseProductImages(product).length,
    category: product.category,
    stock: product.stock,
    status: product.status,
    isPublished: product.isPublished,
    updatedAt: product.updatedAt,
    seller: sellerDoc
      ? {
        id: sellerDoc._id,
        name: resolveSellerName(sellerDoc),
        role: sellerDoc.role ?? null,
      }
      : null,
  };
};

const toIdString = (value) => (value ? value.toString() : null);

const collectProductSalesStats = async (productIds, { recentWindowDays = 30 } = {}) => {
  if (!productIds?.length) {
    return new Map();
  }

  const sinceDate = new Date();
  sinceDate.setDate(sinceDate.getDate() - recentWindowDays);

  const stats = await Order.aggregate([
    { $match: { 'orderItems.product': { $in: productIds } } },
    { $project: { createdAt: 1, orderItems: 1 } },
    { $unwind: '$orderItems' },
    {
      $match: {
        'orderItems.product': { $in: productIds },
        'orderItems.status': 'delivered',
      },
    },
    {
      $group: {
        _id: '$orderItems.product',
        totalSold: { $sum: '$orderItems.quantity' },
        soldLast30Days: {
          $sum: {
            $cond: [{ $gte: ['$createdAt', sinceDate] }, '$orderItems.quantity', 0],
          },
        },
      },
    },
  ]);

  const map = new Map();
  stats.forEach((entry) => {
    map.set(String(entry._id), {
      totalSold: Number(entry.totalSold) || 0,
      soldLast30Days: Number(entry.soldLast30Days) || 0,
    });
  });
  return map;
};

const collectProductReviewStats = async (productIds) => {
  if (!productIds?.length) {
    return new Map();
  }

  const stats = await ProductReview.aggregate([
    { $match: { product: { $in: productIds } } },
    {
      $group: {
        _id: '$product',
        reviewCount: { $sum: 1 },
        averageRating: { $avg: '$rating' },
      },
    },
  ]);

  const map = new Map();
  stats.forEach((entry) => {
    const averageRating = Number(entry.averageRating ?? 0);
    map.set(String(entry._id), {
      reviewCount: Number(entry.reviewCount) || 0,
      averageRating: averageRating > 0 ? Math.round(averageRating * 10) / 10 : 0,
    });
  });
  return map;
};

const shapeMarketplaceProduct = (product, salesStats = {}, reviewStats = {}) => {
  const base = mapCatalogueProduct(product);
  return {
    ...base,
    stats: {
      soldLast30Days: salesStats.soldLast30Days ?? 0,
      totalSold: salesStats.totalSold ?? 0,
      inStock: product.stock > 0 && product.status === 'available',
    },
    reviews: {
      count: reviewStats.reviewCount ?? 0,
      averageRating: reviewStats.averageRating ?? 0,
    },
  };
};

const mapStatusHistory = (entries = []) =>
  (Array.isArray(entries) ? entries : []).map((entry) => ({
    status: normaliseItemStatus(entry?.status),
    note: entry?.note ?? null,
    updatedBy: entry?.updatedBy ?? null,
    updatedAt: entry?.updatedAt ?? null,
  }));

const mapReturnRequest = (returnRequest = {}) => {
  const status = normaliseReturnStatus(returnRequest?.status);

  return {
    status,
    reason: returnRequest?.reason ?? null,
    customerNote: returnRequest?.customerNote ?? null,
    requestedAt: returnRequest?.requestedAt ?? null,
    reviewedAt: returnRequest?.reviewedAt ?? null,
    resolutionNote: returnRequest?.resolutionNote ?? null,
    refundAmount: Number(returnRequest?.refundAmount || 0),
    refundedAt: returnRequest?.refundedAt ?? null,
  };
};

const getItemDeliveredAt = (item) => {
  const deliveredEntry = (item?.statusHistory || [])
    .slice()
    .reverse()
    .find((entry) => normaliseItemStatus(entry?.status) === 'delivered');

  if (deliveredEntry?.updatedAt) {
    return new Date(deliveredEntry.updatedAt);
  }

  if (normaliseItemStatus(item?.status) === 'delivered' && item?.lastStatusAt) {
    return new Date(item.lastStatusAt);
  }

  return null;
};

const getReturnWindowEndsAt = (item) => {
  const deliveredAt = getItemDeliveredAt(item);
  if (!deliveredAt || Number.isNaN(deliveredAt.getTime())) {
    return null;
  }

  return new Date(deliveredAt.getTime() + RETURN_REQUEST_WINDOW_DAYS * 24 * 60 * 60 * 1000);
};

const canCustomerRequestReturn = (item, { now = new Date() } = {}) => {
  const status = normaliseItemStatus(item?.status);
  if (status !== 'delivered') {
    return false;
  }

  const currentReturnStatus = normaliseReturnStatus(item?.returnRequest?.status);
  if (!['none', 'rejected'].includes(currentReturnStatus)) {
    return false;
  }

  const returnWindowEndsAt = getReturnWindowEndsAt(item);
  if (!returnWindowEndsAt) {
    return false;
  }

  return returnWindowEndsAt.getTime() >= now.getTime();
};

const mapBuyerOrderItem = (item, { reviewedSet = new Set(), now = new Date() } = {}) => {
  const productId = item?.product?._id ?? item?.product;
  const status = normaliseItemStatus(item?.status);
  const reviewed = productId ? reviewedSet.has(String(productId)) : false;
  const canReview = Boolean(productId) && status === 'delivered' && !reviewed;
  const returnWindowEndsAt = getReturnWindowEndsAt(item);

  return {
    id: item?._id ?? `${productId ?? 'item'}`,
    productId,
    name: item?.name ?? item?.product?.name ?? 'Marketplace item',
    image: item?.image ?? item?.product?.image ?? null,
    quantity: Number(item?.quantity) || 0,
    price: Number(item?.price) || 0,
    status,
    lastStatusAt: item?.lastStatusAt ?? null,
    statusHistory: mapStatusHistory(item?.statusHistory),
    carrier: item?.carrier ?? null,
    trackingNumber: item?.trackingNumber ?? null,
    estimatedDeliveryAt: item?.estimatedDeliveryAt ?? null,
    returnRequest: mapReturnRequest(item?.returnRequest),
    returnWindowEndsAt,
    canRequestReturn: canCustomerRequestReturn(item, { now }),
    reviewed,
    canReview,
  };
};

const getProductMetadataValue = (product, key) => {
  if (!product?.metadata) {
    return null;
  }

  if (product.metadata instanceof Map) {
    return product.metadata.get(key) ?? null;
  }

  if (typeof product.metadata === 'object') {
    return product.metadata[key] ?? null;
  }

  return null;
};

const buildGoalCategorySignals = (goals = []) => {
  const lowerGoals = (Array.isArray(goals) ? goals : [])
    .map((goal) => String(goal || '').trim().toLowerCase())
    .filter(Boolean);

  const categoryWeights = new Map();

  GOAL_CATEGORY_HINTS.forEach(({ keywords, categories }) => {
    const hasMatch = lowerGoals.some((goal) =>
      keywords.some((keyword) => goal.includes(keyword)),
    );

    if (!hasMatch) {
      return;
    }

    categories.forEach((category, index) => {
      const current = categoryWeights.get(category) ?? 0;
      categoryWeights.set(category, current + Math.max(1, categories.length - index));
    });
  });

  return {
    goals: lowerGoals,
    categoryWeights,
  };
};

const scoreRecommendationCandidate = ({
  product,
  goalSignals,
  purchaseCategoryScores,
  reviewStats,
  salesStats,
}) => {
  const category = normaliseCategory(product?.category);
  const goalWeight = goalSignals.categoryWeights.get(category) ?? 0;
  const purchaseWeight = purchaseCategoryScores.get(category) ?? 0;
  const rating = Number(reviewStats?.averageRating ?? 0);
  const soldLast30Days = Number(salesStats?.soldLast30Days ?? 0);
  const discount = computeDiscountPercentage(product?.mrp ?? product?.price, product?.price);

  let metadataScore = 0;
  const tags = String(getProductMetadataValue(product, 'goalTags') || '').toLowerCase();
  if (tags && goalSignals.goals.some((goal) => tags.includes(goal))) {
    metadataScore += 4;
  }

  return (goalWeight * 10)
    + (purchaseWeight * 6)
    + (rating * 2)
    + Math.min(6, soldLast30Days * 0.35)
    + Math.min(4, discount * 0.15)
    + metadataScore;
};

const buildRecommendationStrategy = ({ goalSignals, purchaseCategoryScores }) => {
  const hasGoals = goalSignals.categoryWeights.size > 0;
  const hasPurchaseHistory = purchaseCategoryScores.size > 0;

  if (hasGoals && hasPurchaseHistory) {
    return 'goals-and-history';
  }
  if (hasPurchaseHistory) {
    return 'purchase-history';
  }
  if (hasGoals) {
    return 'fitness-goals';
  }
  return 'popular-now';
};

const mapBuyerOrder = (order) => {
  const isCanceled = Boolean(order?.isCanceled) || String(order?.status || '').toLowerCase() === ORDER_CANCELED_STATUS;
  const status = isCanceled ? ORDER_CANCELED_STATUS : deriveSellerOrderStatus(order.orderItems || []);
  const paymentMethod = order?.paymentMethod || '';
  const isCod = isCashOnDeliveryMethod(paymentMethod);

  return {
    id: order._id,
    orderNumber: order.orderNumber,
    subtotal: order.subtotal,
    tax: order.tax,
    shippingCost: order.shippingCost,
    codFee: Number(order.codFee || 0),
    total: order.total,
    status,
    paymentMethod: paymentMethod || COD_PAYMENT_METHOD,
    createdAt: order.createdAt,
    items: (order.orderItems || []).map((item) => mapBuyerOrderItem(item)),
    shippingAddress: order.shippingAddress,
    cod: isCod
      ? {
        isConfirmed: Boolean(order.cod?.isConfirmed),
        confirmationDeadline: order.cod?.confirmationDeadline ?? null,
        confirmedAt: order.cod?.confirmedAt ?? null,
      }
      : null,
  };
};

const generateOrderNumber = async () => {
  const now = new Date();
  const year = now.getFullYear().toString().slice(-2);
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const randomDigits = Math.floor(1000 + Math.random() * 9000);
    const candidate = `${ORDER_NUMBER_PREFIX}-${year}${month}${day}-${randomDigits}`;
    // eslint-disable-next-line no-await-in-loop
    const existing = await Order.exists({ orderNumber: candidate });
    if (!existing) {
      return candidate;
    }
  }

  return `${ORDER_NUMBER_PREFIX}-${Date.now()}`;
};

export const listMarketplaceCatalogue = asyncHandler(async (req, res) => {
  const {
    search,
    category,
    minPrice,
    maxPrice,
    inStock,
    sort = 'featured',
    page = 1,
    pageSize = 24,
  } = req.query ?? {};

  const filters = { isPublished: true };

  if (category && category !== 'all') {
    filters.category = normaliseCategory(category);
  }

  if (parseBoolean(inStock, false)) {
    filters.status = 'available';
    filters.stock = { $gt: 0 };
  }

  const minPriceValue = minPrice !== undefined ? toNumber(minPrice, NaN) : NaN;
  const maxPriceValue = maxPrice !== undefined ? toNumber(maxPrice, NaN) : NaN;

  if (Number.isFinite(minPriceValue) && minPriceValue >= 0) {
    filters.price = { ...(filters.price ?? {}), $gte: minPriceValue };
  }
  if (Number.isFinite(maxPriceValue) && maxPriceValue >= 0) {
    filters.price = { ...(filters.price ?? {}), $lte: maxPriceValue };
  }

  if (search && search.trim()) {
    const searchTerm = search.trim();
    const term = escapeRegex(searchTerm);
    const matchingSellerIds = searchTerm.length >= 2 ? await findMatchingSellerIds(term) : [];
    const searchClauses = [
      { name: { $regex: term, $options: 'i' } },
      { description: { $regex: term, $options: 'i' } },
    ];

    if (matchingSellerIds.length) {
      searchClauses.push({ seller: { $in: matchingSellerIds } });
    }

    filters.$or = searchClauses;
  }

  const resolvedPageSize = Math.min(Math.max(Number(pageSize) || 24, 6), 60);
  const resolvedPage = Math.max(Number(page) || 1, 1);
  const skip = (resolvedPage - 1) * resolvedPageSize;

  let sortStage = { updatedAt: -1 };
  if (sort === 'priceLow') {
    sortStage = { price: 1 };
  } else if (sort === 'priceHigh') {
    sortStage = { price: -1 };
  } else if (sort === 'newest') {
    sortStage = { createdAt: -1 };
  }

  const baseQuery = Product.find(filters)
    .populate({ path: 'seller', select: 'name firstName lastName email role' })
    .sort(sortStage)
    .skip(skip)
    .limit(resolvedPageSize)
    .lean();

  const [products, total] = await Promise.all([
    baseQuery,
    Product.countDocuments(filters),
  ]);

  const productIds = products.map((product) => product._id);
  const [salesStats, reviewStats] = await Promise.all([
    collectProductSalesStats(productIds),
    collectProductReviewStats(productIds),
  ]);

  const enriched = products.map((product) => {
    const key = String(product._id);
    return shapeMarketplaceProduct(product, salesStats.get(key), reviewStats.get(key));
  });

  return res
    .status(200)
    .json(new ApiResponse(200, {
      products: enriched,
      pagination: {
        page: resolvedPage,
        pageSize: resolvedPageSize,
        total,
        totalPages: Math.ceil(total / resolvedPageSize) || 0,
      },
    }, 'Marketplace catalogue fetched successfully'));
});

export const listMarketplaceSuggestions = asyncHandler(async (req, res) => {
  const query = String(req.query?.query ?? req.query?.search ?? '').trim();
  const requestedLimit = Number(req.query?.limit);
  const limit = Math.min(Math.max(Number.isFinite(requestedLimit) ? Math.floor(requestedLimit) : 8, 1), 12);

  if (query.length < 2) {
    return res
      .status(200)
      .json(new ApiResponse(200, { suggestions: [] }, 'Marketplace suggestions fetched successfully'));
  }

  const term = escapeRegex(query);
  const lowerQuery = query.toLowerCase();

  const candidates = await Product.find({
    isPublished: true,
    name: { $regex: term, $options: 'i' },
  })
    .select('name')
    .sort({ updatedAt: -1 })
    .limit(Math.max(limit * 4, 20))
    .lean();

  const seen = new Set();
  const prefixMatches = [];
  const containsMatches = [];

  const pushSuggestion = (value) => {
    const text = String(value || '').trim();
    if (!text) {
      return;
    }

    const lower = text.toLowerCase();
    if (!lower.includes(lowerQuery) || seen.has(lower)) {
      return;
    }

    seen.add(lower);
    if (lower.startsWith(lowerQuery)) {
      prefixMatches.push(text);
      return;
    }
    containsMatches.push(text);
  };

  candidates.forEach((product) => {
    pushSuggestion(product?.name);
  });

  const suggestions = [...prefixMatches, ...containsMatches].slice(0, limit);

  return res
    .status(200)
    .json(new ApiResponse(200, { suggestions }, 'Marketplace suggestions fetched successfully'));
});

export const getMarketplaceProduct = asyncHandler(async (req, res) => {
  const productId = toObjectId(req.params.productId, 'Product id');

  const product = await Product.findOne({ _id: productId, isPublished: true })
    .populate({ path: 'seller', select: 'name firstName lastName email role profilePicture' })
    .lean();

  if (!product) {
    throw new ApiError(404, 'Product not found');
  }

  const key = String(product._id);
  const [salesStats, reviewStats, reviewItems] = await Promise.all([
    collectProductSalesStats([product._id]),
    collectProductReviewStats([product._id]),
    ProductReview.find({ product: productId })
      .sort({ createdAt: -1 })
      .limit(12)
      .populate({ path: 'user', select: 'name profilePicture role' })
      .lean(),
  ]);

  const shaped = shapeMarketplaceProduct(product, salesStats.get(key), reviewStats.get(key));

  const reviewPayload = reviewItems.map((review) => ({
    id: review._id,
    rating: review.rating,
    title: review.title || null,
    comment: review.comment || '',
    createdAt: review.createdAt,
    isVerifiedPurchase: review.isVerifiedPurchase,
    user: review.user
      ? {
          id: review.user._id,
          name: review.user.name,
          avatar: review.user.profilePicture ?? null,
          role: review.user.role ?? null,
        }
      : null,
  }));

  const productPayload = {
    ...shaped,
    reviews: {
      ...shaped.reviews,
      items: reviewPayload,
    },
  };

  return res
    .status(200)
    .json(new ApiResponse(200, { product: productPayload }, 'Marketplace product fetched successfully'));
});

export const getMarketplaceAlsoBought = asyncHandler(async (req, res) => {
  const productId = toObjectId(req.params.productId, 'Product id');
  const requestedLimit = Number(req.query?.limit);
  const limit = Math.min(
    Math.max(Number.isFinite(requestedLimit) ? Math.floor(requestedLimit) : ALSO_BOUGHT_FALLBACK_LIMIT, 2),
    8,
  );

  const product = await Product.findOne({ _id: productId, isPublished: true })
    .select('_id category')
    .lean();

  if (!product) {
    throw new ApiError(404, 'Product not found');
  }

  const coPurchaseRows = await Order.aggregate([
    {
      $match: {
        isCanceled: false,
        'orderItems.product': productId,
      },
    },
    { $unwind: '$orderItems' },
    {
      $match: {
        'orderItems.product': { $ne: productId },
        'orderItems.status': 'delivered',
      },
    },
    {
      $group: {
        _id: '$orderItems.product',
        sharedOrders: { $addToSet: '$_id' },
        sharedQuantity: { $sum: '$orderItems.quantity' },
      },
    },
    {
      $project: {
        sharedOrderCount: { $size: '$sharedOrders' },
        sharedQuantity: 1,
      },
    },
    {
      $sort: {
        sharedOrderCount: -1,
        sharedQuantity: -1,
      },
    },
    {
      $limit: Math.max(limit * 4, 12),
    },
  ]);

  const coPurchaseIds = coPurchaseRows.map((entry) => entry._id);
  const coPurchaseMeta = new Map(
    coPurchaseRows.map((entry) => [
      String(entry._id),
      {
        sharedOrderCount: Number(entry.sharedOrderCount) || 0,
        sharedQuantity: Number(entry.sharedQuantity) || 0,
      },
    ]),
  );

  const availableFilter = {
    isPublished: true,
    status: 'available',
    stock: { $gt: 0 },
  };

  const purchasedTogetherDocs = coPurchaseIds.length
    ? await Product.find({
      ...availableFilter,
      _id: { $in: coPurchaseIds, $ne: productId },
    })
      .populate({ path: 'seller', select: 'name firstName lastName email role' })
      .lean()
    : [];

  const purchasedTogetherById = new Map(
    purchasedTogetherDocs.map((doc) => [String(doc._id), doc]),
  );

  const rankedPurchasedTogether = coPurchaseIds
    .map((id) => purchasedTogetherById.get(String(id)))
    .filter(Boolean)
    .slice(0, limit);

  const excludeProductIds = new Set([
    String(productId),
    ...rankedPurchasedTogether.map((item) => String(item._id)),
  ]);

  let fallbackDocs = [];
  if (rankedPurchasedTogether.length < limit) {
    const preferredCategoryDocs = product.category
      ? await Product.find({
        ...availableFilter,
        category: product.category,
        _id: { $nin: Array.from(excludeProductIds) },
      })
        .populate({ path: 'seller', select: 'name firstName lastName email role' })
        .sort({ updatedAt: -1 })
        .limit(Math.max((limit - rankedPurchasedTogether.length) * 4, 10))
        .lean()
      : [];

    preferredCategoryDocs.forEach((doc) => excludeProductIds.add(String(doc._id)));

    if (preferredCategoryDocs.length >= limit - rankedPurchasedTogether.length) {
      fallbackDocs = preferredCategoryDocs;
    } else {
      const broaderFallbackDocs = await Product.find({
        ...availableFilter,
        _id: { $nin: Array.from(excludeProductIds) },
      })
        .populate({ path: 'seller', select: 'name firstName lastName email role' })
        .sort({ updatedAt: -1 })
        .limit(Math.max((limit - rankedPurchasedTogether.length - preferredCategoryDocs.length) * 4, 10))
        .lean();

      fallbackDocs = [...preferredCategoryDocs, ...broaderFallbackDocs];
    }
  }

  const displayedProducts = [...rankedPurchasedTogether, ...fallbackDocs].slice(0, limit);
  const displayedIds = displayedProducts.map((entry) => entry._id);
  const [salesStats, reviewStats] = await Promise.all([
    collectProductSalesStats(displayedIds),
    collectProductReviewStats(displayedIds),
  ]);

  const products = displayedProducts.map((entry) => {
    const key = String(entry._id);
    const base = shapeMarketplaceProduct(
      entry,
      salesStats.get(key),
      reviewStats.get(key),
    );
    const pairing = coPurchaseMeta.get(key);

    return {
      ...base,
      alsoBought: pairing
        ? {
          source: 'co-purchase',
          sharedOrderCount: pairing.sharedOrderCount,
          sharedQuantity: pairing.sharedQuantity,
        }
        : {
          source: product.category && entry.category === product.category ? 'same-category' : 'fallback',
          sharedOrderCount: 0,
          sharedQuantity: 0,
        },
    };
  });

  const strategy = rankedPurchasedTogether.length
    ? (products.length > rankedPurchasedTogether.length ? 'co-purchase-plus-fallback' : 'co-purchase')
    : (product.category ? 'same-category' : 'fallback');

  return res.status(200).json(
    new ApiResponse(200, { products, strategy }, 'Buyers also bought products fetched successfully.'),
  );
});

export const getMarketplaceRecommendations = asyncHandler(async (req, res) => {
  ensureMarketplaceBuyerEligible(req.user);

  const userId = req.user?._id;
  const requestedLimit = Number(req.query?.limit);
  const limit = Math.min(
    Math.max(Number.isFinite(requestedLimit) ? Math.floor(requestedLimit) : RECOMMENDATION_FALLBACK_LIMIT, 3),
    12,
  );

  const [user, orders] = await Promise.all([
    User.findById(userId)
      .select('fitnessGoals')
      .lean(),
    Order.find({ user: userId, isCanceled: false })
      .select('orderItems')
      .populate({ path: 'orderItems.product', select: 'category' })
      .lean(),
  ]);

  const goalSignals = buildGoalCategorySignals(user?.fitnessGoals ?? []);
  const purchaseCategoryScores = new Map();
  const purchasedProductIds = new Set();

  orders.forEach((order) => {
    (order.orderItems || []).forEach((item) => {
      if (normaliseItemStatus(item?.status) !== 'delivered') {
        return;
      }

      const productId = toIdString(item?.product?._id ?? item?.product);
      const category = normaliseCategory(item?.product?.category);
      const quantity = Math.max(1, Number(item?.quantity) || 1);

      if (productId) {
        purchasedProductIds.add(productId);
      }

      if (category) {
        const current = purchaseCategoryScores.get(category) ?? 0;
        purchaseCategoryScores.set(category, current + quantity);
      }
    });
  });

  const strategy = buildRecommendationStrategy({ goalSignals, purchaseCategoryScores });
  const interestCategories = new Set([
    ...goalSignals.categoryWeights.keys(),
    ...purchaseCategoryScores.keys(),
  ]);

  const baseFilters = {
    isPublished: true,
    status: 'available',
    stock: { $gt: 0 },
  };

  const filteredCategoryQuery = interestCategories.size
    ? Product.find({
      ...baseFilters,
      category: { $in: Array.from(interestCategories) },
    })
      .populate({ path: 'seller', select: 'name firstName lastName email role' })
      .sort({ updatedAt: -1 })
      .limit(Math.max(limit * 6, 24))
      .lean()
    : Promise.resolve([]);

  const fallbackQuery = Product.find(baseFilters)
    .populate({ path: 'seller', select: 'name firstName lastName email role' })
    .sort({ updatedAt: -1 })
    .limit(Math.max(limit * 8, 36))
    .lean();

  const [categoryCandidates, fallbackCandidates] = await Promise.all([
    filteredCategoryQuery,
    fallbackQuery,
  ]);

  const seenProductIds = new Set();
  const candidatePool = [...categoryCandidates, ...fallbackCandidates].filter((product) => {
    const id = toIdString(product?._id);
    if (!id || seenProductIds.has(id) || purchasedProductIds.has(id)) {
      return false;
    }

    seenProductIds.add(id);
    return true;
  });

  const candidateIds = candidatePool.map((product) => product._id);
  const [salesStats, reviewStats] = await Promise.all([
    collectProductSalesStats(candidateIds),
    collectProductReviewStats(candidateIds),
  ]);

  const rankedProducts = candidatePool
    .map((product) => {
      const key = String(product._id);
      const sales = salesStats.get(key) ?? {};
      const reviews = reviewStats.get(key) ?? {};

      return {
        product,
        score: scoreRecommendationCandidate({
          product,
          goalSignals,
          purchaseCategoryScores,
          reviewStats: reviews,
          salesStats: sales,
        }),
        sales,
        reviews,
      };
    })
    .sort((left, right) => right.score - left.score || new Date(right.product.updatedAt) - new Date(left.product.updatedAt))
    .slice(0, limit)
    .map(({ product, sales, reviews }) => shapeMarketplaceProduct(product, sales, reviews));

  return res.status(200).json(
    new ApiResponse(200, {
      products: rankedProducts,
      strategy,
      signals: {
        fitnessGoals: goalSignals.goals,
        purchaseCategories: Array.from(purchaseCategoryScores.entries())
          .sort((left, right) => right[1] - left[1])
          .map(([category]) => category),
      },
    }, 'Marketplace recommendations fetched successfully.'),
  );
});

export const createMarketplaceOrder = asyncHandler(async (req, res) => {
  ensureMarketplaceBuyerEligible(req.user);

  const userId = req.user?._id;
  const { items, shippingAddress, paymentMethod = COD_PAYMENT_METHOD } = req.body ?? {};
  const paymentMethodLabel = String(paymentMethod || COD_PAYMENT_METHOD).trim() || COD_PAYMENT_METHOD;
  const isCodOrder = isCashOnDeliveryMethod(paymentMethodLabel);
  const codPolicy = resolveCodPolicy();

  if (!userId) {
    throw new ApiError(401, 'You must be signed in to place an order.');
  }

  if (!Array.isArray(items) || !items.length) {
    throw new ApiError(400, 'Select at least one product to place an order.');
  }

  const preparedItems = items.map((item, index) => {
    const quantity = Number(item?.quantity ?? 0);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new ApiError(400, `Quantity for item ${index + 1} is invalid.`);
    }

    return {
      productId: toObjectId(item?.productId ?? item?.id, 'Product id'),
      quantity,
    };
  });

  const productIds = preparedItems.map((item) => item.productId);

  const products = await Product.find({ _id: { $in: productIds } });

  if (!products.length) {
    throw new ApiError(404, 'Selected products could not be found.');
  }

  const productMap = new Map(products.map((product) => [String(product._id), product]));

  const initialStatusTimestamp = new Date();

  const orderItems = preparedItems.map(({ productId, quantity }) => {
    const product = productMap.get(String(productId));

    if (!product) {
      throw new ApiError(404, 'One or more products are no longer available.');
    }

    if (!product.isPublished || product.status !== 'available' || product.stock <= 0) {
      throw new ApiError(400, `${product.name} is currently unavailable.`);
    }

    if (quantity > product.stock) {
      throw new ApiError(400, `Only ${product.stock} units of ${product.name} are available right now.`);
    }

    return {
      seller: product.seller ?? undefined,
      product: product._id,
      name: product.name,
      quantity,
      price: product.price,
      image: product.image,
      status: 'processing',
      lastStatusAt: initialStatusTimestamp,
      statusHistory: [{
        status: 'processing',
        note: null,
        updatedBy: null,
        updatedAt: initialStatusTimestamp,
      }],
    };
  });

  const requiredAddressFields = ['firstName', 'lastName', 'email', 'phone', 'address', 'city', 'state', 'zipCode'];

  if (!shippingAddress || requiredAddressFields.some((field) => !shippingAddress[field])) {
    throw new ApiError(400, 'Please provide a complete shipping address.');
  }
  const shippingPinCode = normalisePinCode(shippingAddress.zipCode);

  if (isCodOrder && codPolicy.allowedPincodes.size && !codPolicy.allowedPincodes.has(shippingPinCode)) {
    throw new ApiError(400, 'Cash on Delivery is unavailable for this PIN code.');
  }

  const subtotal = orderItems.reduce((sum, item) => sum + (item.price || 0) * (item.quantity || 0), 0);
  if (isCodOrder && subtotal > codPolicy.maxOrderAmount) {
    throw new ApiError(400, `Cash on Delivery is available up to INR ${codPolicy.maxOrderAmount} per order.`);
  }

  const tax = 0;
  const shippingCost = 0;
  const codFee = isCodOrder ? codPolicy.fee : 0;
  const total = subtotal + tax + shippingCost + codFee;

  const orderNumber = await generateOrderNumber();
  const codConfirmationDeadline = isCodOrder
    ? new Date(Date.now() + codPolicy.confirmationMinutes * 60 * 1000)
    : null;

  const order = await Order.create({
    user: userId,
    orderItems,
    shippingAddress,
    paymentMethod: paymentMethodLabel,
    subtotal,
    tax,
    shippingCost,
    codFee,
    total,
    orderNumber,
    cod: isCodOrder
      ? {
        isConfirmed: false,
        confirmationDeadline: codConfirmationDeadline,
      }
      : undefined,
  });

  await Promise.all(orderItems.map(async (item) => {
    const product = productMap.get(String(item.product));
    if (!product) {
      return;
    }

    const updatedStock = Math.max(0, (product.stock || 0) - item.quantity);
    product.stock = updatedStock;
    if (updatedStock === 0) {
      product.status = 'out-of-stock';
    }
    await product.save();
  }));

  const populated = await Order.findById(order._id)
    .populate({
      path: 'orderItems.product',
      select: 'name image',
    })
    .lean();

  return res
    .status(201)
    .json(new ApiResponse(201, { order: mapBuyerOrder(populated) }, 'Order placed successfully'));
});

const restoreOrderStock = async (order) => {
  const restoreOps = (order.orderItems || []).map(async (item) => {
    const quantity = Number(item?.quantity ?? 0);
    const productId = item?.product?._id ?? item?.product;

    if (!productId || !Number.isFinite(quantity) || quantity <= 0) {
      return;
    }

    await Product.updateOne(
      { _id: productId },
      { $inc: { stock: quantity } },
    );

    await Product.updateOne(
      { _id: productId, stock: { $gt: 0 }, status: 'out-of-stock' },
      { $set: { status: 'available' } },
    );
  });

  await Promise.all(restoreOps);
};

const restoreSingleOrderItemStock = async (item) => {
  const quantity = Number(item?.quantity ?? 0);
  const productId = item?.product?._id ?? item?.product;

  if (!productId || !Number.isFinite(quantity) || quantity <= 0) {
    return;
  }

  await Product.updateOne(
    { _id: productId },
    { $inc: { stock: quantity } },
  );

  await Product.updateOne(
    { _id: productId, stock: { $gt: 0 }, status: 'out-of-stock' },
    { $set: { status: 'available' } },
  );
};

const createRefundRevenueAdjustments = async ({
  order,
  sellerId,
  item,
  refundedAt = new Date(),
}) => {
  const grossAmount = (Number(item?.price) || 0) * (Number(item?.quantity) || 0);
  if (grossAmount <= 0) {
    return {
      grossAmount: 0,
      sellerAdjustment: 0,
      adminAdjustment: 0,
    };
  }

  const sellerAdjustment = Math.round(grossAmount * SELLER_PAYOUT_RATE);
  const adminAdjustment = grossAmount - sellerAdjustment;
  const metadataEntries = [
    ['orderId', String(order._id)],
    ['orderNumber', String(order.orderNumber ?? '')],
    ['sellerId', String(sellerId)],
    ['itemId', String(item._id)],
    ['grossAmount', String(grossAmount)],
    ['refundedAt', refundedAt.toISOString()],
  ];

  const sellerRevenuePromise = sellerAdjustment > 0
    ? Revenue.create({
      order: order._id,
      amount: -sellerAdjustment,
      user: sellerId,
      type: 'seller',
      description: `Refund adjustment for order ${order.orderNumber ?? order._id} item ${item.name ?? ''}`.trim(),
      metadata: new Map([
        ...metadataEntries,
        ['kind', 'refund-adjustment'],
      ]),
    })
    : Promise.resolve(null);

  const adminRevenuePromise = adminAdjustment > 0
    ? Revenue.create({
      order: order._id,
      amount: -adminAdjustment,
      user: null,
      type: 'refund',
      description: `Marketplace refund recorded for order ${order.orderNumber ?? order._id}`,
      metadata: new Map([
        ...metadataEntries,
        ['sellerAdjustment', String(sellerAdjustment)],
        ['kind', 'refund-adjustment'],
      ]),
    })
    : Promise.resolve(null);

  await Promise.all([sellerRevenuePromise, adminRevenuePromise]);

  return {
    grossAmount,
    sellerAdjustment,
    adminAdjustment,
  };
};

const cancelCodOrder = async (order, reason, canceledAt = new Date()) => {
  if (!order || order.isCanceled) {
    return order;
  }

  await restoreOrderStock(order);

  order.isCanceled = true;
  order.status = ORDER_CANCELED_STATUS;
  order.canceledAt = canceledAt;
  order.cancelReason = reason;
  order.cod = {
    ...(order.cod || {}),
    isConfirmed: false,
    autoCanceledAt: canceledAt,
    autoCancelReason: reason,
  };

  await order.save();
  return order;
};

export const confirmCashOnDeliveryOrder = asyncHandler(async (req, res) => {
  ensureMarketplaceBuyerEligible(req.user);

  const orderId = toObjectId(req.params.orderId, 'Order id');
  const order = await Order.findOne({
    _id: orderId,
    user: req.user._id,
    paymentMethod: COD_PAYMENT_METHOD,
  });

  if (!order) {
    throw new ApiError(404, 'COD order not found.');
  }
  if (order.isCanceled || String(order.status || '').toLowerCase() === ORDER_CANCELED_STATUS) {
    throw new ApiError(409, 'This COD order is canceled and cannot be confirmed.');
  }
  if (order.cod?.isConfirmed) {
    const populatedExisting = await Order.findById(order._id)
      .populate({ path: 'orderItems.product', select: 'name image' })
      .lean();
    return res.status(200).json(
      new ApiResponse(200, { order: mapBuyerOrder(populatedExisting) }, 'COD order is already confirmed.'),
    );
  }

  const now = new Date();
  if (order.cod?.confirmationDeadline && new Date(order.cod.confirmationDeadline).getTime() < now.getTime()) {
    const canceledOrder = await cancelCodOrder(order, resolveCodPolicy().autoCancelReason, now);
    const populatedCanceled = await Order.findById(canceledOrder._id)
      .populate({ path: 'orderItems.product', select: 'name image' })
      .lean();

    throw new ApiError(409, `COD confirmation window expired. Order ${populatedCanceled?.orderNumber ?? ''} was canceled.`.trim());
  }

  order.cod = {
    ...(order.cod || {}),
    isConfirmed: true,
    confirmedAt: now,
  };
  await order.save();

  const populated = await Order.findById(order._id)
    .populate({ path: 'orderItems.product', select: 'name image' })
    .lean();

  return res.status(200).json(
    new ApiResponse(200, { order: mapBuyerOrder(populated) }, 'COD order confirmed successfully.'),
  );
});

export const autoCancelUnconfirmedCodOrders = async ({ limit = 100 } = {}) => {
  const codPolicy = resolveCodPolicy();
  const now = new Date();

  const orders = await Order.find({
    paymentMethod: COD_PAYMENT_METHOD,
    isCanceled: false,
    'cod.isConfirmed': false,
    'cod.confirmationDeadline': { $lte: now },
  })
    .sort({ 'cod.confirmationDeadline': 1 })
    .limit(limit);

  let canceledCount = 0;
  for (const order of orders) {
    // eslint-disable-next-line no-await-in-loop
    await cancelCodOrder(order, codPolicy.autoCancelReason, now);
    canceledCount += 1;
  }

  return {
    scanned: orders.length,
    canceled: canceledCount,
  };
};

export const getMarketplaceReviewEligibility = asyncHandler(async (req, res) => {
  ensureMarketplaceBuyerEligible(req.user);

  const userId = req.user?._id;
  const productId = toObjectId(req.params.productId, 'Product id');

  const [productExists, existingReview, orders] = await Promise.all([
    Product.exists({ _id: productId, isPublished: true }),
    ProductReview.findOne({ product: productId, user: userId })
      .select('_id rating title comment createdAt updatedAt order isVerifiedPurchase')
      .lean(),
    Order.find({
      user: userId,
      isCanceled: false,
      'orderItems.product': productId,
    })
      .select('_id orderItems createdAt updatedAt')
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  if (!productExists) {
    throw new ApiError(404, 'Product not found.');
  }

  let purchased = false;
  let delivered = false;
  let reviewOrderId = toIdString(existingReview?.order);
  let deliveredAt = null;

  for (const order of orders) {
    for (const item of order.orderItems || []) {
      const itemProductId = item?.product?._id ?? item?.product;
      if (!itemProductId || String(itemProductId) !== String(productId)) {
        continue;
      }

      purchased = true;

      if (normaliseItemStatus(item?.status) !== 'delivered') {
        continue;
      }

      delivered = true;
      reviewOrderId = reviewOrderId ?? toIdString(order._id);
      deliveredAt = deliveredAt ?? getItemDeliveredAt(item) ?? order.updatedAt ?? order.createdAt ?? null;
      break;
    }

    if (delivered) {
      break;
    }
  }

  const reviewed = Boolean(existingReview);
  if (reviewed) {
    purchased = true;
    delivered = true;
  }

  let message = 'Buy and receive this item to leave a verified review.';
  if (reviewed) {
    message = 'Your verified review is already live.';
  } else if (delivered && reviewOrderId) {
    message = 'You can now review this delivered purchase.';
  } else if (purchased) {
    message = 'You can review this item once it has been delivered.';
  }

  const review = existingReview
    ? {
      id: existingReview._id,
      rating: existingReview.rating,
      title: existingReview.title || '',
      comment: existingReview.comment || '',
      createdAt: existingReview.createdAt ?? null,
      updatedAt: existingReview.updatedAt ?? null,
      isVerifiedPurchase: existingReview.isVerifiedPurchase !== false,
      orderId: toIdString(existingReview.order),
    }
    : null;

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        eligible: Boolean(delivered && reviewOrderId && !reviewed),
        purchased,
        delivered,
        reviewed,
        reviewOrderId,
        deliveredAt,
        review,
        message,
      },
      'Marketplace review eligibility fetched successfully.',
    ),
  );
});

export const createMarketplaceProductReview = asyncHandler(async (req, res) => {
  ensureMarketplaceBuyerEligible(req.user);

  const userId = req.user?._id;
  const productId = toObjectId(req.params.productId, 'Product id');
  const {
    orderId,
    rating,
    title,
    comment,
  } = req.body ?? {};

  if (!orderId) {
    throw new ApiError(400, 'A delivered order is required to submit a review.');
  }

  const ratingValue = Number(rating);
  if (!Number.isFinite(ratingValue) || ratingValue < 1 || ratingValue > 5) {
    throw new ApiError(400, 'Rating must be between 1 and 5 stars.');
  }
  const resolvedRating = Math.min(5, Math.max(1, Math.round(ratingValue)));

  const resolvedTitle = title ? String(title).trim().slice(0, 120) : '';
  const resolvedComment = comment ? String(comment).trim().slice(0, 1000) : '';
  const trimmedTitle = resolvedTitle || undefined;
  const trimmedComment = resolvedComment || undefined;

  const orderObjectId = toObjectId(orderId, 'Order id');

  const productExists = await Product.exists({ _id: productId });
  if (!productExists) {
    throw new ApiError(404, 'Product not found.');
  }

  const order = await Order.findOne({ _id: orderObjectId, user: userId, 'orderItems.product': productId }).lean();

  if (!order) {
    throw new ApiError(400, 'We could not find this product in your order history.');
  }

  const matchingItem = (order.orderItems || []).find((item) => {
    const itemProductId = item.product?._id ?? item.product;
    return itemProductId && String(itemProductId) === String(productId);
  });

  if (!matchingItem) {
    throw new ApiError(400, 'This item is not part of the selected order.');
  }

  const normalisedStatus = normaliseItemStatus(matchingItem.status);
  if (normalisedStatus !== 'delivered') {
    throw new ApiError(400, 'You can only review items after they are delivered.');
  }

  const review = await ProductReview.findOneAndUpdate(
    { product: productId, user: userId },
    {
      $set: {
        rating: resolvedRating,
        title: trimmedTitle,
        comment: trimmedComment,
        order: order._id,
        isVerifiedPurchase: true,
      },
      $setOnInsert: {
        product: productId,
        user: userId,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  return res
    .status(201)
    .json(new ApiResponse(201, { reviewId: review._id }, 'Review submitted successfully.'));
});

export const requestMarketplaceOrderReturn = asyncHandler(async (req, res) => {
  ensureMarketplaceBuyerEligible(req.user);

  const orderId = toObjectId(req.params.orderId, 'Order id');
  const itemId = String(req.params.itemId || '').trim();
  const reason = trimText(req.body?.reason, 160);
  const customerNote = trimText(req.body?.note, 500);

  if (!itemId) {
    throw new ApiError(400, 'Order item id is required.');
  }

  if (!reason) {
    throw new ApiError(400, 'Please tell us why you want to return this item.');
  }

  const order = await Order.findOne({
    _id: orderId,
    user: req.user?._id,
  });

  if (!order) {
    throw new ApiError(404, 'Order not found.');
  }

  if (order.isCanceled || String(order.status || '').toLowerCase() === ORDER_CANCELED_STATUS) {
    throw new ApiError(409, 'Canceled orders cannot be returned.');
  }

  const item = (order.orderItems || []).find((candidate) => toIdString(candidate?._id) === itemId);
  if (!item) {
    throw new ApiError(404, 'Order item not found.');
  }

  if (!canCustomerRequestReturn(item)) {
    const currentReturnStatus = normaliseReturnStatus(item?.returnRequest?.status);
    if (currentReturnStatus !== 'none' && currentReturnStatus !== 'rejected') {
      throw new ApiError(409, 'A return request already exists for this item.');
    }

    throw new ApiError(400, `Return requests are available for ${RETURN_REQUEST_WINDOW_DAYS} days after delivery.`);
  }

  item.returnRequest = {
    ...(item.returnRequest || {}),
    status: 'requested',
    reason,
    customerNote: customerNote || '',
    requestedAt: new Date(),
    requestedBy: req.user?._id,
    reviewedAt: undefined,
    reviewedBy: undefined,
    resolutionNote: undefined,
    refundAmount: 0,
    refundedAt: undefined,
  };

  await order.save();

  const populated = await Order.findById(order._id)
    .populate({ path: 'orderItems.product', select: 'name image' })
    .lean();

  return res.status(200).json(
    new ApiResponse(200, { order: mapBuyerOrder(populated) }, 'Return request submitted successfully.'),
  );
});

export const listSellerProducts = asyncHandler(async (req, res) => {
  ensureSellerActive(req.user);

  const products = await Product.find({ seller: req.user._id })
    .sort({ updatedAt: -1 })
    .lean();

  return res
    .status(200)
    .json(new ApiResponse(200, { products: products.map(mapProduct) }, 'Products fetched successfully'));
});

export const createSellerProduct = asyncHandler(async (req, res) => {
  ensureSellerActive(req.user);

  const {
    name,
    description,
    price,
    mrp,
    category,
    stock,
    status = 'available',
    isPublished,
  } = req.body ?? {};

  if (!name || !description || mrp === undefined || mrp === null || !category) {
    throw new ApiError(400, 'Name, description, MRP, and category are required.');
  }

  const mrpValue = toNumber(mrp, NaN);
  if (!Number.isFinite(mrpValue) || mrpValue <= 0) {
    throw new ApiError(400, 'MRP must be a valid amount.');
  }

  let priceValue = price === undefined || price === null || price === '' ? mrpValue : toNumber(price, NaN);
  if (!Number.isFinite(priceValue) || priceValue <= 0) {
    priceValue = mrpValue;
  }
  if (priceValue > mrpValue) {
    priceValue = mrpValue;
  }

  const rawStockValue = toNumber(stock, NaN);
  const stockValue = Number.isFinite(rawStockValue) ? Math.floor(rawStockValue) : NaN;
  if (!Number.isFinite(stockValue) || stockValue < 0) {
    throw new ApiError(400, 'Stock must be a non-negative integer.');
  }

  const categoryValue = normaliseCategory(category);
  if (!PRODUCT_CATEGORIES.has(categoryValue)) {
    throw new ApiError(400, 'Product category is invalid.');
  }

  const statusValue = ['available', 'out-of-stock'].includes(String(status).toLowerCase())
    ? String(status).toLowerCase()
    : 'available';
  const publishFlag = parseBoolean(isPublished, false);

  const imageFiles = collectProductUploadFiles(req);
  if (!imageFiles.length) {
    throw new ApiError(400, 'Upload at least one product image to list this item.');
  }

  if (imageFiles.length > MAX_PRODUCT_IMAGES) {
    throw new ApiError(400, `You can upload up to ${MAX_PRODUCT_IMAGES} product images.`);
  }

  let uploadedImages;
  try {
    uploadedImages = await uploadProductImages(imageFiles);
  } catch (error) {
    throw new ApiError(500, 'Could not upload the product images. Please try again.');
  }

  if (!uploadedImages.length) {
    throw new ApiError(500, 'Product image upload failed.');
  }

  const product = await Product.create({
    seller: req.user._id,
    name: name.trim(),
    description: description.trim(),
    price: priceValue,
    mrp: mrpValue,
    image: uploadedImages[0].url,
    images: uploadedImages.map((entry) => entry.url),
    category: categoryValue,
    stock: stockValue,
    status: statusValue,
    isPublished: publishFlag,
  });

  applyProductGalleryMetadata(product, uploadedImages);
  await product.save();

  return res
    .status(201)
    .json(new ApiResponse(201, { product: mapProduct(product) }, 'Product created successfully'));
});

export const updateSellerProduct = asyncHandler(async (req, res) => {
  ensureSellerActive(req.user);

  const productId = toObjectId(req.params.productId, 'Product id');
  const product = await Product.findOne({ _id: productId, seller: req.user._id });

  if (!product) {
    throw new ApiError(404, 'Product not found');
  }

  const { name, description, price, mrp, category, stock, status, isPublished } = req.body ?? {};

  if (name !== undefined) {
    product.name = String(name).trim();
  }
  if (description !== undefined) {
    product.description = String(description).trim();
  }

  if (mrp !== undefined) {
    const mrpValue = toNumber(mrp, NaN);
    if (!Number.isFinite(mrpValue) || mrpValue <= 0) {
      throw new ApiError(400, 'MRP must be a valid amount');
    }
    product.mrp = mrpValue;
    if (product.price > mrpValue) {
      product.price = mrpValue;
    }
  }

  if (price !== undefined) {
    const priceValue = toNumber(price, NaN);
    if (!Number.isFinite(priceValue) || priceValue <= 0) {
      throw new ApiError(400, 'Selling price must be a valid amount');
    }
    product.price = priceValue;
  }

  if (category !== undefined) {
    const categoryValue = normaliseCategory(category);
    if (!PRODUCT_CATEGORIES.has(categoryValue)) {
      throw new ApiError(400, 'Product category is invalid.');
    }
    product.category = categoryValue;
  }

  if (stock !== undefined) {
    const rawStock = toNumber(stock, NaN);
    const stockValue = Number.isFinite(rawStock) ? Math.floor(rawStock) : NaN;
    if (!Number.isFinite(stockValue) || stockValue < 0) {
      throw new ApiError(400, 'Stock must be a non-negative integer.');
    }
    product.stock = stockValue;
  }

  if (status !== undefined) {
    const statusValue = ['available', 'out-of-stock'].includes(String(status).toLowerCase())
      ? String(status).toLowerCase()
      : null;
    if (!statusValue) {
      throw new ApiError(400, 'Stock status is invalid.');
    }
    product.status = statusValue;
  }

  if (isPublished !== undefined) {
    product.isPublished = parseBoolean(isPublished, product.isPublished);
  }

  const existingImages = normaliseProductImages(product);
  const retainedImagesInput = parseRetainedImages(req.body?.retainedImages);
  const retainedImages = retainedImagesInput === undefined
    ? existingImages
    : retainedImagesInput.filter((url) => existingImages.includes(url));

  const uploadedFiles = collectProductUploadFiles(req);
  if (uploadedFiles.length > MAX_PRODUCT_IMAGES) {
    throw new ApiError(400, `You can upload up to ${MAX_PRODUCT_IMAGES} product images.`);
  }

  let uploadedImages = [];
  if (uploadedFiles.length) {
    try {
      uploadedImages = await uploadProductImages(uploadedFiles);
    } catch (error) {
      throw new ApiError(500, 'Could not upload the new product images.');
    }
  }

  const nextImages = Array.from(new Set([...retainedImages, ...uploadedImages.map((entry) => entry.url)]));
  if (!nextImages.length) {
    throw new ApiError(400, 'Keep at least one product image in the gallery.');
  }
  if (nextImages.length > MAX_PRODUCT_IMAGES) {
    throw new ApiError(400, `A product can have up to ${MAX_PRODUCT_IMAGES} images.`);
  }

  product.images = nextImages;
  product.image = nextImages[0];
  applyProductGalleryMetadata(product, uploadedImages);

  if (product.mrp !== undefined && product.price > product.mrp) {
    product.price = product.mrp;
  }

  await product.save();

  return res
    .status(200)
    .json(new ApiResponse(200, { product: mapProduct(product) }, 'Product updated successfully'));
});

export const deleteSellerProduct = asyncHandler(async (req, res) => {
  const productId = toObjectId(req.params.productId, 'Product id');
  const product = await Product.findOne({ _id: productId, seller: req.user._id });

  if (!product) {
    throw new ApiError(404, 'Product not found');
  }

  await product.deleteOne();

  return res
    .status(200)
    .json(new ApiResponse(200, { productId }, 'Product removed successfully'));
});

const normaliseSellerId = (value) => (value ? String(value) : null);

const deriveSellerOrderStatus = (items = []) => {
  if (!items.length) {
    return 'processing';
  }

  const statuses = items.map((item) => normaliseItemStatus(item.status));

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

const getSellerOrderItems = (order, sellerId) =>
  (order.orderItems || []).filter((item) => normaliseSellerId(item.seller ?? order.seller) === normaliseSellerId(sellerId));

const mapOrder = (order, sellerId) => {
  const relevantItems = getSellerOrderItems(order, sellerId);
  const total = relevantItems.reduce((sum, item) => sum + (item.price || 0) * (item.quantity || 0), 0);
  const isCanceled = Boolean(order?.isCanceled) || String(order?.status || '').toLowerCase() === ORDER_CANCELED_STATUS;

  return {
    id: order._id,
    orderNumber: order.orderNumber,
    status: isCanceled ? ORDER_CANCELED_STATUS : deriveSellerOrderStatus(relevantItems),
    createdAt: order.createdAt,
    total,
    codFee: Number(order.codFee || 0),
    buyer: order.user,
    items: relevantItems.map((item) => ({
      id: item.product,
      itemId: item._id,
      name: item.name,
      quantity: item.quantity,
      price: item.price,
      status: normaliseItemStatus(item.status),
      lastStatusAt: item.lastStatusAt,
      carrier: item.carrier ?? null,
      trackingNumber: item.trackingNumber ?? null,
      estimatedDeliveryAt: item.estimatedDeliveryAt ?? null,
      payoutRecorded: Boolean(item.payoutRecorded),
      returnRequest: mapReturnRequest(item.returnRequest),
      statusHistory: (item.statusHistory || []).map((entry) => ({
        status: normaliseItemStatus(entry.status),
        note: entry.note,
        updatedBy: entry.updatedBy,
        updatedAt: entry.updatedAt,
      })),
    })),
  };
};

const recordSellerPayoutIfEligible = (orderDoc, sellerId) => {
  const sellerItems = getSellerOrderItems(orderDoc, sellerId);
  if (!sellerItems.length) {
    return null;
  }

  const allDelivered = sellerItems.every((item) => normaliseItemStatus(item.status) === 'delivered');
  if (!allDelivered) {
    return null;
  }

  const unsettledItems = sellerItems.filter((item) => !item.payoutRecorded);
  if (!unsettledItems.length) {
    return null;
  }

  const grossAmount = unsettledItems.reduce((sum, item) => sum + (item.price || 0) * (item.quantity || 0), 0);
  if (grossAmount <= 0) {
    unsettledItems.forEach((item) => {
      item.payoutRecorded = true;
    });
    return null;
  }

  const sellerShare = Math.round(grossAmount * SELLER_PAYOUT_RATE);
  const adminCommission = grossAmount - sellerShare;

  unsettledItems.forEach((item) => {
    item.payoutRecorded = true;
  });
  return {
    sellerPayout: sellerShare,
    adminCommission,
    itemsCount: unsettledItems.length,
    grossAmount,
  };
};

const sumItemGrossAmount = (item) => (Number(item?.price) || 0) * (Number(item?.quantity) || 0);

const buildSellerSettlement = (order, sellerId, payoutMetaByOrder = new Map()) => {
  const items = getSellerOrderItems(order, sellerId);
  const payoutMeta = payoutMetaByOrder.get(String(order._id)) ?? null;

  const grossAmount = items.reduce((sum, item) => sum + sumItemGrossAmount(item), 0);
  const deliveredGross = items
    .filter((item) => normaliseItemStatus(item?.status) === 'delivered')
    .reduce((sum, item) => sum + sumItemGrossAmount(item), 0);
  const refundedGross = items
    .filter((item) => normaliseReturnStatus(item?.returnRequest?.status) === 'refunded')
    .reduce((sum, item) => sum + sumItemGrossAmount(item), 0);
  const pendingGross = items
    .filter((item) => normaliseItemStatus(item?.status) !== 'delivered')
    .reduce((sum, item) => sum + sumItemGrossAmount(item), 0);
  const returnExposureGross = items
    .filter((item) => ['requested', 'approved'].includes(normaliseReturnStatus(item?.returnRequest?.status)))
    .reduce((sum, item) => sum + sumItemGrossAmount(item), 0);

  let settlementStatus = 'in-progress';
  if (refundedGross > 0) {
    settlementStatus = 'adjusted';
  } else if (items.some((item) => ['requested', 'approved'].includes(normaliseReturnStatus(item?.returnRequest?.status)))) {
    settlementStatus = 'return-pending';
  } else if (items.length && items.every((item) => item?.payoutRecorded && normaliseItemStatus(item?.status) === 'delivered')) {
    settlementStatus = 'settled';
  } else if (deliveredGross > 0) {
    settlementStatus = 'partial';
  }

  const netPayout = Math.round((deliveredGross - refundedGross) * SELLER_PAYOUT_RATE);
  const pendingPayout = Math.round(pendingGross * SELLER_PAYOUT_RATE);
  const returnExposure = Math.round(returnExposureGross * SELLER_PAYOUT_RATE);
  const platformCommission = Math.round((deliveredGross - refundedGross) * PLATFORM_COMMISSION_RATE);

  return {
    id: order._id,
    orderNumber: order.orderNumber,
    createdAt: order.createdAt,
    buyer: order.user
      ? {
        id: order.user._id ?? null,
        name: order.user.name ?? null,
        email: order.user.email ?? null,
      }
      : null,
    items: items.map((item) => ({
      itemId: item._id,
      name: item.name,
      quantity: item.quantity,
      grossAmount: sumItemGrossAmount(item),
      status: normaliseItemStatus(item.status),
      returnStatus: normaliseReturnStatus(item?.returnRequest?.status),
      payoutRecorded: Boolean(item?.payoutRecorded),
      lastStatusAt: item?.lastStatusAt ?? null,
    })),
    settlementStatus,
    grossAmount,
    deliveredGross,
    refundedGross,
    pendingGross,
    sellerNetPayout: netPayout,
    pendingPayout,
    returnExposure,
    platformCommission,
    payoutEventsCount: payoutMeta?.count ?? 0,
    payoutDelta: payoutMeta?.amount ?? 0,
    lastPayoutAt: payoutMeta?.lastPayoutAt ?? null,
  };
};

const mapSellerPayoutEvent = (event) => {
  const metadata = event?.metadata instanceof Map
    ? Object.fromEntries(event.metadata.entries())
    : event?.metadata ?? {};

  return {
    id: event?._id ?? null,
    orderId: event?.order?._id ?? metadata?.orderId ?? null,
    orderNumber: event?.order?.orderNumber ?? metadata?.orderNumber ?? null,
    amount: Number(event?.amount || 0),
    createdAt: event?.createdAt ?? null,
    description: event?.description ?? '',
    direction: Number(event?.amount || 0) >= 0 ? 'credit' : 'debit',
    kind: metadata?.kind ?? (Number(event?.amount || 0) >= 0 ? 'payout' : 'adjustment'),
    grossAmount: Number(metadata?.grossAmount || 0),
    commission: Number(metadata?.commission || 0),
    itemId: metadata?.itemId ?? null,
  };
};

export const listSellerOrders = asyncHandler(async (req, res) => {
  ensureSellerActive(req.user);

  const sellerId = req.user._id;

  const orders = await Order.find({
    $or: [
      { seller: sellerId },
      { 'orderItems.seller': sellerId },
    ],
  })
    .sort({ createdAt: -1 })
    .populate({ path: 'user', select: 'name email' })
    .lean();

  const payload = orders.map((order) => mapOrder(order, sellerId));

  return res
    .status(200)
    .json(new ApiResponse(200, { orders: payload, statusOptions: Array.from(SELLER_STATUS_FLAGS) }, 'Orders fetched successfully'));
});

export const listSellerPayouts = asyncHandler(async (req, res) => {
  ensureSellerActive(req.user);

  const sellerId = req.user._id;

  const [orders, payoutEvents] = await Promise.all([
    Order.find({
      $or: [
        { seller: sellerId },
        { 'orderItems.seller': sellerId },
      ],
    })
      .sort({ createdAt: -1 })
      .populate({ path: 'user', select: 'name email' })
      .lean(),
    Revenue.find({
      user: sellerId,
      type: 'seller',
    })
      .sort({ createdAt: -1 })
      .limit(120)
      .populate({ path: 'order', select: 'orderNumber' })
      .lean(),
  ]);

  const payoutMetaByOrder = new Map();
  payoutEvents.forEach((event) => {
    const orderId = toIdString(event?.order?._id ?? event?.order ?? event?.metadata?.get?.('orderId') ?? event?.metadata?.orderId);
    if (!orderId) {
      return;
    }

    const current = payoutMetaByOrder.get(orderId) ?? {
      amount: 0,
      count: 0,
      lastPayoutAt: null,
    };

    current.amount += Number(event?.amount || 0);
    current.count += 1;
    if (!current.lastPayoutAt || new Date(event.createdAt) > new Date(current.lastPayoutAt)) {
      current.lastPayoutAt = event.createdAt;
    }
    payoutMetaByOrder.set(orderId, current);
  });

  const settlements = orders.map((order) => buildSellerSettlement(order, sellerId, payoutMetaByOrder));
  const payoutHistory = payoutEvents.map(mapSellerPayoutEvent);

  const summary = settlements.reduce((acc, settlement) => ({
    grossRevenue: acc.grossRevenue + settlement.grossAmount,
    netPayout: acc.netPayout + settlement.sellerNetPayout,
    pendingPayout: acc.pendingPayout + settlement.pendingPayout,
    returnExposure: acc.returnExposure + settlement.returnExposure,
    adjustedAmount: acc.adjustedAmount + settlement.refundedGross,
    settledOrders: acc.settledOrders + (settlement.settlementStatus === 'settled' ? 1 : 0),
    returnPendingOrders: acc.returnPendingOrders + (settlement.settlementStatus === 'return-pending' ? 1 : 0),
  }), {
    grossRevenue: 0,
    netPayout: 0,
    pendingPayout: 0,
    returnExposure: 0,
    adjustedAmount: 0,
    settledOrders: 0,
    returnPendingOrders: 0,
  });

  const latestPayout = payoutHistory[0] ?? null;

  return res.status(200).json(
    new ApiResponse(200, {
      summary: {
        ...summary,
        payoutEvents: payoutHistory.length,
        lastPayoutAt: latestPayout?.createdAt ?? null,
      },
      payouts: payoutHistory,
      settlements,
    }, 'Seller payout history fetched successfully.'),
  );
});

export const updateSellerOrderStatus = asyncHandler(async (req, res) => {
  ensureSellerActive(req.user);

  const orderId = toObjectId(req.params.orderId, 'Order id');
  const { itemId } = req.params;
  const sellerId = req.user._id;
  const {
    status,
    note,
    carrier,
    trackingNumber,
    estimatedDeliveryAt,
  } = req.body ?? {};
  const nextStatus = normaliseItemStatus(status);

  if (!nextStatus || !SELLER_STATUS_FLAGS.has(nextStatus)) {
    throw new ApiError(400, 'Invalid status selection');
  }

  const order = await Order.findOne({
    _id: orderId,
    $or: [
      { seller: sellerId },
      { 'orderItems.seller': sellerId },
    ],
  }).populate({ path: 'user', select: 'name email' });

  if (!order) {
    throw new ApiError(404, 'Order not found');
  }
  if (order.isCanceled || String(order.status || '').toLowerCase() === ORDER_CANCELED_STATUS) {
    throw new ApiError(409, 'This order is canceled and cannot be updated.');
  }

  const relevantItems = getSellerOrderItems(order, sellerId);
  if (!relevantItems.length) {
    throw new ApiError(403, 'You cannot update this order');
  }

  const targetItems = itemId === 'all'
    ? relevantItems
    : relevantItems.filter((item) => normaliseSellerId(item._id) === normaliseSellerId(itemId));

  if (!targetItems.length) {
    throw new ApiError(404, 'Order item not found for this seller');
  }

  const now = new Date();

  const normaliseOrderItemStatuses = (items) => {
    items.forEach((item) => {
      item.status = normaliseItemStatus(item.status);
    });
  };

  const allItems = order.orderItems || [];
  normaliseOrderItemStatuses(allItems);

  targetItems.forEach((item) => {
    const currentStatus = normaliseItemStatus(item.status);
    const currentReturnStatus = normaliseReturnStatus(item?.returnRequest?.status);
    if (currentReturnStatus === 'refunded') {
      throw new ApiError(409, 'Refunded items can no longer be updated.');
    }

    if (!canTransitionStatus(currentStatus, nextStatus)) {
      throw new ApiError(400, 'Order items can only move forward through the fulfillment steps.');
    }

    const resolvedCarrier = carrier !== undefined ? trimText(carrier, 80) : undefined;
    const resolvedTrackingNumber = trackingNumber !== undefined ? trimText(trackingNumber, 80) : undefined;
    const resolvedEstimatedDeliveryAt = estimatedDeliveryAt !== undefined
      ? toIsoDate(estimatedDeliveryAt)
      : undefined;
    const resolvedNote = note !== undefined ? trimText(note, 280) : undefined;
    const hasStatusChange = currentStatus !== nextStatus;
    const hasTrackingUpdate = carrier !== undefined || trackingNumber !== undefined || estimatedDeliveryAt !== undefined;

    if (resolvedEstimatedDeliveryAt === null && estimatedDeliveryAt !== undefined && estimatedDeliveryAt !== '') {
      throw new ApiError(400, 'Estimated delivery date is invalid.');
    }

    if (hasStatusChange) {
      item.status = nextStatus;
      item.lastStatusAt = now;
      if (nextStatus !== 'delivered') {
        item.payoutRecorded = false;
      }
    }

    if (resolvedCarrier !== undefined) {
      item.carrier = resolvedCarrier || undefined;
    }
    if (resolvedTrackingNumber !== undefined) {
      item.trackingNumber = resolvedTrackingNumber || undefined;
    }
    if (resolvedEstimatedDeliveryAt !== undefined) {
      item.estimatedDeliveryAt = resolvedEstimatedDeliveryAt || undefined;
    }

    if (hasStatusChange || hasTrackingUpdate || resolvedNote) {
      if (!Array.isArray(item.statusHistory)) {
        item.statusHistory = [];
      }
      item.statusHistory.push({
        status: normaliseItemStatus(item.status),
        note: resolvedNote || null,
        updatedBy: sellerId,
        updatedAt: now,
      });
    }
  });

  order.status = deriveSellerOrderStatus(order.orderItems || []);

  const payoutResult = recordSellerPayoutIfEligible(order, sellerId);

  await order.save();

  if (payoutResult) {
    const metadataEntries = [
      ['orderId', String(order._id)],
      ['orderNumber', String(order.orderNumber ?? '')],
      ['sellerId', String(sellerId)],
      ['itemsCount', String(payoutResult.itemsCount)],
      ['grossAmount', String(payoutResult.grossAmount)],
      ['commission', String(payoutResult.adminCommission)],
    ];

    const sellerRevenuePromise = payoutResult.sellerPayout > 0
      ? Revenue.create({
        order: order._id,
        amount: payoutResult.sellerPayout,
        user: sellerId,
        type: 'seller',
        description: `Order ${order.orderNumber ?? order._id} items delivered (85% seller share)`,
        metadata: new Map(metadataEntries),
      })
      : Promise.resolve(null);

    const adminRevenuePromise = payoutResult.adminCommission > 0
      ? Revenue.create({
        order: order._id,
        amount: payoutResult.adminCommission,
        user: null,
        type: 'marketplace',
        description: `Admin commission from order ${order.orderNumber ?? order._id} delivery (15%)`,
        metadata: new Map([
          ...metadataEntries,
          ['sellerPayout', String(payoutResult.sellerPayout)],
        ]),
      })
      : Promise.resolve(null);

    await Promise.all([sellerRevenuePromise, adminRevenuePromise]);
  }

  const refreshed = await Order.findById(order._id)
    .populate({ path: 'user', select: 'name email' })
    .lean();

  return res
    .status(200)
    .json(new ApiResponse(200, {
      order: mapOrder(refreshed, sellerId),
      statusOptions: Array.from(SELLER_STATUS_FLAGS),
      payout: payoutResult
        ? {
          sellerPayout: payoutResult.sellerPayout,
          adminCommission: payoutResult.adminCommission,
        }
        : undefined,
    }, 'Order status updated successfully'));
});

export const updateSellerReturnRequest = asyncHandler(async (req, res) => {
  ensureSellerActive(req.user);

  const orderId = toObjectId(req.params.orderId, 'Order id');
  const itemId = String(req.params.itemId || '').trim();
  const sellerId = req.user._id;
  const nextStatus = normaliseReturnStatus(req.body?.status);
  const resolutionNote = trimText(req.body?.resolutionNote, 500);

  if (!itemId) {
    throw new ApiError(400, 'Order item id is required.');
  }

  if (!SELLER_RETURN_RESOLUTION_STATUSES.has(nextStatus)) {
    throw new ApiError(400, 'Select a valid return resolution.');
  }

  const order = await Order.findOne({
    _id: orderId,
    $or: [
      { seller: sellerId },
      { 'orderItems.seller': sellerId },
    ],
  }).populate({ path: 'user', select: 'name email' });

  if (!order) {
    throw new ApiError(404, 'Order not found.');
  }

  const item = getSellerOrderItems(order, sellerId)
    .find((candidate) => toIdString(candidate?._id) === itemId);

  if (!item) {
    throw new ApiError(404, 'Order item not found for this seller.');
  }

  const currentReturnStatus = normaliseReturnStatus(item?.returnRequest?.status);
  if (!['requested', 'approved'].includes(currentReturnStatus)) {
    throw new ApiError(409, 'This item does not have an open return request.');
  }

  if (currentReturnStatus === 'approved' && nextStatus === 'requested') {
    throw new ApiError(400, 'Return requests cannot move back to requested.');
  }

  const now = new Date();
  const refundAmount = sumItemGrossAmount(item);
  let adjustment = null;

  item.returnRequest = {
    ...(item.returnRequest || {}),
    status: nextStatus,
    reviewedAt: now,
    reviewedBy: sellerId,
    resolutionNote: resolutionNote || '',
  };

  if (nextStatus === 'refunded') {
    item.returnRequest.refundAmount = refundAmount;
    item.returnRequest.refundedAt = now;
    adjustment = await createRefundRevenueAdjustments({
      order,
      sellerId,
      item,
      refundedAt: now,
    });
    await restoreSingleOrderItemStock(item);
  }

  await order.save();

  const refreshed = await Order.findById(order._id)
    .populate({ path: 'user', select: 'name email' })
    .lean();

  return res.status(200).json(
    new ApiResponse(200, {
      order: mapOrder(refreshed, sellerId),
      adjustment,
    }, 'Return request updated successfully.'),
  );
});

export const settleSellerOrder = asyncHandler(async (req, res) => {
  ensureSellerActive(req.user);

  req.params.itemId = 'all';
  req.body = { ...(req.body ?? {}), status: 'delivered' };
  return updateSellerOrderStatus(req, res);
});
