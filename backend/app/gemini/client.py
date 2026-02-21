"""
Gemini Live API client wrapper.
Manages bidirectional audio streaming session with function calling support.
"""

import asyncio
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
        self._context_manager = None

    def _build_config(self) -> types.LiveConnectConfig:
        """Build the Gemini Live session configuration."""
        system_instruction = build_system_instruction(self.pre_loaded_context)
        tools = get_tool_declarations()

        config = types.LiveConnectConfig(
            response_modalities=["AUDIO"],
            system_instruction=types.Content(
                parts=[types.Part(text=system_instruction)]
            ),
            tools=tools,
            speech_config=types.SpeechConfig(
                voice_config=types.VoiceConfig(
                    prebuilt_voice_config=types.PrebuiltVoiceConfig(
                        voice_name="Kore"
                    )
                )
            ),
        )

        return config

    async def connect(self):
        """Establish connection to Gemini Live API."""
        config = self._build_config()

        logger.info(f"Connecting to Gemini Live API with model: {GEMINI_MODEL}")

        self._context_manager = self.client.aio.live.connect(
            model=GEMINI_MODEL,
            config=config
        )
        self.session = await self._context_manager.__aenter__()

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

        if self._context_manager:
            try:
                await self._context_manager.__aexit__(None, None, None)
            except Exception as e:
                logger.warning(f"Error closing Gemini session: {e}")

        self.session = None
        self._context_manager = None
        logger.info("Gemini Live session disconnected")

    async def send_audio(self, audio_bytes: bytes):
        """
        Send raw audio data to Gemini.
        Audio must be PCM 16-bit, 16kHz, mono.
        """
        if not self.session or not self._running:
            return

        try:
            await self.session.send_realtime_input(
                audio=types.Blob(
                    data=audio_bytes,
                    mime_type=f"audio/pcm;rate={SEND_SAMPLE_RATE}"
                )
            )
        except Exception as e:
            if self._running:
                logger.error(f"Error sending audio to Gemini: {e}")
                self._running = False

    async def send_text(self, text: str):
        """Send a text message to Gemini."""
        if not self.session or not self._running:
            return

        try:
            await self.session.send_client_content(
                turns=types.Content(
                    role="user",
                    parts=[types.Part(text=text)]
                )
            )
        except Exception as e:
            logger.error(f"Error sending text to Gemini: {e}")

    async def send_image(self, image_base64: str, mime_type: str = "image/jpeg"):
        """Send an image to Gemini for vision processing."""
        if not self.session or not self._running:
            return

        try:
            await self.session.send_client_content(
                turns=types.Content(
                    role="user",
                    parts=[types.Part(
                        inline_data=types.Blob(
                            mime_type=mime_type,
                            data=image_base64
                        )
                    )]
                )
            )
        except Exception as e:
            logger.error(f"Error sending image to Gemini: {e}")

    async def send_tool_response(self, function_responses: list):
        """Send function call results back to Gemini."""
        if not self.session or not self._running:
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

                try:
                    await self._process_response(response)
                except Exception as e:
                    logger.error(f"Error processing response: {e}", exc_info=True)

        except asyncio.CancelledError:
            logger.info("Receive loop cancelled")
        except Exception as e:
            if self._running:
                logger.error(f"Error in Gemini receive loop: {e}", exc_info=True)
            else:
                logger.info("Receive loop ended (session closing)")

    async def _process_response(self, response):
        """Process a single response from Gemini."""

        # === Audio data ===
        # response.data gives raw bytes for audio responses
        if response.data is not None:
            logger.debug(f"Audio chunk received: {len(response.data)} bytes")
            await self.on_audio(response.data)
            return  # Audio chunks don't have other fields typically

        # === Tool calls (function calling) ===
        if response.tool_call:
            for fc in response.tool_call.function_calls:
                tool_call_data = {
                    "id": fc.id,
                    "name": fc.name,
                    "args": dict(fc.args) if fc.args else {}
                }
                logger.info(f"Gemini tool call: {fc.name}({fc.args})")
                await self.on_tool_call(tool_call_data)
            return

        # === Server content (text, transcriptions, turn events) ===
        if response.server_content:
            sc = response.server_content

            # Model turn — may contain text or thought parts
            if sc.model_turn and sc.model_turn.parts:
                for part in sc.model_turn.parts:
                    if hasattr(part, "text") and part.text:
                        logger.debug(f"Gemini text part: {part.text[:100]}")
                        await self.on_text(part.text)

                    # Handle inline audio data within model turn
                    if hasattr(part, "inline_data") and part.inline_data:
                        if part.inline_data.data:
                            logger.debug(f"Inline audio: {len(part.inline_data.data)} bytes")
                            await self.on_audio(part.inline_data.data)

            # Input transcription (what the user said)
            if self.on_transcription:
                input_tx = getattr(sc, "input_transcription", None)
                if input_tx and hasattr(input_tx, "text") and input_tx.text:
                    logger.debug(f"User transcript: {input_tx.text}")
                    await self.on_transcription(input_tx.text, "user")

                output_tx = getattr(sc, "output_transcription", None)
                if output_tx and hasattr(output_tx, "text") and output_tx.text:
                    logger.debug(f"AI transcript: {output_tx.text}")
                    await self.on_transcription(output_tx.text, "model")

            # Turn complete
            if sc.turn_complete:
                logger.debug("Turn complete")
                await self.on_turn_complete()

            # Interrupted (user barged in)
            if sc.interrupted:
                logger.debug("Turn interrupted by user")
                await self.on_interrupted()