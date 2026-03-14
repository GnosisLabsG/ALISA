# ALISA — AI Live Learning Companion

> **A**rtificial **L**earning **I**ntelligent... **S**omething **A**mazing ¯\\\_(ツ)\_/¯

A real-time, voice-first AI tutor powered by the **Gemini Live API**. Students speak naturally, receive instant spoken responses, and get visual explanations on a live interactive whiteboard — no typing required.

**Category:** Live Agents 🗣️

![Next.js](https://img.shields.io/badge/Next.js-16-black)
![Gemini](https://img.shields.io/badge/Gemini-Live_API-4285F4)
![Cloud Run](https://img.shields.io/badge/Google_Cloud-Run-4285F4)
![GCS](https://img.shields.io/badge/Google_Cloud-Storage-4285F4)
![License](https://img.shields.io/badge/License-MIT-green)

---

## Features

- **Voice-first interaction** — Talk naturally, interrupt anytime. Powered by `gemini-2.5-flash-native-audio-preview` with native audio.
- **Live whiteboard** — LaTeX equations, code blocks, Mermaid diagrams, tables, images, and highlighted text rendered in real-time while ALISA speaks.
- **Interactive exercises** — Fill-in-the-blank input zones on the whiteboard. ALISA reads, grades, and gives color-coded feedback.
- **Live camera** — Show ALISA your homework, textbook, or handwritten notes via live video feed.
- **Document RAG** — Upload PDFs/DOCX. Full pipeline: MinerU conversion → Docling chunking → Contextual Retrieval → cBM25 hybrid search → reranking.
- **Image sharing** — Share photos or screenshots for instant visual analysis.
- **Drawing canvas** — Excalidraw-powered freehand drawing alongside AI content. Canvas snapshots sent to Gemini so ALISA can see your annotations.
- **Session resilience** — GoAway reconnection, session resumption, echo suppression, ghost turn prevention.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                         STUDENT BROWSER                         │
│                                                                 │
│  ┌──────────┐  ┌───────────┐  ┌────────┐  ┌─────────────────┐  │
│  │ Voice Orb│  │ Whiteboard│  │ Canvas │  │ Camera Preview  │  │
│  └────┬─────┘  └───────────┘  └────────┘  └────────┬────────┘  │
│       │                                             │           │
│       │  Audio/Video (WebSocket)                    │ 1 FPS     │
│       ▼                                             ▼           │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │              Gemini Live API (Direct WebSocket)          │   │
│  │         gemini-2.5-flash-native-audio-preview            │   │
│  │    Voice ↔ Audio  |  Vision  |  15 Function Tools        │   │
│  └──────────────────────────────────────────────────────────┘   │
└─────────────┬───────────────────────────────────────────────────┘
              │ API calls (session start, RAG search,
              │ document upload, cleanup)
              ▼
┌─────────────────────────────────────────────────────────────────┐
│                    GOOGLE CLOUD RUN                              │
│                  Next.js 16 (App Router)                         │
│                                                                 │
│  /api/session/start ─── GenAI SDK model validation              │
│  /api/session/search-knowledge ─── Embed → Pinecone → Rerank   │
│  /api/session/refresh-token ─── GenAI SDK ephemeral tokens      │
│  /api/session/cleanup ─── Pinecone + GCS cleanup                │
│  /api/documents/upload ─── Orchestrates full RAG pipeline       │
└───────┬──────────────┬──────────────┬───────────────────────────┘
        │              │              │
        ▼              ▼              ▼
┌──────────────┐ ┌──────────┐ ┌──────────────────────────────────┐
│Google Cloud  │ │ Pinecone │ │         Modal (GPU)               │
│  Storage     │ │          │ │                                    │
│              │ │ Hybrid   │ │  MinerU (PDF→MD, OCR, images)     │
│ Doc images   │ │ search:  │ │  Pandoc+Mammoth (DOCX→MD)         │
│ Markdown     │ │ Dense +  │ │  Docling+Voyage (semantic chunks)  │
│ Attachments  │ │ cBM25    │ │  GPT-4o-mini (contextual retrieval)│
│              │ │ Reranker │ │  BM25Encoder (sparse vectors)      │
└──────────────┘ └──────────┘ └──────────────────────────────────┘
```

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **AI Model** | Gemini 2.5 Flash Native Audio Preview (Live API via WebSocket) |
| **AI SDK** | Google GenAI SDK (`@google/genai`) — model validation, auth tokens |
| **Hosting** | Google Cloud Run (containerized Next.js) |
| **Storage** | Google Cloud Storage (document images, markdown) |
| **Framework** | Next.js 16, React, TailwindCSS v4, shadcn/ui |
| **Whiteboard** | ReactMarkdown, KaTeX, Mermaid, Excalidraw |
| **Audio** | Custom AudioWorklet engine (16kHz capture, 24kHz playback, ring buffer, echo suppression) |
| **RAG** | MinerU, Docling, Voyage AI, OpenAI embeddings, Pinecone (hybrid cBM25), bge-reranker |
| **GPU Compute** | Modal (serverless, PDF/DOCX conversion + chunking) |

---

## Prerequisites

- **Node.js** 20+
- **npm** 9+
- **Google Cloud CLI** (`gcloud`) — [Install guide](https://cloud.google.com/sdk/docs/install)
- **A GCP project** with billing enabled
- API keys for: Google AI (Gemini), OpenAI, Pinecone, Modal

---

## Local Development

### 1. Clone the repository

```bash
git clone https://github.com/YOUR_USERNAME/alisa.git
cd alisa
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

```bash
cp .env.example .env.local
```

Edit `.env.local` with your API keys:

```env
# Google — Gemini Live API + GenAI SDK
GOOGLE_API_KEY=your-gemini-api-key
GOOGLE_CLOUD_PROJECT=your-gcp-project-id

# Google Cloud Storage
GCS_BUCKET_NAME=alisa-documents

# OpenAI — embeddings + contextual retrieval
OPENAI_API_KEY=sk-...

# Pinecone — vector database
PINECONE_API_KEY=your-pinecone-api-key
PINECONE_INDEX=your-index-name

# Modal — serverless document processing
MODAL_MINDE_API_KEY=your-modal-api-key
MODAL_PDF_ENDPOINT=https://your-modal-pdf-endpoint
MODAL_DOCX_ENDPOINT=https://your-modal-docx-endpoint
MODAL_CHUNKER_ENDPOINT=https://your-modal-chunker-endpoint
```

### 4. Set up Google Cloud Storage

```bash
# Create the bucket
gcloud storage buckets create gs://alisa-documents \
  --location=us-central1 \
  --uniform-bucket-level-access

# Make objects publicly readable
gcloud storage buckets add-iam-policy-binding gs://alisa-documents \
  --member=allUsers \
  --role=roles/storage.objectViewer
```

### 5. Set up Pinecone

Create an index with these settings:
- **Dimensions:** 3072 (for text-embedding-3-large)
- **Metric:** dotproduct (required for hybrid dense+sparse search)

### 6. Start the dev server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) — you should see ALISA's landing page with the fog background and voice orb.

### 7. (Optional) Modal endpoints

The PDF/DOCX conversion and chunking pipelines run on [Modal](https://modal.com) as serverless GPU functions. These are hosted separately and accessed via the `MODAL_*` endpoint URLs in your env vars. The Modal functions handle document conversion (MinerU for PDFs, Pandoc+Mammoth for DOCX) and two-stage semantic chunking (Docling + Voyage AI) with Contextual Retrieval and cBM25 sparse vector generation.

---

## Cloud Deployment (Google Cloud Run)

### Quick deploy

```bash
# 1. Set your project
gcloud config set project YOUR_PROJECT_ID

# 2. Enable APIs (one-time)
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com storage.googleapis.com

# 3. Create image repo (one-time)
gcloud artifacts repositories create alisa-repo \
  --repository-format=docker \
  --location=us-central1

# 4. Build (5-10 min)
gcloud builds submit \
  --tag us-central1-docker.pkg.dev/YOUR_PROJECT_ID/alisa-repo/alisa:latest \
  --timeout=1200

# 5. Deploy
gcloud run deploy alisa \
  --image us-central1-docker.pkg.dev/YOUR_PROJECT_ID/alisa-repo/alisa:latest \
  --region us-central1 \
  --platform managed \
  --allow-unauthenticated \
  --port 8080 \
  --memory 1Gi \
  --cpu 1 \
  --timeout 300

# 6. Set environment variables
gcloud run services update alisa \
  --region us-central1 \
  --set-env-vars "GOOGLE_API_KEY=...,GOOGLE_CLOUD_PROJECT=...,GCS_BUCKET_NAME=...,OPENAI_API_KEY=...,PINECONE_API_KEY=...,PINECONE_INDEX=...,MODAL_MINDE_API_KEY=...,MODAL_PDF_ENDPOINT=...,MODAL_DOCX_ENDPOINT=...,MODAL_CHUNKER_ENDPOINT=..."
```

### Automated deploy (Linux/Mac/WSL)

```bash
chmod +x deploy.sh
./deploy.sh YOUR_PROJECT_ID us-central1
```

The script reads env vars from `.env.local` automatically.

### CI/CD with Cloud Build

A `cloudbuild.yaml` is included for automated deployments. Connect your GitHub repo to Cloud Build triggers for push-to-deploy.

---

## Project Structure

```
alisa/
├── public/
│   └── worklets/                 # AudioWorklet processors
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── documents/upload/ # Document upload + RAG pipeline
│   │   │   └── session/          # Session start, search, cleanup, refresh
│   │   ├── page.tsx              # Landing page (single-page app)
│   │   └── globals.css           # TailwindCSS v4 + animations
│   ├── components/
│   │   ├── landing/              # Start button, document slider, fog background
│   │   ├── session/              # Voice orb, whiteboard, draggable orb, camera
│   │   └── ui/                   # shadcn/ui components
│   ├── hooks/
│   │   ├── useLiveSession.ts     # Core session hook (~1500 lines of reliability logic)
│   │   └── useTypingAnimation.ts # Block-aware typing animation
│   └── lib/
│       ├── audio/                # AudioEngine, VolumeMonitor, RingBuffer
│       ├── camera/               # CameraEngine (1 FPS JPEG capture)
│       ├── canvas/               # CanvasBridge, CanvasSnapshotEngine, element factories
│       ├── gemini/               # GeminiLiveClient (WebSocket), types
│       ├── session/              # System instruction, tools, logger, store
│       ├── genai.ts              # Google GenAI SDK singleton
│       ├── gcs.ts                # Google Cloud Storage client
│       ├── embeddings.ts         # OpenAI embeddings
│       ├── pinecone.ts           # Vector DB client
│       ├── rerank.ts             # Pinecone reranker
│       ├── modal.ts              # Modal API helpers
│       └── constants.ts          # All config constants
├── Dockerfile                    # Multi-stage production build
├── deploy.sh                     # Automated Cloud Run deployment
├── cloudbuild.yaml               # CI/CD pipeline config
└── .env.example                  # Required environment variables
```

---

## How It Works

### Voice Session Flow

1. Student clicks the ALISA orb → `/api/session/start` validates the model via GenAI SDK, fetches broad RAG context from Pinecone, builds the system instruction
2. Browser opens a direct WebSocket to `wss://generativelanguage.googleapis.com` (Gemini Live API)
3. AudioWorklet captures mic at 16kHz PCM → streamed as base64 to Gemini
4. Gemini responds with 24kHz PCM audio → ring buffer playback with jitter buffering
5. Gemini invokes function tools → `useLiveSession` routes to handlers (whiteboard CRUD, RAG search, camera control, etc.)
6. On session end → Pinecone namespace deleted, GCS files cleaned up

### Document Upload Flow

1. Student uploads PDF/DOCX → `/api/documents/upload`
2. File sent to Modal GPU (MinerU for PDF, Pandoc+Mammoth for DOCX)
3. Images extracted → uploaded to Google Cloud Storage
4. Markdown sent to Modal chunker (Docling hierarchical → Voyage semantic merging)
5. GPT-4o-mini generates contextual prefixes per chunk (Contextual Retrieval)
6. BM25Encoder generates cBM25 sparse vectors from contextual text
7. OpenAI embeds chunks with text-embedding-3-large
8. Vectors + sparse vectors + metadata upserted to Pinecone (session namespace)

---

## License

MIT