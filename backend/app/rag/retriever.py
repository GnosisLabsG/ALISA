"""
RAG retrieval engine.
Handles Pinecone queries, OpenAI embeddings, and BGE reranking.
"""

import asyncio
import logging
from typing import Optional

from openai import OpenAI
from pinecone import Pinecone

from app.config import (
    OPENAI_API_KEY,
    EMBEDDING_MODEL,
    PINECONE_API_KEY,
    PINECONE_INDEX_NAME,
)

logger = logging.getLogger(__name__)

# Initialize clients (singleton pattern)
_openai_client: Optional[OpenAI] = None
_pinecone_index = None
_reranker = None


def get_openai_client() -> OpenAI:
    global _openai_client
    if _openai_client is None:
        _openai_client = OpenAI(api_key=OPENAI_API_KEY)
    return _openai_client


def get_pinecone_index():
    global _pinecone_index
    if _pinecone_index is None:
        pc = Pinecone(api_key=PINECONE_API_KEY)
        _pinecone_index = pc.Index(PINECONE_INDEX_NAME)
    return _pinecone_index


def get_reranker():
    """Lazy-load BGE reranker (heavy model, load once)."""
    global _reranker
    if _reranker is None:
        try:
            from FlagEmbedding import FlagReranker
            _reranker = FlagReranker("BAAI/bge-reranker-v2-m3", use_fp16=True)
            logger.info("BGE reranker loaded successfully")
        except Exception as e:
            logger.warning(f"Failed to load BGE reranker: {e}. Falling back to no reranking.")
            _reranker = False  # Sentinel to prevent retry
    return _reranker if _reranker is not False else None


def _embed_text(text: str) -> list[float]:
    """Generate embedding using OpenAI text-embedding-3-large."""
    client = get_openai_client()
    response = client.embeddings.create(
        input=text,
        model=EMBEDDING_MODEL,
        encoding_format="float"
    )
    return response.data[0].embedding


def _rerank_results(query: str, matches: list, top_k: int = 5) -> list:
    """Rerank Pinecone results using BGE reranker."""
    reranker = get_reranker()

    if not reranker or not matches:
        # No reranker available — return top_k by vector similarity
        return matches[:top_k]

    pairs = [[query, m.metadata.get("text", "")] for m in matches]
    scores = reranker.compute_score(pairs, normalize=True)

    scored = list(zip(matches, scores))
    scored.sort(key=lambda x: x[1], reverse=True)

    return [match for match, score in scored[:top_k]]


async def preload_context(document_id: str, namespace: str) -> str:
    """
    Pre-load broad context from a document at session start.
    Uses multiple broad queries to get representative chunks.
    No reranking — we want breadth over precision here.
    
    Returns formatted context string for system instruction.
    """
    index = get_pinecone_index()

    broad_queries = [
        "main concepts and key topics overview",
        "important definitions formulas and equations",
        "examples explanations and applications",
    ]

    all_chunks = []
    seen_ids = set()

    for query in broad_queries:
        # Run embedding in thread pool to not block async loop
        embedding = await asyncio.to_thread(_embed_text, query)

        results = await asyncio.to_thread(
            lambda: index.namespace(namespace).query(
                vector=embedding,
                top_k=10,
                filter={"document_id": document_id},
                include_metadata=True
            )
        )

        for match in results.matches:
            if match.id not in seen_ids:
                seen_ids.add(match.id)
                all_chunks.append(match)

    # Sort by chunk_id to maintain document order
    all_chunks.sort(key=lambda x: x.metadata.get("chunk_id", 0))

    # Take top 20 chunks
    selected = all_chunks[:20]

    if not selected:
        logger.warning(f"No chunks found for document {document_id} in namespace {namespace}")
        return ""

    # Format for system instruction
    parts = []
    for chunk in selected:
        meta = chunk.metadata
        heading = meta.get("headings", "")
        text = meta.get("text", "")
        header = f"[{heading}]\n" if heading else ""
        parts.append(f"{header}{text}")

    context = "\n\n---\n\n".join(parts)
    logger.info(f"Pre-loaded {len(selected)} chunks ({len(context)} chars)")
    return context


async def search_knowledge_base(
    query: str,
    document_id: str,
    namespace: str,
    top_k: int = 5
) -> list[dict]:
    """
    Full RAG search pipeline: embed → query Pinecone → rerank → return.
    Called when Gemini triggers the search_knowledge_base function.
    
    Returns list of chunk dicts with text, headings, and content flags.
    """
    logger.info(f"RAG search: '{query}' in doc={document_id}")

    # 1. Embed query
    embedding = await asyncio.to_thread(_embed_text, query)

    # 2. Query Pinecone (over-fetch for reranking)
    results = await asyncio.to_thread(
        lambda: get_pinecone_index().namespace(namespace).query(
            vector=embedding,
            top_k=20,
            filter={"document_id": document_id},
            include_metadata=True
        )
    )

    if not results.matches:
        logger.info("No matches found in Pinecone")
        return []

    # 3. Rerank
    reranked = await asyncio.to_thread(_rerank_results, query, results.matches, top_k)

    # 4. Format results
    chunks = []
    for match in reranked:
        meta = match.metadata
        chunks.append({
            "text": meta.get("text", ""),
            "headings": meta.get("headings", ""),
            "has_math": meta.get("has_math", False),
            "has_image": meta.get("has_image", False),
            "has_table": meta.get("has_table", False),
            "content_type": meta.get("content_type", "unknown"),
            "score": match.score,
        })

    logger.info(f"RAG search returned {len(chunks)} chunks")
    return chunks