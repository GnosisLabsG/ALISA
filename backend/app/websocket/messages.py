"""
WebSocket message definitions.
All JSON messages between frontend and backend follow these schemas.
"""

import json
from typing import Optional


# ============================================
# Backend → Frontend messages
# ============================================

def msg_session_ready(message: str = "Your AI teacher is ready!") -> str:
    return json.dumps({"type": "session_ready", "message": message})


def msg_session_error(error: str) -> str:
    return json.dumps({"type": "session_error", "error": error})


def msg_ai_speaking(started: bool) -> str:
    return json.dumps({"type": "ai_speaking", "started": started})


def msg_ai_thinking() -> str:
    return json.dumps({"type": "ai_thinking"})


def msg_transcription(text: str, source: str) -> str:
    """source: 'user' or 'model'"""
    return json.dumps({"type": "transcription", "text": text, "source": source})


def msg_whiteboard_update(elements: list, title: str = "") -> str:
    return json.dumps({
        "type": "whiteboard_update",
        "title": title,
        "elements": elements
    })


def msg_whiteboard_clear() -> str:
    return json.dumps({"type": "whiteboard_clear"})


def msg_show_upload(upload_type: str, message: str = "") -> str:
    return json.dumps({
        "type": "show_upload",
        "upload_type": upload_type,
        "message": message
    })


def msg_upload_processing(status: str, message: str = "") -> str:
    """status: 'converting', 'chunking', 'ready', 'error'"""
    return json.dumps({
        "type": "upload_processing",
        "status": status,
        "message": message
    })


# ============================================
# Frontend → Backend message parsing
# ============================================

def parse_client_message(data: str) -> Optional[dict]:
    """Parse a JSON message from the frontend."""
    try:
        return json.loads(data)
    except json.JSONDecodeError:
        return None