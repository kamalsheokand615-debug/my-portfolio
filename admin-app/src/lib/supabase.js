import { createClient } from '@supabase/supabase-js'

const VITE_SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const VITE_SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabaseMissing = !VITE_SUPABASE_URL || !VITE_SUPABASE_ANON_KEY
export const supabaseMissingMessage =
  'Supabase settings (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) Vercel mein set nahi hain'

export const supabase = supabaseMissing
  ? null
  : createClient(VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true },
    })
