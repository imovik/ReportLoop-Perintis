import os
import time
import uuid
from typing import Optional

import jwt
import psycopg
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from google.auth.transport import requests as g_requests
from google.oauth2 import id_token
from psycopg.rows import dict_row
from pydantic import BaseModel

from exif_validator import validate_photo_freshness
from nlp_classifier import classify_issue, classify_issue_detailed

load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL")
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "")
JWT_SECRET = os.getenv("JWT_SECRET", "dev-secret-change-in-production")
ADMIN_INVITE_CODE = os.getenv("ADMIN_INVITE_CODE", "SARPRAS-POLINDRA-2026")
CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:5500,http://127.0.0.1:5500").split(",")
    if origin.strip()
]

app = FastAPI(title="ReportLoop API (PostGIS + Google Auth + EXIF + NLP)", version="0.3.0-semifinal")

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_origin_regex=r"https://.*\.trycloudflare\.com",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

os.makedirs("uploads", exist_ok=True)


# =========================================================
# ADMIN UNIQUE INVITE CODE + EMAIL DELIVERY (@polindra.ac.id)
# =========================================================
import hashlib as _inv_hashlib
import json as _inv_json
import secrets as _inv_secrets
import smtplib as _inv_smtplib
from datetime import datetime as _inv_dt, timedelta as _inv_td, timezone as _inv_tz
from email.message import EmailMessage as _InvEmailMessage
from pathlib import Path as _InvPath

_INVITE_FALLBACK_FILE = _InvPath(__file__).resolve().parent / "admin_invites_store.json"

class _AdminInviteRequest(BaseModel):
    email: str
    name: Optional[str] = "Petugas Sarpras"

class _AdminInviteVerify(BaseModel):
    email: str
    invite_code: str

def _normalize_campus_email(raw_email: str) -> str:
    email = (raw_email or "").strip().lower()
    allowed_domain = os.getenv("ADMIN_ALLOWED_DOMAIN", "polindra.ac.id").strip().lower()
    allowed_team = {'mohamadrizki040704@gmail.com', 'ibrahimmovik.dev@gmail.com', 'd0n24kky@gmail.com', 'mfadilfaiz17@gmail.com'}
    if "@" not in email or (not email.endswith(f"@{allowed_domain}") and email not in allowed_team):
        raise HTTPException(
            status_code=400,
            detail=f"Gunakan email kampus (@{allowed_domain}) atau email tim yang terdaftar.",
        )
    return email

def _hash_invite(code: str) -> str:
    return _inv_hashlib.sha256(code.strip().upper().encode("utf-8")).hexdigest()

def _save_invite_record(email: str, code_hash: str, expires_at: _inv_dt):
    db_url = os.getenv("DATABASE_URL", "")
    if db_url:
        try:
            with psycopg.connect(db_url) as conn:
                with conn.cursor() as cur:
                    cur.execute("""
                        CREATE TABLE IF NOT EXISTS admin_invite_codes (
                            id SERIAL PRIMARY KEY,
                            email VARCHAR(255) NOT NULL,
                            code_hash VARCHAR(64) NOT NULL,
                            expires_at TIMESTAMPTZ NOT NULL,
                            used BOOLEAN NOT NULL DEFAULT FALSE,
                            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                        )
                    """)
                    cur.execute(
                        "UPDATE admin_invite_codes SET used = TRUE WHERE email = %s AND used = FALSE",
                        (email,),
                    )
                    cur.execute(
                        "INSERT INTO admin_invite_codes (email, code_hash, expires_at) VALUES (%s, %s, %s)",
                        (email, code_hash, expires_at),
                    )
                conn.commit()
                return
        except Exception as db_err:
            print("[INVITE-DB-FALLBACK]", db_err)

    records = []
    if _INVITE_FALLBACK_FILE.exists():
        try:
            records = _inv_json.loads(_INVITE_FALLBACK_FILE.read_text(encoding="utf-8"))
        except Exception:
            records = []
    for r in records:
        if r.get("email") == email:
            r["used"] = True
    records.append({
        "email": email,
        "code_hash": code_hash,
        "expires_at": expires_at.isoformat(),
        "used": False,
    })
    _INVITE_FALLBACK_FILE.write_text(_inv_json.dumps(records, indent=2), encoding="utf-8")

def _consume_invite_record(email: str, code_hash: str) -> bool:
    now = _inv_dt.now(_inv_tz.utc)
    db_url = os.getenv("DATABASE_URL", "")
    if db_url:
        try:
            with psycopg.connect(db_url) as conn:
                with conn.cursor() as cur:
                    cur.execute("""
                        SELECT id, expires_at FROM admin_invite_codes
                        WHERE email = %s AND code_hash = %s AND used = FALSE
                        ORDER BY id DESC LIMIT 1
                    """, (email, code_hash))
                    row = cur.fetchone()
                    if row:
                        rec_id = row["id"] if isinstance(row, dict) else row[0]
                        exp = row["expires_at"] if isinstance(row, dict) else row[1]
                        if exp.tzinfo is None:
                            exp = exp.replace(tzinfo=_inv_tz.utc)
                        if exp >= now:
                            cur.execute("UPDATE admin_invite_codes SET used = TRUE WHERE id = %s", (rec_id,))
                            conn.commit()
                            return True
        except Exception as db_err:
            print("[INVITE-VERIFY-FALLBACK]", db_err)

    if _INVITE_FALLBACK_FILE.exists():
        try:
            records = _inv_json.loads(_INVITE_FALLBACK_FILE.read_text(encoding="utf-8"))
            for r in reversed(records):
                if r.get("email") == email and r.get("code_hash") == code_hash and not r.get("used"):
                    exp = _inv_dt.fromisoformat(r["expires_at"])
                    if exp.tzinfo is None:
                        exp = exp.replace(tzinfo=_inv_tz.utc)
                    if exp >= now:
                        r["used"] = True
                        _INVITE_FALLBACK_FILE.write_text(_inv_json.dumps(records, indent=2), encoding="utf-8")
                        return True
        except Exception:
            pass
    return False

def _send_invite_email(to_email: str, name: str, code: str) -> bool:
    smtp_host = os.getenv("SMTP_HOST", "smtp.gmail.com").strip()
    smtp_port = int(os.getenv("SMTP_PORT", "587"))
    smtp_user = os.getenv("SMTP_USER", "").strip()
    smtp_pass = os.getenv("SMTP_PASS", "").strip()
    smtp_from = os.getenv("SMTP_FROM", smtp_user or "noreply@polindra.ac.id").strip()

    if not smtp_user or not smtp_pass:
        print(f"\n[REPORTLOOP-INVITE] Tujuan: {to_email} | Kode Unik: {code} (SMTP belum diisi di backend/.env)\n")
        return False

    msg = _InvEmailMessage()
    msg["Subject"] = "[ReportLoop Polindra] Kode Undangan Pendaftaran Admin Sarpras"
    msg["From"] = smtp_from
    msg["To"] = to_email
    msg.set_content(
        f"Halo {name or 'Petugas Sarpras'},\n\n"
        f"Berikut kode undangan unik untuk pendaftaran akun Admin Sarpras ReportLoop Politeknik Negeri Indramayu:\n\n"
        f"    {code}\n\n"
        f"Kode ini hanya berlaku untuk email {to_email}, bersifat sekali pakai, dan kedaluwarsa dalam 15 menit.\n"
    )
    msg.add_alternative(f"""
    <div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #e2e8f0;border-radius:14px;">
      <h2 style="margin:0 0 8px;color:#0f172a;">ReportLoop — Sarpras Polindra</h2>
      <p style="color:#475569;font-size:14px;">Halo <strong>{name or 'Petugas Sarpras'}</strong>, gunakan kode undangan unik berikut untuk menyelesaikan pendaftaran akun Admin:</p>
      <div style="margin:18px 0;padding:14px;background:#eff6ff;border:1px dashed #2563eb;border-radius:10px;text-align:center;font-size:22px;font-weight:800;letter-spacing:3px;color:#1d4ed8;">
        {code}
      </div>
      <p style="color:#64748b;font-size:12px;">Terikat pada email: <strong>{to_email}</strong> • Berlaku 15 menit • Sekali pakai.</p>
    </div>
    """, subtype="html")

    if smtp_port == 465:
        with _inv_smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=15) as server:
            server.login(smtp_user, smtp_pass)
            server.send_message(msg)
    else:
        with _inv_smtplib.SMTP(smtp_host, smtp_port, timeout=15) as server:
            server.starttls()
            server.login(smtp_user, smtp_pass)
            server.send_message(msg)
    return True

@app.post("/api/auth/admin/request-invite")
def request_admin_invite(payload: _AdminInviteRequest):
    email = _normalize_campus_email(payload.email)
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    p1 = "".join(_inv_secrets.choice(alphabet) for _ in range(4))
    p2 = "".join(_inv_secrets.choice(alphabet) for _ in range(4))
    unique_code = f"SPR-{p1}-{p2}"
    expires_at = _inv_dt.now(_inv_tz.utc) + _inv_td(minutes=15)

    _save_invite_record(email, _hash_invite(unique_code), expires_at)

    try:
        sent = _send_invite_email(email, payload.name or "Petugas Sarpras", unique_code)
    except Exception as mail_err:
        raise HTTPException(status_code=502, detail=f"Gagal mengirim email kode undangan: {mail_err}")

    if sent:
        return {
            "ok": True,
            "delivery": "smtp",
            "message": f"Kode undangan unik telah dikirim ke {email}. Cek kotak masuk/spam Anda.",
        }
    return {
        "ok": True,
        "delivery": "preview",
        "preview_code": unique_code,
        "message": f"SMTP belum dikonfigurasi di backend/.env. Kode simulasi untuk {email}: {unique_code}",
    }

@app.post("/api/auth/admin/verify-invite")
def verify_admin_invite(payload: _AdminInviteVerify):
    email = _normalize_campus_email(payload.email)
    code = (payload.invite_code or "").strip().upper()
    if not code:
        raise HTTPException(status_code=400, detail="Kode undangan wajib diisi.")
    if not _consume_invite_record(email, _hash_invite(code)):
        raise HTTPException(
            status_code=400,
            detail="Kode undangan tidak valid, sudah terpakai, kedaluwarsa, atau bukan milik email ini.",
        )
    return {"ok": True, "email": email}

app.mount("/uploads", StaticFiles(directory="uploads"), name="uploads")


class GoogleLogin(BaseModel):
    credential: str
    role: str
    nim: Optional[str] = None
    invite_code: Optional[str] = None


class StatusUpdate(BaseModel):
    status: str


def fail(status_code: int, code: str, message: str):
    raise HTTPException(status_code=status_code, detail={"code": code, "message": message})


def get_conn():
    return psycopg.connect(DATABASE_URL, row_factory=dict_row)


def decode_bearer_token(authorization: Optional[str]) -> Optional[dict]:
    if not authorization or not authorization.startswith("Bearer "):
        return None
    token = authorization.split(" ", 1)[1].strip()
    if not token:
        return None
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        fail(401, "INVALID_SESSION", "Sesi login tidak valid atau sudah kedaluwarsa. Silakan masuk ulang.")


def get_optional_user(authorization: Optional[str] = Header(default=None)) -> Optional[dict]:
    return decode_bearer_token(authorization)


def require_admin(authorization: Optional[str] = Header(default=None)) -> dict:
    payload = decode_bearer_token(authorization)
    if not payload:
        fail(401, "UNAUTHORIZED", "Autentikasi Admin Sarpras diperlukan.")
    if payload.get("role") != "admin":
        fail(403, "FORBIDDEN", "Akses ditolak. Hanya petugas Admin Sarpras yang dapat mengubah status laporan.")
    return payload


@app.get("/")
def health_check():
    return {"service": "ReportLoop API", "version": "0.3.0-semifinal", "status": "operational"}


@app.post("/api/auth/google")
def google_login(body: GoogleLogin):
    if body.role not in ("user", "admin"):
        fail(400, "BAD_ROLE", "Peran tidak valid.")

    if not GOOGLE_CLIENT_ID or GOOGLE_CLIENT_ID.startswith("ISI_CLIENT_ID"):
        fail(500, "GOOGLE_NOT_CONFIGURED", "GOOGLE_CLIENT_ID belum diatur di file .env server.")

    try:
        info = id_token.verify_oauth2_token(
            body.credential,
            g_requests.Request(),
            GOOGLE_CLIENT_ID.strip(),
            clock_skew_in_seconds=60,
        )
    except ValueError as exc:
        fail(401, "BAD_TOKEN", f"Token Google ditolak: {exc}")

    if not info.get("email_verified"):
        fail(401, "EMAIL_UNVERIFIED", "Email Google belum terverifikasi.")

    email = info["email"].lower()
    name = info.get("name") or email.split("@")[0]

    with get_conn() as conn, conn.cursor() as cur:
        if body.role == "user":
            cur.execute("SELECT nim AS id, email, name FROM users WHERE email = %s;", (email,))
            account = cur.fetchone()
            if account is None:
                if not body.nim:
                    fail(422, "NIM_REQUIRED", "NIM diperlukan untuk pendaftaran akun mahasiswa baru.")
                nim_clean = body.nim.strip()
                if not (nim_clean.isdigit() and 6 <= len(nim_clean) <= 12):
                    fail(400, "BAD_NIM", "NIM harus berupa 6 sampai 12 digit angka.")
                cur.execute("SELECT 1 FROM users WHERE nim = %s;", (nim_clean,))
                if cur.fetchone():
                    fail(409, "NIM_TAKEN", "NIM ini sudah terdaftar pada akun lain.")
                cur.execute(
                    "INSERT INTO users (nim, email, name) VALUES (%s, %s, %s) RETURNING nim AS id, email, name;",
                    (nim_clean, email, name),
                )
                account = cur.fetchone()
                conn.commit()
        else:
            cur.execute("SELECT email AS id, email, name FROM admins WHERE email = %s;", (email,))
            account = cur.fetchone()
            if account is None:
                if not body.invite_code:
                    fail(422, "INVITE_REQUIRED", "Kode undangan Sarpras diperlukan untuk akun admin baru.")
                if body.invite_code.strip() != ADMIN_INVITE_CODE:
                    fail(400, "BAD_INVITE", "Kode undangan Sarpras tidak cocok.")
                cur.execute(
                    "INSERT INTO admins (email, name) VALUES (%s, %s) RETURNING email AS id, email, name;",
                    (email, name),
                )
                account = cur.fetchone()
                conn.commit()

    now = int(time.time())
    session_token = jwt.encode(
        {
            "sub": str(account["id"]),
            "email": account["email"],
            "name": account["name"],
            "role": body.role,
            "iat": now,
            "exp": now + 7 * 24 * 3600,
        },
        JWT_SECRET,
        algorithm="HS256",
    )
    return {
        "id": str(account["id"]),
        "email": account["email"],
        "name": account["name"],
        "token": session_token,
    }


@app.get("/api/reports")
def list_reports(
    category: Optional[str] = None,
    status: Optional[str] = None,
    reporter_id: Optional[str] = None,
    sort: Optional[str] = "upvotes",
    sort_by: Optional[str] = None,
):
    active_sort = sort_by or sort or "upvotes"
    conditions = []
    params = []

    if category and category != "All":
        conditions.append("category = %s")
        params.append(category)
    if status and status != "All":
        conditions.append("status = %s")
        params.append(status)
    if reporter_id:
        conditions.append("reporter_id = %s")
        params.append(reporter_id)

    where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    order_clause = "ORDER BY created_at DESC" if active_sort == "newest" else "ORDER BY upvotes DESC, created_at DESC"

    query = f"""
        SELECT
            id::text AS id,
            reporter_id,
            reporter_name,
            title,
            description,
            photo_url,
            photo_verification,
            ST_Y(location)::float AS latitude,
            ST_X(location)::float AS longitude,
            category,
            nlp_confidence::float AS nlp_confidence,
            status,
            upvotes,
            created_at
        FROM reports
        {where_clause}
        {order_clause};
    """
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(query, params)
        return cur.fetchall()


# Zona Geofencing Kampus Polindra — OpenStreetMap (way 577826286), sinkron dengan frontend/src/config/constants.js
POLINDRA_CAMPUS_POLYGON = [
    (-6.4077025, 108.2799465),
    (-6.4086941, 108.2800055),
    (-6.4096536, 108.2800753),
    (-6.4096270, 108.2820494),
    (-6.4087165, 108.2821911),
    (-6.4086164, 108.2827406),
    (-6.4072707, 108.2827414),
    (-6.4073363, 108.2817589),
    (-6.4076297, 108.2817432),
    (-6.4076223, 108.2809755),
]

def _is_inside_polindra(lat: float, lng: float) -> bool:
    inside = False
    n = len(POLINDRA_CAMPUS_POLYGON)
    j = n - 1
    for i in range(n):
        yi, xi = POLINDRA_CAMPUS_POLYGON[i]
        yj, xj = POLINDRA_CAMPUS_POLYGON[j]
        intersect = ((yi > lat) != (yj > lat)) and (
            lng < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi
        )
        if intersect:
            inside = not inside
        j = i
    return inside

class _NlpPreviewPayload(BaseModel):
    title: str = ""
    description: str = ""

@app.post("/api/nlp/preview")
def preview_nlp_classification(payload: _NlpPreviewPayload):
    return classify_issue_detailed(payload.title, payload.description)

@app.post("/api/reports", status_code=201)
async def create_report(
    title: str = Form(...),
    description: str = Form(...),
    latitude: float = Form(...),
    longitude: float = Form(...),
    force_submit: bool = Form(False),
    photo: UploadFile = File(...),
    user: Optional[dict] = Depends(get_optional_user),
):
    if not _is_inside_polindra(latitude, longitude):
        raise HTTPException(
            status_code=400,
            detail={
                "error": "OUTSIDE_CAMPUS_GEOFENCE",
                "code": "OUTSIDE_CAMPUS_GEOFENCE",
                "message": "Titik lokasi berada di luar area kampus Politeknik Negeri Indramayu.",
            },
        )

    image_bytes = await photo.read()
    is_fresh, verification_label, captured_at, age_hours = validate_photo_freshness(image_bytes)
    if not is_fresh:
        raise HTTPException(
            status_code=400,
            detail={
                "error": "STALE_PHOTO_REJECTED",
                "code": "STALE_PHOTO_REJECTED",
                "message": "Foto ditolak karena diambil lebih dari 24 jam yang lalu. Harap ambil foto kondisi terbaru.",
                "captured_at": captured_at,
                "age_hours": age_hours,
            },
        )

    predicted_cat, confidence = classify_issue(title, description)
    reporter_id = str(user["sub"]) if user else "2509015"
    reporter_name = str(user.get("name", "Mahasiswa Polindra")) if user else "Mahasiswa Polindra"

    with get_conn() as conn, conn.cursor() as cur:
        if not force_submit:
            cur.execute(
                """
                SELECT
                    id::text AS id,
                    title,
                    category,
                    upvotes,
                    ROUND(
                        ST_Distance(
                            location::geography,
                            ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography
                        )::numeric,
                        1
                    )::float AS distance_meters
                FROM reports
                WHERE status != 'Resolved'
                  AND category = %s
                  AND ST_DWithin(
                      location::geography,
                      ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
                      15.0
                  )
                ORDER BY distance_meters ASC
                LIMIT 1;
                """,
                (longitude, latitude, predicted_cat, longitude, latitude),
            )
            duplicate = cur.fetchone()
            if duplicate:
                raise HTTPException(
                    status_code=409,
                    detail={
                        "error": "DUPLICATE_NEARBY_REPORT",
                        "code": "DUPLICATE_NEARBY_REPORT",
                        "message": f"Laporan serupa sudah ada {float(duplicate['distance_meters'])} meter dari titik ini. Silakan tekan Upvote pada laporan tersebut.",
                        "existing_report": {
                            "id": str(duplicate["id"]),
                            "title": str(duplicate["title"]),
                            "category": str(duplicate["category"]),
                            "upvotes": int(duplicate["upvotes"]),
                            "distance_meters": float(duplicate["distance_meters"]),
                        },
                    },
                )

        ext = os.path.splitext(photo.filename or "upload.jpg")[1] or ".jpg"
        filename = f"{uuid.uuid4().hex[:10]}{ext}"
        filepath = os.path.join("uploads", filename)
        with open(filepath, "wb") as f:
            f.write(image_bytes)

        photo_url = f"/uploads/{filename}"
        cur.execute(
            """
            INSERT INTO reports (
                reporter_id, reporter_name, title, description,
                photo_url, photo_verification, location, category, nlp_confidence
            )
            VALUES (%s, %s, %s, %s, %s, %s, ST_SetSRID(ST_MakePoint(%s, %s), 4326), %s, %s)
            RETURNING
                id::text AS id,
                reporter_id,
                reporter_name,
                title,
                description,
                photo_url,
                photo_verification,
                ST_Y(location)::float AS latitude,
                ST_X(location)::float AS longitude,
                category,
                nlp_confidence::float AS nlp_confidence,
                status,
                upvotes,
                created_at;
            """,
            (
                reporter_id,
                reporter_name,
                title,
                description,
                photo_url,
                verification_label,
                longitude,
                latitude,
                predicted_cat,
                confidence,
            ),
        )
        new_report = cur.fetchone()
        conn.commit()
        return new_report


@app.post("/api/reports/{report_id}/upvote")
def upvote_report(report_id: str, user: Optional[dict] = Depends(get_optional_user)):
    voter_id = str(user["sub"]) if user else "guest_tester"

    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT 1 FROM reports WHERE id = %s::uuid;", (report_id,))
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Report not found")

        cur.execute(
            "SELECT 1 FROM report_upvotes WHERE report_id = %s::uuid AND user_id = %s;",
            (report_id, voter_id),
        )
        if cur.fetchone():
            fail(409, "ALREADY_UPVOTED", "Anda sudah memberikan dukungan pada laporan ini.")

        cur.execute(
            "INSERT INTO report_upvotes (report_id, user_id) VALUES (%s::uuid, %s);",
            (report_id, voter_id),
        )
        cur.execute(
            """
            UPDATE reports
            SET upvotes = upvotes + 1
            WHERE id = %s::uuid
            RETURNING
                id::text AS id,
                reporter_id,
                reporter_name,
                title,
                description,
                photo_url,
                photo_verification,
                ST_Y(location)::float AS latitude,
                ST_X(location)::float AS longitude,
                category,
                nlp_confidence::float AS nlp_confidence,
                status,
                upvotes,
                created_at;
            """,
            (report_id,),
        )
        updated = cur.fetchone()
        conn.commit()
        return updated


@app.delete("/api/reports/{report_id}/upvote")
def remove_upvote(report_id: str, user: Optional[dict] = Depends(get_optional_user)):
    voter_id = str(user["sub"]) if user else "guest_tester"

    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "DELETE FROM report_upvotes WHERE report_id = %s::uuid AND user_id = %s RETURNING 1;",
            (report_id, voter_id),
        )
        deleted = cur.fetchone()
        if deleted:
            cur.execute(
                """
                UPDATE reports
                SET upvotes = GREATEST(1, upvotes - 1)
                WHERE id = %s::uuid
                RETURNING
                    id::text AS id,
                    reporter_id,
                    reporter_name,
                    title,
                    description,
                    photo_url,
                    photo_verification,
                    ST_Y(location)::float AS latitude,
                    ST_X(location)::float AS longitude,
                    category,
                    nlp_confidence::float AS nlp_confidence,
                    status,
                    upvotes,
                    created_at;
                """,
                (report_id,),
            )
        else:
            cur.execute(
                """
                SELECT
                    id::text AS id,
                    reporter_id,
                    reporter_name,
                    title,
                    description,
                    photo_url,
                    photo_verification,
                    ST_Y(location)::float AS latitude,
                    ST_X(location)::float AS longitude,
                    category,
                    nlp_confidence::float AS nlp_confidence,
                    status,
                    upvotes,
                    created_at
                FROM reports
                WHERE id = %s::uuid;
                """,
                (report_id,),
            )
        report = cur.fetchone()
        if not report:
            raise HTTPException(status_code=404, detail="Report not found")
        conn.commit()
        return report


@app.patch("/api/reports/{report_id}/status")
def update_status(
    report_id: str,
    payload: StatusUpdate,
    admin: dict = Depends(require_admin),
):
    if payload.status not in ("Received", "In Progress", "Resolved"):
        fail(400, "INVALID_STATUS", "Status laporan tidak valid.")

    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            UPDATE reports
            SET status = %s,
                resolved_at = CASE WHEN %s = 'Resolved' THEN NOW() ELSE NULL END
            WHERE id = %s::uuid
            RETURNING
                id::text AS id,
                reporter_id,
                reporter_name,
                title,
                description,
                photo_url,
                photo_verification,
                ST_Y(location)::float AS latitude,
                ST_X(location)::float AS longitude,
                category,
                nlp_confidence::float AS nlp_confidence,
                status,
                upvotes,
                created_at;
            """,
            (payload.status, payload.status, report_id),
        )
        updated = cur.fetchone()
        if not updated:
            raise HTTPException(status_code=404, detail="Report not found")
        conn.commit()
        return updated


# === Serve Frontend Static Files untuk Akses 1-Link Tunnel ===
from pathlib import Path as _Path
from fastapi.staticfiles import StaticFiles as _StaticFiles
from fastapi.middleware.cors import CORSMiddleware as _CORSMiddleware

app.add_middleware(
    _CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_FE_DIR = _Path(__file__).resolve().parents[1] / "frontend"
if not _FE_DIR.exists():
    _FE_DIR = _Path(__file__).resolve().parents[2] / "frontend"
if _FE_DIR.exists():
    app.mount("/", _StaticFiles(directory=str(_FE_DIR), html=True), name="frontend")


# =========================================================
# SERVE REACT BUILD (frontend/dist) UNTUK AKSES TIM VIA PORT 8000
# =========================================================
from fastapi.responses import FileResponse as _SpaFileResponse

_DIST_DIR = _InvPath(__file__).resolve().parent.parent / "frontend" / "dist"
if _DIST_DIR.exists():
    _ASSETS_DIR = _DIST_DIR / "assets"
    if _ASSETS_DIR.exists():
        app.mount("/assets", StaticFiles(directory=str(_ASSETS_DIR)), name="react_assets")

    @app.get("/{full_path:path}")
    def _serve_react_spa(full_path: str):
        if full_path.startswith("api/") or full_path.startswith("uploads/"):
            raise HTTPException(status_code=404, detail="Not Found")
        candidate = (_DIST_DIR / full_path).resolve()
        if full_path and candidate.is_file() and str(candidate).startswith(str(_DIST_DIR.resolve())):
            return _SpaFileResponse(str(candidate))
        return _SpaFileResponse(str(_DIST_DIR / "index.html"))
