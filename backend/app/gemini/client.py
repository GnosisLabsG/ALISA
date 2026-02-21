"""
Gemini Live API client wrapper.
Manages bidirectional audio streaming session with function calling support.
"""

import asyncio
import base64
import json
import logging
from typing import Callable, Optional

from google import genai
from google.genai import types

from app.config import GEMINI_API_KEY, GEMINI_MODEL, SEND_SAMPLE_RATE
from app.gemini.tools import get_tool_declarations
from app.gemini.prompts import build_system_instruction

logger = logging.getLogger(__name__)


class GeminiLiveSession:
    """
    Wraps a single Gemini Live API session.
    Handles audio streaming, function calls, and response routing.
    """

    def __init__(
        self,
        on_audio: Callable[[bytes], None],
        on_tool_call: Callable[[dict], None],
        on_text: Callable[[str], None],
        on_interrupted: Callable[[], None],
        on_turn_complete: Callable[[], None],
        on_transcription: Optional[Callable[[str, str], None]] = None,
        pre_loaded_context: str = "",
    ):
        """
        Args:
            on_audio: callback(audio_bytes) - called with audio response chunks
            on_tool_call: callback(tool_call_dict) - called when Gemini wants a function executed
            on_text: callback(text) - called with text response parts
            on_interrupted: callback() - called when Gemini's turn is interrupted
            on_turn_complete: callback() - called when Gemini finishes a turn
            on_transcription: callback(text, source) - called with transcriptions (source: 'user' or 'model')
            pre_loaded_context: RAG context to include in system instruction
        """
        self.on_audio = on_audio
        self.on_tool_call = on_tool_call
        self.on_text = on_text
        self.on_interrupted = on_interrupted
        self.on_turn_complete = on_turn_complete
        self.on_transcription = on_transcription
        self.pre_loaded_context = pre_loaded_context

        self.client = genai.Client(api_key=GEMINI_API_KEY)
        self.session = None
        self._running = False
        self._receive_task = None

    def _build_config(self) -> dict:
        """Build the Gemini Live session configuration."""
        system_instruction = build_system_instruction(self.pre_loaded_context)
        tools = get_tool_declarations()

        config = {
            "response_modalities": ["AUDIO"],
            "system_instruction": system_instruction,
            "tools": tools,
            # Enable transcription for both input and output
            "input_audio_transcription": {},
            "output_audio_transcription": {},
            "speech_config": {
                "voice_config": {
                    "prebuilt_voice_config": {
                        "voice_name": "Kore"  # Warm, friendly voice
                    }
                }
            },
        }

        return config

    async def connect(self):
        """Establish connection to Gemini Live API."""
        config = self._build_config()

        logger.info(f"Connecting to Gemini Live API with model: {GEMINI_MODEL}")

        self.session = await self.client.aio.live.connect(
            model=GEMINI_MODEL,
            config=config
        ).__aenter__()

        self._running = True
        self._receive_task = asyncio.create_task(self._receive_loop())

        logger.info("Gemini Live session connected")

    async def disconnect(self):
        """Close the Gemini Live session."""
        self._running = False

        if self._receive_task:
            self._receive_task.cancel()
            try:
                await self._receive_task
            except asyncio.CancelledError:
                pass

        if self.session:
            try:
                await self.session.__aexit__(None, None, None)
            except Exception as e:
                logger.warning(f"Error closing Gemini session: {e}")

        self.session = None
        logger.info("Gemini Live session disconnected")

    async def send_audio(self, audio_bytes: bytes):
        """
        Send raw audio data to Gemini.
        Audio must be PCM 16-bit, 16kHz, mono.
        """
        if not self.session:
            logger.warning("Cannot send audio: session not connected")
            return

        try:
            await self.session.send_realtime_input(
                audio=types.Blob(
                    data=audio_bytes,
                    mime_type=f"audio/pcm;rate={SEND_SAMPLE_RATE}"
                )
            )
        except Exception as e:
            logger.error(f"Error sending audio to Gemini: {e}")

    async def send_text(self, text: str):
        """Send a text message to Gemini."""
        if not self.session:
            return

        try:
            await self.session.send_client_content(
                turns={"parts": [{"text": text}]}
            )
        except Exception as e:
            logger.error(f"Error sending text to Gemini: {e}")

    async def send_image(self, image_base64: str, mime_type: str = "image/jpeg"):
        """Send an image to Gemini for vision processing."""
        if not self.session:
            return

        try:
            await self.session.send_client_content(
                turns={"parts": [
                    {"inline_data": {"mime_type": mime_type, "data": image_base64}}
                ]}
            )
        except Exception as e:
            logger.error(f"Error sending image to Gemini: {e}")

    async def send_tool_response(self, function_responses: list):
        """
        Send function call results back to Gemini.
        
        Args:
            function_responses: List of types.FunctionResponse objects
        """
        if not self.session:
            return

        try:
            await self.session.send_tool_response(
                function_responses=function_responses
            )
            logger.info(f"Sent {len(function_responses)} tool responses to Gemini")
        except Exception as e:
            logger.error(f"Error sending tool response: {e}")

    async def _receive_loop(self):
        """
        Main loop that receives responses from Gemini.
        Routes audio, text, tool calls, and transcriptions to callbacks.
        """
        try:
            async for response in self.session.receive():
                if not self._running:
                    break

                # Handle audio data
                if response.data is not None:
                    await self.on_audio(response.data)

                # Handle tool calls (function calling)
                if response.tool_call:
                    for fc in response.tool_call.function_calls:
                        tool_call_data = {
                            "id": fc.id,
                            "name": fc.name,
                            "args": dict(fc.args) if fc.args else {}
                        }
                        logger.info(f"Gemini tool call: {fc.name}({fc.args})")
                        await self.on_tool_call(tool_call_data)

                # Handle server content (text, transcriptions, turn events)
                if response.server_content:
                    sc = response.server_content

                    # Model turn — may contain text parts
                    if sc.model_turn:
                        for part in sc.model_turn.parts:
                            if part.text:
                                await self.on_text(part.text)

                    # Input transcription (what the user said)
                    if sc.input_transcription and self.on_transcription:
                        await self.on_transcription(
                            sc.input_transcription.text, "user"
                        )

                    # Output transcription (what the AI said)
                    if sc.output_transcription and self.on_transcription:
                        await self.on_transcription(
                            sc.output_transcription.text, "model"
                        )

                    # Turn complete
                    if sc.turn_complete:
                        await self.on_turn_complete()

                    # Interrupted (user barged in)
                    if sc.interrupted:
                        await self.on_interrupted()

        except asyncio.CancelledError:
            logger.info("Receive loop cancelled")
        except Exception as e:
            logger.error(f"Error in Gemini receive loop: {e}", exc_info=True)