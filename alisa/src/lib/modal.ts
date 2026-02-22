// src/lib/modal.ts
//
// Helpers to call Modal serverless endpoints for document processing.
// All endpoints use multipart/form-data (Form fields), NOT JSON.
//
// Three endpoints:
//   1. PDF conversion (MinerU) — file upload → Markdown
//   2. DOCX conversion (Pandoc+Mammoth) — file upload → Markdown
//   3. Document chunker (Docling+Voyage) — markdown_content form field → Chunks

const MODAL_API_KEY = process.env.MODAL_MINDE_API_KEY!;
const PDF_ENDPOINT = process.env.MODAL_PDF_ENDPOINT!;
const DOCX_ENDPOINT = process.env.MODAL_DOCX_ENDPOINT!;
const CHUNKER_ENDPOINT = process.env.MODAL_CHUNKER_ENDPOINT!;

// -------------------------------------------------------------------
// Types
// -------------------------------------------------------------------

export interface ModalChunk {
  text: string;
  metadata: {
    headings?: string[];
    content_type?: string;
    chunk_index?: number;
    [key: string]: unknown;
  };
}

interface ConversionResponse {
  success: boolean;
  markdown: string;
  markdown_url?: string;
  filename: string;
  agent_id: string;
  document_id: string;
}

interface ChunkerResponse {
  status: string;
  chunks: {
    chunk_id: number;
    text: string;
    metadata: {
      headings?: string[];
      heading_level?: number;
      content_type?: string;
    };
    statistics: {
      char_count: number;
      sentence_count: number;
      has_math: boolean;
      has_table: boolean;
      has_image: boolean;
    };
    [key: string]: unknown;
  }[];
  summary: {
    stage1_chunks: number;
    final_chunks: number;
    total_characters: number;
    average_chunk_size: number;
  };
}

// -------------------------------------------------------------------
// PDF Conversion
// -------------------------------------------------------------------

/**
 * Convert a PDF to Markdown using MinerU via Modal.
 * Sends the actual file as multipart/form-data.
 * Modal handles image extraction → uploads to its own Supabase bucket.
 *
 * @param fileBuffer - The raw PDF bytes
 * @param fileName - Original file name
 * @param agentId - Agent ID for storage path
 * @param documentId - Document ID for storage path
 */
export async function convertPdf(
  fileBuffer: Buffer,
  fileName: string,
  agentId: string,
  documentId: string
): Promise<ConversionResponse> {
  console.log(`[modal] Converting PDF: ${fileName}`);

  const form = new FormData();
  form.append("api_key", MODAL_API_KEY);
  form.append("action", "convert");
  form.append("agent_id", agentId);
  form.append("document_id", documentId);
  form.append("file", new Blob([fileBuffer]), fileName);

  const res = await fetch(PDF_ENDPOINT, {
    method: "POST",
    body: form,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`PDF conversion failed (${res.status}): ${text}`);
  }

  return res.json();
}

// -------------------------------------------------------------------
// DOCX Conversion
// -------------------------------------------------------------------

/**
 * Convert a DOCX to Markdown using Pandoc+Mammoth via Modal.
 * Sends the actual file as multipart/form-data.
 *
 * @param fileBuffer - The raw DOCX bytes
 * @param fileName - Original file name
 * @param agentId - Agent ID for storage path
 * @param documentId - Document ID for storage path
 */
export async function convertDocx(
  fileBuffer: Buffer,
  fileName: string,
  agentId: string,
  documentId: string
): Promise<ConversionResponse> {
  console.log(`[modal] Converting DOCX: ${fileName}`);

  const form = new FormData();
  form.append("api_key", MODAL_API_KEY);
  form.append("action", "convert");
  form.append("agent_id", agentId);
  form.append("document_id", documentId);
  form.append("file", new Blob([fileBuffer]), fileName);

  const res = await fetch(DOCX_ENDPOINT, {
    method: "POST",
    body: form,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`DOCX conversion failed (${res.status}): ${text}`);
  }

  return res.json();
}

// -------------------------------------------------------------------
// Chunking
// -------------------------------------------------------------------

/**
 * Chunk a Markdown document using semantic chunking via Modal.
 * Uses form-data fields (not file upload).
 *
 * @param markdown - The markdown content to chunk
 * @param documentId - ID to tag chunks with
 * @param agentId - Agent ID for metadata
 * @returns Array of chunks with text and metadata
 */
export async function chunkDocument(
  markdown: string,
  documentId: string,
  agentId: string
): Promise<ModalChunk[]> {
  console.log(`[modal] Chunking document: ${documentId} (${markdown.length} chars)`);

  const form = new FormData();
  form.append("api_key", MODAL_API_KEY);
  form.append("action", "chunk");
  form.append("markdown_content", markdown);
  form.append("agent_id", agentId);
  form.append("document_id", documentId);
  form.append("output_format", "json");

  const res = await fetch(CHUNKER_ENDPOINT, {
    method: "POST",
    body: form,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Chunking failed (${res.status}): ${text}`);
  }

  const data: ChunkerResponse = await res.json();

  if (data.status !== "success") {
    throw new Error("Chunker returned non-success status");
  }

  console.log(
    `[modal] Got ${data.summary.final_chunks} chunks ` +
    `(stage1: ${data.summary.stage1_chunks}, avg size: ${data.summary.average_chunk_size})`
  );

  // Map to our ModalChunk shape
  return data.chunks.map((c) => ({
    text: c.text,
    metadata: {
      headings: c.metadata.headings || [],
      content_type: c.metadata.content_type || "text",
      chunk_index: c.chunk_id,
    },
  }));
}