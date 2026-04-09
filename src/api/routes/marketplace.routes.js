import { Router } from 'express';
import { verifyJWT, authorizeRoles } from '../../middlewares/auth.middleware.js';
import {
  listMarketplaceCatalogue,
  listMarketplaceSuggestions,
  getMarketplaceProduct,
  getMarketplaceAlsoBought,
  getMarketplaceRecommendations,
  getMarketplaceReviewEligibility,
  createMarketplaceOrder,
  confirmCashOnDeliveryOrder,
  createMarketplaceProductReview,
  requestMarketplaceOrderReturn,
  listSellerProducts,
  createSellerProduct,
  updateSellerProduct,
  deleteSellerProduct,
  listSellerOrders,
  listSellerPayouts,
  updateSellerOrderStatus,
  updateSellerReturnRequest,
  settleSellerOrder,
} from '../controllers/marketplace.controller.js';
import { upload } from '../../middlewares/multer.middleware.js';

const router = Router();

router.get('/products', listMarketplaceCatalogue);
router.get('/products/suggestions', listMarketplaceSuggestions);
router.get('/products/:productId', getMarketplaceProduct);
router.get('/products/:productId/also-bought', getMarketplaceAlsoBought);
router.get('/products/:productId/review-eligibility', verifyJWT, authorizeRoles('user', 'trainee'), getMarketplaceReviewEligibility);
router.get('/recommendations', verifyJWT, authorizeRoles('user', 'trainee'), getMarketplaceRecommendations);
router.post('/orders', verifyJWT, authorizeRoles('user', 'trainee'), createMarketplaceOrder);
router.post('/orders/:orderId/cod-confirm', verifyJWT, authorizeRoles('user', 'trainee'), confirmCashOnDeliveryOrder);
router.post('/orders/:orderId/items/:itemId/return-request', verifyJWT, authorizeRoles('user', 'trainee'), requestMarketplaceOrderReturn);
router.post('/products/:productId/reviews', verifyJWT, authorizeRoles('user', 'trainee'), createMarketplaceProductReview);

router.use(verifyJWT, authorizeRoles('seller', 'admin'));

router.get('/seller/products', listSellerProducts);
router.post('/seller/products', upload.fields([{ name: 'images', maxCount: 6 }, { name: 'image', maxCount: 1 }]), createSellerProduct);
router.put('/seller/products/:productId', upload.fields([{ name: 'images', maxCount: 6 }, { name: 'image', maxCount: 1 }]), updateSellerProduct);
router.delete('/seller/products/:productId', deleteSellerProduct);

router.get('/seller/orders', listSellerOrders);
router.get('/seller/payouts', listSellerPayouts);
router.patch('/seller/orders/:orderId/items/:itemId/status', updateSellerOrderStatus);
router.patch('/seller/orders/:orderId/items/:itemId/return', updateSellerReturnRequest);
router.patch('/seller/orders/:orderId/settle', settleSellerOrder);

export default router;
