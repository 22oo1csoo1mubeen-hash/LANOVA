import { WebSocketServer, WebSocket } from 'ws';
import { extractTokenFromRequest, verifySocketToken } from './socketAuth.js';
import { connectionManager } from './connectionManager.js';
import { handleSocketMessage } from './socketHandlers.js';
import { User } from '../models/User.js';

/**
 * Socket Server — LANOVA Milestone 2
 * Initializes and manages WebSocket connections attached to the Express HTTP server.
 */

let wss = null;
let heartbeatInterval = null;

export function initSocketServer(server) {
  wss = new WebSocketServer({ server, path: '/ws' });

  console.log('[LANOVA WebSocket] Server attached at path /ws');

  // Heartbeat / ping-pong every 15 seconds; terminate after 2 consecutive missed pongs (~30s)
  heartbeatInterval = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (ws.missedPings >= 2) {
        console.log('[LANOVA WebSocket] Terminating unresponsive client connection');
        return ws.terminate();
      }
      ws.missedPings = (ws.missedPings || 0) + 1;
      ws.ping();
    });
  }, 15000);

  wss.on('connection', async (ws, req) => {
    ws.missedPings = 0;
    ws.on('pong', () => {
      ws.missedPings = 0;
    });

    let authenticatedUser = null;

    // 1. Check for token and optional initial visibility state in upgrade request
    const token = extractTokenFromRequest(req);
    const reqUrl = new URL(req.url || '/ws', 'http://localhost');
    const isInitiallyActive = reqUrl.searchParams.get('active') !== '0';

    if (token) {
      try {
        authenticatedUser = await verifySocketToken(token);
        setupAuthenticatedSocket(ws, authenticatedUser, isInitiallyActive);
      } catch (authError) {
        console.warn('[LANOVA WebSocket] Connection rejected: Invalid token:', authError.message);
        ws.close(4001, 'Authentication failed');
        return;
      }
    } else {
      // 2. First-message authentication fallback (5-second timeout window)
      const authTimeout = setTimeout(() => {
        if (!authenticatedUser) {
          console.warn('[LANOVA WebSocket] Connection closed: Auth timeout (no token provided)');
          ws.close(4001, 'Authentication timeout');
        }
      }, 5000);

      const firstMessageHandler = async (rawData) => {
        try {
          const parsed = JSON.parse(rawData.toString());
          if (parsed?.type === 'auth' && parsed?.payload?.token) {
            clearTimeout(authTimeout);
            ws.removeListener('message', firstMessageHandler);

            authenticatedUser = await verifySocketToken(parsed.payload.token);
            const authActive =
              typeof parsed.payload.active === 'boolean'
                ? parsed.payload.active
                : isInitiallyActive;
            setupAuthenticatedSocket(ws, authenticatedUser, authActive);
          } else {
            clearTimeout(authTimeout);
            ws.close(4001, 'First message must be an auth event');
          }
        } catch (err) {
          clearTimeout(authTimeout);
          ws.close(4001, 'Authentication failed');
        }
      };

      ws.on('message', firstMessageHandler);
    }
  });

  return wss;
}

/**
 * Configure event listeners and active connection state for an authenticated socket.
 * @param {WebSocket} ws
 * @param {object} user - Authenticated User document
 */
function setupAuthenticatedSocket(ws, user, isActive = true) {
  const userId = user._id.toString();

  // Register in active connection manager
  const isFirstConnection = connectionManager.addConnection(userId, ws, isActive);

  console.log(`[LANOVA WebSocket] User connected: ${user.username} (${userId})`);

  // If user just came online, broadcast online status to all other users
  if (isFirstConnection) {
    connectionManager.broadcast(
      {
        type: 'user:status',
        payload: { userId, status: 'online' },
      },
      userId
    );
  }

  // Send current snapshot of all online users to this newly connected client
  connectionManager.send(ws, {
    type: 'users:online',
    payload: {
      onlineUserIds: connectionManager.getOnlineUserIds(),
    },
  });

  // Listen for application messages
  ws.on('message', (rawData) => {
    ws.missedPings = 0;
    handleSocketMessage(ws, user, rawData);
  });

  // Handle socket closure
  ws.on('close', async (code, reason) => {
    const { isLastConnection } = connectionManager.removeConnection(ws);
    console.log(
      `[LANOVA WebSocket] User disconnected: ${user.username} (${userId}) [code: ${code}, reason: ${reason.toString() || 'none'}]`
    );

    // If this was the user's final connection, broadcast offline status
    if (isLastConnection) {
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
  });

  // Handle socket errors
  ws.on('error', (err) => {
    console.error(`[LANOVA WebSocket] Socket error for user ${user.username}:`, err.message);
  });
}

/**
 * Gracefully close the WebSocket server and all active connections.
 */
export function closeSocketServer() {
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
  }
  if (wss) {
    wss.clients.forEach((client) => {
      client.close(1001, 'Server shutting down');
    });
    wss.close();
    console.log('[LANOVA WebSocket] Server closed.');
  }
}
