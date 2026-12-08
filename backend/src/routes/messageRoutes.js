import express from 'express';
import {
  getConversation,
  searchConversation,
  getMessageContext,
  uploadImage,
  uploadFile,
  clearConversation,
  deleteMessage,
  editMessage,
  toggleMessageReaction,
  setConversationWallpaper,
  removeConversationWallpaper,
} from '../controllers/messageController.js';
import { authenticateToken } from '../middleware/authMiddleware.js';
import { handleImageUpload, handleFileUpload } from '../middleware/uploadMiddleware.js';

const router = express.Router();

// Upload image file for message sharing
router.post('/upload', authenticateToken, handleImageUpload, uploadImage);

// Upload generic file/document with any extension (WhatsApp style)
router.post('/upload-file', authenticateToken, handleFileUpload, uploadFile);

// Delete an individual message
router.delete('/item/:messageId', authenticateToken, deleteMessage);
router.put('/item/:messageId', authenticateToken, editMessage);
router.post('/item/:messageId/reactions', authenticateToken, toggleMessageReaction);

// Shared, persistent wallpaper for a one-to-one conversation
router.put('/:userId/wallpaper', authenticateToken, handleImageUpload, setConversationWallpaper);
router.delete('/:userId/wallpaper', authenticateToken, removeConversationWallpaper);

// Search all messages in a conversation and load context around a selected result
router.get('/:userId/search', authenticateToken, searchConversation);
router.get('/:userId/around/:messageId', authenticateToken, getMessageContext);

// Retrieve conversation history with a specific user
router.get('/:userId', authenticateToken, getConversation);

// Clear full conversation history with a specific user
router.delete('/:userId', authenticateToken, clearConversation);

export default router;

