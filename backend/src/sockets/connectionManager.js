import { WebSocket } from 'ws';

/**
 * ConnectionManager — In-memory active WebSocket connection registry.
 * Maps authenticated user IDs to their active WebSocket connection(s).
 * Note: Does not persist sockets in MongoDB; this is runtime TCP state.
 */
class ConnectionManager {
  constructor() {
    // Map<userId: string, Set<WebSocket>>
    this.userSockets = new Map();
    // WeakMap<WebSocket, userId: string>
    this.socketToUser = new WeakMap();
    // WeakMap<WebSocket, boolean> — true only while client tab/app is visible on-screen
    this.socketActive = new WeakMap();
  }

  hasActiveOpenSocket(userId, excludeSocket = null) {
    const sockets = this.userSockets.get(userId.toString());
    if (!sockets) return false;
    for (const socket of sockets) {
      if (
        socket !== excludeSocket &&
        socket.readyState === WebSocket.OPEN &&
        this.socketActive.get(socket) !== false
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Register a new authenticated WebSocket connection for a user.
   * @param {string} userId
   * @param {WebSocket} ws
   * @param {boolean} [isActive=true]
   * @returns {boolean} isFirstConnection (true if the user was previously offline)
   */
  addConnection(userId, ws, isActive = true) {
    const id = userId.toString();
    const wasOnline = this.hasActiveOpenSocket(id);
    const existing = this.userSockets.get(id);

    if (!existing) {
      this.userSockets.set(id, new Set([ws]));
    } else {
      existing.add(ws);
    }

    this.socketToUser.set(ws, id);
    this.socketActive.set(ws, Boolean(isActive));
    return Boolean(isActive) && !wasOnline;
  }

  /**
   * Update foreground/visibility presence for an active WebSocket connection.
   * @param {WebSocket} ws
   * @param {boolean} isActive
   * @returns {{ userId: string|null, becameOnline: boolean, becameOffline: boolean }}
   */
  setSocketActive(ws, isActive) {
    const userId = this.socketToUser.get(ws);
    if (!userId) {
      return { userId: null, becameOnline: false, becameOffline: false };
    }

    const wasOnline = this.hasActiveOpenSocket(userId);
    this.socketActive.set(ws, Boolean(isActive));
    const isNowOnline = this.hasActiveOpenSocket(userId);

    return {
      userId,
      becameOnline: !wasOnline && isNowOnline,
      becameOffline: wasOnline && !isNowOnline,
    };
  }

  /**
   * Remove a WebSocket connection on disconnect.
   * @param {WebSocket} ws
   * @returns {{ userId: string|null, isLastConnection: boolean }}
   */
  removeConnection(ws) {
    const userId = this.socketToUser.get(ws);
    if (!userId) {
      return { userId: null, isLastConnection: false };
    }

    const wasThisSocketActive = this.socketActive.get(ws) !== false;
    const sockets = this.userSockets.get(userId);

    if (sockets) {
      sockets.delete(ws);
      if (sockets.size === 0) {
        this.userSockets.delete(userId);
      }
    }

    this.socketToUser.delete(ws);
    this.socketActive.delete(ws);
    const hasRemainingActiveSocket = this.hasActiveOpenSocket(userId);
    return { userId, isLastConnection: wasThisSocketActive && !hasRemainingActiveSocket };
  }

  /**
   * Get all active sockets for a given user.
   * @param {string} userId
   * @returns {WebSocket[]}
   */
  getSockets(userId) {
    const sockets = this.userSockets.get(userId.toString());
    return sockets ? Array.from(sockets) : [];
  }

  /**
   * Check if a user currently has at least one active foreground connection.
   * @param {string} userId
   * @returns {boolean}
   */
  isUserOnline(userId) {
    return this.hasActiveOpenSocket(userId);
  }

  /**
   * Get an array of all currently online user IDs.
   * @returns {string[]}
   */
  getOnlineUserIds() {
    const onlineIds = [];
    for (const userId of this.userSockets.keys()) {
      if (this.hasActiveOpenSocket(userId)) {
        onlineIds.push(userId);
      }
    }
    return onlineIds;
  }

  /**
   * Send a JSON event to a specific WebSocket client safely.
   * @param {WebSocket} ws
   * @param {object} event
   */
  send(ws, event) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  }

  /**
   * Send a JSON event to all active sockets belonging to a specific user.
   * @param {string} userId
   * @param {object} event
   */
  sendToUser(userId, event) {
    const sockets = this.getSockets(userId);
    const data = JSON.stringify(event);
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    }
  }

  sendToUserExcept(userId, excludedSocket, event) {
    const data = JSON.stringify(event);
    for (const ws of this.getSockets(userId)) {
      if (ws !== excludedSocket && ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    }
  }

  /**
   * Broadcast an event to all connected users, optionally excluding a user.
   * @param {object} event
   * @param {string} [excludeUserId]
   */
  broadcast(event, excludeUserId = null) {
    const data = JSON.stringify(event);
    for (const [userId, sockets] of this.userSockets.entries()) {
      if (excludeUserId && userId === excludeUserId.toString()) continue;
      for (const ws of sockets) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(data);
        }
      }
    }
  }
}

export const connectionManager = new ConnectionManager();
