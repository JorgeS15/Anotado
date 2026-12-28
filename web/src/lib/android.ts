export const embedded = import.meta.env.MODE === 'embedded';

declare global {
  interface Window {
    AnotadoDevice?: { postMessage: (value: string) => void };
    anotadoBack?: () => boolean;
    anotadoOpen?: (id: string) => void;
  }
}

export function device(value: string) {
  if (embedded) window.AnotadoDevice?.postMessage(value);
}
