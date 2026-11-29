import { BACKEND_URL } from '../api/client';

interface ConnectivityProbe {
  url: string;
  isReachable: (response: Response) => boolean;
}

const CONNECTIVITY_PROBES: readonly ConnectivityProbe[] = [
  {
    url: `${BACKEND_URL}/api/cron/daily-notifications`,
    isReachable: (response) => response.ok,
  },
  {
    url: 'https://clients3.google.com/generate_204',
    isReachable: (response) => response.status === 204,
  },
];

async function runProbe(
  probe: ConnectivityProbe,
  signal: AbortSignal,
): Promise<boolean> {
  try {
    const response = await fetch(probe.url, {
      method: 'GET',
      cache: 'no-store',
      signal,
    });
    return probe.isReachable(response);
  } catch {
    return false;
  }
}

/**
 * Checks whether the device has working internet reachability within `timeoutMs`.
 * Resolves `true` as soon as any probe passes, or `false` if all probes fail or time out.
 */
export function checkInternetConnectivity(timeoutMs = 1800): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const controller = new AbortController();
    let settled = false;
    let remaining = CONNECTIVITY_PROBES.length;

    const finish = (reachable: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      controller.abort();
      resolve(reachable);
    };

    const timer = setTimeout(() => finish(false), timeoutMs);

    CONNECTIVITY_PROBES.forEach((probe) => {
      runProbe(probe, controller.signal).then((ok) => {
        if (settled) return;
        if (ok) {
          finish(true);
          return;
        }
        remaining -= 1;
        if (remaining <= 0) {
          finish(false);
        }
      });
    });
  });
}
