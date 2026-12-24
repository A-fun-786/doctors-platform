"""Unit tests for Phase 1 pure-Python ReportLab EMR PDF rendering service."""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from decimal import Decimal
from io import BytesIO
from pathlib import Path
import re
from types import SimpleNamespace
import uuid

from PIL import Image as PILImage
import pytest

from app.core.storage import LocalStorage, reset_storage
from app.services import emr_pdf_service
from app.services.emr_pdf_service import (
    FONT_BOLD,
    FONT_DIR,
    FONT_REGULAR,
    ensure_unicode_fonts_registered,
    render_patient_chart_pdf,
    render_prescription_pdf,
    resolve_rx_print_options,
)

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _assert_valid_pdf_bytes(pdf_bytes: bytes) -> None:
    assert isinstance(pdf_bytes, bytes)
    assert pdf_bytes.startswith(b"%PDF-")
    assert pdf_bytes.rstrip().endswith(b"%%EOF")
    assert len(pdf_bytes) > 800


def _extract_mediabox(pdf_bytes: bytes) -> tuple[float, float]:
    match = re.search(
        rb"/MediaBox\s*\[\s*0(?:\.0+)?\s+0(?:\.0+)?\s+([0-9]+(?:\.[0-9]+)?)\s+([0-9]+(?:\.[0-9]+)?)\s*\]",
        pdf_bytes,
    )
    assert match is not None, "MediaBox not found in PDF bytes"
    return float(match.group(1)), float(match.group(2))


def _capture_paragraphs(monkeypatch) -> list[str]:
    captured: list[str] = []
    orig_para = emr_pdf_service.Paragraph

    def spy_para(text, style, *args, **kwargs):
        captured.append(str(text))
        return orig_para(text, style, *args, **kwargs)

    monkeypatch.setattr(emr_pdf_service, "Paragraph", spy_para)
    return captured


def _make_tenant(**overrides):
    defaults = dict(
        id=uuid.uuid4(),
        clinic_name="Sunrise Care Clinic",
        location="42 MG Road, Bengaluru",
        clinic_phone="+91-80-2222-3333",
        clinic_email="care@sunrise.example",
        clinic_logo_url=None,
        timezone="Asia/Kolkata",
        vitals_temp_unit="F",
        rx_paper_size="A4",
        rx_letterhead_mode="digital",
        rx_letterhead_top_margin_mm=35,
        doctor=None,
    )
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


def _make_patient(**overrides):
    defaults = dict(
        id=uuid.uuid4(),
        patient_code="PT-0042",
        full_name="Aarav Mehta",
        phone="9876500000",
        gender="Male",
        age_years=34,
        date_of_birth=date(1992, 5, 14),
        blood_group="O+",
        address="12 Indiranagar, Bengaluru",
        emergency_contact="Priya Mehta (9876500001)",
        allergies_status="RECORDED",
        allergies=["Penicillin", "Sulfa"],
        chronic_conditions=["Hypertension"],
        medical_history_notes="History of mild asthma in childhood.",
    )
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


def _make_encounter(**overrides):
    owner = overrides.pop(
        "doctor",
        SimpleNamespace(
            id=uuid.uuid4(),
            full_name="Dr. Vikram Rao",
            qualification="MBBS, MD (General Medicine)",
            registration_number="KMC-44556",
        ),
    )
    patient = overrides.pop("patient", _make_patient())
    vitals = overrides.pop(
        "vitals",
        SimpleNamespace(
            bp_systolic=122,
            bp_diastolic=80,
            pulse_bpm=74,
            temperature_c=Decimal("37.0"),
            spo2_pct=98,
            weight_kg=Decimal("71.5"),
            height_cm=Decimal("175.0"),
            bmi=Decimal("23.3"),
            respiratory_rate=16,
        ),
    )
    items = overrides.pop(
        "items",
        [
            SimpleNamespace(
                sort_order=1,
                medicine_name="Paracetamol 500 mg",
                dosage="1 tab",
                frequency="1-0-1",
                meal_timing="After Food",
                duration="5 days",
                notes="Take only if fever > 100 °F",
            ),
            SimpleNamespace(
                sort_order=0,
                medicine_name="Azithromycin 250 mg",
                dosage="1 tab",
                frequency="0-0-1",
                meal_timing="Before Food",
                duration="3 days",
                notes=None,
            ),
        ],
    )
    prescription = overrides.pop(
        "prescription",
        SimpleNamespace(
            id=uuid.uuid4(),
            prescribed_by_id=owner.id,
            prescribed_by_name="Dr. Snapshot Name",
            prescribed_by_qualification="MBBS, DNB",
            prescribed_by_registration_no="NMC-99001",
            general_instructions="Hydrate well and rest.",
            items=items,
        ),
    )
    defaults = dict(
        id=uuid.uuid4(),
        visit_type="APPOINTMENT",
        visit_date=date(2026, 12, 24),
        status="LOCKED",
        chief_complaint="Fever and sore throat for 2 days",
        clinical_findings="Mild pharyngeal erythema",
        diagnosis="Acute viral pharyngitis",
        advice="Warm saline gargles twice daily.",
        follow_up_date=date(2026, 12, 31),
        amendment_reason=None,
        void_reason=None,
        created_at=datetime(2026, 12, 24, 9, 0, tzinfo=timezone.utc),
        doctor=owner,
        attending_staff=None,
        patient=patient,
        vitals=vitals,
        prescription=prescription,
    )
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


def test_bundled_fonts_present_and_thread_safe_registration():
    req_text = (BACKEND_DIR / "requirements.txt").read_text(encoding="utf-8")
    assert "reportlab>=4.2.0,<5.0.0" in req_text

    assert (FONT_DIR / "DejaVuSans.ttf").is_file()
    assert (FONT_DIR / "DejaVuSans-Bold.ttf").is_file()
    assert (FONT_DIR / "LICENSE.txt").is_file()
    assert (FONT_DIR / "DejaVuSans.ttf").stat().st_size > 100_000
    assert (FONT_DIR / "DejaVuSans-Bold.ttf").stat().st_size > 100_000

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(lambda _: ensure_unicode_fonts_registered(), range(12)))

    assert all(res == (FONT_REGULAR, FONT_BOLD) for res in results)


def test_ensure_unicode_fonts_registered_does_not_reregister_font_family(monkeypatch):
    ensure_unicode_fonts_registered()

    family_calls = 0
    orig_register_family = emr_pdf_service.pdfmetrics.registerFontFamily

    def spy_register_family(*args, **kwargs):
        nonlocal family_calls
        family_calls += 1
        return orig_register_family(*args, **kwargs)

    monkeypatch.setattr(emr_pdf_service.pdfmetrics, "registerFontFamily", spy_register_family)

    assert ensure_unicode_fonts_registered() == (FONT_REGULAR, FONT_BOLD)
    assert ensure_unicode_fonts_registered() == (FONT_REGULAR, FONT_BOLD)
    assert family_calls == 0


def test_prescription_items_rendered_in_sort_order(monkeypatch):
    tenant = _make_tenant()
    enc = _make_encounter()
    captured = _capture_paragraphs(monkeypatch)

    pdf_bytes = render_prescription_pdf(
        enc,
        tenant,
        paper_size="A4",
        letterhead_mode="digital",
        top_margin_mm=35,
    )
    _assert_valid_pdf_bytes(pdf_bytes)
    rendered = "\n".join(captured)
    azithro_idx = rendered.index("Azithromycin 250 mg")
    paracetamol_idx = rendered.index("Paracetamol 500 mg")
    assert azithro_idx < paracetamol_idx


def test_render_prescription_pdf_a4_and_a5_dimensions_without_disk_temp_files(monkeypatch, tmp_path):
    monkeypatch.setenv("TMPDIR", str(tmp_path))
    monkeypatch.setenv("TEMP", str(tmp_path))
    monkeypatch.setenv("TMP", str(tmp_path))

    tenant = _make_tenant()
    enc = _make_encounter()

    a4_bytes = render_prescription_pdf(
        enc,
        tenant,
        paper_size="A4",
        letterhead_mode="digital",
        top_margin_mm=35,
        include_vitals=True,
    )
    _assert_valid_pdf_bytes(a4_bytes)
    w_a4, h_a4 = _extract_mediabox(a4_bytes)
    assert 590 <= w_a4 <= 600
    assert 838 <= h_a4 <= 846

    a5_bytes = render_prescription_pdf(
        enc,
        tenant,
        paper_size="A5",
        letterhead_mode="digital",
        top_margin_mm=35,
        include_vitals=True,
    )
    _assert_valid_pdf_bytes(a5_bytes)
    w_a5, h_a5 = _extract_mediabox(a5_bytes)
    assert 415 <= w_a5 <= 425
    assert 590 <= h_a5 <= 600

    assert list(tmp_path.iterdir()) == []


def test_digital_vs_preprinted_letterhead_top_margin_clamping_and_prescriber_fallback(monkeypatch):
    tenant = _make_tenant(clinic_name="Unique Digital Clinic Header")
    staff = SimpleNamespace(
        id=uuid.uuid4(),
        full_name="Dr. Staff Clinician",
        qualification="MBBS, MS",
        registration_number="SMC-7711",
    )
    # 1) Digital mode with snapshot absent -> falls back to attending_staff
    rx_no_snapshot = SimpleNamespace(
        prescribed_by_name=None,
        prescribed_by_qualification=None,
        prescribed_by_registration_no=None,
        general_instructions=None,
        items=[],
    )
    enc_staff = _make_encounter(attending_staff=staff, prescription=rx_no_snapshot)

    captured_digital = _capture_paragraphs(monkeypatch)
    pdf_digital = render_prescription_pdf(
        enc_staff,
        tenant,
        paper_size="A4",
        letterhead_mode="digital",
        top_margin_mm=35,
    )
    _assert_valid_pdf_bytes(pdf_digital)
    joined_digital = "\n".join(captured_digital)
    assert "Unique Digital Clinic Header" in joined_digital
    assert "Dr. Staff Clinician" in joined_digital
    assert "SMC-7711" in joined_digital

    # 2) Preprinted mode omits clinic header and safely clamps extreme top_margin_mm on A5 & A4
    captured_pre = _capture_paragraphs(monkeypatch)
    pdf_pre_a5 = render_prescription_pdf(
        enc_staff,
        tenant,
        paper_size="A5",
        letterhead_mode="preprinted",
        top_margin_mm=150,
    )
    _assert_valid_pdf_bytes(pdf_pre_a5)
    joined_pre = "\n".join(captured_pre)
    assert "Unique Digital Clinic Header" not in joined_pre
    assert "42 MG Road" not in joined_pre

    pdf_pre_a4 = render_prescription_pdf(
        enc_staff,
        tenant,
        paper_size="A4",
        letterhead_mode="preprinted",
        top_margin_mm=180,
    )
    _assert_valid_pdf_bytes(pdf_pre_a4)

    # 3) Owner fallback when neither snapshot nor attending_staff is present
    enc_owner = _make_encounter(attending_staff=None, prescription=rx_no_snapshot)
    captured_owner = _capture_paragraphs(monkeypatch)
    render_prescription_pdf(
        enc_owner,
        tenant,
        paper_size="A4",
        letterhead_mode="digital",
        top_margin_mm=35,
    )
    assert "Dr. Vikram Rao" in "\n".join(captured_owner)
    assert "KMC-44556" in "\n".join(captured_owner)


def test_clinic_logo_ssrf_and_missing_fallback_without_network(monkeypatch, tmp_path):
    reset_storage()
    try:
        storage = LocalStorage(base_dir=str(tmp_path))
        monkeypatch.setattr(emr_pdf_service, "get_storage", lambda: storage)

        # Block outbound network sockets to guarantee zero SSRF
        import socket

        def _forbid_connect(*_args, **_kwargs):
            raise AssertionError("Network access is forbidden during PDF rendering")

        monkeypatch.setattr(socket.socket, "connect", _forbid_connect)

        # 1) Valid internal clinic_logos/ key renders with image flowable
        img_buf = BytesIO()
        PILImage.new("RGB", (64, 32), color=(15, 118, 110)).save(img_buf, format="PNG")
        storage.save_file(img_buf.getvalue(), "clinic_logos/clinic-1.png", "image/png")

        tenant_valid = _make_tenant(clinic_logo_url="/uploads/clinic_logos/clinic-1.png")
        enc = _make_encounter()
        pdf_with_logo = render_prescription_pdf(
            enc,
            tenant_valid,
            paper_size="A4",
            letterhead_mode="digital",
            top_margin_mm=35,
        )
        _assert_valid_pdf_bytes(pdf_with_logo)

        # 2) External URL, path traversal, missing key, and corrupt bytes all fall back cleanly
        storage.save_file(b"not-an-image", "clinic_logos/corrupt.png", "image/png")
        for bad_logo in (
            "https://evil.example.com/ssrf-logo.png",
            "clinic_logos/../../etc/passwd",
            "clinic_logos/nonexistent.png",
            "clinic_logos/corrupt.png",
        ):
            tenant_bad = _make_tenant(clinic_logo_url=bad_logo)
            pdf_fallback = render_prescription_pdf(
                enc,
                tenant_bad,
                paper_size="A4",
                letterhead_mode="digital",
                top_margin_mm=35,
            )
            _assert_valid_pdf_bytes(pdf_fallback)
    finally:
        reset_storage()


def test_unicode_medical_currency_symbols_and_xml_escaping():
    tenant = _make_tenant(
        clinic_name="Clínica José & Co. <Care>",
        vitals_temp_unit="C",
    )
    patient = _make_patient(
        full_name="José Álvarez-Müller & <Son>",
        allergies=["Cefixime <200mg", "Aspirin & NSAIDs"],
    )
    items = [
        SimpleNamespace(
            sort_order=0,
            medicine_name="Cyanocobalamin 500 µg + Zinc",
            dosage="≥ 1 tab & ≤ 2 tabs",
            frequency="1-0-1 (±1h)",
            meal_timing="After Food",
            duration="10 days",
            notes='Cost ₹120; take if temp ≥ 38.5°C or <500mg & >250mg "strictly"',
        )
    ]
    rx = SimpleNamespace(
        prescribed_by_name='Dr. Élise "Cœur" & Partners',
        prescribed_by_qualification="MD <Internal>",
        prescribed_by_registration_no="REG&001",
        general_instructions="Avoid cold drinks <10°C & monitor SpO2 ≥95%.",
        items=items,
    )
    enc = _make_encounter(
        patient=patient,
        prescription=rx,
        chief_complaint="Temp 38.2°C -> 98.6°F & chills",
        diagnosis="Viral fever <uncomplicated> & malaise",
        advice="Follow up if temp >39°C & ₹500 lab panel pending.",
    )
    pdf_bytes = render_prescription_pdf(
        enc,
        tenant,
        paper_size="A4",
        letterhead_mode="digital",
        top_margin_mm=35,
        include_vitals=True,
    )
    _assert_valid_pdf_bytes(pdf_bytes)


def test_vitals_toggle_temp_unit_amended_badge_and_empty_optional_fields(monkeypatch):
    tenant_f = _make_tenant(vitals_temp_unit="F")
    tenant_c = _make_tenant(vitals_temp_unit="C")
    enc_amended = _make_encounter(
        status="AMENDED",
        amendment_reason="Corrected dosage frequency",
    )

    # include_vitals=True with F -> 37.0 C becomes 98.6 °F
    cap_f = _capture_paragraphs(monkeypatch)
    pdf_f = render_prescription_pdf(
        enc_amended,
        tenant_f,
        paper_size="A4",
        letterhead_mode="digital",
        top_margin_mm=35,
        include_vitals=True,
    )
    _assert_valid_pdf_bytes(pdf_f)
    txt_f = "\n".join(cap_f)
    assert "98.6 °F" in txt_f
    assert "AMENDED" in txt_f
    assert "Corrected dosage frequency" in txt_f

    # include_vitals=True with C -> 37.0 °C
    cap_c = _capture_paragraphs(monkeypatch)
    render_prescription_pdf(
        enc_amended,
        tenant_c,
        paper_size="A4",
        letterhead_mode="digital",
        top_margin_mm=35,
        include_vitals=True,
    )
    assert "37.0 °C" in "\n".join(cap_c)

    # include_vitals=False omits vitals block completely
    cap_no_vit = _capture_paragraphs(monkeypatch)
    render_prescription_pdf(
        enc_amended,
        tenant_f,
        paper_size="A4",
        letterhead_mode="digital",
        top_margin_mm=35,
        include_vitals=False,
    )
    txt_no_vit = "\n".join(cap_no_vit)
    assert "Vitals:" not in txt_no_vit
    assert "98.6 °F" not in txt_no_vit

    # Missing vitals, missing prescription, missing optional patient/doctor fields
    sparse_patient = _make_patient(
        gender=None,
        age_years=None,
        date_of_birth=None,
        blood_group=None,
        allergies_status="NKDA",
        allergies=[],
    )
    sparse_owner = SimpleNamespace(
        id=uuid.uuid4(),
        full_name="Dr. Minimal",
        qualification=None,
        registration_number=None,
    )
    sparse_enc = _make_encounter(
        doctor=sparse_owner,
        patient=sparse_patient,
        vitals=None,
        prescription=None,
        chief_complaint=None,
        diagnosis=None,
        advice=None,
        follow_up_date=None,
    )
    pdf_sparse = render_prescription_pdf(
        sparse_enc,
        tenant_f,
        paper_size="A5",
        letterhead_mode="digital",
        top_margin_mm=35,
        include_vitals=True,
    )
    _assert_valid_pdf_bytes(pdf_sparse)


def test_resolve_rx_print_options_defaults_overrides_and_validation():
    tenant = _make_tenant(
        rx_paper_size="A5",
        rx_letterhead_mode="preprinted",
        rx_letterhead_top_margin_mm=80,
    )
    assert resolve_rx_print_options(tenant) == ("A5", "preprinted", 65)
    assert resolve_rx_print_options(tenant, paper="A4", letterhead=False) == ("A4", "digital", 80)
    assert resolve_rx_print_options(tenant, paper="a4", letterhead=True) == ("A4", "preprinted", 80)

    with pytest.raises(ValueError):
        resolve_rx_print_options(tenant, paper="LETTER")


def test_render_patient_chart_pdf_filters_voided_vitals_and_deleted_attachments(monkeypatch):
    tenant = _make_tenant(vitals_temp_unit="F")
    patient = _make_patient(
        allergies_status="RECORDED",
        allergies=["Penicillin", "Dust Mite"],
        chronic_conditions=["Type 2 Diabetes", "Hypertension"],
    )

    enc_active = _make_encounter(
        patient=patient,
        visit_date=date(2026, 12, 10),
        status="LOCKED",
        vitals=SimpleNamespace(
            bp_systolic=124,
            bp_diastolic=82,
            pulse_bpm=72,
            temperature_c=Decimal("37.0"),
            spo2_pct=99,
            weight_kg=Decimal("70.0"),
            height_cm=Decimal("175.0"),
            bmi=Decimal("22.9"),
            respiratory_rate=16,
        ),
    )
    enc_amended = _make_encounter(
        patient=patient,
        visit_date=date(2026, 12, 18),
        status="AMENDED",
        amendment_reason="Updated follow-up date",
        vitals=None,
    )
    enc_voided = _make_encounter(
        patient=patient,
        visit_date=date(2026, 12, 20),
        status="VOIDED",
        void_reason="Duplicate walk-in registration",
        vitals=SimpleNamespace(
            bp_systolic=199,
            bp_diastolic=129,
            pulse_bpm=140,
            temperature_c=Decimal("40.0"),
            spo2_pct=88,
            weight_kg=Decimal("99.0"),
            height_cm=Decimal("175.0"),
            bmi=Decimal("32.3"),
            respiratory_rate=24,
        ),
    )

    att_active = SimpleNamespace(
        category="LAB_REPORT",
        title="CBC Report Dec",
        original_filename="cbc_dec.pdf",
        mime_type="application/pdf",
        file_size_bytes=20480,
        created_at=datetime(2026, 12, 10, 11, 0, tzinfo=timezone.utc),
        deleted_at=None,
    )
    att_deleted = SimpleNamespace(
        category="SCAN_IMAGING",
        title="SECRET_DELETED_XRAY",
        original_filename="deleted_xray.png",
        mime_type="image/png",
        file_size_bytes=10240,
        created_at=datetime(2026, 12, 11, 11, 0, tzinfo=timezone.utc),
        deleted_at=datetime(2026, 12, 12, 9, 0, tzinfo=timezone.utc),
    )

    captured = _capture_paragraphs(monkeypatch)
    chart_bytes = render_patient_chart_pdf(
        patient,
        [enc_voided, enc_active, enc_amended],
        [att_active, att_deleted],
        tenant,
        generated_at_utc=datetime(2026, 12, 24, 9, 0, tzinfo=timezone.utc),
    )
    _assert_valid_pdf_bytes(chart_bytes)
    rendered = "\n".join(captured)

    # Active vitals present, voided vitals excluded from vitals history table
    assert "124/82" in rendered
    assert "199/129" not in rendered
    # Encounter markers and reasons present
    assert "[AMENDED]" in rendered
    assert "Updated follow-up date" in rendered
    assert "[VOIDED]" in rendered
    assert "Duplicate walk-in registration" in rendered
    # Non-deleted attachment included, soft-deleted attachment excluded
    assert "CBC Report Dec" in rendered
    assert "SECRET_DELETED_XRAY" not in rendered
    assert "deleted_xray.png" not in rendered

    # Empty encounters & attachments + UNASSESSED allergy status
    empty_patient = _make_patient(
        allergies_status="UNASSESSED",
        allergies=[],
        chronic_conditions=[],
        medical_history_notes=None,
    )
    empty_chart = render_patient_chart_pdf(empty_patient, [], [], tenant)
    _assert_valid_pdf_bytes(empty_chart)
