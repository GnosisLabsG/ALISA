// src/lib/supabase.ts
//
// Server-side Supabase client using service role key.
// Used for file uploads to Supabase Storage.

import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_BUCKET } from "./constants";

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!client) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    }
    client = createClient(url, key, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return client;
}

/**
 * Upload a file to Supabase Storage and return its public URL.
 *
 * @param file - The file buffer
 * @param fileName - Original file name (used to derive path)
 * @param sessionId - Session ID for namespacing
 * @returns Public URL of the uploaded file
 */
export async function uploadFileToStorage(
  file: Buffer,
  fileName: string,
  contentType: string,
  sessionId: string
): Promise<string> {
  const supabase = getSupabase();

  // Build a unique path: sessions/{sessionId}/{timestamp}-{fileName}
  const timestamp = Date.now();
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `sessions/${sessionId}/${timestamp}-${safeName}`;

  const { error } = await supabase.storage
    .from(SUPABASE_BUCKET)
    .upload(path, file, {
      contentType,
      upsert: false,
    });

  if (error) {
    throw new Error(`Supabase upload failed: ${error.message}`);
  }

  const { data: urlData } = supabase.storage
    .from(SUPABASE_BUCKET)
    .getPublicUrl(path);

  return urlData.publicUrl;
}