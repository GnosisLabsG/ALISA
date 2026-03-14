// src/lib/gcs.ts
//
// Google Cloud Storage client for document and image uploads.
//
// Authentication:
//   - On Cloud Run: auto-authenticates via the service account
//   - Local dev: uses Application Default Credentials
//     (run `gcloud auth application-default login`)
//   - Or set GOOGLE_APPLICATION_CREDENTIALS env var pointing to a service account key
//
// Replaces Supabase Storage for file uploads during document processing.

import { Storage } from "@google-cloud/storage";

let storage: Storage | null = null;

function getStorage(): Storage {
  if (!storage) {
    // On Cloud Run, this auto-discovers credentials from the metadata server.
    // Locally, it uses ADC or GOOGLE_APPLICATION_CREDENTIALS.
    storage = new Storage({
      projectId: process.env.GOOGLE_CLOUD_PROJECT,
    });
  }
  return storage;
}

/**
 * Get the configured GCS bucket name.
 * Falls back to a default if not set.
 */
function getBucketName(): string {
  const bucket = process.env.GCS_BUCKET_NAME;
  if (!bucket) {
    throw new Error("GCS_BUCKET_NAME environment variable is not configured");
  }
  return bucket;
}

/**
 * Upload a file to Google Cloud Storage and return its public URL.
 *
 * @param file - The file buffer
 * @param fileName - Original file name (used to derive path)
 * @param contentType - MIME type of the file
 * @param sessionId - Session ID for namespacing
 * @returns Public URL of the uploaded file
 */
export async function uploadFileToStorage(
  file: Buffer,
  fileName: string,
  contentType: string,
  sessionId: string
): Promise<string> {
  const gcs = getStorage();
  const bucketName = getBucketName();
  const bucket = gcs.bucket(bucketName);

  // Build a unique path: sessions/{sessionId}/{timestamp}-{fileName}
  const timestamp = Date.now();
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `sessions/${sessionId}/${timestamp}-${safeName}`;

  const blob = bucket.file(path);

  await blob.save(file, {
    contentType,
    resumable: false, // Small files don't need resumable uploads
    metadata: {
      cacheControl: "public, max-age=31536000", // 1 year cache
    },
  });

  // Return the public URL
  return `https://storage.googleapis.com/${bucketName}/${path}`;
}

/**
 * Delete all files under a session prefix.
 * Called during session cleanup to remove uploaded documents.
 *
 * @param sessionId - Session ID whose files should be deleted
 */
export async function deleteSessionFiles(sessionId: string): Promise<void> {
  const gcs = getStorage();
  const bucketName = getBucketName();
  const bucket = gcs.bucket(bucketName);

  const prefix = `sessions/${sessionId}/`;

  try {
    await bucket.deleteFiles({ prefix, force: true });
    console.log(`[gcs] Deleted files with prefix: ${prefix}`);
  } catch (err) {
    // If no files exist, that's fine
    console.warn(`[gcs] Cleanup for ${prefix}:`, err);
  }
}

/**
 * Check if the GCS bucket is accessible.
 * Useful for health checks and startup validation.
 */
export async function checkBucketAccess(): Promise<boolean> {
  try {
    const gcs = getStorage();
    const bucketName = getBucketName();
    const [exists] = await gcs.bucket(bucketName).exists();
    return exists;
  } catch {
    return false;
  }
}