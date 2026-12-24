/**
 * Bridge connecting React Router Data Router loaders/actions to the live
 * AuthSessionProvider and TanStack QueryClient mounted in the React tree.
 *
 * Keeps route definitions side-effect free and compatible with both
 * createBrowserRouter and test-isolated createMemoryRouter instances.
 */

/**
 * @typedef {{
 *   id: symbol,
 *   queryClient: import("@tanstack/react-query").QueryClient,
 *   getAuth: () => {
 *     status: string,
 *     user: any,
 *     isChecking: boolean,
 *     authorizedRequest: (path: string, options?: any) => Promise<any>,
 *     authApi: { requestAuthorized: (path: string, options?: any, token?: string | null) => Promise<any> },
 *   },
 *   waitUntilAuthReady: (signal?: AbortSignal) => Promise<void>,
 * }} RouterBridge
 */

/** @type {RouterBridge | null} */
let activeBridge = null;

/** @type {Set<(bridge: RouterBridge) => void>} */
const waiters = new Set();

/** @param {RouterBridge} bridge */
export function registerRouterBridge(bridge) {
  activeBridge = bridge;
  for (const resolve of waiters) {
    resolve(bridge);
  }
  waiters.clear();
}

/** @param {symbol} id */
export function unregisterRouterBridge(id) {
  if (activeBridge?.id === id) {
    activeBridge = null;
  }
}

/**
 * Wait for the mounted AuthSessionProvider/QueryClient bridge.
 * @param {AbortSignal} [signal]
 * @returns {Promise<RouterBridge>}
 */
export function getRouterBridge(signal) {
  if (activeBridge) return Promise.resolve(activeBridge);
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    /** @param {RouterBridge} bridge */
    function onReady(bridge) {
      signal?.removeEventListener("abort", onAbort);
      resolve(bridge);
    }
    function onAbort() {
      waiters.delete(onReady);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    }
    waiters.add(onReady);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
