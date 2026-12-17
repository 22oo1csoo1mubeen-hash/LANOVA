import mongoose from 'mongoose';
import { Message } from '../models/Message.js';
import { User } from '../models/User.js';
import { connectionManager } from './connectionManager.js';
import { sendNewMessagePushNotification } from '../utils/pushService.js';

/**
 * Socket Handlers — LANOVA Milestone 2
 * Handles incoming WebSocket application events.
 */

/**
 * Handle incoming message from an authenticated client.
 * @param {WebSocket} ws
 * @param {object} user - Authenticated user document
 * @param {string|Buffer} rawData
 */
export async function handleSocketMessage(ws, user, rawData) {
  let messageData;

  try {
    messageData = JSON.parse(rawData.toString());
  } catch (err) {
    return connectionManager.send(ws, {
      type: 'error',
      payload: { message: 'Malformed JSON payload' },
    });
  }

  const { type, payload } = messageData || {};

  try {
    switch (type) {
      case 'message:send':
        await handleSendMessage(ws, user, payload);
        break;

      case 'typing:start':
        handleTypingStatus(ws, user, payload, true);
        break;

      case 'typing:stop':
        handleTypingStatus(ws, user, payload, false);
        break;

      case 'message:delivered':
        await handleMessageDelivered(ws, user, payload);
        break;

      case 'conversation:read':
        await handleConversationRead(ws, user, payload);
        break;

      case 'users:online':
        connectionManager.send(ws, {
          type: 'users:online',
          payload: {
            onlineUserIds: connectionManager.getOnlineUserIds(),
          },
        });
        break;

      case 'presence:status':
        await handlePresenceStatus(ws, user, payload);
        break;

      case 'ping':
        connectionManager.send(ws, { type: 'pong' });
        break;

      default:
        connectionManager.send(ws, {
          type: 'error',
          payload: { message: `Unsupported event type: ${type}` },
        });
        break;
    }
  } catch (error) {
    console.error(`[Socket Error] Failed to process ${type}:`, error.message);
    connectionManager.send(ws, {
      type: 'error',
      payload: { message: `Failed to process ${type}` },
    });
  }
}

async function handlePresenceStatus(ws, user, payload) {
  const isActive = Boolean(payload?.active);
  const { userId, becameOnline, becameOffline } = connectionManager.setSocketActive(ws, isActive);
  if (!userId) return;

  if (becameOnline) {
    connectionManager.broadcast(
      {
        type: 'user:status',
        payload: { userId, status: 'online' },
      },
      userId
    );
  } else if (becameOffline) {
    const lastSeen = new Date();
    try {
      await User.updateOne({ _id: userId }, { $set: { lastSeen } });
    } catch (error) {
      console.error(
        `[LANOVA WebSocket] Failed to save last active time for ${user.username}:`,
        error.message
      );
    }

    if (!connectionManager.isUserOnline(userId)) {
      connectionManager.broadcast({
        type: 'user:status',
        payload: { userId, status: 'offline', lastSeen: lastSeen.toISOString() },
      });
    }
  }
}

function handleTypingStatus(ws, user, payload, isTyping) {
  const { receiverId } = payload || {};
  const senderId = user._id.toString();
  if (!receiverId || typeof receiverId !== 'string' || !mongoose.Types.ObjectId.isValid(receiverId)) {
    return connectionManager.send(ws, {
      type: 'error',
      payload: { message: 'Valid receiver ID is required for typing status' },
    });
  }
  if (receiverId === senderId) {
    return connectionManager.send(ws, {
      type: 'error',
      payload: { message: 'Cannot send typing status to yourself' },
    });
  }

  connectionManager.sendToUser(receiverId, {
    type: isTyping ? 'typing:start' : 'typing:stop',
    payload: { senderId },
  });
}

async function handleMessageDelivered(ws, user, payload) {
  const { messageId } = payload || {};
  if (!messageId || !mongoose.Types.ObjectId.isValid(messageId)) {
    return connectionManager.send(ws, {
      type: 'error',
      payload: { message: 'Valid message ID is required for delivery receipt' },
    });
  }

  const deliveredAt = new Date();
  const message = await Message.findOneAndUpdate(
    {
      _id: messageId,
      receiver: user._id,
      deliveredAt: null,
    },
    { $set: { deliveredAt } },
    { new: true }
  );
  if (!message) return;

  connectionManager.sendToUser(message.sender.toString(), {
    type: 'messages:receipt',
    payload: {
      senderId: message.sender.toString(),
      receiverId: message.receiver.toString(),
      messageIds: [message._id.toString()],
      status: 'delivered',
      timestamp: deliveredAt.toISOString(),
    },
  });
}

async function handleConversationRead(ws, user, payload) {
  const { otherUserId, lastReadMessageId } = payload || {};
  const readerId = user._id.toString();
  if (!otherUserId || typeof otherUserId !== 'string' || !mongoose.Types.ObjectId.isValid(otherUserId)) {
    return connectionManager.send(ws, {
      type: 'error',
      payload: { message: 'Valid conversation user ID is required for read receipt' },
    });
  }
  if (otherUserId === readerId) {
    return connectionManager.send(ws, {
      type: 'error',
      payload: { message: 'Cannot mark your own conversation as read' },
    });
  }

  if (!lastReadMessageId || !mongoose.Types.ObjectId.isValid(lastReadMessageId)) {
    return connectionManager.send(ws, {
      type: 'error',
      payload: { message: 'Valid last-read message ID is required' },
    });
  }

  const lastReadMessage = await Message.findOne({
    _id: lastReadMessageId,
    sender: otherUserId,
    receiver: user._id,
  })
    .select('_id createdAt')
    .lean();
  if (!lastReadMessage) {
    return connectionManager.send(ws, {
      type: 'error',
      payload: { message: 'Last-read message is not part of this conversation' },
    });
  }

  const readFilter = {
    sender: otherUserId,
    receiver: user._id,
    readAt: null,
    $or: [
      { createdAt: { $lt: lastReadMessage.createdAt } },
      {
        createdAt: lastReadMessage.createdAt,
        _id: { $lte: lastReadMessage._id },
      },
    ],
  };
  const readAt = new Date();
  await Message.updateMany(
    { ...readFilter, deliveredAt: null },
    { $set: { deliveredAt: readAt } }
  );
  const readResult = await Message.updateMany(
    readFilter,
    { $set: { readAt } }
  );
  if (readResult.modifiedCount === 0) return;

  connectionManager.sendToUser(otherUserId, {
    type: 'messages:receipt',
    payload: {
      senderId: otherUserId,
      receiverId: readerId,
      lastReadMessageId: lastReadMessage._id.toString(),
      status: 'read',
      timestamp: readAt.toISOString(),
    },
  });
}

/**
 * Handle private message send event.
 * @param {WebSocket} ws
 * @param {object} sender - Authenticated sender document
 * @param {object} payload - { receiverId, content }
 */
async function handleSendMessage(ws, sender, payload) {
  try {
    const {
      receiverId,
      content,
      messageType = 'text',
      imageUrl,
      imageMeta,
      fileUrl,
      fileMeta,
      replyToId,
    } = payload || {};

    // 1. Validate payload presence
    if (!receiverId || typeof receiverId !== 'string') {
      return connectionManager.send(ws, {
        type: 'error',
        payload: { message: 'Receiver ID is required' },
      });
    }

    // 2. Validate MongoDB ObjectId format
    if (!mongoose.Types.ObjectId.isValid(receiverId)) {
      return connectionManager.send(ws, {
        type: 'error',
        payload: { message: 'Invalid receiver ID format' },
      });
    }

    // 3. Prevent sending message to oneself
    const senderId = sender._id.toString();
    if (receiverId === senderId) {
      return connectionManager.send(ws, {
        type: 'error',
        payload: { message: 'Cannot send messages to yourself' },
      });
    }

    // 4. Validate message content, image, and file attachment
    const hasImage = Boolean(imageUrl && typeof imageUrl === 'string' && imageUrl.trim().length > 0);
    const hasFile = Boolean(fileUrl && typeof fileUrl === 'string' && fileUrl.trim().length > 0);
    const trimmedContent = typeof content === 'string' ? content.trim() : '';

    if (!hasImage && !hasFile && trimmedContent.length === 0) {
      return connectionManager.send(ws, {
        type: 'error',
        payload: { message: 'Message content cannot be empty' },
      });
    }

    if (trimmedContent.length > 5000) {
      return connectionManager.send(ws, {
        type: 'error',
        payload: { message: 'Message exceeds maximum length of 5000 characters' },
      });
    }

    // 5. Verify that recipient exists in the database
    const recipient = await User.findById(receiverId);
    if (!recipient) {
      return connectionManager.send(ws, {
        type: 'error',
        payload: { message: 'Recipient user does not exist' },
      });
    }

    let replyTo = null;
    if (replyToId) {
      if (!mongoose.Types.ObjectId.isValid(replyToId)) {
        return connectionManager.send(ws, {
          type: 'error',
          payload: { message: 'Invalid reply target message ID' },
        });
      }
      const sourceMessage = await Message.findOne({
        _id: replyToId,
        $or: [
          { sender: senderId, receiver: receiverId },
          { sender: receiverId, receiver: senderId },
        ],
      });
      if (!sourceMessage) {
        return connectionManager.send(ws, {
          type: 'error',
          payload: { message: 'Reply target does not belong to this conversation' },
        });
      }
      replyTo = {
        messageId: sourceMessage._id.toString(),
        content: sourceMessage.deletedAt
          ? 'This message was deleted'
          : sourceMessage.content || (sourceMessage.imageUrl ? 'Photo' : 'File'),
        senderId: sourceMessage.sender.toString(),
      };
    }

    // 6. Persist message in MongoDB FIRST (guarantee persistence before delivery attempt)
    let resolvedType = 'text';
    if (hasFile || messageType === 'file') {
      resolvedType = 'file';
    } else if (hasImage || messageType === 'image') {
      resolvedType = 'image';
    }

    const savedMessage = await Message.create({
      sender: sender._id,
      receiver: receiverId,
      content: trimmedContent,
      messageType: resolvedType,
      imageUrl: hasImage ? imageUrl.trim() : null,
      imageMeta: hasImage && imageMeta ? {
        fileName: imageMeta.fileName || 'image',
        fileSize: Number(imageMeta.fileSize) || 0,
        mimeType: imageMeta.mimeType || 'image/png',
      } : undefined,
      fileUrl: hasFile ? fileUrl.trim() : null,
      fileMeta: hasFile && fileMeta ? {
        fileName: fileMeta.fileName || 'file',
        fileSize: Number(fileMeta.fileSize) || 0,
        mimeType: fileMeta.mimeType || 'application/octet-stream',
        extension: fileMeta.extension || '',
      } : undefined,
      replyTo,
    });

    const messagePayload = {
      id: savedMessage._id.toString(),
      senderId,
      receiverId,
      content: savedMessage.content,
      messageType: savedMessage.messageType,
      imageUrl: savedMessage.imageUrl,
      imageMeta: savedMessage.imageMeta,
      fileUrl: savedMessage.fileUrl,
      fileMeta: savedMessage.fileMeta,
      replyTo: savedMessage.replyTo?.messageId ? {
        messageId: savedMessage.replyTo.messageId,
        content: savedMessage.replyTo.content,
        senderId: savedMessage.replyTo.senderId,
      } : null,
      editedAt: savedMessage.editedAt,
      reactions: [],
      deliveredAt: savedMessage.deliveredAt,
      readAt: savedMessage.readAt,
      createdAt: savedMessage.createdAt.toISOString(),
    };

    // 7. Send save acknowledgement back to the sender
    const sentEvent = {
      type: 'message:sent',
      payload: {
        ...messagePayload,
        status: 'saved',
      },
    };
    connectionManager.send(ws, sentEvent);
    connectionManager.sendToUserExcept(senderId, ws, sentEvent);

    // 8. If recipient is actively on-screen, deliver over WebSocket; otherwise trigger a generic push alert
    if (connectionManager.isUserOnline(receiverId)) {
      connectionManager.sendToUser(receiverId, {
        type: 'message:received',
        payload: messagePayload,
      });
    } else {
      sendNewMessagePushNotification(receiverId).catch((err) => {
        console.warn('[Push] Notification trigger failed:', err.message);
      });
    }
  } catch (error) {
    console.error('[Socket Error] Failed to process message:send:', error.message);
    connectionManager.send(ws, {
      type: 'error',
      payload: { message: 'Failed to process message' },
    });
  }
}
