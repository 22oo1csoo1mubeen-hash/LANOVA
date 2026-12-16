import mongoose from 'mongoose';

const pushConfigSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: 'vapid',
    },
    publicKey: {
      type: String,
      required: true,
    },
    privateKey: {
      type: String,
      required: true,
    },
  },
  { timestamps: true }
);

export const PushConfig = mongoose.model('PushConfig', pushConfigSchema);
