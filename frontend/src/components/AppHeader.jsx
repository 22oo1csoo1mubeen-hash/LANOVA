import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { ChevronDown, MessageSquare, Radio, LogOut, Bell, BellOff } from 'lucide-react';
import Avatar from './Avatar';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import {
  getPushStatus,
  requestBrowserNotificationPermission,
  subscribeDeviceToPush,
  showEnabledConfirmationNotification,
  disablePushNotifications,
  syncExistingPushSubscription,
  clearAppNotifications,
  warmUpPushAssets,
} from '../utils/pushNotifications';

/**
 * AppHeader — top bar for Chat and Network pages.
 * Displays LANOVA logo on the left, central navigation switcher with a sliding pill indicator,
 * and user profile pill on the right which reveals the Logout option on click.
 */
export default function AppHeader() {
  const navigate = useNavigate();
  const location = useLocation();
  const isNetwork = location.pathname.startsWith('/network');
  const { user, logout } = useAuth();
  const { isConnected } = useSocket();

  const [menuOpen, setMenuOpen] = useState(false);
  const [pushNotice, setPushNotice] = useState('');
  const [showBlockedGuide, setShowBlockedGuide] = useState(false);
  const [pushState, setPushState] = useState(() => ({
    supported: typeof window !== 'undefined' && 'Notification' in window,
    iosNeedsInstall: false,
    permission: typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default',
    subscribed: false,
  }));
  const dropdownRef = useRef(null);
  const chatRef = useRef(null);
  const networkRef = useRef(null);

  const [sliderStyle, setSliderStyle] = useState({ left: 0, width: 0, opacity: 0 });

  // Update slider position & dimensions dynamically
  useEffect(() => {
    const updateSlider = () => {
      const activeEl = isNetwork ? networkRef.current : chatRef.current;
      if (activeEl) {
        setSliderStyle({
          left: activeEl.offsetLeft,
          width: activeEl.offsetWidth,
          opacity: 1,
        });
      }
    };

    updateSlider();
    // Re-check after font loads or window resizes
    window.addEventListener('resize', updateSlider);
    return () => window.removeEventListener('resize', updateSlider);
  }, [isNetwork]);

  const currentUser = {
    username: user?.username || 'User',
    avatar: true,
    status: isConnected ? 'online' : 'offline',
  };

  const refreshPushState = useCallback(async () => {
    const status = await getPushStatus(user?.id);
    setPushState(status);
    return status;
  }, [user?.id]);

  useEffect(() => {
    warmUpPushAssets();
  }, []);

  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    (async () => {
      const status = await getPushStatus(user.id);
      if (!active) return;
      setPushState(status);
      if (status.supported && status.permission === 'granted') {
        await syncExistingPushSubscription(user.id);
        const updated = await getPushStatus(user.id);
        if (active) setPushState(updated);
      }
    })();
    return () => {
      active = false;
    };
  }, [user?.id]);

  useEffect(() => {
    if (isConnected) {
      clearAppNotifications();
    }
  }, [isConnected]);

  useEffect(() => {
    if (!pushNotice) return undefined;
    const timer = setTimeout(() => setPushNotice(''), 4500);
    return () => clearTimeout(timer);
  }, [pushNotice]);

  const isNotificationsActive = pushState.subscribed && pushState.permission === 'granted';
  const isNotificationsBlocked = pushState.permission === 'denied' && !pushState.iosNeedsInstall;

  const handleToggleNotifications = async (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setMenuOpen(false);
    setPushNotice('');

    if (isNotificationsActive) {
      // Instant 0ms optimistic turn-off
      setPushState((prev) => ({ ...prev, subscribed: false }));
      setPushNotice('Message notifications turned off.');
      disablePushNotifications(user?.id).catch(() => {});
      return;
    }

    try {
      // Ask browser permission immediately with zero network delay beforehand
      const permission = await requestBrowserNotificationPermission();

      if (permission === 'denied') {
        setPushState((prev) => ({ ...prev, permission: 'denied', subscribed: false }));
        setShowBlockedGuide(true);
        return;
      }

      if (permission !== 'granted') {
        setPushNotice('Permission dismissed. Tap the bell again and choose Allow.');
        return;
      }

      // Instant 0ms optimistic turn-on as soon as user taps Allow
      setPushState((prev) => ({ ...prev, permission: 'granted', subscribed: true }));
      setPushNotice('Message notifications enabled!');

      await subscribeDeviceToPush(user?.id);
      showEnabledConfirmationNotification();
    } catch (error) {
      await refreshPushState();
      setPushNotice(error.message || 'Could not enable notifications.');
    }
  };

  const handleLogout = async (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setMenuOpen(false);
    await disablePushNotifications(user?.id, { unsubscribeBrowser: true }).catch(() => {});
    logout();
    navigate('/login', { replace: true });
  };

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setMenuOpen(false);
      }
    }
    if (menuOpen) {
      const timer = setTimeout(() => {
        document.addEventListener('pointerdown', handleClickOutside);
      }, 0);
      return () => {
        clearTimeout(timer);
        document.removeEventListener('pointerdown', handleClickOutside);
      };
    }
  }, [menuOpen]);

  return (
    <header className="lanova-header">
      {/* Brand logo on the left */}
      <div
        className="lanova-header-logo"
        onClick={() => navigate('/')}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && navigate('/')}
        aria-label="LANOVA home"
      >
        LANOVA
      </div>

      {/* Central Navigation Switcher with Sliding Indicator */}
      <nav className="lanova-header-nav" aria-label="Main navigation">
        {/* Sliding Pill Indicator */}
        <div
          className="lanova-header-nav-slider"
          style={{
            left: `${sliderStyle.left}px`,
            width: `${sliderStyle.width}px`,
            opacity: sliderStyle.opacity,
          }}
          aria-hidden="true"
        />

        <Link
          to="/chat"
          ref={chatRef}
          className={`lanova-header-nav-link${!isNetwork ? ' active' : ''}`}
        >
          <MessageSquare size={16} strokeWidth={2} />
          <span>Chat</span>
        </Link>
        <Link
          to="/network"
          ref={networkRef}
          className={`lanova-header-nav-link${isNetwork ? ' active' : ''}`}
        >
          <Radio size={16} strokeWidth={2} />
          <span>Network<span className="net-nav-extra"> Info</span></span>
        </Link>
      </nav>

      {/* Right controls: Notification toggle & User profile with click-to-open menu */}
      <div className="lanova-header-right" ref={dropdownRef}>
        {(pushState.supported || pushState.iosNeedsInstall) && (
          <button
            type="button"
            className={`lanova-header-bell-btn${
              isNotificationsActive
                ? ' active'
                : isNotificationsBlocked
                  ? ' blocked'
                  : ' attention'
            }`}
            onClick={handleToggleNotifications}
            title={
              isNotificationsActive
                ? 'Message notifications on (tap to turn off)'
                : isNotificationsBlocked
                  ? 'Notifications blocked by browser — tap for quick fix'
                  : 'Enable message notifications'
            }
            aria-label={
              isNotificationsActive
                ? 'Message notifications enabled'
                : isNotificationsBlocked
                  ? 'Notifications blocked by browser'
                  : 'Enable message notifications'
            }
          >
            {isNotificationsActive ? <Bell size={16} /> : <BellOff size={16} />}
            {!isNotificationsActive && (
              <span className="lanova-bell-label">
                {isNotificationsBlocked ? 'Blocked' : 'Alerts'}
              </span>
            )}
          </button>
        )}

        <div
          className={`lanova-header-user${menuOpen ? ' menu-open' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => setMenuOpen((prev) => !prev)}
          onKeyDown={(e) => e.key === 'Enter' && setMenuOpen((prev) => !prev)}
          aria-label="User profile and menu"
          aria-expanded={menuOpen}
        >
          <Avatar user={currentUser} size={36} showStatus={true} />
          <div className="lanova-user-meta">
            <span className="lanova-username">{currentUser.username}</span>
            <span className="lanova-user-status">
              <span className={`status-bullet ${isConnected ? 'online' : 'offline'}`} />
              {isConnected ? 'Online' : 'Connecting'}
            </span>
          </div>
          <ChevronDown
            size={14}
            className={`lanova-user-chevron${menuOpen ? ' open' : ''}`}
          />
        </div>

        {/* Dropdown Menu on Click */}
        {menuOpen && (
          <div
            className="lanova-user-dropdown anim-scale-in"
            role="menu"
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
          >
            {(pushState.supported || pushState.iosNeedsInstall) && (
              <button
                type="button"
                className="lanova-dropdown-item notifications"
                role="menuitem"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={handleToggleNotifications}
              >
                {isNotificationsActive ? (
                  <Bell size={16} strokeWidth={2} />
                ) : (
                  <BellOff size={16} strokeWidth={2} />
                )}
                <span>
                  {isNotificationsActive
                    ? 'Alerts: On'
                    : isNotificationsBlocked
                      ? 'Alerts: Blocked'
                      : 'Enable Alerts'}
                </span>
              </button>
            )}
            <button
              type="button"
              className="lanova-dropdown-item logout"
              role="menuitem"
              onPointerDown={(e) => e.stopPropagation()}
              onTouchEnd={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleLogout(e);
              }}
              onClick={handleLogout}
            >
              <LogOut size={16} strokeWidth={2} />
              <span>Logout</span>
            </button>
          </div>
        )}

        {pushNotice &&
          createPortal(
            <div className="lanova-push-toast anim-scale-in" role="status">
              <span>{pushNotice}</span>
              <button
                type="button"
                className="lanova-push-toast-close"
                onClick={() => setPushNotice('')}
                aria-label="Dismiss notification message"
              >
                ×
              </button>
            </div>,
            document.body
          )}

        {showBlockedGuide &&
          createPortal(
            <div
              className="lanova-push-guide-backdrop"
              onClick={() => setShowBlockedGuide(false)}
              role="dialog"
              aria-modal="true"
              aria-labelledby="lanova-push-guide-title"
            >
              <div
                className="lanova-push-guide-modal anim-scale-in"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="lanova-push-guide-header">
                  <BellOff size={18} />
                  <h3 id="lanova-push-guide-title">Notifications are blocked by your browser</h3>
                </div>
                <p className="lanova-push-guide-desc">
                  Browsers never let websites unblock notifications on their own once blocked. To allow LANOVA alerts:
                </p>
                <ol className="lanova-push-guide-steps">
                  <li>
                    Tap the <strong>settings / lock icon</strong> at the left of your address bar.
                  </li>
                  <li>
                    Open <strong>Permissions</strong> → <strong>Notifications</strong>.
                  </li>
                  <li>
                    Switch it to <strong>Allow</strong> (not Blocked), then tap <strong>Check Again</strong> below.
                  </li>
                </ol>
                <p className="lanova-push-guide-note">
                  Note: Incognito / Private windows always block push notifications.
                </p>
                <div className="lanova-push-guide-actions">
                  <button
                    type="button"
                    className="lanova-push-guide-btn secondary"
                    onClick={() => setShowBlockedGuide(false)}
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    className="lanova-push-guide-btn primary"
                    onClick={async () => {
                      const status = await refreshPushState();
                      if (status.permission === 'granted') {
                        setShowBlockedGuide(false);
                        setPushState((prev) => ({ ...prev, permission: 'granted', subscribed: true }));
                        setPushNotice('Message notifications enabled!');
                        subscribeDeviceToPush(user?.id)
                          .then(() => showEnabledConfirmationNotification())
                          .catch(() => refreshPushState());
                      } else {
                        setPushNotice('Still blocked in browser settings — allow Notifications in the URL bar icon first.');
                      }
                    }}
                  >
                    Check Again
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )}
      </div>
    </header>
  );
}
