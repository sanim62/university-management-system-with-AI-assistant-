"""
Embedding + reranking microservice.

- /embed  : Sentence-Transformers (all-MiniLM-L6-v2) — self-hosted, free.
- /rerank : a cross-encoder (cross-encoder/ms-marco-MiniLM-L-6-v2) that
            scores how relevant each candidate chunk actually is to the
            query, more accurately than the embedding similarity alone.
            No extra pip package needed — CrossEncoder ships inside the
            same sentence-transformers library.

Run with:
    uvicorn main:app --host 0.0.0.0 --port 8000

NOTE on resources: loading both models at startup roughly doubles the
RAM footprint compared to the embedding-only version. If deploying on a
memory-constrained free tier (e.g. Render's free 512MB plan), this may
need a paid tier with more RAM — see the deployment notes discussed
earlier in this project.
"""

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from sentence_transformers import SentenceTransformer, CrossEncoder
from typing import List

app = FastAPI(title="University RAG Embedding + Reranking Service")

# Loaded once at startup — reused for every request.
embed_model = SentenceTransformer("all-MiniLM-L6-v2")
rerank_model = CrossEncoder("cross-encoder/ms-marco-MiniLM-L-6-v2")


class EmbedRequest(BaseModel):
    texts: List[str]


class EmbedResponse(BaseModel):
    embeddings: List[List[float]]


class RerankRequest(BaseModel):
    query: str
    candidates: List[str]


class RerankResponse(BaseModel):
    scores: List[float]


@app.get("/health")
def health():
    return {
        "status": "ok",
        "embedding_model": "all-MiniLM-L6-v2",
        "rerank_model": "cross-encoder/ms-marco-MiniLM-L-6-v2",
        "dimensions": 384,
    }


@app.post("/embed", response_model=EmbedResponse)
def embed(req: EmbedRequest):
    if not req.texts:
        raise HTTPException(status_code=400, detail="texts must be a non-empty list")

    vectors = embed_model.encode(req.texts, normalize_embeddings=True)
    return {"embeddings": [v.tolist() for v in vectors]}


@app.post("/rerank", response_model=RerankResponse)
def rerank(req: RerankRequest):
    if not req.candidates:
        raise HTTPException(status_code=400, detail="candidates must be a non-empty list")

    pairs = [[req.query, candidate] for candidate in req.candidates]
    scores = rerank_model.predict(pairs)
    return {"scores": [float(s) for s in scores]}