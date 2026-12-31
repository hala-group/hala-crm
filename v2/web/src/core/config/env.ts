export const ENV = {
  apiUrl:
    import.meta.env.VITE_API_URL ||
    (import.meta.env.DEV ? 'http://localhost:3100/api' : `${globalThis.location.origin}/api`),
} as const;
