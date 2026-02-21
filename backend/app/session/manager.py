"""
Session Manager.
Orchestrates the connection between a client WebSocket, Gemini Live API,
and the RAG system. One instance per active tutoring session.
"""

import asyncio
import base64
import logging
from typing import Optional

from fastapi import WebSocket
from google.genai import types

from app.gemini.client import GeminiLiveSession
from app.rag.retriever import preload_context, search_knowledge_base
from app.websocket.messages import (
    msg_session_ready,
    msg_session_error,
    msg_ai_speaking,
    msg_ai_thinking,
    msg_transcription,
    msg_whiteboard_update,
    msg_whiteboard_clear,
    msg_show_upload,
)

logger = logging.getLogger(__name__)


class TutoringSession:
    """
    Manages a single live tutoring session.
    
    Lifecycle:
    1. Client connects via WebSocket
    2. Client sends session_start with optional document_id
    3. We pre-load RAG context (if document selected)
    4. We connect to Gemini Live API
    5. Audio streams bidirectionally
    6. Function calls are intercepted and handled
    7. Client sends session_end or disconnects
    """

    def __init__(self, websocket: WebSocket):
        self.ws = websocket
        self.gemini: Optional[GeminiLiveSession] = None
        self.document_id: Optional[str] = None
        self.namespace: Optional[str] = None
        self._is_speaking = False

    async def start(self, document_id: str = None, namespace: str = None):
        """
        Initialize and start the tutoring session.
        
        Args:
            document_id: Optional document ID to pre-load context from
            namespace: Pinecone namespace for this agent/user
        """
        self.document_id = document_id
        self.namespace = namespace

        # Pre-load RAG context if a document was selected
        pre_loaded = ""
        if document_id and namespace:
            try:
                logger.info(f"Pre-loading context for document: {document_id}")
                pre_loaded = await preload_context(document_id, namespace)
                logger.info(f"Pre-loaded {len(pre_loaded)} chars of context")
            except Exception as e:
                logger.error(f"Failed to pre-load context: {e}")
                # Continue without context — not a fatal error

        # Create and connect Gemini session
        self.gemini = GeminiLiveSession(
            on_audio=self._handle_gemini_audio,
            on_tool_call=self._handle_tool_call,
            on_text=self._handle_gemini_text,
            on_interrupted=self._handle_interrupted,
            on_turn_complete=self._handle_turn_complete,
            on_transcription=self._handle_transcription,
            pre_loaded_context=pre_loaded,
        )

        try:
            await self.gemini.connect()
            await self.ws.send_text(msg_session_ready())
            logger.info("Tutoring session started successfully")
        except Exception as e:
            logger.error(f"Failed to connect Gemini: {e}")
            await self.ws.send_text(msg_session_error(str(e)))
            raise

    async def stop(self):
        """Clean up and end the session."""
        if self.gemini:
            await self.gemini.disconnect()
        logger.info("Tutoring session stopped")

    # ============================================
    # Client → Gemini: Audio forwarding
    # ============================================

    async def handle_audio_from_client(self, audio_bytes: bytes):
        """Forward raw audio from client WebSocket to Gemini."""
        if self.gemini:
            await self.gemini.send_audio(audio_bytes)

    async def handle_text_from_client(self, text: str):
        """Forward text message from client to Gemini."""
        if self.gemini:
            await self.gemini.send_text(text)

    async def handle_image_from_client(self, image_b64: str, mime_type: str):
        """Forward image from client to Gemini for vision."""
        if self.gemini:
            await self.gemini.send_image(image_b64, mime_type)

    # ============================================
    # Gemini → Client: Response routing
    # ============================================

    async def _handle_gemini_audio(self, audio_bytes: bytes):
        """Send audio response from Gemini to client as binary WebSocket frame."""
        try:
            if not self._is_speaking:
                self._is_speaking = True
                await self.ws.send_text(msg_ai_speaking(True))

            # Send raw audio bytes as binary frame
            await self.ws.send_bytes(audio_bytes)
        except Exception as e:
            logger.error(f"Error sending audio to client: {e}")

    async def _handle_gemini_text(self, text: str):
        """Handle text parts from Gemini (usually not used in audio mode)."""
        logger.debug(f"Gemini text: {text}")

    async def _handle_interrupted(self):
        """User interrupted the AI — stop speaking indicator."""
        self._is_speaking = False
        try:
            await self.ws.send_text(msg_ai_speaking(False))
        except Exception:
            pass
        logger.debug("AI interrupted by user")

    async def _handle_turn_complete(self):
        """AI finished its turn."""
        self._is_speaking = False
        try:
            await self.ws.send_text(msg_ai_speaking(False))
        except Exception:
            pass
        logger.debug("AI turn complete")

    async def _handle_transcription(self, text: str, source: str):
        """Forward transcriptions to client for display."""
        try:
            await self.ws.send_text(msg_transcription(text, source))
        except Exception:
            pass

    # ============================================
    # Function call handling
    # ============================================

    async def _handle_tool_call(self, tool_call: dict):
        """
        Handle function calls from Gemini.
        Execute the requested function and send results back.
        """
        name = tool_call["name"]
        args = tool_call["args"]
        call_id = tool_call["id"]

        logger.info(f"Handling tool call: {name}")

        try:
            if name == "search_knowledge_base":
                await self._handle_search(call_id, args)

            elif name == "show_whiteboard":
                await self._handle_show_whiteboard(call_id, args)

            elif name == "request_upload":
                await self._handle_request_upload(call_id, args)

            elif name == "clear_whiteboard":
                await self._handle_clear_whiteboard(call_id)

            else:
                logger.warning(f"Unknown tool call: {name}")
                await self._send_tool_response(call_id, name, {"error": "Unknown tool"})

        except Exception as e:
            logger.error(f"Error handling tool call {name}: {e}", exc_info=True)
            await self._send_tool_response(call_id, name, {"error": str(e)})

    async def _handle_search(self, call_id: str, args: dict):
        """Execute RAG search and return results to Gemini."""
        query = args.get("query", "")

        # Notify client that AI is thinking/searching
        await self.ws.send_text(msg_ai_thinking())

        if not self.document_id or not self.namespace:
            await self._send_tool_response(call_id, "search_knowledge_base", {
                "result": "No document is loaded. Ask the student to upload a document first.",
                "scheduling": "INTERRUPT"
            })
            return

        # Execute RAG search
        chunks = await search_knowledge_base(
            query=query,
            document_id=self.document_id,
            namespace=self.namespace,
            top_k=5
        )

        if not chunks:
            await self._send_tool_response(call_id, "search_knowledge_base", {
                "result": "No relevant content found in the student's documents for this query.",
                "scheduling": "INTERRUPT"
            })
            return

        # Format chunks for Gemini
        formatted = []
        for i, chunk in enumerate(chunks):
            heading = chunk.get("headings", "")
            text = chunk.get("text", "")
            header = f"[Section: {heading}]\n" if heading else ""
            formatted.append(f"{header}{text}")

        result_text = "\n\n---\n\n".join(formatted)

        # Also check if any chunks have rich content for whiteboard
        has_rich = any(
            c.get("has_math") or c.get("has_image") or c.get("has_table")
            for c in chunks
        )

        await self._send_tool_response(call_id, "search_knowledge_base", {
            "result": result_text,
            "has_rich_content": has_rich,
            "num_results": len(chunks),
            "scheduling": "INTERRUPT"
        })

    async def _handle_show_whiteboard(self, call_id: str, args: dict):
        """Send whiteboard content to the client."""
        elements = args.get("elements", [])
        title = args.get("title", "")

        # Forward to client
        await self.ws.send_text(msg_whiteboard_update(elements, title))

        # Confirm to Gemini
        await self._send_tool_response(call_id, "show_whiteboard", {
            "result": "Whiteboard content is now displayed to the student.",
            "scheduling": "SILENT"
        })

    async def _handle_request_upload(self, call_id: str, args: dict):
        """Tell client to show upload button."""
        upload_type = args.get("upload_type", "any")
        message = args.get("message", "")

        await self.ws.send_text(msg_show_upload(upload_type, message))

        await self._send_tool_response(call_id, "request_upload", {
            "result": "Upload button is now shown to the student.",
            "scheduling": "SILENT"
        })

    async def _handle_clear_whiteboard(self, call_id: str):
        """Clear the whiteboard on client."""
        await self.ws.send_text(msg_whiteboard_clear())

        await self._send_tool_response(call_id, "clear_whiteboard", {
            "result": "Whiteboard cleared.",
            "scheduling": "SILENT"
        })

    async def _send_tool_response(self, call_id: str, name: str, response: dict):
        """Send a function response back to Gemini."""
        if self.gemini:
            fr = types.FunctionResponse(
                id=call_id,
                name=name,
                response=response
            )
            await self.gemini.send_tool_response([fr])