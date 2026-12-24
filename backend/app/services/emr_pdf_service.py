"""Pure-Python in-memory ReportLab PDF rendering service for EMR prescriptions and patient charts."""

from datetime import date, datetime, timezone
from io import BytesIO
import threading
from pathlib import Path
from typing import Any, Iterable, List, Optional, Sequence, Tuple
from xml.sax.saxutils import escape as xml_escape
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from PIL import Image as PILImage
from PIL import ImageOps
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4, A5
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    HRFlowable,
    Image as RLImage,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)
import structlog

from app.core.emr_access import DEFAULT_CLINIC_TIMEZONE
from app.core.storage import get_storage, normalize_storage_key

logger = structlog.get_logger(__name__)

FONT_DIR = Path(__file__).resolve().parents[1] / "assets" / "fonts"
FONT_REGULAR = "DejaVuSans"
FONT_BOLD = "DejaVuSans-Bold"

PAPER_SIZES = ("A4", "A5")
LETTERHEAD_MODES = ("digital", "preprinted")
MAX_PREPRINTED_TOP_MARGIN_MM = {"A4": 90, "A5": 65}

_font_lock = threading.Lock()
_font_family_registered = False

# Palette tokens (clean medical slate + clinical teal/blue accent + semantic alert tones)
_COLOR_INK = colors.HexColor("#0F172A")
_COLOR_MUTED = colors.HexColor("#475569")
_COLOR_SUBTLE = colors.HexColor("#64748B")
_COLOR_BORDER = colors.HexColor("#CBD5E1")
_COLOR_SURFACE = colors.HexColor("#F8FAFC")
_COLOR_ACCENT = colors.HexColor("#0F766E")
_COLOR_ACCENT_SOFT = colors.HexColor("#F0FDFA")
_COLOR_ALERT_BG = colors.HexColor("#FEF2F2")
_COLOR_ALERT_BORDER = colors.HexColor("#FECACA")
_COLOR_ALERT_TEXT = colors.HexColor("#991B1B")
_COLOR_WARN_BG = colors.HexColor("#FFFBEB")
_COLOR_WARN_TEXT = colors.HexColor("#92400E")


def ensure_unicode_fonts_registered() -> Tuple[str, str]:
    """Thread-safely register bundled DejaVuSans Unicode TTF fonts once per process."""
    global _font_family_registered
    with _font_lock:
        registered = set(pdfmetrics.getRegisteredFontNames())
        regular_path = FONT_DIR / "DejaVuSans.ttf"
        bold_path = FONT_DIR / "DejaVuSans-Bold.ttf"

        regular_added = False
        bold_added = False
        if FONT_REGULAR not in registered:
            if not regular_path.is_file():
                raise FileNotFoundError(f"Bundled Unicode font missing: {regular_path}")
            pdfmetrics.registerFont(TTFont(FONT_REGULAR, str(regular_path)))
            regular_added = True

        if FONT_BOLD not in registered:
            if not bold_path.is_file():
                raise FileNotFoundError(f"Bundled Unicode bold font missing: {bold_path}")
            pdfmetrics.registerFont(TTFont(FONT_BOLD, str(bold_path)))
            bold_added = True

        if regular_added or bold_added or not _font_family_registered:
            pdfmetrics.registerFontFamily(
                FONT_REGULAR,
                normal=FONT_REGULAR,
                bold=FONT_BOLD,
                italic=FONT_REGULAR,
                boldItalic=FONT_BOLD,
            )
            _font_family_registered = True
        return FONT_REGULAR, FONT_BOLD


def resolve_rx_print_options(
    tenant: Any,
    paper: Optional[str] = None,
    letterhead: Optional[bool] = None,
) -> Tuple[str, str, int]:
    """
    Resolve effective (paper_size, letterhead_mode, clamped_top_margin_mm) from
    tenant clinic defaults and optional query overrides.
    """
    raw_paper = paper if paper is not None else getattr(tenant, "rx_paper_size", None)
    paper_size = (raw_paper or "A4").strip().upper()
    if paper_size not in PAPER_SIZES:
        raise ValueError(f"Unsupported paper size '{paper_size}'. Must be A4 or A5.")

    if letterhead is True:
        letterhead_mode = "preprinted"
    elif letterhead is False:
        letterhead_mode = "digital"
    else:
        raw_mode = (getattr(tenant, "rx_letterhead_mode", None) or "digital").strip().lower()
        letterhead_mode = raw_mode if raw_mode in LETTERHEAD_MODES else "digital"

    raw_margin = getattr(tenant, "rx_letterhead_top_margin_mm", None)
    margin_int = 35 if raw_margin is None else int(raw_margin)
    max_margin = MAX_PREPRINTED_TOP_MARGIN_MM[paper_size]
    clamped_margin = max(0, min(margin_int, max_margin))
    return paper_size, letterhead_mode, clamped_margin


def _clean_str(value: Optional[Any]) -> Optional[str]:
    if value is None:
        return None
    text = str(value).strip()
    return text if text else None


def _esc(value: Optional[Any]) -> str:
    if value is None:
        return ""
    return xml_escape(str(value), {'"': "&quot;", "'": "&apos;"})


def _esc_ml(value: Optional[Any]) -> str:
    text = _esc(value)
    return text.replace("\r\n", "\n").replace("\r", "\n").replace("\n", "<br/>")


def _get_clinic_zone(tenant: Any) -> ZoneInfo:
    tz_name = _clean_str(getattr(tenant, "timezone", None)) or DEFAULT_CLINIC_TIMEZONE
    try:
        return ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo(DEFAULT_CLINIC_TIMEZONE)


def _format_clinic_datetime(dt: Optional[datetime], tenant: Any) -> str:
    if dt is None:
        return "-"
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    local_dt = dt.astimezone(_get_clinic_zone(tenant))
    return local_dt.strftime("%d %b %Y, %I:%M %p %Z")


def _format_date(d: Optional[date]) -> str:
    if d is None:
        return "-"
    return d.strftime("%d %b %Y")


def _build_styles(compact: bool = False) -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()["Normal"]
    scale = 0.9 if compact else 1.0
    return {
        "clinic_title": ParagraphStyle(
            "ClinicTitle",
            parent=base,
            fontName=FONT_BOLD,
            fontSize=13 * scale,
            leading=16 * scale,
            textColor=_COLOR_INK,
        ),
        "clinic_meta": ParagraphStyle(
            "ClinicMeta",
            parent=base,
            fontName=FONT_REGULAR,
            fontSize=8 * scale,
            leading=11 * scale,
            textColor=_COLOR_MUTED,
        ),
        "doctor_name": ParagraphStyle(
            "DoctorName",
            parent=base,
            fontName=FONT_BOLD,
            fontSize=10.5 * scale,
            leading=13 * scale,
            alignment=TA_RIGHT,
            textColor=_COLOR_INK,
        ),
        "doctor_meta": ParagraphStyle(
            "DoctorMeta",
            parent=base,
            fontName=FONT_REGULAR,
            fontSize=8 * scale,
            leading=11 * scale,
            alignment=TA_RIGHT,
            textColor=_COLOR_MUTED,
        ),
        "section_heading": ParagraphStyle(
            "SectionHeading",
            parent=base,
            fontName=FONT_BOLD,
            fontSize=9.5 * scale,
            leading=12 * scale,
            textColor=_COLOR_ACCENT,
            spaceBefore=4,
            spaceAfter=3,
        ),
        "body": ParagraphStyle(
            "Body",
            parent=base,
            fontName=FONT_REGULAR,
            fontSize=8.8 * scale,
            leading=12 * scale,
            textColor=_COLOR_INK,
        ),
        "body_bold": ParagraphStyle(
            "BodyBold",
            parent=base,
            fontName=FONT_BOLD,
            fontSize=8.8 * scale,
            leading=12 * scale,
            textColor=_COLOR_INK,
        ),
        "body_muted": ParagraphStyle(
            "BodyMuted",
            parent=base,
            fontName=FONT_REGULAR,
            fontSize=8 * scale,
            leading=11 * scale,
            textColor=_COLOR_MUTED,
        ),
        "table_header": ParagraphStyle(
            "TableHeader",
            parent=base,
            fontName=FONT_BOLD,
            fontSize=8 * scale,
            leading=10.5 * scale,
            textColor=_COLOR_INK,
        ),
        "table_cell": ParagraphStyle(
            "TableCell",
            parent=base,
            fontName=FONT_REGULAR,
            fontSize=8.2 * scale,
            leading=11 * scale,
            textColor=_COLOR_INK,
        ),
        "allergy_alert": ParagraphStyle(
            "AllergyAlert",
            parent=base,
            fontName=FONT_BOLD,
            fontSize=8.5 * scale,
            leading=11.5 * scale,
            textColor=_COLOR_ALERT_TEXT,
        ),
        "badge_warn": ParagraphStyle(
            "BadgeWarn",
            parent=base,
            fontName=FONT_BOLD,
            fontSize=8 * scale,
            leading=10.5 * scale,
            textColor=_COLOR_WARN_TEXT,
        ),
        "badge_void": ParagraphStyle(
            "BadgeVoid",
            parent=base,
            fontName=FONT_BOLD,
            fontSize=8 * scale,
            leading=10.5 * scale,
            textColor=_COLOR_ALERT_TEXT,
        ),
        "rx_glyph": ParagraphStyle(
            "RxGlyph",
            parent=base,
            fontName=FONT_BOLD,
            fontSize=14 * scale,
            leading=16 * scale,
            textColor=_COLOR_ACCENT,
        ),
        "signature": ParagraphStyle(
            "Signature",
            parent=base,
            fontName=FONT_REGULAR,
            fontSize=8.5 * scale,
            leading=11.5 * scale,
            alignment=TA_RIGHT,
            textColor=_COLOR_INK,
        ),
        "doc_title": ParagraphStyle(
            "DocTitle",
            parent=base,
            fontName=FONT_BOLD,
            fontSize=12,
            leading=15,
            alignment=TA_LEFT,
            textColor=_COLOR_ACCENT,
        ),
    }


def _load_clinic_logo_flowable(
    tenant: Any,
    max_width: float,
    max_height: float,
) -> Optional[RLImage]:
    """
    Fail-closed clinic logo loader (Patch P1).
    Only reads internal `clinic_logos/` storage keys without any external network call.
    """
    raw_url = _clean_str(getattr(tenant, "clinic_logo_url", None))
    if not raw_url:
        return None

    key = normalize_storage_key(raw_url, prefix="clinic_logos/")
    if (
        not key
        or not key.startswith("clinic_logos/")
        or len(key) <= len("clinic_logos/")
        or "\\" in key
        or ".." in key.split("/")
    ):
        return None

    try:
        logo_bytes, _ = get_storage().get_file(key)
        with PILImage.open(BytesIO(logo_bytes)) as img:
            img = ImageOps.exif_transpose(img)
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGBA")
            w_px, h_px = img.size
            if w_px <= 0 or h_px <= 0:
                return None
            out_buf = BytesIO()
            img.save(out_buf, format="PNG")
            out_buf.seek(0)

        ratio = min(max_width / float(w_px), max_height / float(h_px))
        draw_w = max(12.0, float(w_px) * ratio)
        draw_h = max(12.0, float(h_px) * ratio)
        return RLImage(out_buf, width=draw_w, height=draw_h)
    except Exception as exc:
        logger.warning(
            "emr_pdf_clinic_logo_skipped",
            tenant_id=str(getattr(tenant, "id", "")),
            error_type=type(exc).__name__,
        )
        return None


def _resolve_prescriber_identity(
    encounter: Any,
    tenant: Any,
) -> Tuple[str, Optional[str], Optional[str]]:
    """
    Resolve prescriber (name, qualification, registration_number) using:
    1) EmrPrescription snapshot (`prescribed_by_*`)
    2) `encounter.attending_staff` (when present)
    3) `encounter.doctor` / `tenant.doctor` (clinic owner)
    """
    rx = getattr(encounter, "prescription", None)
    staff = getattr(encounter, "attending_staff", None)
    owner = getattr(encounter, "doctor", None) or getattr(tenant, "doctor", None)
    fallback_source = staff if staff is not None else owner

    name = (
        _clean_str(getattr(rx, "prescribed_by_name", None))
        or _clean_str(getattr(fallback_source, "full_name", None))
        or _clean_str(getattr(owner, "full_name", None))
        or "Attending Physician"
    )
    qualification = _clean_str(getattr(rx, "prescribed_by_qualification", None)) or _clean_str(
        getattr(fallback_source, "qualification", None)
    )
    reg_no = _clean_str(getattr(rx, "prescribed_by_registration_no", None)) or _clean_str(
        getattr(fallback_source, "registration_number", None)
    )
    return name, qualification, reg_no


def _format_patient_age_gender(patient: Any, reference_date: Optional[date] = None) -> str:
    parts: List[str] = []
    age_years = getattr(patient, "age_years", None)
    dob = getattr(patient, "date_of_birth", None)
    if age_years is not None:
        parts.append(f"{age_years} yrs")
    elif dob is not None:
        ref = reference_date or date.today()
        computed = ref.year - dob.year - ((ref.month, ref.day) < (dob.month, dob.day))
        if computed >= 0:
            parts.append(f"{computed} yrs")
        else:
            parts.append(f"DOB {dob.isoformat()}")

    gender = _clean_str(getattr(patient, "gender", None))
    if gender:
        parts.append(gender)

    blood_group = _clean_str(getattr(patient, "blood_group", None))
    if blood_group:
        parts.append(f"Blood: {blood_group}")

    return " · ".join(parts) if parts else "-"


def _format_allergy_summary(patient: Any) -> Tuple[str, str]:
    status = (_clean_str(getattr(patient, "allergies_status", None)) or "UNASSESSED").upper()
    items = [str(item).strip() for item in (getattr(patient, "allergies", None) or []) if str(item).strip()]
    if status == "RECORDED":
        detail = ", ".join(items) if items else "Recorded (see clinical notes)"
        return status, f"Allergies: {detail}"
    if status == "NKDA":
        return status, "Allergies: No Known Drug Allergies (NKDA)"
    return "UNASSESSED", "Allergies: Unassessed"


def _format_temperature(temp_c: Optional[Any], temp_unit: str) -> Optional[str]:
    if temp_c is None:
        return None
    val_c = float(temp_c)
    unit = (temp_unit or "F").strip().upper()
    if unit == "C":
        return f"{val_c:.1f} °C"
    val_f = (val_c * 9.0 / 5.0) + 32.0
    return f"{val_f:.1f} °F"


def _collect_vitals_pairs(vitals: Any, temp_unit: str) -> List[Tuple[str, str]]:
    if vitals is None:
        return []
    pairs: List[Tuple[str, str]] = []
    bp_sys = getattr(vitals, "bp_systolic", None)
    bp_dia = getattr(vitals, "bp_diastolic", None)
    if bp_sys is not None and bp_dia is not None:
        pairs.append(("BP", f"{bp_sys}/{bp_dia} mmHg"))
    elif bp_sys is not None:
        pairs.append(("BP Sys", f"{bp_sys} mmHg"))
    elif bp_dia is not None:
        pairs.append(("BP Dia", f"{bp_dia} mmHg"))

    pulse = getattr(vitals, "pulse_bpm", None)
    if pulse is not None:
        pairs.append(("Pulse", f"{pulse} bpm"))

    temp_str = _format_temperature(getattr(vitals, "temperature_c", None), temp_unit)
    if temp_str is not None:
        pairs.append(("Temp", temp_str))

    spo2 = getattr(vitals, "spo2_pct", None)
    if spo2 is not None:
        pairs.append(("SpO2", f"{spo2}%"))

    rr = getattr(vitals, "respiratory_rate", None)
    if rr is not None:
        pairs.append(("RR", f"{rr}/min"))

    weight = getattr(vitals, "weight_kg", None)
    if weight is not None:
        pairs.append(("Weight", f"{float(weight):g} kg"))

    height = getattr(vitals, "height_cm", None)
    if height is not None:
        pairs.append(("Height", f"{float(height):g} cm"))

    bmi = getattr(vitals, "bmi", None)
    if bmi is not None:
        pairs.append(("BMI", f"{float(bmi):.1f}"))

    return pairs


def _build_digital_clinic_header(
    tenant: Any,
    right_lines: Sequence[Tuple[str, str]],
    doc_width: float,
    styles: dict[str, ParagraphStyle],
    compact: bool = False,
) -> Table:
    clinic_name = _clean_str(getattr(tenant, "clinic_name", None)) or "Medical Clinic"
    clinic_loc = _clean_str(getattr(tenant, "location", None))
    clinic_phone = _clean_str(getattr(tenant, "clinic_phone", None))
    clinic_email = _clean_str(getattr(tenant, "clinic_email", None))

    clinic_parts = [f"<b>{_esc(clinic_name)}</b>"]
    if clinic_loc:
        clinic_parts.append(_esc_ml(clinic_loc))
    contact_bits = []
    if clinic_phone:
        contact_bits.append(f"Ph: {_esc(clinic_phone)}")
    if clinic_email:
        contact_bits.append(_esc(clinic_email))
    if contact_bits:
        clinic_parts.append(" · ".join(contact_bits))

    clinic_para = Paragraph("<br/>".join(clinic_parts), styles["clinic_meta"])

    right_paras = []
    for idx, (text, style_key) in enumerate(right_lines):
        if text:
            right_paras.append(Paragraph(_esc(text), styles[style_key]))

    logo_max = 14 * mm if compact else 18 * mm
    logo = _load_clinic_logo_flowable(tenant, max_width=logo_max, max_height=logo_max)

    if logo is not None:
        logo_col_w = logo_max + 4 * mm
        rem_w = doc_width - logo_col_w
        left_w = rem_w * 0.56
        right_w = rem_w - left_w
        tbl = Table(
            [[logo, clinic_para, right_paras or Paragraph("", styles["doctor_meta"])]],
            colWidths=[logo_col_w, left_w, right_w],
        )
        tbl.setStyle(
            TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ("RIGHTPADDING", (0, 0), (0, 0), 6),
                ]
            )
        )
        return tbl

    left_w = doc_width * 0.56
    right_w = doc_width - left_w
    tbl = Table(
        [[clinic_para, right_paras or Paragraph("", styles["doctor_meta"])]],
        colWidths=[left_w, right_w],
    )
    tbl.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    return tbl


def _build_prescription_items_table(
    items: Sequence[Any],
    doc_width: float,
    styles: dict[str, ParagraphStyle],
    compact: bool = False,
) -> Table:
    ordered = sorted(items, key=lambda item: (getattr(item, "sort_order", 0) or 0))
    if compact:
        col_widths = [
            doc_width * 0.07,
            doc_width * 0.31,
            doc_width * 0.17,
            doc_width * 0.15,
            doc_width * 0.15,
            doc_width * 0.15,
        ]
    else:
        col_widths = [
            doc_width * 0.06,
            doc_width * 0.32,
            doc_width * 0.17,
            doc_width * 0.15,
            doc_width * 0.15,
            doc_width * 0.15,
        ]

    rows: List[List[Any]] = [
        [
            Paragraph("#", styles["table_header"]),
            Paragraph("Medicine", styles["table_header"]),
            Paragraph("Dosage", styles["table_header"]),
            Paragraph("Frequency", styles["table_header"]),
            Paragraph("Timing", styles["table_header"]),
            Paragraph("Duration", styles["table_header"]),
        ]
    ]

    for idx, item in enumerate(ordered, start=1):
        med_name = _esc(_clean_str(getattr(item, "medicine_name", None)) or "-")
        item_notes = _clean_str(getattr(item, "notes", None))
        if item_notes:
            med_html = f"<b>{med_name}</b><br/><font size='7.5' color='#475569'>{_esc_ml(item_notes)}</font>"
        else:
            med_html = f"<b>{med_name}</b>"

        rows.append(
            [
                Paragraph(str(idx), styles["table_cell"]),
                Paragraph(med_html, styles["table_cell"]),
                Paragraph(_esc(_clean_str(getattr(item, "dosage", None)) or "-"), styles["table_cell"]),
                Paragraph(_esc(_clean_str(getattr(item, "frequency", None)) or "-"), styles["table_cell"]),
                Paragraph(_esc(_clean_str(getattr(item, "meal_timing", None)) or "-"), styles["table_cell"]),
                Paragraph(_esc(_clean_str(getattr(item, "duration", None)) or "-"), styles["table_cell"]),
            ]
        )

    table = Table(rows, colWidths=col_widths, repeatRows=1)
    table.setStyle(_data_table_style(compact=compact))
    return table


def _data_table_style(compact: bool = False) -> TableStyle:
    v_pad = 4 if compact else 5
    return TableStyle(
        [
            ("BACKGROUND", (0, 0), (-1, 0), _COLOR_SURFACE),
            ("LINEBELOW", (0, 0), (-1, 0), 0.75, _COLOR_ACCENT),
            ("LINEBELOW", (0, 1), (-1, -1), 0.4, _COLOR_BORDER),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (-1, -1), v_pad),
            ("BOTTOMPADDING", (0, 0), (-1, -1), v_pad),
        ]
    )


def _append_allergy_banner(
    story: List[Any],
    patient: Any,
    doc_width: float,
    styles: dict[str, ParagraphStyle],
    *,
    bold_fallback: bool = False,
    v_pad: int = 3,
) -> None:
    allergy_status, allergy_text = _format_allergy_summary(patient)
    if allergy_status == "RECORDED":
        allergy_tbl = Table([[Paragraph(_esc(allergy_text), styles["allergy_alert"])]], colWidths=[doc_width])
        allergy_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), _COLOR_ALERT_BG),
                    ("BOX", (0, 0), (-1, -1), 0.5, _COLOR_ALERT_BORDER),
                    ("LEFTPADDING", (0, 0), (-1, -1), 6),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                    ("TOPPADDING", (0, 0), (-1, -1), v_pad),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), v_pad),
                ]
            )
        )
        story.append(allergy_tbl)
    elif bold_fallback:
        story.append(Paragraph(f"<b>{_esc(allergy_text)}</b>", styles["body"]))
    else:
        story.append(Paragraph(_esc(allergy_text), styles["body_muted"]))


def _make_page_footer_drawer(footer_left: str):
    def _draw_footer(canvas_obj: Any, doc: Any) -> None:
        canvas_obj.saveState()
        canvas_obj.setFont(FONT_REGULAR, 7.5)
        canvas_obj.setFillColor(_COLOR_SUBTLE)
        page_width = doc.pagesize[0]
        y = 9 * mm
        canvas_obj.setStrokeColor(_COLOR_BORDER)
        canvas_obj.setLineWidth(0.4)
        canvas_obj.line(doc.leftMargin, y + 4 * mm, page_width - doc.rightMargin, y + 4 * mm)
        canvas_obj.drawString(doc.leftMargin, y, footer_left)
        canvas_obj.drawRightString(page_width - doc.rightMargin, y, f"Page {doc.page}")
        canvas_obj.restoreState()

    return _draw_footer


def _append_rx_patient_and_allergy_section(
    story: List[Any],
    patient: Any,
    encounter: Any,
    visit_date: Any,
    doc_width: float,
    styles: dict[str, ParagraphStyle],
) -> None:
    """Append the Rx patient/visit header box, allergy banner, and amendment notice."""
    patient_name = _clean_str(getattr(patient, "full_name", None)) or "Patient"
    patient_code = _clean_str(getattr(patient, "patient_code", None)) or "-"
    age_gender = _format_patient_age_gender(patient, reference_date=visit_date)
    visit_type = (_clean_str(getattr(encounter, "visit_type", None)) or "APPOINTMENT").replace("_", " ")
    enc_status = (_clean_str(getattr(encounter, "status", None)) or "").upper()

    status_badge = ""
    if enc_status == "AMENDED":
        status_badge = "  <font color='#92400E'><b>[AMENDED]</b></font>"
    elif enc_status == "VOIDED":
        status_badge = "  <font color='#991B1B'><b>[VOIDED]</b></font>"

    left_patient_html = (
        f"<b>Patient:</b> {_esc(patient_name)}<br/>"
        f"<font color='#475569'>ID: {_esc(patient_code)} · {_esc(age_gender)}</font>"
    )
    right_visit_html = (
        f"<b>Date:</b> {_esc(_format_date(visit_date))}{status_badge}<br/>"
        f"<font color='#475569'>Visit: {_esc(visit_type)}</font>"
    )
    patient_box = Table(
        [[Paragraph(left_patient_html, styles["body"]), Paragraph(right_visit_html, styles["body"])]],
        colWidths=[doc_width * 0.62, doc_width * 0.38],
    )
    patient_box.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), _COLOR_SURFACE),
                ("BOX", (0, 0), (-1, -1), 0.5, _COLOR_BORDER),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(patient_box)
    story.append(Spacer(1, 4))

    _append_allergy_banner(story, patient, doc_width, styles, bold_fallback=False, v_pad=3)
    story.append(Spacer(1, 4))

    if enc_status == "AMENDED":
        amendment_reason = _clean_str(getattr(encounter, "amendment_reason", None))
        amend_msg = (
            f"<b>AMENDED PRESCRIPTION</b> — {_esc_ml(amendment_reason)}"
            if amendment_reason
            else "<b>AMENDED PRESCRIPTION</b>"
        )
        story.append(Paragraph(amend_msg, styles["badge_warn"]))
        story.append(Spacer(1, 4))


def _append_rx_vitals_and_clinical_section(
    story: List[Any],
    encounter: Any,
    tenant: Any,
    doc_width: float,
    styles: dict[str, ParagraphStyle],
    *,
    include_vitals: bool,
) -> None:
    """Append the optional Rx vitals strip, chief complaint, and diagnosis."""
    if include_vitals:
        temp_unit = _clean_str(getattr(tenant, "vitals_temp_unit", None)) or "F"
        vital_pairs = _collect_vitals_pairs(getattr(encounter, "vitals", None), temp_unit)
        if vital_pairs:
            vitals_line = "  |  ".join(f"<b>{_esc(k)}:</b> {_esc(v)}" for k, v in vital_pairs)
            vitals_tbl = Table(
                [[Paragraph(f"<b>Vitals:</b> {vitals_line}", styles["body"])]],
                colWidths=[doc_width],
            )
            vitals_tbl.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1), _COLOR_ACCENT_SOFT),
                        ("BOX", (0, 0), (-1, -1), 0.5, _COLOR_BORDER),
                        ("LEFTPADDING", (0, 0), (-1, -1), 6),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                        ("TOPPADDING", (0, 0), (-1, -1), 4),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ]
                )
            )
            story.append(vitals_tbl)
            story.append(Spacer(1, 5))

    chief_complaint = _clean_str(getattr(encounter, "chief_complaint", None))
    diagnosis = _clean_str(getattr(encounter, "diagnosis", None))
    if chief_complaint:
        story.append(Paragraph(f"<b>Chief Complaint:</b> {_esc_ml(chief_complaint)}", styles["body"]))
        story.append(Spacer(1, 2))
    if diagnosis:
        story.append(Paragraph(f"<b>Diagnosis:</b> {_esc_ml(diagnosis)}", styles["body"]))
        story.append(Spacer(1, 4))


def _append_rx_medications_and_signature_section(
    story: List[Any],
    encounter: Any,
    prescriber_identity: Tuple[str, Optional[str], Optional[str]],
    doc_width: float,
    styles: dict[str, ParagraphStyle],
    *,
    compact: bool,
) -> None:
    """Append the Rx table, instructions/advice, follow-up date, and prescriber signature."""
    story.append(Paragraph("℞", styles["rx_glyph"]))
    story.append(Spacer(1, 2))

    rx = getattr(encounter, "prescription", None)
    items = list(getattr(rx, "items", None) or []) if rx is not None else []
    if items:
        story.append(_build_prescription_items_table(items, doc_width, styles, compact=compact))
    else:
        story.append(Paragraph("<i>No medications prescribed.</i>", styles["body_muted"]))
    story.append(Spacer(1, 6))

    general_instructions = _clean_str(getattr(rx, "general_instructions", None)) if rx is not None else None
    advice = _clean_str(getattr(encounter, "advice", None))
    if general_instructions:
        story.append(Paragraph(f"<b>Instructions:</b> {_esc_ml(general_instructions)}", styles["body"]))
        story.append(Spacer(1, 3))
    if advice and advice != general_instructions:
        story.append(Paragraph(f"<b>Clinical Advice:</b> {_esc_ml(advice)}", styles["body"]))
        story.append(Spacer(1, 3))

    follow_up_date = getattr(encounter, "follow_up_date", None)
    if follow_up_date is not None:
        story.append(Paragraph(f"<b>Follow-up Date:</b> {_esc(_format_date(follow_up_date))}", styles["body_bold"]))
        story.append(Spacer(1, 6))

    prescriber_name, prescriber_qual, prescriber_reg = prescriber_identity
    story.append(Spacer(1, 8))
    sig_lines = [f"<b>{_esc(prescriber_name)}</b>"]
    if prescriber_qual:
        sig_lines.append(_esc(prescriber_qual))
    if prescriber_reg:
        sig_lines.append(f"Reg. No: {_esc(prescriber_reg)}")
    sig_lines.append("<font color='#64748B'>Authorized Signature</font>")
    story.append(Paragraph("<br/>".join(sig_lines), styles["signature"]))


def render_prescription_pdf(
    encounter: Any,
    tenant: Any,
    *,
    paper_size: str,
    letterhead_mode: str,
    top_margin_mm: int,
    include_vitals: bool = True,
) -> bytes:
    """Render an encounter's prescription PDF into an in-memory bytes buffer."""
    ensure_unicode_fonts_registered()

    norm_paper = (paper_size or "A4").strip().upper()
    if norm_paper not in PAPER_SIZES:
        raise ValueError(f"Unsupported paper size '{paper_size}'.")
    norm_mode = (letterhead_mode or "digital").strip().lower()
    if norm_mode not in LETTERHEAD_MODES:
        raise ValueError(f"Unsupported letterhead mode '{letterhead_mode}'.")

    compact = norm_paper == "A5"
    side_margin = (11 * mm) if compact else (14 * mm)
    clamped_top_mm = max(0, min(int(top_margin_mm), MAX_PREPRINTED_TOP_MARGIN_MM[norm_paper]))
    top_margin_pt = max(6, clamped_top_mm) * mm if norm_mode == "preprinted" else side_margin

    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A5 if compact else A4,
        leftMargin=side_margin,
        rightMargin=side_margin,
        topMargin=top_margin_pt,
        bottomMargin=16 * mm,
        title="Medical Prescription",
    )

    styles = _build_styles(compact=compact)
    story: List[Any] = []
    patient = getattr(encounter, "patient", None)
    patient_code = _clean_str(getattr(patient, "patient_code", None)) or "-"
    prescriber_identity = _resolve_prescriber_identity(encounter, tenant)
    visit_date = getattr(encounter, "visit_date", None)

    if norm_mode == "digital":
        prescriber_name, prescriber_qual, prescriber_reg = prescriber_identity
        right_lines: List[Tuple[str, str]] = [(prescriber_name, "doctor_name")]
        if prescriber_qual:
            right_lines.append((prescriber_qual, "doctor_meta"))
        if prescriber_reg:
            right_lines.append((f"Reg. No: {prescriber_reg}", "doctor_meta"))
        story.append(_build_digital_clinic_header(tenant, right_lines, doc.width, styles, compact=compact))
        story.append(HRFlowable(width="100%", thickness=1, color=_COLOR_ACCENT, spaceBefore=2, spaceAfter=6))

    _append_rx_patient_and_allergy_section(story, patient, encounter, visit_date, doc.width, styles)
    _append_rx_vitals_and_clinical_section(story, encounter, tenant, doc.width, styles, include_vitals=include_vitals)
    _append_rx_medications_and_signature_section(
        story, encounter, prescriber_identity, doc.width, styles, compact=compact
    )

    footer_left = f"Patient ID: {patient_code} | Visit: {_format_date(visit_date)}"
    drawer = _make_page_footer_drawer(footer_left)
    doc.build(story, onFirstPage=drawer, onLaterPages=drawer)
    return buffer.getvalue()


def _format_file_size(size_bytes: Optional[int]) -> str:
    if size_bytes is None or size_bytes < 0:
        return "-"
    if size_bytes < 1024:
        return f"{size_bytes} B"
    if size_bytes < 1024 * 1024:
        return f"{size_bytes / 1024.0:.1f} KB"
    return f"{size_bytes / (1024.0 * 1024.0):.1f} MB"


def _sort_utc_timestamp(dt: Optional[datetime]) -> datetime:
    if dt is None:
        return datetime.min.replace(tzinfo=timezone.utc)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _append_chart_demographics_section(
    story: List[Any],
    patient: Any,
    doc_width: float,
    styles: dict[str, ParagraphStyle],
) -> None:
    """Append Section 1 of the patient chart: demographics, allergies, and medical history."""
    story.append(Paragraph("1. Patient Demographics & Safety Profile", styles["section_heading"]))
    patient_name = _clean_str(getattr(patient, "full_name", None)) or "Patient"
    patient_code = _clean_str(getattr(patient, "patient_code", None)) or "-"
    phone = _clean_str(getattr(patient, "phone", None)) or "-"
    age_gender = _format_patient_age_gender(patient)
    dob = getattr(patient, "date_of_birth", None)
    address = _clean_str(getattr(patient, "address", None)) or "-"
    emergency = _clean_str(getattr(patient, "emergency_contact", None)) or "-"

    demo_rows = [
        [
            Paragraph(f"<b>Name:</b> {_esc(patient_name)}", styles["body"]),
            Paragraph(f"<b>Patient ID:</b> {_esc(patient_code)}", styles["body"]),
        ],
        [
            Paragraph(f"<b>Demographics:</b> {_esc(age_gender)}", styles["body"]),
            Paragraph(f"<b>Phone:</b> {_esc(phone)}", styles["body"]),
        ],
        [
            Paragraph(f"<b>Date of Birth:</b> {_esc(_format_date(dob))}", styles["body"]),
            Paragraph(f"<b>Emergency Contact:</b> {_esc(emergency)}", styles["body"]),
        ],
        [
            Paragraph(f"<b>Address:</b> {_esc_ml(address)}", styles["body"]),
            Paragraph("", styles["body"]),
        ],
    ]
    demo_tbl = Table(demo_rows, colWidths=[doc_width * 0.55, doc_width * 0.45])
    demo_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), _COLOR_SURFACE),
                ("BOX", (0, 0), (-1, -1), 0.5, _COLOR_BORDER),
                ("SPAN", (0, 3), (1, 3)),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(demo_tbl)
    story.append(Spacer(1, 5))

    _append_allergy_banner(story, patient, doc_width, styles, bold_fallback=True, v_pad=4)
    story.append(Spacer(1, 3))

    chronic = [str(c).strip() for c in (getattr(patient, "chronic_conditions", None) or []) if str(c).strip()]
    chronic_text = ", ".join(chronic) if chronic else "None recorded"
    story.append(Paragraph(f"<b>Chronic Conditions:</b> {_esc(chronic_text)}", styles["body"]))

    med_history = _clean_str(getattr(patient, "medical_history_notes", None))
    if med_history:
        story.append(Paragraph(f"<b>Medical History Notes:</b> {_esc_ml(med_history)}", styles["body"]))
    story.append(Spacer(1, 8))


def _append_chart_vitals_section(
    story: List[Any],
    enc_list: Sequence[Any],
    tenant: Any,
    doc_width: float,
    styles: dict[str, ParagraphStyle],
) -> None:
    """Append Section 2 of the patient chart: active-encounter vitals history (excluding VOIDED)."""
    story.append(Paragraph("2. Vitals History (Active Encounters)", styles["section_heading"]))
    temp_unit = _clean_str(getattr(tenant, "vitals_temp_unit", None)) or "F"
    temp_label = "Temp (°C)" if temp_unit.upper() == "C" else "Temp (°F)"

    vitals_rows: List[List[Any]] = [
        [
            Paragraph("Date", styles["table_header"]),
            Paragraph("BP", styles["table_header"]),
            Paragraph("Pulse", styles["table_header"]),
            Paragraph(temp_label, styles["table_header"]),
            Paragraph("SpO2", styles["table_header"]),
            Paragraph("Weight", styles["table_header"]),
            Paragraph("BMI", styles["table_header"]),
        ]
    ]
    for enc in enc_list:
        if (_clean_str(getattr(enc, "status", None)) or "").upper() == "VOIDED":
            continue
        vit = getattr(enc, "vitals", None)
        if vit is None or not _collect_vitals_pairs(vit, temp_unit):
            continue
        bp_sys = getattr(vit, "bp_systolic", None)
        bp_dia = getattr(vit, "bp_diastolic", None)
        bp_str = f"{bp_sys}/{bp_dia}" if bp_sys is not None and bp_dia is not None else "-"
        pulse = getattr(vit, "pulse_bpm", None)
        pulse_str = f"{pulse} bpm" if pulse is not None else "-"
        temp_str = _format_temperature(getattr(vit, "temperature_c", None), temp_unit) or "-"
        spo2 = getattr(vit, "spo2_pct", None)
        spo2_str = f"{spo2}%" if spo2 is not None else "-"
        weight = getattr(vit, "weight_kg", None)
        weight_str = f"{float(weight):g} kg" if weight is not None else "-"
        bmi = getattr(vit, "bmi", None)
        bmi_str = f"{float(bmi):.1f}" if bmi is not None else "-"
        vitals_rows.append(
            [
                Paragraph(_esc(_format_date(getattr(enc, "visit_date", None))), styles["table_cell"]),
                Paragraph(_esc(bp_str), styles["table_cell"]),
                Paragraph(_esc(pulse_str), styles["table_cell"]),
                Paragraph(_esc(temp_str), styles["table_cell"]),
                Paragraph(_esc(spo2_str), styles["table_cell"]),
                Paragraph(_esc(weight_str), styles["table_cell"]),
                Paragraph(_esc(bmi_str), styles["table_cell"]),
            ]
        )

    if len(vitals_rows) > 1:
        vit_widths = [
            doc_width * 0.18,
            doc_width * 0.15,
            doc_width * 0.14,
            doc_width * 0.15,
            doc_width * 0.12,
            doc_width * 0.14,
            doc_width * 0.12,
        ]
        vit_tbl = Table(vitals_rows, colWidths=vit_widths, repeatRows=1)
        vit_tbl.setStyle(_data_table_style(compact=True))
        story.append(vit_tbl)
    else:
        story.append(Paragraph("<i>No active vitals recorded.</i>", styles["body_muted"]))
    story.append(Spacer(1, 8))


def _append_chart_encounters_section(
    story: List[Any],
    enc_list: Sequence[Any],
    tenant: Any,
    doc_width: float,
    styles: dict[str, ParagraphStyle],
) -> None:
    """Append Section 3 of the patient chart: chronological clinical encounters."""
    story.append(Paragraph("3. Clinical Encounters", styles["section_heading"]))
    if not enc_list:
        story.append(Paragraph("<i>No encounters recorded for this patient.</i>", styles["body_muted"]))
        story.append(Spacer(1, 8))
        return

    status_colors = {"VOIDED": "#991B1B", "AMENDED": "#92400E", "DRAFT": "#475569"}
    for idx, enc in enumerate(enc_list, start=1):
        enc_status = (_clean_str(getattr(enc, "status", None)) or "DRAFT").upper()
        v_date = _format_date(getattr(enc, "visit_date", None))
        v_type = (_clean_str(getattr(enc, "visit_type", None)) or "APPOINTMENT").replace("_", " ")
        clinician_name, clinician_qual, _ = _resolve_prescriber_identity(enc, tenant)
        clinician_display = f"{clinician_name} ({clinician_qual})" if clinician_qual else clinician_name
        badge_color = status_colors.get(enc_status, "#0F766E")

        enc_header_html = (
            f"<b>Visit #{idx} — {_esc(v_date)} ({_esc(v_type)})</b> · "
            f"Clinician: {_esc(clinician_display)} "
            f"<font color='{badge_color}'><b>[{_esc(enc_status)}]</b></font>"
        )
        hdr_tbl = Table([[Paragraph(enc_header_html, styles["body"])]], colWidths=[doc_width])
        hdr_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), _COLOR_SURFACE),
                    ("LINEABOVE", (0, 0), (-1, 0), 0.75, _COLOR_BORDER),
                    ("LINEBELOW", (0, 0), (-1, -1), 0.5, _COLOR_BORDER),
                    ("LEFTPADDING", (0, 0), (-1, -1), 5),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(hdr_tbl)
        story.append(Spacer(1, 3))

        if enc_status == "VOIDED":
            void_reason = _clean_str(getattr(enc, "void_reason", None)) or "Voided by clinic administrator"
            story.append(Paragraph(f"<b>VOIDED:</b> {_esc_ml(void_reason)}", styles["badge_void"]))
            story.append(Spacer(1, 2))
        elif enc_status == "AMENDED":
            amend_reason = _clean_str(getattr(enc, "amendment_reason", None))
            if amend_reason:
                story.append(Paragraph(f"<b>Amendment Reason:</b> {_esc_ml(amend_reason)}", styles["badge_warn"]))
                story.append(Spacer(1, 2))

        for label, attr in (
            ("Chief Complaint", "chief_complaint"),
            ("Clinical Findings", "clinical_findings"),
            ("Diagnosis", "diagnosis"),
            ("Advice", "advice"),
        ):
            val = _clean_str(getattr(enc, attr, None))
            if val:
                story.append(Paragraph(f"<b>{label}:</b> {_esc_ml(val)}", styles["body"]))

        fu = getattr(enc, "follow_up_date", None)
        if fu is not None:
            story.append(Paragraph(f"<b>Follow-up Date:</b> {_esc(_format_date(fu))}", styles["body"]))

        rx = getattr(enc, "prescription", None)
        rx_items = list(getattr(rx, "items", None) or []) if rx is not None else []
        if rx_items:
            story.append(Spacer(1, 3))
            story.append(_build_prescription_items_table(rx_items, doc_width, styles, compact=False))

        gen_inst = _clean_str(getattr(rx, "general_instructions", None)) if rx is not None else None
        if gen_inst:
            story.append(Spacer(1, 2))
            story.append(Paragraph(f"<b>Rx Instructions:</b> {_esc_ml(gen_inst)}", styles["body"]))

        story.append(Spacer(1, 8))


def _append_chart_attachments_section(
    story: List[Any],
    attachments: Iterable[Any],
    tenant: Any,
    doc_width: float,
    styles: dict[str, ParagraphStyle],
) -> None:
    """Append Section 4 of the patient chart: index of non-deleted attachments."""
    story.append(Paragraph("4. Attachments Index", styles["section_heading"]))
    active_attachments = [
        att for att in (attachments or []) if getattr(att, "deleted_at", None) is None
    ]
    if not active_attachments:
        story.append(Paragraph("<i>No active attachments recorded.</i>", styles["body_muted"]))
        return

    att_rows: List[List[Any]] = [
        [
            Paragraph("Uploaded", styles["table_header"]),
            Paragraph("Category", styles["table_header"]),
            Paragraph("Title / Filename", styles["table_header"]),
            Paragraph("Type", styles["table_header"]),
            Paragraph("Size", styles["table_header"]),
        ]
    ]
    for att in active_attachments:
        title = _clean_str(getattr(att, "title", None))
        orig = _clean_str(getattr(att, "original_filename", None))
        display_name = (
            title
            if title and (not orig or title == orig)
            else (f"{title} ({orig})" if title and orig else (orig or "-"))
        )
        category = (_clean_str(getattr(att, "category", None)) or "OTHER").replace("_", " ")
        mime = _clean_str(getattr(att, "mime_type", None)) or "-"
        size_str = _format_file_size(getattr(att, "file_size_bytes", None))
        uploaded_str = _format_clinic_datetime(getattr(att, "created_at", None), tenant)
        att_rows.append(
            [
                Paragraph(_esc(uploaded_str), styles["table_cell"]),
                Paragraph(_esc(category), styles["table_cell"]),
                Paragraph(_esc(display_name), styles["table_cell"]),
                Paragraph(_esc(mime), styles["table_cell"]),
                Paragraph(_esc(size_str), styles["table_cell"]),
            ]
        )

    att_widths = [
        doc_width * 0.24,
        doc_width * 0.17,
        doc_width * 0.34,
        doc_width * 0.15,
        doc_width * 0.10,
    ]
    att_tbl = Table(att_rows, colWidths=att_widths, repeatRows=1)
    att_tbl.setStyle(_data_table_style(compact=True))
    story.append(att_tbl)


def render_patient_chart_pdf(
    patient: Any,
    encounters: Iterable[Any],
    attachments: Iterable[Any],
    tenant: Any,
    *,
    generated_at_utc: Optional[datetime] = None,
) -> bytes:
    """Render a full clinic-branded patient medical chart export into an in-memory PDF buffer."""
    ensure_unicode_fonts_registered()

    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=14 * mm,
        rightMargin=14 * mm,
        topMargin=14 * mm,
        bottomMargin=16 * mm,
        title="Patient Medical Chart Export",
    )
    styles = _build_styles(compact=False)
    story: List[Any] = []

    gen_utc = generated_at_utc if generated_at_utc is not None else datetime.now(timezone.utc)
    gen_str = _format_clinic_datetime(gen_utc, tenant)
    patient_code = _clean_str(getattr(patient, "patient_code", None)) or "-"

    story.append(
        _build_digital_clinic_header(
            tenant,
            right_lines=[
                ("PATIENT MEDICAL CHART", "doctor_name"),
                (f"Exported: {gen_str}", "doctor_meta"),
            ],
            doc_width=doc.width,
            styles=styles,
            compact=False,
        )
    )
    story.append(HRFlowable(width="100%", thickness=1, color=_COLOR_ACCENT, spaceBefore=2, spaceAfter=8))

    enc_list = sorted(
        list(encounters or []),
        key=lambda e: (
            getattr(e, "visit_date", None) or date.min,
            _sort_utc_timestamp(getattr(e, "created_at", None)),
        ),
    )

    _append_chart_demographics_section(story, patient, doc.width, styles)
    _append_chart_vitals_section(story, enc_list, tenant, doc.width, styles)
    _append_chart_encounters_section(story, enc_list, tenant, doc.width, styles)
    _append_chart_attachments_section(story, attachments, tenant, doc.width, styles)

    footer_left = f"Patient ID: {patient_code} | Confidential Medical Record"
    drawer = _make_page_footer_drawer(footer_left)
    doc.build(story, onFirstPage=drawer, onLaterPages=drawer)
    return buffer.getvalue()
