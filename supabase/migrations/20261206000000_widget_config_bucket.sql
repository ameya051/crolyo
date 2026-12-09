-- Public bucket holding one widget config file per site ({site_id}.json), so
-- the embed loader can read it from the Storage CDN instead of calling the
-- config API. Contents are public by design (name, color, welcome message,
-- publishable key). No anon/authenticated policies: only the service key
-- writes, from the publishWidgetConfig server action and the backfill script.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'widget-config',
  'widget-config',
  true,
  16384,
  array['application/json']
)
on conflict (id) do nothing;
