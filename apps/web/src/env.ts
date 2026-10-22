// Single place that reads the web layer's env (apps/web/.env.local).
function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`חסר משתנה סביבה ${name} — ראו apps/web/.env.example`);
  return value;
}

export const env = {
  supabaseUrl: required('VITE_SUPABASE_URL', import.meta.env.VITE_SUPABASE_URL),
  supabaseKey: required('VITE_SUPABASE_PUBLISHABLE_KEY', import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY),
  vapidPublicKey: import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined,
  googlePlacesEnabled: import.meta.env.VITE_GOOGLE_PLACES_ENABLED === 'true',
  googleMapsApiKey: import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined,
};
