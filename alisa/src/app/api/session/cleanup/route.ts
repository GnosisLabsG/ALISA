// src/app/api/session/cleanup/route.ts
//
// Deletes all vectors in a session's Pinecone namespace.
// Called when a session ends to avoid data leaking across sessions.

import { NextRequest, NextResponse } from "next/server";
import { deleteNamespace } from "@/lib/pinecone";

export async function POST(req: NextRequest) {
  try {
    const { namespace } = await req.json();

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

    await deleteNamespace(namespace);

    return NextResponse.json({ deleted: true, namespace });
  } catch (error) {
    console.error("[session/cleanup] Error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Cleanup failed" },
      { status: 500 }
    );
  }
}