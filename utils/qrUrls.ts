import type { RestaurantConfig } from '../types';

export const DEFAULT_PUBLIC_ORIGIN = 'https://ais-pre-i7k7exrqtpi6zwjsrpoplx-11277431321.europe-west2.run.app';

export function isLocalHostname(hostname: string): boolean {
    const h = hostname.toLowerCase();
    return (
        h === 'localhost' ||
        h === '127.0.0.1' ||
        h === '0.0.0.0' ||
        h === '::1' ||
        h === '[::1]'
    );
}

/**
 * Normalizes any URL or domain into a clean public origin (`https://host`).
 * - Strips paths, query strings, hash fragments, and trailing slashes.
 * - Converts private AI Studio dev preview hosts (`ais-dev-...`) into the public Shared App host (`ais-pre-...`).
 */
export function normalizePublicOrigin(raw?: string | null): string {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';

    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
        const parsed = new URL(withProtocol);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
        if (parsed.hostname.startsWith('ais-dev-')) {
            parsed.hostname = parsed.hostname.replace(/^ais-dev-/, 'ais-pre-');
        }
        return parsed.origin.replace(/\/$/, '');
    } catch {
        return '';
    }
}

/**
 * Resolves the stable public origin for a restaurant's fixed QR links.
 * Priority:
 * 1. Saved `app.publicUrl` in Firestore (fixed per app).
 * 2. Current browser public origin (automatically converting `ais-dev-` -> `ais-pre-` and skipping `localhost`).
 * 3. Any sibling app's saved `publicUrl`.
 * 4. Default public Shared App origin.
 */
export function resolveAppPublicOrigin(
    app?: RestaurantConfig | null,
    allApps: RestaurantConfig[] = []
): string {
    const savedOwn = normalizePublicOrigin(app?.publicUrl);
    if (savedOwn) {
        try {
            if (!isLocalHostname(new URL(savedOwn).hostname)) {
                return savedOwn;
            }
        } catch {
            // ignore
        }
    }

    if (typeof window !== 'undefined' && window.location?.origin) {
        const current = normalizePublicOrigin(window.location.origin);
        if (current) {
            try {
                if (!isLocalHostname(new URL(current).hostname)) {
                    return current;
                }
            } catch {
                // ignore
            }
        }
    }

    for (const candidate of allApps) {
        const sibling = normalizePublicOrigin(candidate?.publicUrl);
        if (sibling) {
            try {
                if (!isLocalHostname(new URL(sibling).hostname)) {
                    return sibling;
                }
            } catch {
                // ignore
            }
        }
    }

    return DEFAULT_PUBLIC_ORIGIN;
}

/**
 * Validates that a QR target URL strictly points to a specific restaurant app
 * in either `client` or `admin` mode — and NEVER to the Master App.
 */
export function isSafeRestaurantQrUrl(
    url: string,
    expectedAppId: string,
    expectedMode: 'client' | 'admin'
): boolean {
    if (!url || !expectedAppId) return false;
    try {
        const parsed = new URL(url);
        if (parsed.hostname.startsWith('ais-dev-')) return false;
        const params = parsed.searchParams;
        if (params.get('master') === 'true') return false;
        if (params.get('app') !== expectedAppId) return false;
        if (expectedMode === 'client') {
            return params.get('client') === 'true' && params.get('admin') !== 'true';
        }
        return params.get('admin') === 'true' && params.get('client') !== 'true';
    } catch {
        return false;
    }
}

export interface ParsedRouteState {
    appId: string | null;
    isExplicitMaster: boolean;
    isClientUrl: boolean;
    isOwnerUrl: boolean;
    isMasterAdmin: boolean;
}

/**
 * Parses restaurant route parameters from BOTH query string (`?app=...&client=true`)
 * and legacy hash routes (`/#/?app=...&client=true`).
 *
 * CRITICAL INVARIANT: Whenever an `app` ID, `client=true`, or `admin=true` is present
 * (and `master=true` is not explicitly set), `isMasterAdmin` is ALWAYS `false`.
 */
export function parseRestaurantRouteFromLocation(): ParsedRouteState {
    if (typeof window === 'undefined') {
        return {
            appId: null,
            isExplicitMaster: false,
            isClientUrl: false,
            isOwnerUrl: false,
            isMasterAdmin: true,
        };
    }

    const searchParams = new URLSearchParams(window.location.search);
    const rawHash = window.location.hash || '';
    const hashQuery = rawHash.includes('?')
        ? rawHash.slice(rawHash.indexOf('?') + 1)
        : rawHash.replace(/^#\/?/, '');
    const hashParams = new URLSearchParams(hashQuery);

    const appId = (searchParams.get('app') || hashParams.get('app') || '').trim() || null;
    const isExplicitMaster =
        searchParams.get('master') === 'true' || hashParams.get('master') === 'true';
    const isPathGestion = window.location.pathname.toLowerCase().includes('/gestion');

    const isOwnerUrl =
        !isExplicitMaster &&
        (searchParams.get('admin') === 'true' ||
            hashParams.get('admin') === 'true' ||
            rawHash === '#admin' ||
            isPathGestion);

    const isClientUrl =
        !isExplicitMaster &&
        !isOwnerUrl &&
        (searchParams.get('client') === 'true' ||
            hashParams.get('client') === 'true' ||
            Boolean(appId));

    const isMasterAdmin = isExplicitMaster || (!appId && !isClientUrl && !isOwnerUrl);

    return {
        appId,
        isExplicitMaster,
        isClientUrl,
        isOwnerUrl,
        isMasterAdmin,
    };
}
