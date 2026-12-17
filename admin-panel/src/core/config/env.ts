/** Public build-time config (inlined by Next.js). */
export const env = {
  apiUrl: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000',
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321',
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
  /** Browser key restricted (HTTP referrer) to the console's domain, Maps JavaScript API only. */
  googleMapsKey: process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? '',
  /** PostHog project key (phc_…). Analytics stay off without it. */
  posthogKey: process.env.NEXT_PUBLIC_POSTHOG_KEY ?? '',
  posthogHost: process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com',
  /** PostHog app host for toolbar links: https://us.posthog.com or https://eu.posthog.com. */
  posthogUiHost: (process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com').replace('.i.posthog.com', '.posthog.com'),
  sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN ?? '',
};
