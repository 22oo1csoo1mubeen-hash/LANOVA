import { createContext, useContext, useState, useEffect } from 'react';
import { api } from '../utils/api';

const AuthContext = createContext(null);

function readStoredAuth() {
  try {
    const persistentToken = localStorage.getItem('lanova_token');
    const sessionToken = persistentToken || sessionStorage.getItem('lanova_token');
    if (!persistentToken && sessionToken) {
      localStorage.setItem('lanova_token', sessionToken);
      sessionStorage.removeItem('lanova_token');
    }

    const storedUser = localStorage.getItem('lanova_user');
    const parsedUser = storedUser ? JSON.parse(storedUser) : null;
    const user =
      parsedUser &&
      typeof parsedUser.id === 'string' &&
      typeof parsedUser.username === 'string'
        ? parsedUser
        : null;
    return { token: sessionToken, user: sessionToken ? user : null };
  } catch {
    return { token: null, user: null };
  }
}

export function AuthProvider({ children }) {
  const [storedAuth] = useState(readStoredAuth);
  const [user, setUser] = useState(storedAuth.user);
  const [token, setToken] = useState(storedAuth.token);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState(null);
  const [sessionAttempt, setSessionAttempt] = useState(0);

  // Verify a remembered session without discarding it on temporary network errors.
  useEffect(() => {
    let isMounted = true;
    async function verifySession() {
      const storedToken = localStorage.getItem('lanova_token') ||
        sessionStorage.getItem('lanova_token');
      if (!storedToken) {
        if (isMounted) {
          setUser(null);
          setToken(null);
          setSessionError(null);
          setLoading(false);
        }
        return;
      }

      if (isMounted) {
        setLoading(true);
        setSessionError(null);
      }

      try {
        const data = await api.get('/api/auth/me');
        if (isMounted) {
          localStorage.setItem('lanova_token', storedToken);
          localStorage.setItem('lanova_user', JSON.stringify(data.user));
          sessionStorage.removeItem('lanova_token');
          setUser(data.user);
          setToken(storedToken);
        }
      } catch (error) {
        console.warn('[AuthContext] Session expired or invalid:', error.message);
        if (isMounted && (error.status === 401 || error.status === 403)) {
          try {
            localStorage.removeItem('lanova_token');
            localStorage.removeItem('lanova_user');
            sessionStorage.removeItem('lanova_token');
            sessionStorage.removeItem('lanova_selected_user_id');
            sessionStorage.removeItem('lanova_mobile_chat_open');
            sessionStorage.removeItem('lanova_users_cache');
          } catch {}
          setToken(null);
          setUser(null);
        } else if (isMounted) {
          const cachedAuth = readStoredAuth();
          if (cachedAuth.user) {
            setUser(cachedAuth.user);
            setToken(storedToken);
          } else {
            setSessionError(
              'Your saved login could not be verified because the server is temporarily unavailable.'
            );
          }
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    verifySession();
    return () => {
      isMounted = false;
    };
  }, [sessionAttempt]);

  const login = async (username, password) => {
    const data = await api.post('/api/auth/login', { username, password });
    localStorage.setItem('lanova_token', data.token);
    localStorage.setItem('lanova_user', JSON.stringify(data.user));
    sessionStorage.removeItem('lanova_token');
    setToken(data.token);
    setUser(data.user);
    setSessionError(null);
    return data.user;
  };

  const register = async (username, password) => {
    const data = await api.post('/api/auth/register', { username, password });
    return data.user;
  };

  const logout = () => {
    try {
      sessionStorage.removeItem('lanova_token');
      sessionStorage.removeItem('lanova_selected_user_id');
      sessionStorage.removeItem('lanova_mobile_chat_open');
      sessionStorage.removeItem('lanova_users_cache');
      localStorage.removeItem('lanova_token');
      localStorage.removeItem('lanova_user');
    } catch {}
    setToken(null);
    setUser(null);
    setSessionError(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        sessionError,
        retrySession: () => setSessionAttempt((attempt) => attempt + 1),
        login,
        register,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
