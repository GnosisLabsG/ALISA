import os
from dotenv import load_dotenv

load_dotenv()

# Gemini
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL = "gemini-2.5-flash-native-audio-preview-12-2025"

# Audio settings (Gemini Live API specs)
SEND_SAMPLE_RATE = 16000    # Input: 16kHz PCM 16-bit mono
RECEIVE_SAMPLE_RATE = 24000  # Output: 24kHz PCM 16-bit mono

# OpenAI (for embeddings)
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
EMBEDDING_MODEL = "text-embedding-3-large"

# Pinecone
PINECONE_API_KEY = os.getenv("PINECONE_API_KEY", "")
PINECONE_INDEX_NAME = os.getenv("PINECONE_INDEX_NAME", "alisa-agents")

# Modal API (document processing)
MODAL_API_KEY = os.getenv("MODAL_API_KEY", "")
MODAL_PDF_URL = "https://shref2008said--mineru-processor-api.modal.run"
MODAL_DOCX_URL = "https://shref2008said--docx-processor-api.modal.run"
MODAL_CHUNKING_URL = "https://shref2008said--document-chunker-api.modal.run"

# Supabase
SUPABASE_URL = os.getenv("SUPABASE_URL", "")
SUPABASE_KEY = os.getenv("SUPABASE_KEY", "")

# CORS
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:3000")