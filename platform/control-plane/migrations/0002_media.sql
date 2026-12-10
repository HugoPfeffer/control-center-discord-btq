-- Uploaded embed images (D-48). One row per SHA-256 of the bytes. Owned by platform_cp.
create table if not exists platform.media (
  id              text primary key,                 -- sha256 of bytes, lowercase hex
  content_type    text not null,
  bytes           bytea not null,
  size            integer not null,
  created_at      timestamptz not null default now(),
  used            boolean not null default false
);
