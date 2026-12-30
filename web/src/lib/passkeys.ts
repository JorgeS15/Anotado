import { apiUrl } from './account';
import { t } from './i18n';
import { clientId } from './clock';

/**
 * Passkeys (WebAuthn) in the browser. The server sends options with binary
 * fields in base64url and receives the responses the same way.
 */

const toBytes = (text: string): Uint8Array<ArrayBuffer> => {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

const toText = (buffer: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

export function passkeysSupported(): boolean {
  return typeof window !== 'undefined' && 'PublicKeyCredential' in window && !!navigator.credentials;
}

export class PasskeyCancelled extends Error {}

async function post<T>(path: string, body: unknown = {}, user?: string): Promise<T> {
  const res = await fetch(apiUrl(path, user), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Client-Id': clientId },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

/** The user closed the browser's dialog or it timed out: not an error to report. */
function cancelled(err: unknown) {
  return err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError');
}

/** A name for a new passkey, from this device: "Android", "iPhone", "Windows"… */
export function deviceName(userAgent = navigator.userAgent): string {
  if (/iPhone/.test(userAgent)) return 'iPhone';
  if (/iPad/.test(userAgent)) return 'iPad';
  if (/Android/.test(userAgent)) return 'Android';
  if (/Windows/.test(userAgent)) return 'Windows';
  if (/CrOS/.test(userAgent)) return 'ChromeOS';
  if (/Mac OS X|Macintosh/.test(userAgent)) return 'Mac';
  if (/Linux/.test(userAgent)) return 'Linux';
  return 'Passkey';
}

/** "Chrome · Android", "Safari · iPhone", "Firefox · Windows". */
export function describeDevice(userAgent: string): string {
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /SamsungBrowser/.test(userAgent)
      ? 'Samsung Internet'
      : /Firefox\//.test(userAgent)
        ? 'Firefox'
        : /Chrome\/|CriOS/.test(userAgent)
          ? 'Chrome'
          : /Safari\//.test(userAgent)
            ? 'Safari'
            : '';
  const device = deviceName(userAgent);
  return [browser, device === 'Passkey' ? '' : device].filter(Boolean).join(' · ') || userAgent.slice(0, 40) || '?';
}

/** Creates a passkey on this device and saves it on the server. */
export async function registerPasskey(name: string): Promise<void> {
  const options = await post<{
    challenge: string;
    rp: PublicKeyCredentialRpEntity;
    user: { id: string; name: string; displayName: string };
    pubKeyCredParams: PublicKeyCredentialParameters[];
    authenticatorSelection: AuthenticatorSelectionCriteria;
    excludeCredentials: { type: 'public-key'; id: string }[];
    timeout: number;
  }>('/api/passkeys/options');
  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.create({
      publicKey: {
        ...options,
        challenge: toBytes(options.challenge),
        user: { ...options.user, id: toBytes(options.user.id) },
        excludeCredentials: options.excludeCredentials.map((c) => ({ ...c, id: toBytes(c.id) })),
      },
    })) as PublicKeyCredential | null;
  } catch (err) {
    if (cancelled(err)) throw new PasskeyCancelled();
    throw err;
  }
  if (!credential) throw new PasskeyCancelled();
  const response = credential.response as AuthenticatorAttestationResponse;
  const publicKey = response.getPublicKey?.();
  if (!publicKey) throw new Error(t('Este browser não consegue criar passkeys para o Anotado.'));
  await post('/api/passkeys', {
    id: credential.id,
    name,
    clientDataJSON: toText(response.clientDataJSON),
    authenticatorData: toText(response.getAuthenticatorData()),
    publicKey: toText(publicKey),
    publicKeyAlgorithm: response.getPublicKeyAlgorithm(),
  });
}

/** Signs in with a passkey of this site. Throws PasskeyCancelled if the user gave up. */
export async function loginWithPasskey(user?: string): Promise<void> {
  const options = await post<{ challenge: string; rpId: string; userVerification: UserVerificationRequirement; timeout: number }>(
    '/api/passkeys/login/options', {}, user,
  );
  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.get({
      publicKey: { ...options, challenge: toBytes(options.challenge) },
    })) as PublicKeyCredential | null;
  } catch (err) {
    if (cancelled(err)) throw new PasskeyCancelled();
    throw err;
  }
  if (!credential) throw new PasskeyCancelled();
  const response = credential.response as AuthenticatorAssertionResponse;
  await post('/api/passkeys/login', {
    id: credential.id,
    clientDataJSON: toText(response.clientDataJSON),
    authenticatorData: toText(response.authenticatorData),
    signature: toText(response.signature),
  }, user);
}
