export const frontendEnv = {
  apiBaseUrl: (
    (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() ||
    'http://localhost:3000'
  ).replace(/\/+$/, ''),
  publicVerifyBaseUrl: (
    (import.meta.env.VITE_PUBLIC_VERIFY_BASE_URL as string | undefined)?.trim() ||
    `${typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'}/verify`
  ).replace(/\/+$/, ''),
} as const;
