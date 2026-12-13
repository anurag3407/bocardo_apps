import { createClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';
import { env } from '../config/env';
import { authStorage } from '../storage/kv';

/** Supabase is used for auth and realtime only — all data goes through the Bocardo API. */
export const supabase = createClient(env.supabaseUrl, env.supabaseAnonKey, {
  auth: {
    storage: authStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Refresh tokens only while the app is actively in the foreground (including stopping the
// ticker after initialization when launched headlessly by background location or FCM tasks).
function syncAutoRefresh(state: string | null | undefined) {
  if (state === 'active') void supabase.auth.startAutoRefresh();
  else void supabase.auth.stopAutoRefresh();
}

void supabase.auth.initialize().finally(() => syncAutoRefresh(AppState.currentState));
AppState.addEventListener('change', syncAutoRefresh);
