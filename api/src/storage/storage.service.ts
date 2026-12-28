import {
  Injectable,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

export interface UploadImageInput {
  buffer: Buffer;
  filename: string;
  contentType: string;
}

export interface StoredImageResult {
  url: string;
  provider: 'supabase';
}

export interface StorageHealthStatus {
  provider: 'supabase';
  status: 'ready' | 'degraded';
}

/**
 * Storage abstraction for listing images backed by Supabase Storage.
 * Configured strictly via env vars:
 * - SUPABASE_URL
 * - SUPABASE_SERVICE_ROLE_KEY
 * - SUPABASE_STORAGE_BUCKET (default: "listing-images")
 *
 * When credentials are not configured, health reports "degraded" and upload
 * attempts fail cleanly with HTTP 503 without leaking details or crashing.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);

  private get supabaseUrl(): string {
    return (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  }

  private get serviceRoleKey(): string {
    return (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  }

  private get bucket(): string {
    return (process.env.SUPABASE_STORAGE_BUCKET ?? 'listing-images').trim();
  }

  private get publicBaseUrl(): string {
    const cdn = (process.env.SUPABASE_CDN_URL ?? '').trim().replace(/\/+$/, '');
    return cdn || this.supabaseUrl;
  }

  publicUrlForObject(objectPath: string): string {
    return `${this.publicBaseUrl}/storage/v1/object/public/${encodeURIComponent(this.bucket)}/${objectPath}`;
  }

  get isSupabaseConfigured(): boolean {
    return Boolean(this.supabaseUrl && this.serviceRoleKey && this.bucket);
  }

  healthStatus(): StorageHealthStatus {
    return {
      provider: 'supabase',
      status: this.isSupabaseConfigured ? 'ready' : 'degraded',
    };
  }

  async uploadListingImage(input: UploadImageInput): Promise<StoredImageResult> {
    if (!this.isSupabaseConfigured) {
      throw new ServiceUnavailableException(
        'Image storage service is currently unavailable',
      );
    }

    const objectPath = `listings/${input.filename}`;
    const uploadUrl = `${this.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${objectPath}`;
    let res: Response;
    try {
      res = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.serviceRoleKey}`,
          apikey: this.serviceRoleKey,
          'Content-Type': input.contentType,
          'x-upsert': 'false',
        },
        body: new Uint8Array(input.buffer),
      });
    } catch {
      this.logger.error('Supabase Storage request failed');
      throw new ServiceUnavailableException(
        'Image storage service is currently unavailable',
      );
    }

    if (!res.ok) {
      this.logger.error(
        `Supabase Storage upload failed with status ${res.status}`,
      );
      throw new InternalServerErrorException('Failed to store listing image');
    }

    const publicUrl = this.publicUrlForObject(objectPath);
    return { url: publicUrl, provider: 'supabase' };
  }
}
