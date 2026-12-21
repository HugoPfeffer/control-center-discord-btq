/** Named aliases over the types generated from dashboard.openapi.yaml. */
import type { components, paths } from '../generated/api';

export type { FieldError } from '../schema-form/types';

export type Me = paths['/api/v1/me']['get']['responses'][200]['content']['application/json'];
export type Bot = components['schemas']['Bot'];
export type Version = components['schemas']['Version'];
export type MediaUpload = components['schemas']['MediaUpload'];

/**
 * What `POST /api/v1/media` answers (D-48, D-57): `durationSeconds` is set for audio only, and is
 * still read defensively by its one caller.
 */
export type StoredMedia = MediaUpload;
export type ConfigView = components['schemas']['ConfigView'];
export type HealthSample =
  paths['/api/v1/bots/{id}/health']['get']['responses'][200]['content']['application/json']['health'][number];
export type Guild =
  paths['/api/v1/bots/{id}/guilds']['get']['responses'][200]['content']['application/json']['guilds'][number];
export type PlatformEvent =
  paths['/api/v1/bots/{id}/events']['get']['responses'][200]['content']['application/json']['events'][number];
export type Revision =
  paths['/api/v1/bots/{id}/config/revisions']['get']['responses'][200]['content']['application/json']['revisions'][number];
export type PlatformStatus =
  paths['/api/v1/platform/status']['get']['responses'][200]['content']['application/json'];
export type HealthSummary =
  paths['/api/v1/health/summary']['get']['responses'][200]['content']['application/json'];
export type HealthBucket = HealthSummary['bots'][number]['buckets'][number];
