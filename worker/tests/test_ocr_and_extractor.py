"""Tests for BidCommand Python OCR pipeline & Swappable AI Extractor (Rule #3 + Failover)."""

from __future__ import annotations

import pathlib
import sys

import pytest
from pydantic import ValidationError

ROOT_DIR = pathlib.Path(__file__).resolve().parents[2]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from worker.extractor import (
    ExtractedRequirementCitation,
    run_scanned_pdf_multimodal_extraction,
    run_swappable_ai_extraction,
)
from worker.ocr_pipeline import OcrPageResult, detect_language_hint, run_ocr_pipeline


def _build_minimal_pdf_with_text(lines: list[str]) -> bytes:
    """Create a minimal valid single-page uncompressed digital PDF stream."""
    escaped = "\\n".join(lines).replace("(", "\\(").replace(")", "\\)")
    content = f"BT /F1 12 Tf 72 720 Td ({escaped}) Tj ET".encode("latin-1")
    return (
        b"%PDF-1.4\n1 0 obj\n<< /Length "
        + str(len(content)).encode("ascii")
        + b" >>\nstream\n"
        + content
        + b"\nendstream\nendobj\n%%EOF"
    )


def test_detects_english_hindi_and_mixed_languages() -> None:
    assert detect_language_hint("Supply of YD100 Desktop Computer") == "en"
    assert detect_language_hint("कुल मात्रा: 120 नग डेस्कटॉप कंप्यूटर") == "hi"
    assert detect_language_hint("EMD Exemption: सूक्ष्म एवं लघु उद्यम को छूट") == "hi+en"


def test_ocr_pipeline_reads_digital_pdf_and_fails_over_from_empty_scan() -> None:
    pdf_bytes = _build_minimal_pdf_with_text(
        ["GeM Bid No: GEM/2026/B/999001 Total Quantity: 50 Desktops EMD: Exempt for MSE"]
    )
    out = run_ocr_pipeline(pdf_bytes)
    assert out.ocr_tool_used == "pymupdf_local"
    assert len(out.pages) == 1
    assert "GEM/2026/B/999001" in out.pages[0].text

    # Simulate scanned PDF where pymupdf_local returns blank and docling_paddleocr reads Hindi+English
    failover_out = run_ocr_pipeline(
        b"%PDF-1.4-fake-scan",
        engine_order=["pymupdf_local", "docling_paddleocr", "tesseract_ocr"],
        custom_runners={
            "pymupdf_local": lambda _b: [""],
            "docling_paddleocr": lambda _b: ["कुल मात्रा: 25 डेस्कटॉप, ISO 9001 अनिवार्य"],
        },
    )
    assert failover_out.ocr_tool_used == "docling_paddleocr"
    assert failover_out.attempts[0].status == "empty_scan"
    assert failover_out.attempts[1].status == "succeeded"
    assert failover_out.detected_languages == ["hi+en"]


def test_rule3_rejects_extraction_without_page_or_quote() -> None:
    with pytest.raises(ValidationError):
        ExtractedRequirementCitation(
            field_key="turnover",
            field_label="Minimum Annual Turnover",
            extracted_value_text="₹2 Cr",
            source_file_name="sample-bid.pdf",
            page_number=0,  # INVALID: page must be >= 1
            source_snippet="Minimum Annual Turnover shall be 2 Crore",
            confidence_score=90.0,
        )

    with pytest.raises(ValidationError):
        ExtractedRequirementCitation(
            field_key="turnover",
            field_label="Minimum Annual Turnover",
            extracted_value_text="₹2 Cr",
            source_file_name="sample-bid.pdf",
            page_number=2,
            source_snippet="   ",  # INVALID: blank source snippet forbidden by Rule #3
            confidence_score=90.0,
        )


def test_llm_failover_chain_switches_automatically_on_429_and_bad_json() -> None:
    pages = [
        OcrPageResult(
            page_number=2,
            text="Minimum Annual Turnover: INR 1.50 Cr. Delivery Period: 45 Days. EMD: MSE Exempt.",
            language_hint="en",
            char_count=84,
        )
    ]

    def gemini_rate_limited(_prompt: str):
        raise PermissionError("RATE_LIMITED: HTTP 429")

    def groq_bad_json(_prompt: str):
        # Missing source_snippet triggers Pydantic ValidationError -> failover
        return {
            "extractions": [
                {
                    "field_key": "turnover",
                    "field_label": "Minimum Annual Turnover",
                    "extracted_value_text": "1.50 Cr",
                    "source_file_name": "bid.pdf",
                    "page_number": 2,
                    "source_snippet": "   ",
                    "confidence_score": 88,
                }
            ]
        }

    def openrouter_ok(_prompt: str):
        return {
            "extractions": [
                {
                    "field_key": "turnover",
                    "field_label": "Minimum Annual Turnover",
                    "extracted_value_text": "INR 1.50 Cr",
                    "extracted_payload": {"amount_inr": 15000000},
                    "source_file_name": "bid.pdf",
                    "page_number": 2,
                    "source_snippet": "Minimum Annual Turnover: INR 1.50 Cr.",
                    "confidence_score": 93.5,
                }
            ]
        }

    bundle = run_swappable_ai_extraction(
        source_file_name="bid.pdf",
        pages=pages,
        ocr_tool_used="pymupdf_local",
        provider_chain=[
            {"engine_key": "gemini_free", "cost_tier": "free", "is_enabled": True},
            {"engine_key": "groq_free", "cost_tier": "free", "is_enabled": True},
            {"engine_key": "openrouter_free", "cost_tier": "free", "is_enabled": True},
        ],
        custom_invokers={
            "gemini_free": gemini_rate_limited,
            "groq_free": groq_bad_json,
            "openrouter_free": openrouter_ok,
        },
    )

    assert bundle.llm_provider_used == "openrouter_free"
    assert len(bundle.attempts) == 3
    assert bundle.attempts[0].outcome == "rate_limited"
    assert bundle.attempts[0].failover_to_engine == "groq_free"
    assert bundle.attempts[1].outcome == "invalid_json"
    assert bundle.attempts[1].failover_to_engine == "openrouter_free"
    assert bundle.attempts[2].outcome == "succeeded"
    assert bundle.extractions[0].page_number == 2


def test_bilingual_deterministic_fallback_extracts_hindi_and_english_clauses() -> None:
    pages = [
        OcrPageResult(
            page_number=1,
            text=(
                "GeM Bid End Date / अंतिम तिथि: 30-12-2026 17:00 IST\n"
                "Total Quantity / कुल मात्रा: 120 Nos Desktop Computer (YD100 compatible Intel Core i5, 16GB RAM)\n"
                "Make in India Class-I supplier with minimum 50% Local Content required.\n"
            ),
            language_hint="hi+en",
            char_count=240,
        ),
        OcrPageResult(
            page_number=3,
            text=(
                "बयाना राशि / EMD: ₹1,20,000 (MSE Purchase Preference & exemption applicable).\n"
                "आपूर्ति अवधि / Delivery Period: 30 Days from GeM contract.\n"
                "Mandatory Certificates: ISO 9001, BIS, CE, RoHS.\n"
                "Buyer Added ATC: Service centre and local office required in buyer district.\n"
            ),
            language_hint="hi+en",
            char_count=290,
        ),
    ]

    bundle = run_swappable_ai_extraction(
        source_file_name="sample-hindi-english-bid.pdf",
        pages=pages,
        ocr_tool_used="docling_paddleocr",
        provider_chain=[],  # triggers ₹0 deterministic bilingual fallback immediately
    )
    assert bundle.llm_provider_used == "bilingual_rule_parser"
    keys = {item.field_key: item for item in bundle.extractions}
    assert keys["quantity"].page_number == 1
    assert keys["quantity"].extracted_payload["quantity_units"] == 120
    assert keys["delivery_days"].page_number == 3
    assert keys["delivery_days"].extracted_payload["delivery_days"] == 30
    assert "ISO 9001" in keys["required_documents"].extracted_payload["certificates_mentioned"]
    assert "buyer_added_terms" in keys


def test_scanned_pdf_triggers_gemini_multimodal_failover_with_rule3_citations() -> None:
    def fake_gemini_pdf_caller(engine_key: str, pdf_bytes: bytes) -> dict:
        assert engine_key == "gemini_free"
        assert pdf_bytes.startswith(b"%PDF")
        return {
            "extractions": [
                {
                    "field_key": "emd_exemption",
                    "field_label": "EMD & MSE/NSIC Exemption",
                    "extracted_value_text": "MSE Exempt (बयाना राशि से छूट)",
                    "extracted_payload": {"mse_exempt": True},
                    "source_file_name": "scanned-hindi-nit.pdf",
                    "page_number": 2,
                    "source_snippet": "सूक्ष्म एवं लघु उद्यम को बयाना राशि (EMD) से पूर्ण छूट दी जाएगी।",
                    "confidence_score": 0.94,
                }
            ]
        }

    bundle = run_scanned_pdf_multimodal_extraction(
        source_file_name="scanned-hindi-nit.pdf",
        pdf_bytes=b"%PDF-1.4 scanned-image-only",
        provider_chain=[{"engine_key": "gemini_free", "cost_tier": "free", "is_enabled": True}],
        custom_pdf_invoker=fake_gemini_pdf_caller,
    )
    assert bundle.ocr_tool_used == "gemini_multimodal_pdf_ocr"
    assert bundle.llm_provider_used == "gemini_free"
    assert bundle.attempts[0].estimated_cost_inr == 0.0
    assert bundle.extractions[0].page_number == 2
    assert bundle.extractions[0].confidence_score == 94.0
