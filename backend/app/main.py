"""
ALISA Backend — FastAPI application.
Entry point for the WebSocket server that bridges frontend ↔ Gemini Live API.
"""

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.config import FRONTEND_URL
from app.session.manager import TutoringSession
from app.websocket.messages import parse_client_message, msg_session_error

# Configure logging
logging.basicConfig(
    level=logging.DEBUG,
    format="%(asctime)s [%(name)s] %(levelname)s: %(message)s"
)
# Quiet down noisy libraries
logging.getLogger("websockets").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("openai").setLevel(logging.WARNING)
logging.getLogger("urllib3").setLevel(logging.WARNING)
logger = logging.getLogger(__name__)

# Track active sessions
active_sessions: dict[str, TutoringSession] = {}


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application startup and shutdown."""
    logger.info("ALISA backend starting up...")
    yield
    # Cleanup all active sessions on shutdown
    for session_id, session in active_sessions.items():
        try:
            await session.stop()
        except Exception:
            pass
    logger.info("ALISA backend shut down.")


app = FastAPI(
    title="ALISA Backend",
    description="AI Live Learning Companion — Real-time voice tutoring backend",
    version="0.1.0",
    lifespan=lifespan,
)

# CORS for Next.js frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_URL, "http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "active_sessions": len(active_sessions),
    }


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    """
    Main WebSocket endpoint for live tutoring sessions.
    
    Protocol:
    1. Client connects
    2. Client sends JSON: {"type": "session_start", "document_id": "...", "namespace": "..."}
    3. Server pre-loads context and connects to Gemini
    4. Server sends JSON: {"type": "session_ready"}
    5. Client streams audio as binary frames
    6. Server streams audio responses as binary frames
    7. Server sends JSON messages for whiteboard, uploads, etc.
    8. Client sends JSON: {"type": "session_end"} or disconnects
    """
    await websocket.accept()
    session_id = str(id(websocket))
    session: TutoringSession = None

    logger.info(f"WebSocket connected: {session_id}")

    try:
        while True:
            # Receive a message (can be text/JSON or binary/audio)
            message = await websocket.receive()

            if "text" in message:
                # JSON control message from client
                data = parse_client_message(message["text"])
                if not data:
                    continue

                msg_type = data.get("type")

                # --- Session Start ---
                if msg_type == "session_start":
                    if session:
                        await session.stop()

                    session = TutoringSession(websocket)
                    active_sessions[session_id] = session

                    doc_id = data.get("document_id")
                    namespace = data.get("namespace")

                    try:
                        await session.start(
                            document_id=doc_id,
                            namespace=namespace
                        )
                    except Exception as e:
                        logger.error(f"Failed to start session: {e}")
                        await websocket.send_text(
                            msg_session_error(f"Failed to start: {str(e)}")
                        )
                        if session_id in active_sessions:
                            del active_sessions[session_id]
                        session = None

                # --- Session End ---
                elif msg_type == "session_end":
                    if session:
                        await session.stop()
                        if session_id in active_sessions:
                            del active_sessions[session_id]
                        session = None
                    logger.info(f"Session ended by client: {session_id}")

                # --- Text message to AI ---
                elif msg_type == "text_message":
                    if session:
                        text = data.get("text", "")
                        await session.handle_text_from_client(text)

                # --- Image upload (base64) ---
                elif msg_type == "image_upload":
                    if session:
                        img_b64 = data.get("image_base64", "")
                        mime = data.get("mime_type", "image/jpeg")
                        await session.handle_image_from_client(img_b64, mime)

                # --- Interrupt ---
                elif msg_type == "interrupt":
                    logger.debug("Client interrupt signal")
                    # Gemini handles barge-in automatically via VAD

            elif "bytes" in message:
                # Binary frame = raw audio from client microphone
                if session:
                    await session.handle_audio_from_client(message["bytes"])

    except WebSocketDisconnect:
        logger.info(f"WebSocket disconnected: {session_id}")
    except Exception as e:
        logger.error(f"WebSocket error: {e}", exc_info=True)
    finally:
        # Cleanup
        if session:
            try:
                await session.stop()
            except Exception:
                pass
        if session_id in active_sessions:
            del active_sessions[session_id]
        logger.info(f"Session cleaned up: {session_id}")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=8000,
        reload=True,
        log_level="info",
    )