import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { useAuth } from './AuthContext';
import { getApiBaseUrl } from '../utils/api';

const SocketContext = createContext(null);

export function getWebSocketUrl(token, isActive = true) {
  const httpUrl = getApiBaseUrl();
  const wsProtocol = httpUrl.startsWith('https') ? 'wss:' : 'ws:';
  const host = httpUrl.replace(/^https?:\/\//, '');
  const baseWs = `${wsProtocol}//${host}/ws`;
  const params = new URLSearchParams();
  if (token) params.set('token', token);
  if (!isActive) params.set('active', '0');
  const query = params.toString();
  return query ? `${baseWs}?${query}` : baseWs;
}

function isAppOnScreen({ requireFocus = true } = {}) {
  if (typeof document === 'undefined') return true;
  if (document.visibilityState !== 'visible' || document.hidden) {
    return false;
  }
  if (!requireFocus) return true;
  return typeof document.hasFocus === 'function' ? document.hasFocus() : true;
}

export function SocketProvider({ children }) {
  const { token, user } = useAuth();
  const [isConnected, setIsConnected] = useState(false);
  const [connectionVersion, setConnectionVersion] = useState(0);
  const [onlineUserIds, setOnlineUserIds] = useState(new Set());

  const socketRef = useRef(null);
  const connectRef = useRef(null);
  const listenersRef = useRef(new Set());
  const reconnectTimeoutRef = useRef(null);
  const isExplicitCloseRef = useRef(false);

  // Subscribe to raw socket events
  const addMessageListener = useCallback((listener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const disconnectSocket = useCallback((reason = 'Tab hidden') => {
    isExplicitCloseRef.current = true;
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }

    const ws = socketRef.current;
    socketRef.current = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'presence:status', payload: { active: false } }));
        }
        if (
          ws.readyState === WebSocket.OPEN ||
          ws.readyState === WebSocket.CONNECTING
        ) {
          ws.close(1000, reason);
        }
      } catch {}
    }

    setIsConnected(false);
    setOnlineUserIds(new Set());
  }, []);

  const connect = useCallback(() => {
    if (!token || !user || !isAppOnScreen()) return;

    if (
      socketRef.current &&
      (socketRef.current.readyState === WebSocket.OPEN ||
        socketRef.current.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }

    try {
      const wsUrl = getWebSocketUrl(token, true);
      const ws = new WebSocket(wsUrl);
      socketRef.current = ws;
      isExplicitCloseRef.current = false;

      ws.onopen = () => {
        if (socketRef.current !== ws || !isAppOnScreen()) {
          isExplicitCloseRef.current = true;
          try {
            ws.send(JSON.stringify({ type: 'presence:status', payload: { active: false } }));
            ws.close(1000, 'Tab hidden');
          } catch {}
          if (socketRef.current === ws) {
            socketRef.current = null;
          }
          setIsConnected(false);
          setOnlineUserIds(new Set());
          return;
        }

        try {
          ws.send(JSON.stringify({ type: 'presence:status', payload: { active: true } }));
        } catch {}
        setIsConnected(true);
        setConnectionVersion((version) => version + 1);
        console.log('[LANOVA WebSocket] Connected to real-time messaging server');
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          const { type, payload } = data;

          if (type === 'users:online' && payload?.onlineUserIds) {
            setOnlineUserIds(new Set(payload.onlineUserIds));
          } else if (type === 'user:status' && payload?.userId) {
            setOnlineUserIds((prev) => {
              const updated = new Set(prev);
              if (payload.status === 'online') {
                updated.add(payload.userId);
              } else {
                updated.delete(payload.userId);
              }
              return updated;
            });
          }

          // Forward to all registered listeners
          for (const listener of listenersRef.current) {
            listener(data);
          }
        } catch (err) {
          console.warn('[LANOVA WebSocket] Failed to parse incoming message:', err);
        }
      };

      ws.onclose = (event) => {
        if (socketRef.current === ws) {
          socketRef.current = null;
        }
        setIsConnected(false);
        console.log(`[LANOVA WebSocket] Connection closed (code: ${event.code})`);

        // Reconnect after 3 seconds only if still visible on-screen and not intentionally closed
        if (
          !isExplicitCloseRef.current &&
          event.code !== 4001 &&
          token &&
          isAppOnScreen()
        ) {
          reconnectTimeoutRef.current = setTimeout(() => {
            connectRef.current?.();
          }, 3000);
        }
      };

      ws.onerror = (err) => {
        console.warn('[LANOVA WebSocket] Socket error:', err);
      };
    } catch (err) {
      console.error('[LANOVA WebSocket] Failed to initiate WebSocket connection:', err);
    }
  }, [token, user]);

  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  useEffect(() => {
    let mountFocusCheckTimer = null;

    if (token && user) {
      if (isAppOnScreen({ requireFocus: true })) {
        connect();
      } else {
        disconnectSocket('Mounted while hidden or unfocused');
        if (isAppOnScreen({ requireFocus: false })) {
          mountFocusCheckTimer = setTimeout(() => {
            if (isAppOnScreen({ requireFocus: true })) {
              connectRef.current?.();
            }
          }, 150);
        }
      }
    } else {
      disconnectSocket('User logged out');
    }

    const handleHidden = () => {
      disconnectSocket('App hidden or closed');
    };

    const handleVisible = () => {
      if (!token || !user || !isAppOnScreen()) return;
      isExplicitCloseRef.current = false;
      if (
        !socketRef.current ||
        (socketRef.current.readyState !== WebSocket.OPEN &&
          socketRef.current.readyState !== WebSocket.CONNECTING)
      ) {
        connect();
      } else if (socketRef.current.readyState === WebSocket.OPEN) {
        try {
          socketRef.current.send(
            JSON.stringify({ type: 'presence:status', payload: { active: true } })
          );
        } catch {}
      }
    };

    const handleVisibilityChange = () => {
      if (isAppOnScreen()) {
        handleVisible();
      } else {
        handleHidden();
      }
    };

    window.addEventListener('pagehide', handleHidden);
    window.addEventListener('beforeunload', handleHidden);
    window.addEventListener('blur', handleHidden);
    window.addEventListener('focus', handleVisible);
    window.addEventListener('pageshow', handleVisible);
    window.addEventListener('online', handleVisible);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('freeze', handleHidden);
    document.addEventListener('resume', handleVisible);

    return () => {
      if (mountFocusCheckTimer) {
        clearTimeout(mountFocusCheckTimer);
      }
      window.removeEventListener('pagehide', handleHidden);
      window.removeEventListener('beforeunload', handleHidden);
      window.removeEventListener('blur', handleHidden);
      window.removeEventListener('focus', handleVisible);
      window.removeEventListener('pageshow', handleVisible);
      window.removeEventListener('online', handleVisible);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('freeze', handleHidden);
      document.removeEventListener('resume', handleVisible);
      disconnectSocket('Component unmounted');
    };
  }, [token, user, connect, disconnectSocket]);

  const sendMessage = useCallback((receiverId, content, extra = {}) => {
    if (!socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket connection is not open. Unable to send message.');
    }

    const payload = {
      type: 'message:send',
      payload: {
        receiverId,
        content: typeof content === 'string' ? content : '',
        messageType:
          extra?.messageType ||
          (extra?.fileUrl ? 'file' : extra?.imageUrl ? 'image' : 'text'),
        imageUrl: extra?.imageUrl || null,
        imageMeta: extra?.imageMeta || null,
        fileUrl: extra?.fileUrl || null,
        fileMeta: extra?.fileMeta || null,
        replyToId: extra?.replyToId || null,
      },
    };

    socketRef.current.send(JSON.stringify(payload));
  }, []);

  const sendSocketEvent = useCallback((type, payload) => {
    if (!socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) {
      return false;
    }
    socketRef.current.send(JSON.stringify({ type, payload }));
    return true;
  }, []);

  const sendTypingStatus = useCallback(
    (receiverId, isTyping) =>
      sendSocketEvent(isTyping ? 'typing:start' : 'typing:stop', { receiverId }),
    [sendSocketEvent]
  );

  const markMessageDelivered = useCallback(
    (messageId) => sendSocketEvent('message:delivered', { messageId }),
    [sendSocketEvent]
  );

  const markConversationRead = useCallback(
    (otherUserId, lastReadMessageId) =>
      sendSocketEvent('conversation:read', { otherUserId, lastReadMessageId }),
    [sendSocketEvent]
  );

  const isUserOnline = useCallback(
    (userId) => {
      return onlineUserIds.has(userId?.toString());
    },
    [onlineUserIds]
  );

  return (
    <SocketContext.Provider
      value={{
        isConnected,
        connectionVersion,
        onlineUserIds,
        isUserOnline,
        sendMessage,
        sendTypingStatus,
        markMessageDelivered,
        markConversationRead,
        addMessageListener,
      }}
    >
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket() {
  const context = useContext(SocketContext);
  if (!context) {
    throw new Error('useSocket must be used within a SocketProvider');
  }
  return context;
}
