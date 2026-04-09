import { Router } from 'express';
import { authorizeRoles, verifyJWT } from '../../middlewares/auth.middleware.js';
import {
  createAdminBroadcastNotification,
  getAdminBroadcastNotifications,
  getMyNotifications,
  readAllNotifications,
  readNotification,
} from '../controllers/notification.controller.js';

const router = Router();

router.use(verifyJWT);

router.get('/', getMyNotifications);
router.patch('/:notificationId/read', readNotification);
router.post('/read-all', readAllNotifications);

router.get('/admin/broadcasts', authorizeRoles('admin'), getAdminBroadcastNotifications);
router.post('/admin/broadcasts', authorizeRoles('admin'), createAdminBroadcastNotification);

export default router;
