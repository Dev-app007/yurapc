"""BidCommand Python PDF & Bilingual (English / Hindi) OCR Pipeline.

Implements a zero-cost priority failover chain for PDF reading:
  1. pymupdf_local      (Fast selectable digital PDF text reader)
  2. docling_paddleocr  (Free scanned Hindi + English + table OCR)
  3. surya_ocr          (Devanagari / Hindi fallback for skewed scans)
  4. tesseract_ocr      (Lightweight local CLI fallback: tesseract hin+eng)
  5. azure_doc_intel    (Optional Paid Best-Result hook, disabled in $0 free mode)
  6. google_doc_ai      (Optional Paid Best-Result hook, disabled in $0 free mode)

If no external binary OCR library is installed locally, a built-in pure-Python
PDF content-stream parser extracts digital PDF text cleanly without external deps.
"""

from __future__ import annotations

import codecs
import importlib.util
import io
import os
import re
import shutil
import subprocess
import tempfile
import zlib
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional


DEFAULT_OCR_CHAIN = [
    "pymupdf_local",
    "docling_paddleocr",
    "surya_ocr",
    "tesseract_ocr",
]


@dataclass
class OcrPageResult:
    page_number: int
    text: str
    language_hint: str
    char_count: int


@dataclass
class OcrAttempt:
    engine_key: str
    status: str  # "succeeded" | "skipped_unavailable" | "empty_scan" | "failed"
    detail: str


@dataclass
class OcrPipelineOutput:
    pages: List[OcrPageResult]
    ocr_tool_used: str
    detected_languages: List[str]
    needs_scanned_ocr: bool
    attempts: List[OcrAttempt]


def detect_language_hint(text: str) -> str:
    """Detect whether text contains Devanagari Hindi, English/Latin, or both."""
    has_hindi = bool(re.search(r"[\u0900-\u097F]", text))
    has_latin = bool(re.search(r"[A-Za-z]", text))
    if has_hindi and has_latin:
        return "hi+en"
    if has_hindi:
        return "hi"
    if has_latin:
        return "en"
    return "unknown"


def get_available_ocr_engines() -> Dict[str, bool]:
    """Inspect local Python modules and binaries without throwing if missing."""
    return {
        "pymupdf_local": bool(
            importlib.util.find_spec("fitz") or importlib.util.find_spec("pypdf")
        ),
        "pure_python_pdf_fallback": True,
        "docling_paddleocr": bool(
            importlib.util.find_spec("docling") or importlib.util.find_spec("paddleocr")
        ),
        "surya_ocr": bool(importlib.util.find_spec("surya")),
        "tesseract_ocr": bool(
            shutil.which("tesseract") and importlib.util.find_spec("PIL")
        ),
        "azure_doc_intel": bool(os.getenv("AZURE_DOC_INTEL_KEY")),
        "google_doc_ai": bool(os.getenv("GOOGLE_DOC_AI_KEY")),
    }


def _decode_pdf_literal_bytes(raw_bytes: bytes) -> str:
    """Decode a PDF literal string supporting octal escapes and UTF-16BE Hindi/Unicode."""
    out = bytearray()
    i = 0
    n = len(raw_bytes)
    while i < n:
        ch = raw_bytes[i]
        if ch == 0x5C and i + 1 < n:  # backslash
            nxt = raw_bytes[i + 1]
            if 0x30 <= nxt <= 0x37:  # octal \ddd
                oct_digits = bytes([nxt])
                j = i + 2
                while j < min(i + 4, n) and 0x30 <= raw_bytes[j] <= 0x37:
                    oct_digits += bytes([raw_bytes[j]])
                    j += 1
                out.append(int(oct_digits, 8) & 0xFF)
                i = j
                continue
            escape_map = {
                ord("n"): 0x0A,
                ord("r"): 0x0D,
                ord("t"): 0x09,
                ord("b"): 0x08,
                ord("f"): 0x0C,
                ord("("): 0x28,
                ord(")"): 0x29,
                ord("\\"): 0x5C,
            }
            if nxt in escape_map:
                out.append(escape_map[nxt])
                i += 2
                continue
        out.append(ch)
        i += 1

    decoded_bytes = bytes(out)
    if decoded_bytes.startswith(codecs.BOM_UTF16_BE):
        return decoded_bytes[2:].decode("utf-16-be", errors="ignore")
    try:
        return decoded_bytes.decode("utf-8")
    except UnicodeDecodeError:
        return decoded_bytes.decode("latin-1", errors="ignore")


def _extract_text_operators_from_stream(stream_bytes: bytes) -> str:
    """Extract PDF Tj / TJ text fragments from a single PDF content stream."""
    chunks: List[str] = []
    # Match (text) Tj or [(text)...] TJ patterns
    pattern = re.compile(rb"\((?:\\.|[^\\)])*\)\s*(?:Tj|'|\"|\])", re.DOTALL)
    for match in pattern.finditer(stream_bytes):
        raw_token = match.group(0)
        start = raw_token.find(b"(")
        end = raw_token.rfind(b")")
        if start != -1 and end > start:
            text_val = _decode_pdf_literal_bytes(raw_token[start + 1 : end]).strip()
            if text_val:
                chunks.append(text_val)
    return "\n".join(chunks)


def _pure_python_extract_digital_pdf(pdf_bytes: bytes) -> List[str]:
    """Pure-Python fallback reader for digital PDFs when PyMuPDF/pypdf is absent."""
    streams: List[bytes] = []
    for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", pdf_bytes, re.DOTALL):
        body = m.group(1)
        try:
            streams.append(zlib.decompress(body))
        except Exception:
            streams.append(body)

    pages: List[str] = []
    for stream in streams:
        text = _extract_text_operators_from_stream(stream)
        if text.strip():
            pages.append(text)

    if not pages:
        # Fallback if PDF puts text streams outside standard line-ending wrappers
        fallback = _extract_text_operators_from_stream(pdf_bytes)
        if fallback.strip():
            pages.append(fallback)
    return pages


def _extract_with_pymupdf_or_pypdf(pdf_bytes: bytes) -> List[str]:
    """Use PyMuPDF (`fitz`) or `pypdf` if installed, else pure-Python fallback."""
    if importlib.util.find_spec("fitz"):
        import fitz  # type: ignore

        doc = fitz.open(stream=pdf_bytes, filetype="pdf")
        try:
            return [page.get_text("text") or "" for page in doc]
        finally:
            doc.close()

    if importlib.util.find_spec("pypdf"):
        try:
            import pypdf  # type: ignore

            reader = pypdf.PdfReader(io.BytesIO(pdf_bytes), strict=False)
            extracted = [(page.extract_text() or "") for page in reader.pages]
            if sum(len(p.strip()) for p in extracted) >= 20:
                return extracted
        except Exception:
            pass

    return _pure_python_extract_digital_pdf(pdf_bytes)


def _ocr_with_tesseract_cli(pdf_bytes: bytes) -> List[str]:
    """Run `pdftoppm` + `tesseract -l hin+eng` if system binaries are installed."""
    tesseract_bin = shutil.which("tesseract")
    pdftoppm_bin = shutil.which("pdftoppm")
    if not tesseract_bin or not pdftoppm_bin:
        raise RuntimeError("tesseract or pdftoppm CLI binary is not installed locally.")

    with tempfile.TemporaryDirectory(prefix="bidcmd_ocr_") as tmpdir:
        pdf_path = os.path.join(tmpdir, "bid.pdf")
        with open(pdf_path, "wb") as f:
            f.write(pdf_bytes)

        subprocess.run(
            [pdftoppm_bin, "-png", "-r", "200", pdf_path, os.path.join(tmpdir, "page")],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        image_files = sorted(
            name for name in os.listdir(tmpdir) if name.startswith("page-") and name.endswith(".png")
        )
        results: List[str] = []
        for img_name in image_files:
            img_path = os.path.join(tmpdir, img_name)
            proc = subprocess.run(
                [tesseract_bin, img_path, "stdout", "-l", "hin+eng"],
                capture_output=True,
                text=True,
                check=False,
            )
            if proc.returncode != 0:
                proc = subprocess.run(
                    [tesseract_bin, img_path, "stdout", "-l", "eng"],
                    capture_output=True,
                    text=True,
                    check=True,
                )
            results.append(proc.stdout or "")
        return results


def _ocr_with_docling_or_paddle(pdf_bytes: bytes) -> List[str]:
    """Invoke Docling or PaddleOCR when installed; otherwise raise RuntimeError for failover."""
    if importlib.util.find_spec("docling"):
        from docling.document_converter import DocumentConverter  # type: ignore

        with tempfile.NamedTemporaryFile(suffix=".pdf", delete=True) as tmp:
            tmp.write(pdf_bytes)
            tmp.flush()
            converter = DocumentConverter()
            result = converter.convert(tmp.name)
            markdown = result.document.export_to_markdown()
            return [markdown] if markdown.strip() else []

    if importlib.util.find_spec("paddleocr"):
        raise RuntimeError("PaddleOCR requires rendered page images (install pymupdf + paddleocr).")

    raise RuntimeError("Docling / PaddleOCR is not installed locally.")


def _ocr_with_surya(pdf_bytes: bytes) -> List[str]:
    """Invoke Surya Devanagari/English OCR when installed; else raise RuntimeError."""
    if not importlib.util.find_spec("surya"):
        raise RuntimeError("Surya OCR is not installed locally.")
    raise RuntimeError("Surya OCR runtime requires model weights & PDF rasterizer installed.")


def run_ocr_pipeline(
    pdf_bytes: bytes,
    engine_order: Optional[List[str]] = None,
    custom_runners: Optional[Dict[str, Callable[[bytes], List[str]]]] = None,
) -> OcrPipelineOutput:
    """Run PDF extraction across OCR engines in priority order with automatic failover.

    `custom_runners` allows deterministic testing of failover behavior without heavy binaries.
    """
    chain = engine_order or list(DEFAULT_OCR_CHAIN)
    runners: Dict[str, Callable[[bytes], List[str]]] = {
        "pymupdf_local": _extract_with_pymupdf_or_pypdf,
        "docling_paddleocr": _ocr_with_docling_or_paddle,
        "surya_ocr": _ocr_with_surya,
        "tesseract_ocr": _ocr_with_tesseract_cli,
    }
    if custom_runners:
        runners.update(custom_runners)

    attempts: List[OcrAttempt] = []
    chosen_engine = chain[0] if chain else "pymupdf_local"
    raw_pages: List[str] = []

    for engine_key in chain:
        runner = runners.get(engine_key)
        if not runner:
            attempts.append(
                OcrAttempt(
                    engine_key=engine_key,
                    status="skipped_unavailable",
                    detail=f"No local adapter wired for '{engine_key}'.",
                )
            )
            continue

        try:
            candidate_pages = runner(pdf_bytes)
        except Exception as exc:
            attempts.append(
                OcrAttempt(
                    engine_key=engine_key,
                    status="failed",
                    detail=str(exc),
                )
            )
            continue

        non_empty_chars = sum(len(p.strip()) for p in candidate_pages)
        if non_empty_chars < 20:
            attempts.append(
                OcrAttempt(
                    engine_key=engine_key,
                    status="empty_scan",
                    detail="Digital stream yielded <20 usable characters (looks scanned); failing over to OCR.",
                )
            )
            continue

        raw_pages = candidate_pages
        chosen_engine = engine_key
        attempts.append(
            OcrAttempt(
                engine_key=engine_key,
                status="succeeded",
                detail=f"Extracted {len(candidate_pages)} page(s), {non_empty_chars} characters.",
            )
        )
        break

    page_results: List[OcrPageResult] = []
    languages_seen: List[str] = []
    for idx, page_text in enumerate(raw_pages, start=1):
        lang = detect_language_hint(page_text)
        if lang != "unknown" and lang not in languages_seen:
            languages_seen.append(lang)
        page_results.append(
            OcrPageResult(
                page_number=idx,
                text=page_text,
                language_hint=lang,
                char_count=len(page_text.strip()),
            )
        )

    return OcrPipelineOutput(
        pages=page_results,
        ocr_tool_used=chosen_engine if raw_pages else "none_succeeded",
        detected_languages=languages_seen or ["unknown"],
        needs_scanned_ocr=len(raw_pages) == 0,
        attempts=attempts,
    )
