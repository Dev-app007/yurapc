-- BidCommand Phase 1 Seed Data (Default Source Plug-ins & AI/OCR Router Defaults)
-- Safe to run multiple times (ON CONFLICT DO NOTHING).
-- Note: Zero real tenders, prices, or certificates are invented here.

insert into public.tender_sources (
  source_key,
  display_name,
  source_type,
  is_enabled,
  description,
  legal_approved_by,
  legal_approved_at,
  legal_notes,
  last_health_status
)
values
  (
    'csv_upload',
    'Manual CSV Upload',
    'csv_upload',
    true,
    'Import tender lists exported as CSV spreadsheets from authorised portals.',
    null,
    null,
    null,
    'healthy'
  ),
  (
    'pdf_upload',
    'Direct PDF Bid Upload',
    'pdf_upload',
    true,
    'Upload bid PDFs, BOQs, ATCs, and corrigenda directly for tracking and qualification.',
    null,
    null,
    null,
    'healthy'
  ),
  (
    'alert_email',
    'Forwarded Alert Emails',
    'alert_email',
    true,
    'Parse tender alert emails forwarded by YURAPC staff into BidCommand intake.',
    null,
    null,
    null,
    'idle'
  ),
  (
    'licensed_feed',
    'Licensed Tender Feed Connector',
    'licensed_feed',
    false,
    'Adapter for a commercial licensed tender feed API. Switch On once vendor key is added.',
    null,
    null,
    null,
    'disabled'
  ),
  (
    'approved_public_page',
    'Lawyer-Approved Public Notice Pages',
    'approved_public_page',
    false,
    'Strictly OFF by default. Cannot be turned On until lawyer sign-off name and date are saved.',
    null,
    null,
    'Pending lawyer review before activation.',
    'disabled'
  )
on conflict (source_key) do nothing;

insert into public.ai_provider_configs (
  engine_key,
  display_name,
  engine_category,
  cost_tier,
  is_enabled,
  priority_order,
  usage_mode,
  secret_env_var_name,
  status_note
)
values
  ('gemini_free', 'Google Gemini (Free Tier)', 'llm', 'free', true, 1, 'free_relay', 'GEMINI_API_KEY', 'Primary free long-context LLM; avoid sending confidential pricing.'),
  ('groq_free', 'Groq (Free Tier)', 'llm', 'free', true, 2, 'free_relay', 'GROQ_API_KEY', 'Automatic fast failover #2 when Gemini free quota limits hit.'),
  ('openrouter_free', 'OpenRouter (:free Models)', 'llm', 'free', true, 3, 'free_relay', 'OPENROUTER_API_KEY', 'Automatic failover #3 across open-weight :free models.'),
  ('ollama_local', 'Local Ollama (Offline Private)', 'llm', 'free', false, 4, 'free_relay', 'OLLAMA_BASE_URL', 'Optional ₹0 on-Mac fallback with zero external data sharing.'),
  ('anthropic_paid', 'Anthropic Claude (Paid Best-Result)', 'llm', 'paid', false, 10, 'smart_hybrid', 'ANTHROPIC_API_KEY', 'Disabled while $0 free mode is active; flip On anytime for dense ATC/representations.'),
  ('openai_paid', 'OpenAI GPT (Paid Best-Result)', 'llm', 'paid', false, 11, 'smart_hybrid', 'OPENAI_API_KEY', 'Disabled while $0 free mode is active.'),
  ('gemini_paid', 'Google Gemini Paid / Vertex', 'llm', 'paid', false, 12, 'smart_hybrid', 'GEMINI_API_KEY', 'Disabled while $0 free mode is active.'),
  ('pymupdf_local', 'Direct Digital PDF Reader', 'ocr', 'free', true, 1, 'free_relay', null, 'Reads selectable digital PDFs at ₹0 cost.'),
  ('docling_paddleocr', 'Docling + PaddleOCR (Hindi + English)', 'ocr', 'free', true, 2, 'free_relay', null, 'Primary free open-source OCR for scanned Hindi/English tenders & tables.'),
  ('surya_ocr', 'Surya OCR (Devanagari Fallback)', 'ocr', 'free', true, 3, 'free_relay', null, 'Automatic fallback for skewed/messy Hindi & English scans.'),
  ('tesseract_ocr', 'Tesseract OCR (Lightweight Fallback)', 'ocr', 'free', true, 4, 'free_relay', null, 'Final lightweight CPU fallback.'),
  ('azure_doc_intel', 'Azure Document Intelligence (Paid)', 'ocr', 'paid', false, 10, 'smart_hybrid', 'AZURE_DOC_INTEL_KEY', 'Disabled while $0 free mode is active.'),
  ('google_doc_ai', 'Google Document AI (Paid)', 'ocr', 'paid', false, 11, 'smart_hybrid', 'GOOGLE_DOC_AI_KEY', 'Disabled while $0 free mode is active.')
on conflict (engine_key) do nothing;
