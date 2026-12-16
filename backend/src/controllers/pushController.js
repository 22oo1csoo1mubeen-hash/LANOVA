import { PushSubscription } from '../models/PushSubscription.js';
import { getVapidPublicKey } from '../utils/pushService.js';

function isValidSubscriptionPayload(subscription) {
  if (!subscription || typeof subscription !== 'object') return false;
  const { endpoint, keys } = subscription;
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || endpoint.length > 2048) {
    return false;
  }
  if (
    !keys ||
    typeof keys.p256dh !== 'string' ||
    keys.p256dh.length < 16 ||
    typeof keys.auth !== 'string' ||
    keys.auth.length < 8
  ) {
    return false;
  }
  return true;
}

export async function getPublicKey(_req, res, next) {
  try {
    const publicKey = await getVapidPublicKey();
    return res.status(200).json({ publicKey });
  } catch (error) {
    next(error);
  }
}

export async function subscribePush(req, res, next) {
  try {
    const { subscription } = req.body || {};
    if (!isValidSubscriptionPayload(subscription)) {
      return res.status(400).json({ message: 'Valid push subscription payload is required' });
    }

    const userAgent =
      typeof req.headers['user-agent'] === 'string'
        ? req.headers['user-agent'].slice(0, 512)
        : '';

    await PushSubscription.findOneAndUpdate(
      { endpoint: subscription.endpoint },
      {
        $set: {
          user: req.user._id,
          endpoint: subscription.endpoint,
          keys: {
            p256dh: subscription.keys.p256dh,
            auth: subscription.keys.auth,
          },
          userAgent,
        },
      },
      { upsert: true, new: true, runValidators: true }
    );

    return res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
}

export async function unsubscribePush(req, res, next) {
  try {
    const { endpoint } = req.body || {};
    if (!endpoint || typeof endpoint !== 'string') {
      return res.status(400).json({ message: 'Subscription endpoint is required' });
    }

    await PushSubscription.deleteOne({
      endpoint,
      user: req.user._id,
    });

    return res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
}
