"""BidCommand FastAPI Microservice for PDF OCR & Structured Tender Extraction."""

from __future__ import annotations

import base64
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from .extractor import run_swappable_ai_extraction
from .ocr_pipeline import OcrPageResult, detect_language_hint, get_available_ocr_engines, run_ocr_pipeline

app = FastAPI(
    title="BidCommand Ingestion & OCR Worker",
    description="English/Hindi PDF reader and strict-JSON swappable AI extractor for YURAPC.",
    version="0.2.0",
)


class PageTextInput(BaseModel):
    page_number: int = Field(ge=1)
    text: str


class ExtractJsonRequest(BaseModel):
    source_file_name: str = Field(min_length=1)
    pdf_base64: Optional[str] = None
    pages: Optional[List[PageTextInput]] = None
    ocr_engine_order: Optional[List[str]] = None
    llm_providers: Optional[List[Dict[str, Any]]] = None


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "ok": True,
        "service": "bidcommand-ocr-worker",
        "ocr_engines": get_available_ocr_engines(),
    }


@app.post("/ocr")
async def ocr_endpoint(
    file: UploadFile = File(...),
    engine_order: Optional[str] = Form(default=None),
) -> Dict[str, Any]:
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded PDF is empty.")

    order = [item.strip() for item in engine_order.split(",") if item.strip()] if engine_order else None
    result = run_ocr_pipeline(raw_bytes, engine_order=order)
    return {
        "file_name": file.filename or "uploaded.pdf",
        "ocr_tool_used": result.ocr_tool_used,
        "detected_languages": result.detected_languages,
        "needs_scanned_ocr": result.needs_scanned_ocr,
        "pages": [
            {
                "page_number": p.page_number,
                "text": p.text,
                "language_hint": p.language_hint,
                "char_count": p.char_count,
            }
            for p in result.pages
        ],
        "attempts": [
            {"engine_key": a.engine_key, "status": a.status, "detail": a.detail}
            for a in result.attempts
        ],
    }


@app.post("/extract")
def extract_endpoint(payload: ExtractJsonRequest) -> Dict[str, Any]:
    pages: List[OcrPageResult] = []
    ocr_tool_used = "provided_pages"
    ocr_attempts: List[Dict[str, str]] = []

    if payload.pdf_base64:
        try:
            pdf_bytes = base64.b64decode(payload.pdf_base64)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid base64 PDF: {exc}") from exc

        ocr_out = run_ocr_pipeline(pdf_bytes, engine_order=payload.ocr_engine_order)
        pages = ocr_out.pages
        ocr_tool_used = ocr_out.ocr_tool_used
        ocr_attempts = [
            {"engine_key": a.engine_key, "status": a.status, "detail": a.detail}
            for a in ocr_out.attempts
        ]
    elif payload.pages:
        for p in payload.pages:
            pages.append(
                OcrPageResult(
                    page_number=p.page_number,
                    text=p.text,
                    language_hint=detect_language_hint(p.text),
                    char_count=len(p.text.strip()),
                )
            )
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide either 'pdf_base64' or non-empty 'pages'.",
        )

    if not pages:
        raise HTTPException(
            status_code=422,
            detail="PDF looks scanned and no local scan OCR binary produced readable text.",
        )

    bundle = run_swappable_ai_extraction(
        source_file_name=payload.source_file_name,
        pages=pages,
        ocr_tool_used=ocr_tool_used,
        provider_chain=payload.llm_providers,
    )
    return {
        **bundle.model_dump(),
        "ocr_attempts": ocr_attempts,
    }
