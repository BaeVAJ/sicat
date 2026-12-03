import { isMobileApp} from './mobileAuth';

const eventTypes = [
    'inventory.created',
    'inventory.updated',
    'inventory.deleted',
    'material-request.created',
    'material-request.updated',
    'ticket.created',
    'ticket.updated',
    'assignment.created',
    'assignment.returned',
];

export const INITIAL_RETRY_DELAY_MS = 1000;
export const MAX_RETRY_DELAY_MS = 30000;
export const BACKOFF_FACTOR = 2;
export const JITTER_RATIO = 0.25;

let connection = null;
let reconnectTimer = null;
let retryAttempt = 0;
let sessionRevoked = false;
let lifecycleListenersAttached = false;
const subscribers = new Set();

function clearReconnectTimer() {
    if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
}

function computeBackoffDelay(attempt) {
    const base = Math.min(INITIAL_RETRY_DELAY_MS * (BACKOFF_FACTOR ** attempt), MAX_RETRY_DELAY_MS);
    const jitter = Math.round(Math.random() * base * JITTER_RATIO);
    return Math.min(base + jitter, MAX_RETRY_DELAY_MS);
}

function closeConnection({ cancelReconnect = true } = {}) {
    if (cancelReconnect) {
        clearReconnectTimer();
    }

    if (!connection) return;

    connection.handlers.forEach(([type, handler]) =>
        connection.source.removeEventListener(type, handler)
    );
    connection.source.onopen = null;
    connection.source.onerror = null;

    connection.source.close();
    connection = null;
}

function scheduleReconnect() {
    if (subscribers.size === 0 || sessionRevoked || reconnectTimer !== null || connection) {
        return;
    }

    const delay = computeBackoffDelay(retryAttempt);
    retryAttempt += 1;

    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (subscribers.size === 0 || sessionRevoked || connection) {
            return;
        }
        connection = createConnection();
    }, delay);
}

function attachLifecycleListeners() {
    if (lifecycleListenersAttached || typeof window === 'undefined') {
        return;
    }

    lifecycleListenersAttached = true;

    window.addEventListener('beforeunload', () => {
        closeConnection({ cancelReconnect: true });
    });

    window.addEventListener('online', () => {
        if (subscribers.size > 0 && !sessionRevoked && !connection) {
            clearReconnectTimer();
            retryAttempt = 0;
            connection = createConnection();
        }
    });
}

function createConnection() {
    const baseUrl = (import.meta.env?.VITE_API_URL || '/api').replace(/\/+$/, '');

    const source = new EventSource(
        `${baseUrl}/events/stream`,
        { withCredentials: true }
    );

    const onConnected = () => {
        if (!connection || connection.source !== source) return;
        retryAttempt = 0;
        clearReconnectTimer();
    };

    source.onopen = onConnected;

    const handlers = eventTypes.map((type) => {
        const handler = (event) => {
            let payload;

            try {
                payload = JSON.parse(event.data);
            } catch {
                return;
            }

            subscribers.forEach((subscriber) => {
                subscriber(type, payload);
            });
        };

        source.addEventListener(type, handler);

        return [type, handler];
    });

    source.addEventListener('connected', onConnected);
    handlers.push(['connected', onConnected]);

    const onSessionRevoked = () => {
        if (!connection || connection.source !== source) return;
        sessionRevoked = true;
        retryAttempt = 0;
        closeConnection({ cancelReconnect: true });
        if (typeof window !== 'undefined' && window.location.pathname.toLowerCase() !== '/login') {
            window.location.href = '/Login';
        }
    };
    source.addEventListener('session_revoked', onSessionRevoked);
    handlers.push(['session_revoked', onSessionRevoked]);

    source.onerror = () => {
        if (!connection || connection.source !== source) return;

        closeConnection({ cancelReconnect: false });

        if (subscribers.size > 0 && !sessionRevoked) {
            scheduleReconnect();
        }
    };

    return {
        source,
        handlers
    };
}

export function subscribeToEvents(onEvent) {
    if(isMobileApp() || typeof onEvent !== 'function'){
        return () => {};
    }
    if (typeof onEvent !== 'function') {
        return () => {};
    }

    attachLifecycleListeners();
    sessionRevoked = false;
    subscribers.add(onEvent);

    if (!connection && reconnectTimer === null) {
        connection = createConnection();
    }

    return () => {
        subscribers.delete(onEvent);

        if (subscribers.size === 0) {
            retryAttempt = 0;
            closeConnection({ cancelReconnect: true });
        }
    };
}