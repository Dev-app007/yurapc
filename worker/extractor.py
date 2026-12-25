"""BidCommand Swappable AI Requirement Extractor & Bilingual Failover Layer.

Implements:
  - Non-Negotiable Rule #3: Every extracted item MUST carry:
      source_file_name, page_number (>= 1), non-empty source_snippet,
      and confidence_score (0..100).
  - Multi-provider automatic failover (Free Relay -> optional Paid Best-Result).
  - Deterministic bilingual (English + Hindi Devanagari) parser fallback so
    $0 free mode produces reliable structured evidence citations even when free
    cloud API quotas are exhausted or no API key is configured.
"""

from __future__ import annotations

import base64
import json
import os
import re
import time
from typing import Any, Callable, Dict, List, Optional

import httpx
from pydantic import BaseModel, Field, field_validator

from .ocr_pipeline import OcrPageResult


REQUIRED_EXTRACTION_FIELDS: List[Dict[str, str]] = [
    {"key": "specifications", "label": "Technical Specifications & Hardware Norms"},
    {"key": "quantity", "label": "Required Quantity"},
    {"key": "turnover", "label": "Minimum Annual Turnover"},
    {"key": "past_performance", "label": "Past Performance / Experience"},
    {"key": "emd_exemption", "label": "EMD & MSE/NSIC Exemption"},
    {"key": "epbg", "label": "ePBG / Performance Security"},
    {"key": "mii_local_content", "label": "Make in India (MII) Class & Local Content"},
    {"key": "mse_preference", "label": "MSE Purchase Preference"},
    {"key": "oem_authorisation", "label": "OEM Authorisation (MAF)"},
    {"key": "required_documents", "label": "Mandatory Certificates & Documents"},
    {"key": "delivery_days", "label": "Delivery Period (Days)"},
    {"key": "closing_date", "label": "Bid Closing Date & Time (IST)"},
    {"key": "clarification_time", "label": "Clarification / Pre-Bid Window"},
    {"key": "reverse_auction", "label": "Reverse Auction (RA) Rule"},
    {"key": "buyer_added_terms", "label": "Buyer-Added Terms & Potential Restrictions"},
]


class ExtractedRequirementCitation(BaseModel):
    """Single bid requirement grounded to exact document, page, quote, and confidence."""

    field_key: str = Field(min_length=2)
    field_label: str = Field(min_length=2)
    extracted_value_text: Optional[str] = None
    extracted_payload: Dict[str, Any] = Field(default_factory=dict)
    source_file_name: str = Field(min_length=1)
    page_number: int = Field(ge=1)
    source_snippet: str = Field(min_length=1)
    confidence_score: float = Field(ge=0.0, le=100.0)

    @field_validator("source_snippet", "source_file_name")
    @classmethod
    def must_be_non_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Citation field cannot be empty or whitespace (Rule #3).")
        return cleaned


class ProviderAttemptLog(BaseModel):
    engine_key: str
    cost_tier: str
    outcome: str  # succeeded | rate_limited | quota_exhausted | invalid_json | failed
    failover_to_engine: Optional[str] = None
    latency_ms: int = Field(ge=0)
    estimated_cost_inr: float = Field(ge=0.0, default=0.0)
    detail: str = ""


class BidExtractionBundle(BaseModel):
    source_file_name: str
    ocr_tool_used: str
    llm_provider_used: str
    extractions: List[ExtractedRequirementCitation]
    attempts: List[ProviderAttemptLog]


def _extract_json_block(raw_text: str) -> Dict[str, Any]:
    """Parse strict JSON object from raw LLM response (stripping optional markdown fences)."""
    trimmed = raw_text.strip()
    if trimmed.startswith("```"):
        trimmed = re.sub(r"^```(?:json)?\s*", "", trimmed)
        trimmed = re.sub(r"\s*```$", "", trimmed)
    parsed = json.loads(trimmed)
    if not isinstance(parsed, dict):
        raise ValueError("LLM output must be a JSON object containing 'extractions'.")
    return parsed


def _build_extraction_prompt(source_file_name: str, pages: List[OcrPageResult]) -> str:
    """Create a strict JSON, price-free prompt for tender clause extraction."""
    page_blocks = "\n\n".join(
        f"--- PAGE {p.page_number} ({p.language_hint}) ---\n{p.text[:6000]}"
        for p in pages
    )
    field_list = "\n".join(f"- {f['key']}: {f['label']}" for f in REQUIRED_EXTRACTION_FIELDS)
    return (
        "You are BidCommand's strict government tender parser for YURAPC (India IT hardware OEM).\n"
        "Extract ONLY facts present in the document pages below (English or Hindi Devanagari).\n"
        "NEVER invent numbers, certificates, or prices.\n"
        "Return strict JSON: {\"extractions\": [{\"field_key\": ..., \"field_label\": ..., "
        "\"extracted_value_text\": ..., \"extracted_payload\": {...}, \"source_file_name\": "
        f"\"{source_file_name}\", \"page_number\": <int >= 1>, \"source_snippet\": \"<exact verbatim quote>\", "
        "\"confidence_score\": <0..100>}]}.\n"
        f"Target fields:\n{field_list}\n\nDocument pages:\n{page_blocks}"
    )


def extract_bilingual_deterministic(
    source_file_name: str,
    pages: List[OcrPageResult],
) -> List[ExtractedRequirementCitation]:
    """Zero-cost bilingual (English + Hindi) rule/regex extractor producing strict citations."""
    rules: List[Dict[str, Any]] = [
        {
            "key": "specifications",
            "label": "Technical Specifications & Hardware Norms",
            "patterns": [
                r"(?:processor|cpu|ram|ssd|display|workstation|desktop|all[- ]in[- ]one|monitor|प्रोसेसर|रैम|डेस्कटॉप)[^\n।]{0,180}",
            ],
            "confidence": 84.0,
        },
        {
            "key": "quantity",
            "label": "Required Quantity",
            "patterns": [
                r"(?:total\s+quantity|quantity|qty|कुल\s+मात्रा|संख्या)\s*[:\-]?\s*(\d[\d,]*\s*(?:nos?|units?|sets?|नग)?[^\n।]{0,80})",
            ],
            "confidence": 91.0,
        },
        {
            "key": "turnover",
            "label": "Minimum Annual Turnover",
            "patterns": [
                r"(?:annual\s+turnover|minimum\s+average\s+annual\s+turnover|वार्षिक\s+टर्नओवर)[^\n।]{0,180}",
            ],
            "confidence": 89.0,
        },
        {
            "key": "past_performance",
            "label": "Past Performance / Experience",
            "patterns": [
                r"(?:past\s+performance|experience\s+criteria|पूर्व\s+प्रदर्शन|अनुभव)[^\n।]{0,180}",
            ],
            "confidence": 85.0,
        },
        {
            "key": "emd_exemption",
            "label": "EMD & MSE/NSIC Exemption",
            "patterns": [
                r"(?:\bemd\b|earnest\s+money|बयाना\s+राशि|धरोहर\s+राशि)[^\n।]{0,180}",
            ],
            "confidence": 90.0,
        },
        {
            "key": "epbg",
            "label": "ePBG / Performance Security",
            "patterns": [
                r"(?:\bepbg\b|performance\s+security|प्रदर्शन\s+प्रतिभूति)[^\n।]{0,180}",
            ],
            "confidence": 88.0,
        },
        {
            "key": "mii_local_content",
            "label": "Make in India (MII) Class & Local Content",
            "patterns": [
                r"(?:\bmake\s+in\s+india\b|\bmii\b|class\s*[-\s]*(?:i|ii|1|2)\b|local\s+content|स्थानीय\s+सामग्री)[^\n।]{0,180}",
            ],
            "confidence": 92.0,
        },
        {
            "key": "mse_preference",
            "label": "MSE Purchase Preference",
            "patterns": [
                r"(?:\bmse\s+(?:purchase\s+)?preference|micro\s+and\s+small|सूक्ष्म\s+एवं\s+लघु\s+उद्यम)[^\n।]{0,180}",
            ],
            "confidence": 88.0,
        },
        {
            "key": "oem_authorisation",
            "label": "OEM Authorisation (MAF)",
            "patterns": [
                r"(?:oem\s+authori[sz]ation|\bmaf\b|manufacturer\s+authori[sz]ation|निर्माता\s+प्राधिकरण)[^\n।]{0,180}",
            ],
            "confidence": 89.0,
        },
        {
            "key": "required_documents",
            "label": "Mandatory Certificates & Documents",
            "patterns": [
                r"(?:\b(?:iso\s*9001|iso\s*14001|iso\s*20000-1|iso\s*27001|iso\s*45001|bis|ce|rohs|bee|ul)\b|प्रमाण\s*पत्र|दस्तावेज)[^\n।]{0,180}",
            ],
            "confidence": 86.0,
        },
        {
            "key": "delivery_days",
            "label": "Delivery Period (Days)",
            "patterns": [
                r"(?:delivery\s+(?:period|days)|आपूर्ति\s+अवधि)[^\n।]{0,160}",
            ],
            "confidence": 90.0,
        },
        {
            "key": "closing_date",
            "label": "Bid Closing Date & Time (IST)",
            "patterns": [
                r"(?:bid\s+end\s+date|closing\s+date|last\s+date|अंतिम\s+तिथि)[^\n।]{0,160}",
            ],
            "confidence": 91.0,
        },
        {
            "key": "clarification_time",
            "label": "Clarification / Pre-Bid Window",
            "patterns": [
                r"(?:clarification|pre[- ]bid|स्पष्टीकरण)[^\n।]{0,160}",
            ],
            "confidence": 82.0,
        },
        {
            "key": "reverse_auction",
            "label": "Reverse Auction (RA) Rule",
            "patterns": [
                r"(?:reverse\s+auction|\bra\s+enabled|\bra\s+rule|रिवर्स\s+नीलामी)[^\n।]{0,160}",
            ],
            "confidence": 87.0,
        },
        {
            "key": "buyer_added_terms",
            "label": "Buyer-Added Terms & Potential Restrictions",
            "patterns": [
                r"(?:atc|buyer\s+added|local\s+office|service\s+cent(?:er|re)|state\s+registration|स्थानीय\s+कार्यालय|पंजीकरण)[^\n।]{0,200}",
            ],
            "confidence": 83.0,
        },
    ]

    citations: List[ExtractedRequirementCitation] = []
    for rule in rules:
        matched_citation: Optional[ExtractedRequirementCitation] = None
        for page in pages:
            for pattern in rule["patterns"]:
                m = re.search(pattern, page.text, flags=re.IGNORECASE)
                if m:
                    snippet = re.sub(r"\s+", " ", m.group(0)).strip()
                    value_text = (m.group(1) if m.lastindex else snippet).strip()
                    payload: Dict[str, Any] = {"language": page.language_hint}
                    if rule["key"] == "quantity":
                        num_m = re.search(r"(\d[\d,]*)", value_text)
                        if num_m:
                            payload["quantity_units"] = int(num_m.group(1).replace(",", ""))
                    elif rule["key"] == "delivery_days":
                        days_m = re.search(r"(\d+)\s*(?:days|दिन)", snippet, re.IGNORECASE)
                        if days_m:
                            payload["delivery_days"] = int(days_m.group(1))
                    elif rule["key"] == "required_documents":
                        certs = re.findall(
                            r"\b(ISO\s*9001|ISO\s*14001|ISO\s*20000-1|ISO\s*27001|ISO\s*45001|BIS|CE|RoHS|UL|BEE)\b",
                            snippet,
                            re.IGNORECASE,
                        )
                        if certs:
                            payload["certificates_mentioned"] = [
                                re.sub(r"\s+", " ", c.upper()) for c in dict.fromkeys(certs)
                            ]

                    matched_citation = ExtractedRequirementCitation(
                        field_key=rule["key"],
                        field_label=rule["label"],
                        extracted_value_text=value_text[:240],
                        extracted_payload=payload,
                        source_file_name=source_file_name,
                        page_number=page.page_number,
                        source_snippet=snippet[:360],
                        confidence_score=rule["confidence"],
                    )
                    break
            if matched_citation:
                break

        if matched_citation:
            citations.append(matched_citation)

    return citations


def _redact_secret_detail(raw: str) -> str:
    """Scrub any API keys or bearer tokens from exception trace strings before logging."""
    cleaned = re.sub(r"([?&](?:key|api_key)=)[^&\s'\"]+", r"\1[REDACTED]", raw, flags=re.IGNORECASE)
    cleaned = re.sub(r"(Bearer\s+)[A-Za-z0-9._-]+", r"\1[REDACTED]", cleaned, flags=re.IGNORECASE)
    return re.sub(r"\b(?:AIza|gsk_|sk-or-|AQ\.)[A-Za-z0-9._-]{10,}", "[REDACTED]", cleaned)


def _normalize_citation_item(item: Dict[str, Any], default_file: str) -> Dict[str, Any]:
    normalized = {**item, "source_file_name": item.get("source_file_name") or default_file}
    conf = normalized.get("confidence_score")
    if isinstance(conf, (int, float)) and 0 < conf <= 1:
        normalized["confidence_score"] = round(float(conf) * 100.0, 2)
    return normalized


def _call_openai_compatible_json(
    base_url: str,
    api_key: str,
    model: str,
    prompt: str,
    extra_headers: Optional[Dict[str, str]] = None,
    use_json_response_format: bool = True,
) -> Dict[str, Any]:
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
    if extra_headers:
        headers.update(extra_headers)

    payload: Dict[str, Any] = {
        "model": model,
        "temperature": 0.1,
        "messages": [{"role": "user", "content": prompt}],
    }
    if use_json_response_format:
        payload["response_format"] = {"type": "json_object"}

    with httpx.Client(timeout=30.0) as client:
        resp = client.post(
            f"{base_url.rstrip('/')}/chat/completions",
            headers=headers,
            json=payload,
        )
        if resp.status_code == 429:
            raise PermissionError("RATE_LIMITED: HTTP 429")
        resp.raise_for_status()
        data = resp.json()
        content = data["choices"][0]["message"]["content"]
        return _extract_json_block(content)


def _call_gemini_json(api_key: str, model: str, prompt: str) -> Dict[str, Any]:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    with httpx.Client(timeout=30.0) as client:
        resp = client.post(
            url,
            headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
            json={
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"responseMimeType": "application/json", "temperature": 0.1},
            },
        )
        if resp.status_code == 429:
            raise PermissionError("RATE_LIMITED: Gemini free tier 429")
        resp.raise_for_status()
        data = resp.json()
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        return _extract_json_block(text)


def _build_scanned_pdf_prompt(source_file_name: str) -> str:
    """Create strict Rule #3 JSON prompt for scanned Hindi/English PDF pages."""
    field_list = "\n".join(f"- {f['key']}: {f['label']}" for f in REQUIRED_EXTRACTION_FIELDS)
    return (
        "You are BidCommand's scanned government tender reader & extractor for YURAPC (India IT hardware OEM).\n"
        "Read every page of the attached scanned PDF carefully (Hindi Devanagari and/or English).\n"
        "NEVER invent numbers, certificates, or prices.\n"
        "Return strict JSON: {\"extractions\": [{\"field_key\": ..., \"field_label\": ..., "
        "\"extracted_value_text\": ..., \"extracted_payload\": {...}, \"source_file_name\": "
        f"\"{source_file_name}\", \"page_number\": <int >= 1>, \"source_snippet\": \"<exact verbatim quote>\", "
        "\"confidence_score\": <0..100>}]}.\n"
        f"Target fields:\n{field_list}"
    )


def _call_gemini_pdf_multimodal(
    api_key: str,
    model: str,
    source_file_name: str,
    pdf_bytes: bytes,
) -> Dict[str, Any]:
    """Read scanned Hindi/English PDFs directly via Gemini native multimodal PDF support."""
    if len(pdf_bytes) > 18 * 1024 * 1024:
        raise ValueError("Scanned PDF exceeds 18 MB inline limit for Gemini REST API.")
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    encoded_pdf = base64.b64encode(pdf_bytes).decode("ascii")
    prompt = _build_scanned_pdf_prompt(source_file_name)
    with httpx.Client(timeout=45.0) as client:
        resp = client.post(
            url,
            headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
            json={
                "contents": [
                    {
                        "parts": [
                            {"text": prompt},
                            {"inlineData": {"mimeType": "application/pdf", "data": encoded_pdf}},
                        ]
                    }
                ],
                "generationConfig": {"responseMimeType": "application/json", "temperature": 0.1},
            },
        )
        if resp.status_code == 429:
            raise PermissionError("RATE_LIMITED: Gemini free tier 429")
        resp.raise_for_status()
        data = resp.json()
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        return _extract_json_block(text)


def run_scanned_pdf_multimodal_extraction(
    source_file_name: str,
    pdf_bytes: bytes,
    provider_chain: Optional[List[Dict[str, Any]]] = None,
    custom_pdf_invoker: Optional[Callable[[str, bytes], Dict[str, Any]]] = None,
) -> BidExtractionBundle:
    """Zero-binary scanned PDF extraction using Gemini Free/Paid multimodal when local OCR yields 0 chars."""
    chain = [
        p
        for p in (
            provider_chain
            or [
                {"engine_key": "gemini_free", "cost_tier": "free", "is_enabled": True},
                {"engine_key": "gemini_paid", "cost_tier": "paid", "is_enabled": False},
            ]
        )
        if p.get("is_enabled", True) and str(p.get("engine_key")) in ("gemini_free", "gemini_paid")
    ]
    if not chain and custom_pdf_invoker:
        chain = [{"engine_key": "gemini_free", "cost_tier": "free", "is_enabled": True}]

    attempts: List[ProviderAttemptLog] = []
    for idx, provider in enumerate(chain):
        engine_key = str(provider["engine_key"])
        cost_tier = str(provider.get("cost_tier", "free"))
        next_engine = str(chain[idx + 1]["engine_key"]) if idx + 1 < len(chain) else None
        t0 = time.monotonic()
        try:
            if custom_pdf_invoker:
                raw_obj = custom_pdf_invoker(engine_key, pdf_bytes)
            else:
                key = os.getenv("GEMINI_API_KEY", "").strip()
                if not key:
                    raise RuntimeError("GEMINI_API_KEY is not configured.")
                model = (
                    "gemini-3-flash-preview"
                    if engine_key == "gemini_free"
                    else "gemini-3.1-pro-preview"
                )
                raw_obj = _call_gemini_pdf_multimodal(key, model, source_file_name, pdf_bytes)

            raw_list = raw_obj.get("extractions")
            if not isinstance(raw_list, list) or len(raw_list) == 0:
                raise ValueError("Multimodal PDF extractor returned empty 'extractions' array.")

            validated = [
                ExtractedRequirementCitation.model_validate(
                    _normalize_citation_item(item, source_file_name)
                )
                for item in raw_list
            ]
            attempts.append(
                ProviderAttemptLog(
                    engine_key=engine_key,
                    cost_tier=cost_tier,
                    outcome="succeeded",
                    latency_ms=int((time.monotonic() - t0) * 1000),
                    estimated_cost_inr=0.0 if cost_tier == "free" else 2.5,
                    detail=f"Extracted {len(validated)} scanned PDF citation(s) directly via multimodal OCR.",
                )
            )
            return BidExtractionBundle(
                source_file_name=source_file_name,
                ocr_tool_used="gemini_multimodal_pdf_ocr",
                llm_provider_used=engine_key,
                extractions=validated,
                attempts=attempts,
            )
        except Exception as exc:
            attempts.append(
                ProviderAttemptLog(
                    engine_key=engine_key,
                    cost_tier=cost_tier,
                    outcome=_classify_provider_error(exc),
                    failover_to_engine=next_engine,
                    latency_ms=int((time.monotonic() - t0) * 1000),
                    estimated_cost_inr=0.0,
                    detail=_redact_secret_detail(str(exc)),
                )
            )

    raise RuntimeError(
        "Scanned PDF yielded no readable text locally and Gemini multimodal OCR did not succeed."
    )


def _call_ollama_json(base_url: str, model: str, prompt: str) -> Dict[str, Any]:
    with httpx.Client(timeout=45.0) as client:
        resp = client.post(
            f"{base_url.rstrip('/')}/api/generate",
            json={"model": model, "prompt": prompt, "format": "json", "stream": False},
        )
        resp.raise_for_status()
        return _extract_json_block(resp.json().get("response", "{}"))


def _classify_provider_error(exc: Exception) -> str:
    msg = str(exc).lower()
    if "429" in msg or "rate_limited" in msg or "rate limit" in msg:
        return "rate_limited"
    if "quota" in msg or "resource_exhausted" in msg or "insufficient" in msg:
        return "quota_exhausted"
    if isinstance(exc, (json.JSONDecodeError, ValueError)):
        return "invalid_json"
    return "failed"


def run_swappable_ai_extraction(
    source_file_name: str,
    pages: List[OcrPageResult],
    ocr_tool_used: str,
    provider_chain: Optional[List[Dict[str, Any]]] = None,
    custom_invokers: Optional[Dict[str, Callable[[str], Dict[str, Any]]]] = None,
) -> BidExtractionBundle:
    """Execute strict-JSON tender requirement extraction with automatic provider failover."""
    default_chain = [
        {"engine_key": "gemini_free", "cost_tier": "free", "is_enabled": True},
        {"engine_key": "groq_free", "cost_tier": "free", "is_enabled": True},
        {"engine_key": "openrouter_free", "cost_tier": "free", "is_enabled": True},
        {"engine_key": "ollama_local", "cost_tier": "free", "is_enabled": False},
        {"engine_key": "anthropic_paid", "cost_tier": "paid", "is_enabled": False},
        {"engine_key": "openai_paid", "cost_tier": "paid", "is_enabled": False},
    ]
    chain = [p for p in (provider_chain or default_chain) if p.get("is_enabled", True)]
    prompt = _build_extraction_prompt(source_file_name, pages)
    attempts: List[ProviderAttemptLog] = []

    def invoke_real_provider(engine_key: str) -> Dict[str, Any]:
        if custom_invokers and engine_key in custom_invokers:
            return custom_invokers[engine_key](prompt)

        if engine_key in ("gemini_free", "gemini_paid"):
            key = os.getenv("GEMINI_API_KEY", "").strip()
            if not key:
                raise RuntimeError("GEMINI_API_KEY is not configured yet.")
            model = "gemini-3-flash-preview" if engine_key == "gemini_free" else "gemini-3.1-pro-preview"
            return _call_gemini_json(key, model, prompt)

        if engine_key == "groq_free":
            key = os.getenv("GROQ_API_KEY", "").strip()
            if not key:
                raise RuntimeError("GROQ_API_KEY is not configured yet.")
            return _call_openai_compatible_json(
                "https://api.groq.com/openai/v1",
                key,
                "openai/gpt-oss-120b",
                prompt,
            )

        if engine_key == "openrouter_free":
            key = os.getenv("OPENROUTER_API_KEY", "").strip()
            if not key:
                raise RuntimeError("OPENROUTER_API_KEY is not configured yet.")
            return _call_openai_compatible_json(
                "https://openrouter.ai/api/v1",
                key,
                "openrouter/free",
                prompt,
                extra_headers={"HTTP-Referer": "https://yurapc.com", "X-Title": "BidCommand"},
                use_json_response_format=False,
            )

        if engine_key == "ollama_local":
            base_url = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434").strip()
            return _call_ollama_json(base_url, "qwen2.5:7b-instruct", prompt)

        if engine_key == "openai_paid":
            key = os.getenv("OPENAI_API_KEY", "").strip()
            if not key:
                raise RuntimeError("OPENAI_API_KEY is not configured.")
            return _call_openai_compatible_json(
                "https://api.openai.com/v1",
                key,
                "gpt-4.1-mini",
                prompt,
            )

        raise RuntimeError(f"Provider '{engine_key}' requires API key setup in Admin.")

    for idx, provider in enumerate(chain):
        engine_key = str(provider["engine_key"])
        cost_tier = str(provider.get("cost_tier", "free"))
        next_engine = (
            str(chain[idx + 1]["engine_key"]) if idx + 1 < len(chain) else "bilingual_rule_parser"
        )
        t0 = time.monotonic()

        try:
            raw_obj = invoke_real_provider(engine_key)
            raw_list = raw_obj.get("extractions")
            if not isinstance(raw_list, list) or len(raw_list) == 0:
                raise ValueError("Provider returned empty 'extractions' array.")

            validated = [
                ExtractedRequirementCitation.model_validate(
                    _normalize_citation_item(item, source_file_name)
                )
                for item in raw_list
            ]
            latency_ms = int((time.monotonic() - t0) * 1000)
            attempts.append(
                ProviderAttemptLog(
                    engine_key=engine_key,
                    cost_tier=cost_tier,
                    outcome="succeeded",
                    latency_ms=latency_ms,
                    estimated_cost_inr=0.0 if cost_tier == "free" else 1.5,
                    detail=f"Extracted {len(validated)} cited requirement(s).",
                )
            )
            return BidExtractionBundle(
                source_file_name=source_file_name,
                ocr_tool_used=ocr_tool_used,
                llm_provider_used=engine_key,
                extractions=validated,
                attempts=attempts,
            )
        except Exception as exc:
            latency_ms = int((time.monotonic() - t0) * 1000)
            outcome = _classify_provider_error(exc)
            attempts.append(
                ProviderAttemptLog(
                    engine_key=engine_key,
                    cost_tier=cost_tier,
                    outcome=outcome,
                    failover_to_engine=next_engine,
                    latency_ms=latency_ms,
                    estimated_cost_inr=0.0,
                    detail=_redact_secret_detail(str(exc)),
                )
            )

    # Final $0 zero-key bilingual parser fallback
    t0 = time.monotonic()
    deterministic_citations = extract_bilingual_deterministic(source_file_name, pages)
    attempts.append(
        ProviderAttemptLog(
            engine_key="bilingual_rule_parser",
            cost_tier="free",
            outcome="succeeded",
            latency_ms=int((time.monotonic() - t0) * 1000),
            estimated_cost_inr=0.0,
            detail=f"Extracted {len(deterministic_citations)} bilingual citation(s) locally at ₹0 cost.",
        )
    )
    return BidExtractionBundle(
        source_file_name=source_file_name,
        ocr_tool_used=ocr_tool_used,
        llm_provider_used="bilingual_rule_parser",
        extractions=deterministic_citations,
        attempts=attempts,
    )
