import { Router } from 'express';
import {
  login,
  getCurrentUser,
  logout,
  resetPassword,
  getActiveSessions,
  revokeSession,
  revokeOtherSessions,
} from '../controllers/authController.js';
import { authenticateToken } from '../middleware/auth.js';

const router = Router();

router.post('/login', login);
router.get('/me', authenticateToken, getCurrentUser);
router.post('/logout', authenticateToken, logout);
router.post('/reset-password', authenticateToken, resetPassword);
router.get('/sessions', authenticateToken, getActiveSessions);
router.post('/sessions/revoke-others', authenticateToken, revokeOtherSessions);
router.delete('/sessions/:sessionId', authenticateToken, revokeSession);

export default router;

