import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

export interface UploadImageInput {
  buffer: Buffer;
  filename: string;
  contentType: string;
}

export interface StoredImageResult {
  url: string;
  provider: 'supabase' | 'local';
}

/**
 * Storage abstraction for listing images.
 * - Production (Supabase): uses SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 *   and SUPABASE_STORAGE_BUCKET (default: "listing-images") via env vars only.
 * - Local dev / CI fallback: writes to ./uploads/listings when Supabase env
 *   vars are not configured.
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

  get isSupabaseConfigured(): boolean {
    return Boolean(this.supabaseUrl && this.serviceRoleKey && this.bucket);
  }

  async uploadListingImage(input: UploadImageInput): Promise<StoredImageResult> {
    if (this.isSupabaseConfigured) {
      return this.uploadToSupabase(input);
    }
    return this.uploadToLocalDisk(input);
  }

  private async uploadToSupabase(
    input: UploadImageInput,
  ): Promise<StoredImageResult> {
    const objectPath = `listings/${input.filename}`;
    const uploadUrl = `${this.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${objectPath}`;
    const res = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.serviceRoleKey}`,
        apikey: this.serviceRoleKey,
        'Content-Type': input.contentType,
        'x-upsert': 'false',
      },
      body: new Uint8Array(input.buffer),
    });

    if (!res.ok) {
      this.logger.error(
        `Supabase Storage upload failed with status ${res.status}`,
      );
      throw new InternalServerErrorException('Failed to store listing image');
    }

    const publicUrl = `${this.supabaseUrl}/storage/v1/object/public/${encodeURIComponent(this.bucket)}/${objectPath}`;
    return { url: publicUrl, provider: 'supabase' };
  }

  private uploadToLocalDisk(input: UploadImageInput): StoredImageResult {
    const dir = join(process.cwd(), 'uploads', 'listings');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, input.filename), input.buffer);
    return { url: `/uploads/listings/${input.filename}`, provider: 'local' };
  }
}
