import express from 'express';
import {
  getPublicKey,
  subscribePush,
  unsubscribePush,
} from '../controllers/pushController.js';
import { authenticateToken } from '../middleware/authMiddleware.js';

const router = express.Router();

router.get('/vapid-public-key', authenticateToken, getPublicKey);
router.post('/subscribe', authenticateToken, subscribePush);
router.post('/unsubscribe', authenticateToken, unsubscribePush);

export default router;
