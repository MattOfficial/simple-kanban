-- Add hosted image URL, optional parsed dimensions, and per-card preview toggle to cards
alter table public.cards
  add column if not exists cover_image_url text null,
  add column if not exists cover_image_width integer null,
  add column if not exists cover_image_height integer null,
  add column if not exists show_cover_preview boolean not null default true;
