import { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { ChevronDown, MessageSquare, Radio, LogOut, Bell, BellOff } from 'lucide-react';
import Avatar from './Avatar';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import {
  getPushStatus,
  enablePushNotifications,
  disablePushNotifications,
  syncExistingPushSubscription,
  clearAppNotifications,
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
  const [pushBusy, setPushBusy] = useState(false);
  const [pushNotice, setPushNotice] = useState('');
  const [pushState, setPushState] = useState({
    supported: false,
    iosNeedsInstall: false,
    permission: 'default',
    subscribed: false,
  });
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
    const status = await getPushStatus();
    setPushState(status);
    return status;
  }, []);

  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    (async () => {
      const status = await getPushStatus();
      if (!active) return;
      setPushState(status);
      if (status.supported && status.permission === 'granted') {
        await syncExistingPushSubscription();
        const updated = await getPushStatus();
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
    const timer = setTimeout(() => setPushNotice(''), 6000);
    return () => clearTimeout(timer);
  }, [pushNotice]);

  const isNotificationsActive = pushState.subscribed && pushState.permission === 'granted';

  const handleToggleNotifications = async (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (pushBusy) return;
    setPushBusy(true);
    setPushNotice('');
    try {
      if (isNotificationsActive) {
        await disablePushNotifications();
        setPushNotice('Message notifications turned off for this device.');
      } else {
        await enablePushNotifications();
        setPushNotice('Message notifications enabled!');
      }
      await refreshPushState();
    } catch (error) {
      setPushNotice(error.message || 'Could not update notification settings.');
    } finally {
      setPushBusy(false);
      setMenuOpen(false);
    }
  };

  const handleLogout = async (e) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setMenuOpen(false);
    await disablePushNotifications().catch(() => {});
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
            className={`lanova-header-bell-btn${isNotificationsActive ? ' active' : ' attention'}`}
            onClick={handleToggleNotifications}
            disabled={pushBusy}
            title={
              isNotificationsActive
                ? 'Message notifications on (tap to turn off)'
                : 'Enable message notifications'
            }
            aria-label={
              isNotificationsActive
                ? 'Message notifications enabled'
                : 'Enable message notifications'
            }
          >
            {isNotificationsActive ? <Bell size={16} /> : <BellOff size={16} />}
            {!isNotificationsActive && <span className="lanova-bell-label">Alerts</span>}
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
                disabled={pushBusy}
                onPointerDown={(e) => e.stopPropagation()}
                onTouchEnd={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleToggleNotifications(e);
                }}
                onClick={handleToggleNotifications}
              >
                {isNotificationsActive ? (
                  <Bell size={16} strokeWidth={2} />
                ) : (
                  <BellOff size={16} strokeWidth={2} />
                )}
                <span>{isNotificationsActive ? 'Alerts: On' : 'Enable Alerts'}</span>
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

        {pushNotice && (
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
          </div>
        )}
      </div>
    </header>
  );
}
