// src/app/api/session/cleanup/route.ts
//
// Deletes all vectors in a session's Pinecone namespace and
// cleans up uploaded files from Google Cloud Storage.
// Called when a session ends to avoid data leaking across sessions.

import { NextRequest, NextResponse } from "next/server";
import { deleteNamespace } from "@/lib/pinecone";
import { deleteSessionFiles } from "@/lib/gcs";

export async function POST(req: NextRequest) {
  try {
    const { namespace, sessionId } = await req.json();

    if (!namespace) {
      return NextResponse.json(
        { error: "namespace is required" },
        { status: 400 }
      );
    }

    // Safety: only allow deleting session-scoped namespaces
    if (!namespace.startsWith("session-")) {
      return NextResponse.json(
        { error: "Can only delete session namespaces" },
        { status: 403 }
      );
    }

    // Delete Pinecone vectors
    await deleteNamespace(namespace);

    // Delete uploaded files from Google Cloud Storage
    if (sessionId) {
      try {
        await deleteSessionFiles(sessionId);
      } catch (gcsErr) {
        // Non-fatal: log but don't fail the request
        console.warn("[session/cleanup] GCS cleanup failed:", gcsErr);
      }
    }

    return NextResponse.json({ deleted: true, namespace });
  } catch (error) {
    console.error("[session/cleanup] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Cleanup failed" },
      { status: 500 }
    );
  }
}