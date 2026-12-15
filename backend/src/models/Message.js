import mongoose from 'mongoose';

const reactionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    emoji: { type: String, required: true, maxlength: 32 },
  },
  { _id: false }
);

/**
 * Message Schema — LANOVA Private Messaging
 * Represents one-to-one messages persisted in MongoDB.
 */
const messageSchema = new mongoose.Schema(
  {
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Message sender is required'],
      index: true,
    },
    receiver: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Message receiver is required'],
      index: true,
    },
    content: {
      type: String,
      trim: true,
      default: '',
      maxlength: [5000, 'Message cannot exceed 5000 characters'],
      validate: {
        validator: function (v) {
          // Deleted tombstones and image/file messages allow empty text content
          if (
            this.deletedAt ||
            this.messageType === 'image' ||
            this.imageUrl ||
            this.messageType === 'file' ||
            this.fileUrl
          ) {
            return true;
          }
          return typeof v === 'string' && v.trim().length > 0;
        },
        message: 'Message content cannot be empty',
      },
    },
    messageType: {
      type: String,
      enum: ['text', 'image', 'file'],
      default: 'text',
      index: true,
    },
    imageUrl: {
      type: String,
      default: null,
    },
    imageMeta: {
      fileName: { type: String, default: null },
      fileSize: { type: Number, default: null },
      mimeType: { type: String, default: null },
    },
    fileUrl: {
      type: String,
      default: null,
    },
    fileMeta: {
      fileName: { type: String, default: null },
      fileSize: { type: Number, default: null },
      mimeType: { type: String, default: null },
      extension: { type: String, default: null },
    },
    editedAt: {
      type: Date,
      default: null,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    readAt: {
      type: Date,
      default: null,
    },
    replyTo: {
      messageId: { type: String, default: null },
      content: { type: String, default: null, maxlength: 5000 },
      senderId: { type: String, default: null },
    },
    reactions: [reactionSchema],
  },
  {
    timestamps: true,
  }
);

// Compound indexes for rapid conversation history retrieval between two users
messageSchema.index({ sender: 1, receiver: 1, createdAt: 1, _id: 1 });
messageSchema.index({ receiver: 1, sender: 1, createdAt: 1, _id: 1 });
messageSchema.index({ sender: 1, receiver: 1, deliveredAt: 1 });
messageSchema.index({ sender: 1, receiver: 1, readAt: 1 });

// Ensure message formatting matches PRD requirements and omits internal fields
messageSchema.set('toJSON', {
  transform: (_doc, ret) => {
    const isDeleted = Boolean(ret.deletedAt);
    ret.id = ret._id.toString();
    ret.senderId = ret.sender.toString();
    ret.receiverId = ret.receiver.toString();
    ret.isDeleted = isDeleted;
    ret.deletedAt = ret.deletedAt || null;
    ret.deletedBy = ret.deletedBy ? ret.deletedBy.toString() : null;
    ret.deliveredAt = ret.deliveredAt || null;
    ret.readAt = ret.readAt || null;

    if (isDeleted) {
      ret.content = '';
      ret.messageType = 'text';
      ret.imageUrl = null;
      ret.imageMeta = null;
      ret.fileUrl = null;
      ret.fileMeta = null;
      ret.editedAt = null;
      ret.replyTo = null;
      ret.reactions = [];
    } else {
      ret.messageType =
        ret.messageType ||
        (ret.fileUrl ? 'file' : ret.imageUrl ? 'image' : 'text');
      ret.imageUrl = ret.imageUrl || null;
      ret.imageMeta = ret.imageMeta || null;
      ret.fileUrl = ret.fileUrl || null;
      ret.fileMeta = ret.fileMeta || null;
      ret.replyTo = ret.replyTo?.messageId
        ? {
            messageId: ret.replyTo.messageId,
            content: ret.replyTo.content,
            senderId: ret.replyTo.senderId,
          }
        : null;
      ret.reactions = (ret.reactions || []).map((reaction) => ({
        userId: reaction.userId.toString(),
        emoji: reaction.emoji,
      }));
    }
    delete ret._id;
    delete ret.sender;
    delete ret.receiver;
    delete ret.__v;
    return ret;
  },
});

export const Message = mongoose.model('Message', messageSchema);
