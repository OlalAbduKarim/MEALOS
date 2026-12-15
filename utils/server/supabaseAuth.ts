import { createClient, SupabaseClient } from '@supabase/supabase-js';

export function createServiceRoleSupabaseClient(): SupabaseClient | null {
  const url = (process.env.VITE_SUPABASE_URL || 'https://xojheaczfnlsszghykej.supabase.co').replace(/\/$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, { auth: { persistSession: false } });
}

export function createUserScopedSupabaseClient(bearerToken: string): SupabaseClient {
  const url = (process.env.VITE_SUPABASE_URL || 'https://xojheaczfnlsszghykej.supabase.co').replace(/\/$/, '');
  const anonKey =
    process.env.VITE_SUPABASE_ANON_KEY ||
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhvamhlYWN6Zm5sc3N6Z2h5a2VqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMwMzg4MDYsImV4cCI6MjEwODYxNDgwNn0.3t7d3gIbD7K2Hp-oRiwW0-W55yWAURpx54icPsMYZHg';
  return createClient(url, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${bearerToken}` } }
  });
}
