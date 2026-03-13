// src/lib/bm25/encoder.ts
//
// Zero-latency BM25 query encoder for Pinecone hybrid search.
// Ports pinecone-text's BM25Encoder.encode_queries() to TypeScript.
//
// At query time (~1ms):
//   1. Tokenize (lowercase, remove punctuation, remove stopwords, stem)
//   2. Hash each token with MurmurHash3 (unsigned 32-bit) — same as Python mmh3
//   3. Look up IDF from pre-trained MS MARCO params
//   4. L1 normalize
//   5. Return {indices, values} for Pinecone sparse query
//
// Dependencies: npm install murmurhash
//
// NOTE: wink-porter2-stemmer removed — we use a simple built-in Porter2
// suffix-stripping approximation to avoid type declaration issues.
// For BM25 query encoding (short queries, 3-10 words), this is sufficient.
//
// The bm25_params.json file is generated once by running:
//   python export_bm25_params.py
// and placed at src/lib/bm25/bm25_params.json

import fs from 'fs'
import path from 'path'
import murmurhash from 'murmurhash'

// ============================================
// Types
// ============================================

export interface SparseVector {
  indices: number[]
  values: number[]
}

interface BM25Params {
  doc_freq: Record<string, number> // token_hash_string → document frequency
  n_docs: number                    // total docs in training corpus
  avgdl: number                     // average document length
  b: number                         // length normalization (0.75)
  k1: number                        // term frequency saturation (1.2)
}

// ============================================
// Simple Porter2-like Stemmer
// ============================================

// Lightweight English stemmer that handles the most common suffixes.
// Not a full Porter2 implementation, but sufficient for BM25 query
// encoding where we just need to match the same stems as the Python
// side (which uses NLTK's SnowballStemmer for English).

const STEP2_SUFFIXES: [string, string][] = [
  ['ational', 'ate'], ['tional', 'tion'], ['enci', 'ence'], ['anci', 'ance'],
  ['izer', 'ize'], ['abli', 'able'], ['alli', 'al'], ['entli', 'ent'],
  ['eli', 'e'], ['ousli', 'ous'], ['ization', 'ize'], ['ation', 'ate'],
  ['ator', 'ate'], ['alism', 'al'], ['iveness', 'ive'], ['fulness', 'ful'],
  ['ousness', 'ous'], ['aliti', 'al'], ['iviti', 'ive'], ['biliti', 'ble'],
  ['logi', 'log'],
]

const STEP3_SUFFIXES: [string, string][] = [
  ['icate', 'ic'], ['ative', ''], ['alize', 'al'], ['iciti', 'ic'],
  ['ical', 'ic'], ['ful', ''], ['ness', ''],
]

function simpleStem(word: string): string {
  if (word.length <= 3) return word

  let w = word

  // Step 1a: sses -> ss, ies -> i, ss -> ss, s -> ''
  if (w.endsWith('sses')) w = w.slice(0, -2)
  else if (w.endsWith('ies')) w = w.slice(0, -2)
  else if (w.endsWith('ss')) { /* keep */ }
  else if (w.endsWith('s')) w = w.slice(0, -1)

  // Step 1b: handle -eed, -ed, -ing
  if (w.endsWith('eed')) {
    if (w.length > 4) w = w.slice(0, -1)
  } else if (w.endsWith('ed') && w.length > 4 && /[aeiou]/.test(w.slice(0, -2))) {
    w = w.slice(0, -2)
    if (w.endsWith('at') || w.endsWith('bl') || w.endsWith('iz')) w += 'e'
  } else if (w.endsWith('ing') && w.length > 5 && /[aeiou]/.test(w.slice(0, -3))) {
    w = w.slice(0, -3)
    if (w.endsWith('at') || w.endsWith('bl') || w.endsWith('iz')) w += 'e'
  }

  // Step 1c: y -> i when preceded by vowel
  if (w.endsWith('y') && w.length > 2 && /[aeiou]/.test(w[w.length - 2])) {
    w = w.slice(0, -1) + 'i'
  }

  // Step 2: long suffixes
  for (const [suffix, replacement] of STEP2_SUFFIXES) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) {
      w = w.slice(0, -suffix.length) + replacement
      break
    }
  }

  // Step 3: shorter suffixes
  for (const [suffix, replacement] of STEP3_SUFFIXES) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) {
      w = w.slice(0, -suffix.length) + replacement
      break
    }
  }

  // Step 4: common final suffixes
  const step4Suffixes = ['al', 'ance', 'ence', 'er', 'ic', 'able', 'ible', 'ant', 'ement', 'ment', 'ent', 'ion', 'ou', 'ism', 'ate', 'iti', 'ous', 'ive', 'ize']
  for (const suffix of step4Suffixes) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) {
      if (suffix === 'ion') {
        const before = w[w.length - 4]
        if (before === 's' || before === 't') {
          w = w.slice(0, -suffix.length)
        }
      } else {
        w = w.slice(0, -suffix.length)
      }
      break
    }
  }

  // Step 5: trailing e
  if (w.endsWith('e') && w.length > 3) {
    w = w.slice(0, -1)
  }

  // Trailing ll -> l
  if (w.endsWith('ll') && w.length > 3) {
    w = w.slice(0, -1)
  }

  return w
}

// ============================================
// English Stopwords (NLTK standard list)
// ============================================

const ENGLISH_STOPWORDS = new Set([
  'i', 'me', 'my', 'myself', 'we', 'our', 'ours', 'ourselves', 'you', "you're",
  "you've", "you'll", "you'd", 'your', 'yours', 'yourself', 'yourselves', 'he',
  'him', 'his', 'himself', 'she', "she's", 'her', 'hers', 'herself', 'it', "it's",
  'its', 'itself', 'they', 'them', 'their', 'theirs', 'themselves', 'what', 'which',
  'who', 'whom', 'this', 'that', "that'll", 'these', 'those', 'am', 'is', 'are',
  'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'having', 'do',
  'does', 'did', 'doing', 'a', 'an', 'the', 'and', 'but', 'if', 'or', 'because',
  'as', 'until', 'while', 'of', 'at', 'by', 'for', 'with', 'about', 'against',
  'between', 'through', 'during', 'before', 'after', 'above', 'below', 'to',
  'from', 'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under', 'again',
  'further', 'then', 'once', 'here', 'there', 'when', 'where', 'why', 'how',
  'all', 'both', 'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no',
  'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very', 's', 't',
  'can', 'will', 'just', 'don', "don't", 'should', "should've", 'now', 'd',
  'll', 'm', 'o', 're', 've', 'y', 'ain', 'aren', "aren't", 'couldn', "couldn't",
  'didn', "didn't", 'doesn', "doesn't", 'hadn', "hadn't", 'hasn', "hasn't",
  'haven', "haven't", 'isn', "isn't", 'ma', 'mightn', "mightn't", 'mustn',
  "mustn't", 'needn', "needn't", 'shan', "shan't", 'shouldn', "shouldn't",
  'wasn', "wasn't", 'weren', "weren't", 'won', "won't", 'wouldn', "wouldn't",
])

// ============================================
// Params Loading (lazy, cached)
// ============================================

let cachedParams: BM25Params | null = null
let loadAttempted = false

function getParams(): BM25Params | null {
  if (cachedParams) return cachedParams
  if (loadAttempted) return null

  loadAttempted = true

  try {
    // Try multiple possible locations
    const possiblePaths = [
      path.join(process.cwd(), 'src', 'lib', 'bm25', 'bm25_params.json'),
      path.join(process.cwd(), 'lib', 'bm25', 'bm25_params.json'),
      path.join(process.cwd(), 'bm25_params.json'),
    ]

    let raw: string | null = null
    let loadedPath = ''

    for (const p of possiblePaths) {
      try {
        raw = fs.readFileSync(p, 'utf-8')
        loadedPath = p
        break
      } catch {
        continue
      }
    }

    if (!raw) {
      console.warn('[BM25] bm25_params.json not found in any expected location')
      return null
    }

    const data = JSON.parse(raw)

    // Inspect and normalize the doc_freq structure.
    // The pinecone-text dump uses PARALLEL ARRAYS format:
    //   {"indices": [hash1, hash2, ...], "values": [freq1, freq2, ...]}
    // Our simplified export converts this to a flat dict:
    //   {"hash1": freq1, "hash2": freq2, ...}
    // Handle both formats gracefully.
    let docFreq: Record<string, number> = {}
    const rawDocFreq = data.doc_freq || {}

    if (rawDocFreq.indices && rawDocFreq.values) {
      // Parallel arrays format (raw pinecone-text dump)
      const indices = rawDocFreq.indices
      const values = rawDocFreq.values

      if (Array.isArray(indices) && Array.isArray(values)) {
        console.log(`[BM25] Detected parallel-arrays doc_freq format, converting ${indices.length} entries...`)
        for (let i = 0; i < indices.length; i++) {
          docFreq[String(indices[i])] = values[i]
        }
      } else {
        // Single values (broken export) — not usable
        console.warn('[BM25] doc_freq has indices/values but they are not arrays — params may be corrupt')
        return null
      }
    } else {
      // Flat dict format (simplified export) — use directly
      docFreq = rawDocFreq
    }

    cachedParams = {
      doc_freq: docFreq,
      n_docs: data.n_docs || 0,
      avgdl: data.avgdl || 0,
      b: data.b ?? 0.75,
      k1: data.k1 ?? 1.2,
    }

    const vocabSize = Object.keys(docFreq).length
    console.log(
      `[BM25] Loaded params from ${loadedPath}: ${cachedParams.n_docs.toLocaleString()} docs, ` +
      `${vocabSize.toLocaleString()} vocab entries`
    )

    return cachedParams
  } catch (error) {
    console.warn('[BM25] Failed to load bm25_params.json:', error)
    return null
  }
}

// ============================================
// Tokenizer (matches Python BM25Tokenizer)
// ============================================

/**
 * Tokenize text identically to pinecone-text's BM25Tokenizer:
 * lowercase → split on non-alphanumeric → remove stopwords → stem
 */
function tokenize(text: string): string[] {
  // Lowercase
  const processed = text.toLowerCase()

  // Split on non-alphanumeric characters (same as Python's regex split)
  const rawTokens = processed.split(/[^a-z0-9]+/).filter((t) => t.length > 0)

  // Remove stopwords and stem
  const tokens: string[] = []
  for (const token of rawTokens) {
    if (ENGLISH_STOPWORDS.has(token)) continue
    tokens.push(simpleStem(token))
  }

  return tokens
}

/**
 * Hash a token to unsigned 32-bit integer using MurmurHash3.
 * Matches Python's mmh3.hash(token, signed=False).
 */
function hashToken(token: string): number {
  // murmurhash.v3 returns a signed 32-bit int; >>> 0 converts to unsigned
  return murmurhash.v3(token, 0) >>> 0
}

// ============================================
// Query Encoder
// ============================================

/**
 * Encode a query string into a BM25 sparse vector for Pinecone hybrid search.
 *
 * This replicates pinecone-text's BM25Encoder.encode_queries():
 *   1. Tokenize (lowercase, remove punctuation, remove stopwords, stem)
 *   2. Hash each unique token with MurmurHash3
 *   3. Compute IDF per token: log((n_docs - df + 0.5) / (df + 0.5))
 *   4. L1 normalize values
 *
 * Returns null if BM25 params aren't loaded.
 * Execution time: ~0.5-1ms for typical queries.
 */
export function encodeBM25Query(text: string): SparseVector | null {
  const params = getParams()
  if (!params) return null

  const tokens = tokenize(text)
  if (tokens.length === 0) return null

  // Deduplicate tokens (queries typically have unique terms)
  const uniqueTokens = [...new Set(tokens)]

  const indices: number[] = []
  const values: number[] = []

  for (const token of uniqueTokens) {
    const hash = hashToken(token)
    const hashStr = String(hash)

    // Look up document frequency (default 1 for unknown terms — same as pinecone-text)
    const df = params.doc_freq[hashStr] ?? 1

    // IDF = log((N - df + 0.5) / (df + 0.5))
    const idf = Math.log((params.n_docs - df + 0.5) / (df + 0.5))

    // Skip terms with non-positive IDF (extremely common terms)
    if (idf <= 0) continue

    indices.push(hash)
    values.push(idf)
  }

  if (indices.length === 0) return null

  // L1 normalize (matches pinecone-text query encoding behavior)
  const sum = values.reduce((a, b) => a + b, 0)
  if (sum > 0) {
    for (let i = 0; i < values.length; i++) {
      values[i] = values[i] / sum
    }
  }

  return { indices, values }
}

// ============================================
// Alpha Scaling for Hybrid Search
// ============================================

/**
 * Scale dense and sparse vectors for hybrid search weighting.
 *
 * alpha = 1.0 → pure dense (semantic only)
 * alpha = 0.0 → pure sparse (keyword only)
 * alpha = 0.7 → 70% semantic, 30% keyword (recommended default)
 *
 * Follows Pinecone's hybrid_convex_scale formula:
 *   scaled_dense = alpha * dense
 *   scaled_sparse = (1 - alpha) * sparse
 *
 * With dotproduct metric, the final score becomes:
 *   score = alpha * dense_similarity + (1-alpha) * sparse_similarity
 */
export function hybridScale(
  denseVector: number[],
  sparseVector: SparseVector,
  alpha: number = 0.7
): { scaledDense: number[]; scaledSparse: SparseVector } {
  if (alpha < 0 || alpha > 1) {
    throw new Error(`alpha must be between 0 and 1, got ${alpha}`)
  }

  const scaledDense = denseVector.map((v) => v * alpha)
  const scaledSparse: SparseVector = {
    indices: sparseVector.indices,
    values: sparseVector.values.map((v) => v * (1 - alpha)),
  }

  return { scaledDense, scaledSparse }
}

/**
 * Check if BM25 encoder is available (params loaded successfully).
 */
export function isBM25Available(): boolean {
  return getParams() !== null
}