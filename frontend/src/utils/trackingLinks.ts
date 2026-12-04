const ENV_PUBLIC_URL = (import.meta.env.VITE_PUBLIC_APP_URL || '').replace(/\/+$/, '');

/**
 * Resolves the public hosted base URL for driver mobile tracking links.
 * Never leaks localhost/127.0.0.1 to driver links — uses the live hosted domain
 * (https://safalexports.com) when developing locally, or window.location.origin on live hosts.
 */
export function getHostedTrackingOrigin(): string {
  if (ENV_PUBLIC_URL) return ENV_PUBLIC_URL;
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return 'https://safalexports.com';
    }
    return window.location.origin;
  }
  return 'https://safalexports.com';
}

export function buildDriverTrackingUrl(tokenOrUrl: string): string {
  if (!tokenOrUrl) return '';
  if (tokenOrUrl.startsWith('http://') || tokenOrUrl.startsWith('https://')) {
    return tokenOrUrl;
  }
  const cleanPath = tokenOrUrl.startsWith('/track/')
    ? tokenOrUrl
    : `/track/${tokenOrUrl.replace(/^\/+/, '')}`;
  return `${getHostedTrackingOrigin()}${cleanPath}`;
}

export function buildDriverApkUrl(token?: string): string {
  if (token) {
    return `${getHostedTrackingOrigin()}/api/tracking/driver/${encodeURIComponent(token)}/download-apk`;
  }
  return `${getHostedTrackingOrigin()}/downloads/safal-driver.apk`;
}
