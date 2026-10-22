export interface ItemLocation {
  text: string;
  lat?: number | null;
  lng?: number | null;
  placeId?: string | null;
  provider?: 'google' | 'free_text';
}
