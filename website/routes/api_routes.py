import jwt
import datetime
import os
import io
import json
import re
from flask import Blueprint, jsonify, request, current_app
from extensions import limiter, escape_like_pattern, verify_stored_password
from models import (
    Student, Book, IssueRecord, Paper, Notification, RenewalRequest,
    DeviceToken, db, log_audit, IST_TZ, _to_utc_iso, _to_ist_iso,
)
from sqlalchemy import func
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename
from PIL import Image
from notification_service import (
    create_notification,
    notify_password_changed,
    notify_broadcast,
    ensure_initial_notifications,
    send_expo_push,
    sync_student_loan_notifications_if_past_cutoff,
)

api_bp = Blueprint('api', __name__, url_prefix='/api')

EMAIL_REGEX = re.compile(r'^[^\s@]+@[^\s@]+\.[^\s@]{2,}$')

def _resolve_student_avatar_url(student):
    """
    Resolves a student's canonical avatar URL path with cache-busting timestamp when backed
    by an uploaded file on disk (supports both mobile avatar_<id>.jpg and web filename formats).
    """
    if not student:
        return None
    canonical_sid = student.id
    upload_folder = os.path.join(current_app.root_path, 'static', 'uploads')
    safe_filename = secure_filename(f"avatar_{canonical_sid}.jpg")
    dest_path = os.path.join(upload_folder, safe_filename)
    if os.path.exists(dest_path):
        mtime = int(os.path.getmtime(dest_path))
        return f"/static/uploads/{safe_filename}?t={mtime}"

    raw_pic = (getattr(student, 'profile_pic_url', None) or '').strip()
    if not raw_pic:
        return None
    if raw_pic.startswith(('http://', 'https://')):
        return raw_pic
    if raw_pic.startswith('/static/'):
        rel_path = raw_pic.split('?', 1)[0].lstrip('/')
        abs_path = os.path.join(current_app.root_path, rel_path)
        if os.path.exists(abs_path) and '?' not in raw_pic:
            return f"{raw_pic}?t={int(os.path.getmtime(abs_path))}"
        return raw_pic
    if raw_pic.startswith('static/'):
        return f"/{raw_pic}"

    clean_name = os.path.basename(raw_pic.split('?', 1)[0])
    web_path = os.path.join(upload_folder, clean_name)
    if os.path.exists(web_path):
        return f"/static/uploads/{clean_name}?t={int(os.path.getmtime(web_path))}"
    return f"/static/uploads/{raw_pic}"

def _serialize_student_profile(student):
    avatar_url = _resolve_student_avatar_url(student)
    return {
        "id": student.id,
        "student_id": student.id,
        "name": student.name,
        "student_name": student.name,
        "course": student.course or 'Diploma in Engineering',
        "department": student.dept,
        "semester": student.semester,
        "email": student.email or f"{student.id.lower()}@tcea.edu.in",
        "phone": (student.phone or "").strip(),
        "avatar_url": avatar_url,
        "profile_pic_url": avatar_url,
        "profile_pic": avatar_url,
    }

def generate_tokens(student):
    secret_key = current_app.config['SECRET_KEY']
    access_token = jwt.encode({
        'student_id': student.id,
        'exp': datetime.datetime.utcnow() + datetime.timedelta(hours=1),
        'type': 'access'
    }, secret_key, algorithm='HS256')
    
    refresh_token = jwt.encode({
        'student_id': student.id,
        'exp': datetime.datetime.utcnow() + datetime.timedelta(days=365),
        'type': 'refresh'
    }, secret_key, algorithm='HS256')
    
    return access_token, refresh_token

# --- Section 6 PRD Endpoints ---

@api_bp.route('/login', methods=['POST'])
@limiter.limit("10 per minute; 30 per hour")
def api_login():
    """Authenticate a student via JSON/form payload and return JWT tokens plus profile."""
    try:
        raw_json = request.get_json(silent=True)
        if isinstance(raw_json, dict):
            data = raw_json
        elif request.form:
            data = request.form.to_dict()
        else:
            data = {}

        uid = ""
        for key in ('student_id', 'studentId', 'roll_no', 'uid'):
            val = data.get(key)
            if val is not None and str(val).strip():
                uid = str(val).strip()
                break

        raw_pwd = data.get('password')
        if raw_pwd is None:
            raw_pwd = data.get('pwd')
        pwd = "" if raw_pwd is None else str(raw_pwd)

        if not uid or not pwd:
            log_audit(uid[:50] if uid else None, "API Login Failed", "Missing credentials in API login.")
            return jsonify({"message": "Missing credentials"}), 400

        stu = Student.query.filter(func.lower(func.trim(Student.id)) == uid.lower()).first()
        is_valid, _ = verify_stored_password(stu.password if stu else None, pwd)
        if not stu or not is_valid:
            log_audit(uid[:50], "API Login Failed", "Invalid ID or Password in API login.")
            return jsonify({"message": "Invalid ID or Password"}), 401

        access_token, refresh_token = generate_tokens(stu)

        log_audit(stu.id, "API Login Success", "Student logged in successfully via API.")

        return jsonify({
            "access_token": access_token,
            "refresh_token": refresh_token,
            "student": _serialize_student_profile(stu)
        }), 200
    except Exception:
        db.session.rollback()
        current_app.logger.exception("API login error")
        return jsonify({"message": "Internal server error during login"}), 500

@api_bp.route('/refresh', methods=['POST'])
def api_refresh():
    """Validates refresh_token, returns new access_token."""
    data = request.get_json() or {}
    token = data.get('refresh_token')
    
    if not token:
        return jsonify({"message": "Missing refresh token"}), 400
        
    try:
        secret_key = current_app.config['SECRET_KEY']
        decoded = jwt.decode(token, secret_key, algorithms=['HS256'])
        if decoded.get('type') != 'refresh':
            return jsonify({"message": "Invalid token type"}), 401
            
        stu = Student.query.get(decoded.get('student_id'))
        if not stu:
            return jsonify({"message": "Student not found"}), 404
            
        access_token, new_refresh_token = generate_tokens(stu)
        return jsonify({
            "access_token": access_token,
            "refresh_token": new_refresh_token,
            "student_id": stu.id,
            "student": _serialize_student_profile(stu)
        }), 200
    except jwt.ExpiredSignatureError:
        return jsonify({"message": "Refresh token expired"}), 401
    except jwt.InvalidTokenError:
        return jsonify({"message": "Invalid refresh token"}), 401

@api_bp.route('/change-password', methods=['POST'])
@api_bp.route('/student/change_password', methods=['POST'])
@limiter.limit("5 per minute")
def api_change_password():
    """Updates user password securely after verifying current password."""
    data = request.get_json() or {}
    student_id = data.get('student_id') or data.get('studentId')
    current_password = data.get('current_password') or data.get('currentPassword')
    new_password = data.get('new_password') or data.get('newPassword')

    if not student_id or not current_password or not new_password:
        return jsonify({
            "status": "error",
            "message": "Missing required fields (student_id, current_password, new_password)"
        }), 400

    student = Student.query.get(student_id)
    if not student:
        return jsonify({
            "status": "error",
            "message": "Student record not found"
        }), 404

    # Verify current password
    is_valid = False
    if student.password.startswith('scrypt:') or student.password.startswith('pbkdf2:'):
        is_valid = check_password_hash(student.password, current_password)
    else:
        is_valid = (student.password == current_password)

    if not is_valid:
        log_audit(student.id, "API Password Change Failed", "Incorrect current password attempt.")
        return jsonify({
            "status": "error",
            "message": "Incorrect current password"
        }), 401

    if len(new_password) < 8:
        return jsonify({
            "status": "error",
            "message": "New password must be at least 8 characters long"
        }), 400

    try:
        student.password = generate_password_hash(new_password)
        db.session.commit()
        try:
            notify_password_changed(student.id)
        except Exception as notif_err:
            print(f"Error sending security notification: {notif_err}")
        log_audit(student.id, "API Password Change Success", "Student successfully changed password via API.")
        return jsonify({
            "status": "success",
            "message": "Password updated successfully"
        }), 200
    except Exception as e:
        db.session.rollback()
        return jsonify({
            "status": "error",
            "message": f"Failed to update password: {str(e)}"
        }), 500

ALLOWED_EXTENSIONS = {'jpg', 'jpeg', 'png', 'webp'}
ALLOWED_MIMETYPES = {'image/jpeg', 'image/png', 'image/webp'}
MAX_AVATAR_SIZE = 2 * 1024 * 1024  # 2 MB

def check_image_magic_bytes(header_bytes):
    """Verifies binary magic byte signature against known image headers."""
    if len(header_bytes) < 4:
        return False
    # JPEG: \xff\xd8\xff
    if header_bytes.startswith(b'\xff\xd8\xff'):
        return True
    # PNG: \x89PNG\r\n\x1a\n
    if header_bytes.startswith(b'\x89PNG\r\n\x1a\n'):
        return True
    # WEBP: RIFF....WEBP
    if header_bytes.startswith(b'RIFF') and len(header_bytes) >= 12 and header_bytes[8:12] == b'WEBP':
        return True
    return False

@api_bp.route('/student/upload-avatar', methods=['POST'])
def api_upload_avatar():
    """Securely uploads and sanitizes student avatar."""
    student_id = request.form.get('student_id')
    if not student_id or not str(student_id).strip():
        return jsonify({"status": "error", "message": "Missing student_id"}), 400

    lookup_sid = str(student_id).strip()
    student = Student.query.filter(
        func.lower(func.trim(Student.id)) == func.lower(lookup_sid)
    ).first()
    if not student:
        return jsonify({"status": "error", "message": "Student not found"}), 404
    canonical_sid = student.id

    if 'avatar' not in request.files:
        return jsonify({"status": "error", "message": "No avatar file provided in form-data"}), 400

    file = request.files['avatar']
    if not file or file.filename == '':
        return jsonify({"status": "error", "message": "Empty file uploaded"}), 400

    raw_filename = file.filename or 'avatar.jpg'

    # 1. Extension Whitelist
    if '.' not in raw_filename:
        log_audit(student_id, "Avatar Security Block", f"No file extension: {raw_filename}")
        return jsonify({"status": "error", "message": "Invalid file format. Extension missing."}), 400

    ext = raw_filename.rsplit('.', 1)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        log_audit(student_id, "Avatar Security Block", f"Disallowed extension: {ext}")
        return jsonify({"status": "error", "message": "Invalid file extension. Only JPG, PNG, and WEBP allowed."}), 400

    # 2. MIME Type Whitelist
    if file.mimetype and file.mimetype.lower() not in ALLOWED_MIMETYPES:
        log_audit(student_id, "Avatar Security Block", f"Disallowed MIME type: {file.mimetype}")
        return jsonify({"status": "error", "message": "Invalid MIME type. Only genuine images allowed."}), 400

    # Read file content safely into memory
    file_bytes = file.read()
    file_size = len(file_bytes)

    # 3. File Size Cap (2 MB max)
    if file_size > MAX_AVATAR_SIZE:
        log_audit(student_id, "Avatar Security Block", f"File exceeds 2 MB ({file_size} bytes)")
        return jsonify({"status": "error", "message": "File exceeds maximum allowed size of 2 MB."}), 400

    if file_size == 0:
        return jsonify({"status": "error", "message": "Uploaded file is empty."}), 400

    # 4. Binary Magic-Byte Signature Verification
    header_bytes = file_bytes[:12]
    if not check_image_magic_bytes(header_bytes):
        log_audit(student_id, "Avatar Security Block", f"Invalid magic bytes header: {header_bytes}")
        return jsonify({"status": "error", "message": "Security Error: File binary signature does not match a valid image."}), 400

    # 5. Deep Image Decode, Verification & Re-encode (Pillow / PIL)
    safe_filename = secure_filename(f"avatar_{canonical_sid}.jpg")
    upload_folder = os.path.join(current_app.root_path, 'static', 'uploads')
    os.makedirs(upload_folder, exist_ok=True)
    dest_path = os.path.join(upload_folder, safe_filename)

    try:
        stream = io.BytesIO(file_bytes)
        img = Image.open(stream)
        img.verify()

        # Re-open stream for editing
        stream.seek(0)
        img = Image.open(stream)

        # Convert to RGB (strips injected EXIF/metadata and color profiles)
        if img.mode != 'RGB':
            img = img.convert('RGB')

        # Resize / Thumbnail to max 400x400
        img.thumbnail((400, 400), Image.Resampling.LANCZOS)

        # Save freshly re-encoded JPEG with quality=85
        img.save(dest_path, format='JPEG', quality=85, optimize=True)

    except Exception as e:
        log_audit(student_id, "Avatar Decode Failed", f"Image processing failed: {str(e)}")
        return jsonify({"status": "error", "message": "Image processing failed: Corrupted or invalid image data."}), 400

    # Update Student model
    timestamp = int(datetime.datetime.utcnow().timestamp())
    avatar_url = f"/static/uploads/{safe_filename}?t={timestamp}"
    student.profile_pic_url = f"/static/uploads/{safe_filename}"
    try:
        db.session.commit()
    except Exception as e:
        db.session.rollback()
        print(f"Error saving profile_pic_url: {e}")

    log_audit(student.id, "Avatar Upload Success", f"Avatar safely uploaded and sanitized: {safe_filename}")

    return jsonify({
        "status": "success",
        "message": "Avatar uploaded successfully",
        "avatar_url": avatar_url,
        "profile_pic_url": avatar_url,
        "profile_pic": avatar_url,
    }), 200

@api_bp.route('/student/dashboard/<student_id>', methods=['GET'])
@api_bp.route('/student/profile/<student_id>', methods=['GET'])
def api_student_dashboard(student_id):
    """Returns active issues, fines, demographic profile, and exact Student QR payload."""
    lookup_sid = str(student_id).strip()
    student = Student.query.filter(
        func.lower(func.trim(Student.id)) == func.lower(lookup_sid)
    ).first()
    if not student:
        return jsonify({"message": "Student not found"}), 404
    canonical_sid = student.id

    issue_counts = db.session.query(IssueRecord.book_id, func.count(IssueRecord.id).label('count')).filter(
        func.lower(func.trim(IssueRecord.student_id)) == func.lower(canonical_sid),
        IssueRecord.action == 'Issue'
    ).group_by(IssueRecord.book_id).subquery()
    return_counts = db.session.query(IssueRecord.book_id, func.count(IssueRecord.id).label('count')).filter(
        func.lower(func.trim(IssueRecord.student_id)) == func.lower(canonical_sid),
        IssueRecord.action == 'Return'
    ).group_by(IssueRecord.book_id).subquery()
    
    active_books_query = db.session.query(
        Book, 
        func.coalesce(issue_counts.c.count, 0).label('issues'), 
        func.coalesce(return_counts.c.count, 0).label('returns')
    ).outerjoin(issue_counts, Book.id == issue_counts.c.book_id) \
     .outerjoin(return_counts, Book.id == return_counts.c.book_id) \
     .filter(func.coalesce(issue_counts.c.count, 0) > func.coalesce(return_counts.c.count, 0)).all()

    total_fine = 0
    active_issues = []

    for b, issues, returns in active_books_query:
        last_issue = IssueRecord.query.filter(
            func.lower(func.trim(IssueRecord.student_id)) == func.lower(canonical_sid),
            IssueRecord.book_id == b.id,
            IssueRecord.action == 'Issue'
        ).order_by(IssueRecord.timestamp.desc()).first()
        if last_issue:
            issue_date = last_issue.timestamp
            due_date = getattr(last_issue, 'due_date', None) or (issue_date + datetime.timedelta(days=14))
            today = datetime.datetime.now()

            is_overdue = False
            fine = 0
            if today > due_date:
                is_overdue = True
                days_late = (today - due_date).days
                fine = days_late * 5

            total_fine += fine

            # Track renewal metadata & latest request
            ren_count = getattr(last_issue, 'renewal_count', 0) or 0
            latest_renewal = RenewalRequest.query.filter_by(loan_id=last_issue.id).order_by(RenewalRequest.created_at.desc()).first()
            has_pending = (latest_renewal is not None and latest_renewal.status == 'pending')
            can_renew = (not is_overdue) and (ren_count < 1) and (not has_pending)

            active_issues.append({
                'issue_id': last_issue.id,
                'book_id': b.id,
                'book_name': b.title,
                'author': b.author,
                'issue_date': issue_date.strftime('%Y-%m-%d'),
                'due_date': due_date.strftime('%Y-%m-%d'),
                'is_overdue': is_overdue,
                'renewal_count': ren_count,
                'max_renewals': 1,
                'can_renew': can_renew,
                'latest_renewal': latest_renewal.to_dict() if latest_renewal else None,
                'qr_code_string': f"BOOK:{b.id}"
            })

    # Format semester string (e.g., "5th Semester")
    sem_val = student.semester
    sem_str = str(sem_val) if sem_val is not None else "5"
    if sem_str.isdigit():
        num = int(sem_str)
        if num == 1: suffix = "1st"
        elif num == 2: suffix = "2nd"
        elif num == 3: suffix = "3rd"
        else: suffix = f"{num}th"
        semester_display = f"{suffix} Semester"
    elif "semester" in sem_str.lower():
        semester_display = sem_str
    else:
        semester_display = f"{sem_str} Semester"

    dept_display = student.dept or "Computer Science & Technology (CST)"
    if dept_display.upper() == "CST":
        dept_display = "Computer Science & Technology (CST)"
    elif dept_display.upper() == "ETC":
        dept_display = "Electronics & Telecommunication (ETC)"
    elif dept_display.upper() == "CE":
        dept_display = "Civil Engineering (CE)"

    avatar_url = _resolve_student_avatar_url(student)

    # Lightweight IST time-gated fallback (>= 09:00 AM IST): recovers today's due/overdue reminder if morning cron missed
    unread_notifications_count = 0
    try:
        sync_student_loan_notifications_if_past_cutoff(canonical_sid, cutoff_hour=9, send_push=True)
    except Exception as sync_err:
        print(f"Error syncing fallback notifications for dashboard ({canonical_sid}): {sync_err}")
    try:
        ensure_initial_notifications(canonical_sid)
        unread_notifications_count = Notification.query.filter(
            func.lower(func.trim(Notification.student_id)) == func.lower(canonical_sid),
            Notification.is_read == False
        ).count()
    except Exception as notif_err:
        print(f"Error fetching notifications count for dashboard: {notif_err}")

    return jsonify({
        "student_id": canonical_sid,
        "name": student.name,
        "student_name": student.name,
        "course": student.course or 'Diploma in Engineering',
        "department": dept_display,
        "semester": semester_display,
        "semester_num": student.semester,
        "email": student.email or f"{canonical_sid.lower()}@tcea.edu.in",
        "phone": (student.phone or "").strip(),
        "active_loans_count": len(active_issues),
        "total_dues": total_fine,
        "total_fine": total_fine,
        "unread_notifications_count": unread_notifications_count,
        "avatar_url": avatar_url,
        "profile_pic_url": avatar_url,
        "profile_pic": avatar_url,
        "qr_payload": f"STUDENT:{canonical_sid}",
        "active_issues": active_issues
    }), 200

@api_bp.route('/student/profile/<student_id>', methods=['PUT', 'PATCH', 'POST'])
@api_bp.route('/student/update-profile', methods=['POST', 'PUT', 'PATCH'])
def api_update_student_profile(student_id=None):
    """
    Updates mutable student contact fields (email and optional phone number).
    Academic identity fields (student_id, name, course, dept, semester) remain locked.
    """
    data = request.get_json() or {}
    raw_sid = student_id or data.get('student_id') or data.get('studentId')
    if not raw_sid or not str(raw_sid).strip():
        return jsonify({"status": "error", "message": "Missing student_id"}), 400

    lookup_sid = str(raw_sid).strip()
    student = Student.query.filter(
        func.lower(func.trim(Student.id)) == func.lower(lookup_sid)
    ).first()
    if not student:
        return jsonify({"status": "error", "message": "Student record not found"}), 404

    if 'email' not in data and 'phone' not in data:
        return jsonify({"status": "error", "message": "Provide email or phone to update."}), 400

    existing_email = (student.email or "").strip()
    existing_phone = re.sub(r'[\s\-().]', '', (student.phone or "").strip())
    pending_updates = {}

    if 'email' in data:
        raw_email = data.get('email')
        email_clean = str(raw_email).strip() if raw_email is not None else ""
        if not email_clean or not EMAIL_REGEX.match(email_clean):
            return jsonify({"status": "error", "message": "Please enter a valid email address."}), 400
        if email_clean.lower() != existing_email.lower():
            pending_updates['email'] = email_clean

    if 'phone' in data:
        raw_phone = data.get('phone')
        phone_text = str(raw_phone).strip() if raw_phone is not None else ""
        if phone_text == "":
            normalized_phone = None
            next_phone_norm = ""
        else:
            normalized_phone = re.sub(r'[\s\-().]', '', phone_text)
            if not re.fullmatch(r'^\+?[0-9]{10,15}$', normalized_phone):
                return jsonify({
                    "status": "error",
                    "message": "Please enter a valid phone number (10–15 digits) or clear it to remove."
                }), 400
            next_phone_norm = normalized_phone

        if next_phone_norm != existing_phone:
            pending_updates['phone'] = normalized_phone

    def _build_profile_response(unchanged, message):
        profile_payload = _serialize_student_profile(student)
        return jsonify({
            "success": True,
            "unchanged": unchanged,
            "status": "success",
            "message": message,
            "student": profile_payload,
            "email": profile_payload["email"],
            "phone": profile_payload["phone"],
            "avatar_url": profile_payload["avatar_url"],
            "profile_pic_url": profile_payload["profile_pic_url"],
            "profile_pic": profile_payload["profile_pic"],
        }), 200

    if not pending_updates:
        return _build_profile_response(True, "No changes made")

    for field, value in pending_updates.items():
        setattr(student, field, value)

    try:
        db.session.commit()
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error updating student contact profile for {student.id}: {e}")
        return jsonify({"status": "error", "message": f"Failed to update profile: {str(e)}"}), 500

    log_audit(student.id, "Update Profile", "Updated student contact details via mobile API.")
    return _build_profile_response(False, "Profile updated successfully!")

# --- BOOK LOAN RENEWAL REQUEST ENDPOINT ---

@api_bp.route('/student/renew-loan', methods=['POST'])
@limiter.limit("30 per minute")
def api_renew_loan():
    """
    Submits a book loan renewal request by student for librarian approval.
    Enforces all institutional guardrails (max 1 renewal, non-overdue, 1-180 days).
    """
    data = request.get_json() or {}
    student_id = data.get('student_id')
    loan_id = data.get('loan_id')
    book_id = data.get('book_id')
    raw_days = data.get('requested_days')

    if not student_id:
        return jsonify({"status": "error", "message": "Student ID is required."}), 400

    student = Student.query.get(student_id)
    if not student:
        return jsonify({"status": "error", "message": "Student record not found."}), 404

    # Validate requested extension duration (1 to 180 days)
    try:
        requested_days = int(raw_days)
    except (TypeError, ValueError):
        return jsonify({"status": "error", "message": "Requested extension days must be a valid integer between 1 and 180."}), 400

    if requested_days < 1 or requested_days > 180:
        return jsonify({"status": "error", "message": "Requested extension days must be between 1 and 180 days."}), 400

    # Locate active loan record
    loan = None
    if loan_id:
        loan = IssueRecord.query.get(loan_id)
        if loan and (loan.student_id != student_id or loan.action != 'Issue'):
            loan = None

    if not loan and book_id:
        loan = IssueRecord.query.filter_by(student_id=student_id, book_id=book_id, action='Issue').order_by(IssueRecord.timestamp.desc()).first()

    if not loan:
        return jsonify({"status": "error", "message": "No active loan record found for this book."}), 404

    # Verify student is currently holding this book (issues > returns)
    issues_count = IssueRecord.query.filter_by(student_id=student_id, book_id=loan.book_id, action='Issue').count()
    returns_count = IssueRecord.query.filter_by(student_id=student_id, book_id=loan.book_id, action='Return').count()
    if issues_count <= returns_count:
        return jsonify({"status": "error", "message": "This book has already been returned and cannot be renewed."}), 400

    # Calculate current due date
    current_due_date = getattr(loan, 'due_date', None) or (loan.timestamp + datetime.timedelta(days=14))
    now = datetime.datetime.now()

    # Guardrail 1: Reject if already overdue
    if now > current_due_date:
        return jsonify({
            "status": "error",
            "message": "Overdue books cannot be renewed. Please visit the library counter."
        }), 400

    # Guardrail 2: Reject if renewal limit reached (max 1 renewal)
    renewal_count = getattr(loan, 'renewal_count', 0) or 0
    if renewal_count >= 1:
        return jsonify({
            "status": "error",
            "message": "Renewal limit reached (maximum 1 renewal per issued book)."
        }), 400

    # Guardrail 3: Reject if a pending renewal request already exists
    pending_request = RenewalRequest.query.filter_by(loan_id=loan.id, status='pending').first()
    if pending_request:
        return jsonify({
            "status": "error",
            "message": "A renewal request is already pending librarian approval."
        }), 400

    # Compute proposed new return date
    proposed_due_date = current_due_date + datetime.timedelta(days=requested_days)

    try:
        new_renewal = RenewalRequest(
            loan_id=loan.id,
            student_id=student_id,
            book_id=loan.book_id,
            requested_days=requested_days,
            current_due_date=current_due_date,
            proposed_due_date=proposed_due_date,
            status='pending',
            created_at=datetime.datetime.utcnow()
        )
        db.session.add(new_renewal)
        db.session.commit()

        log_audit(student_id, "Loan Renewal Requested", f"Requested {requested_days} days extension for book {loan.book_id} (Loan #{loan.id}).")

        return jsonify({
            "status": "success",
            "message": f"Renewal request for +{requested_days} days submitted successfully.",
            "renewal": new_renewal.to_dict(),
            "renewal_request": new_renewal.to_dict()
        }), 201

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error submitting loan renewal: {e}")
        return jsonify({"status": "error", "message": f"Failed to submit renewal request: {str(e)}"}), 500

# --- NOTIFICATION ENGINE ENDPOINTS ---

@api_bp.route('/student/notifications/<student_id>', methods=['GET'])
@api_bp.route('/notifications/<student_id>', methods=['GET'])
def api_get_notifications(student_id):
    """
    Returns personalized student notifications, grouped by Today, Yesterday, Earlier.
    """
    lookup_sid = str(student_id).strip()
    student = Student.query.filter(
        func.lower(func.trim(Student.id)) == func.lower(lookup_sid)
    ).first()
    if not student:
        return jsonify({"status": "error", "message": "Student not found"}), 404
    canonical_sid = student.id

    try:
        ensure_initial_notifications(canonical_sid)
    except Exception as e:
        print(f"Error ensuring notifications: {e}")

    rows = Notification.query.filter(
        func.lower(func.trim(Notification.student_id)) == func.lower(canonical_sid)
    ).order_by(Notification.created_at.desc()).all()

    now_utc = datetime.datetime.utcnow().replace(tzinfo=datetime.timezone.utc)
    now_ist = now_utc.astimezone(IST_TZ)
    today_ist = now_ist.date()
    yesterday_ist = today_ist - datetime.timedelta(days=1)

    notifications_list = []
    unread_count = 0

    for n in rows:
        if not n.is_read:
            unread_count += 1

        created_raw = n.created_at or now_utc.replace(tzinfo=None)
        created_utc = (
            created_raw.replace(tzinfo=datetime.timezone.utc)
            if created_raw.tzinfo is None
            else created_raw.astimezone(datetime.timezone.utc)
        )
        created_ist = created_utc.astimezone(IST_TZ)
        created_date = created_ist.date()
        clock_str = created_ist.strftime('%I:%M %p').lstrip('0')

        if created_date == today_ist:
            group = 'Today'
            diff_sec = max(0, (now_utc - created_utc).total_seconds())
            if diff_sec < 60:
                time_str = "Just now"
            elif diff_sec < 3600:
                time_str = f"{max(1, int(diff_sec // 60))}m ago"
            else:
                time_str = clock_str
        elif created_date == yesterday_ist:
            group = 'Yesterday'
            time_str = f"Yesterday, {clock_str}"
        else:
            group = 'Earlier'
            time_str = created_ist.strftime('%b %d')

        meta = {}
        if n.meta_json:
            try:
                meta = json.loads(n.meta_json)
            except Exception:
                meta = {}

        notifications_list.append({
            "id": str(n.id),
            "type": n.type,
            "title": n.title,
            "desc": n.body,
            "time": time_str,
            "group": group,
            "unread": not n.is_read,
            "channel_id": n.channel_id,
            "created_at": _to_utc_iso(created_utc),
            "created_at_ist": _to_ist_iso(created_utc),
            "data": meta,
            "target": meta.get("route")
        })

    return jsonify({
        "status": "success",
        "unread_count": unread_count,
        "notifications": notifications_list
    }), 200

@api_bp.route('/student/notifications/mark-read', methods=['POST'])
def api_mark_notification_read():
    data = request.get_json() or {}
    student_id = data.get('student_id')
    notification_id = data.get('notification_id')

    if not student_id or not notification_id:
        return jsonify({"status": "error", "message": "Missing student_id or notification_id"}), 400

    notif = Notification.query.filter_by(id=notification_id, student_id=student_id).first()
    if notif:
        notif.is_read = True
        notif.read_at = datetime.datetime.utcnow()
        try:
            db.session.commit()
        except Exception as e:
            db.session.rollback()
            return jsonify({"status": "error", "message": str(e)}), 500

    unread_count = Notification.query.filter_by(student_id=student_id, is_read=False).count()
    return jsonify({
        "status": "success",
        "unread_count": unread_count
    }), 200

@api_bp.route('/student/notifications/mark-all-read', methods=['POST'])
def api_mark_all_notifications_read():
    data = request.get_json() or {}
    student_id = data.get('student_id')

    if not student_id:
        return jsonify({"status": "error", "message": "Missing student_id"}), 400

    try:
        Notification.query.filter_by(student_id=student_id, is_read=False).update({
            "is_read": True,
            "read_at": datetime.datetime.utcnow()
        })
        db.session.commit()
    except Exception as e:
        db.session.rollback()
        return jsonify({"status": "error", "message": str(e)}), 500

    return jsonify({
        "status": "success",
        "unread_count": 0
    }), 200

@api_bp.route('/notifications/targeted', methods=['POST'])
def api_targeted_notification():
    data = request.get_json() or {}
    notif_type = data.get('type', 'notice')
    title = data.get('title')
    body = data.get('body')
    dept = data.get('dept')
    semester = data.get('semester')

    if not title or not body:
        return jsonify({"status": "error", "message": "title and body are required"}), 400

    query = Student.query
    if dept:
        query = query.filter_by(dept=dept)
    if semester:
        try:
            query = query.filter_by(semester=int(semester))
        except Exception:
            pass

    target_students = query.all()
    count = 0
    chip_text = f"{dept or 'General'} · Sem {semester or 'All'}"
    for stu in target_students:
        create_notification(
            student_id=stu.id,
            notif_type=notif_type,
            title=title,
            body=body,
            channel_id='updates',
            meta={"department": dept, "semester": semester, "chipText": chip_text}
        )
        count += 1

    return jsonify({
        "status": "success",
        "message": f"Sent targeted notification to {count} students",
        "count": count
    }), 200

@api_bp.route('/notifications/broadcast', methods=['POST'])
def api_broadcast_notification():
    data = request.get_json() or {}
    title = data.get('title')
    body = data.get('body')
    important = data.get('important', False)

    if not title or not body:
        return jsonify({"status": "error", "message": "title and body are required"}), 400

    count = notify_broadcast(title, body, important=important)
    return jsonify({
        "status": "success",
        "message": f"Broadcast sent to {count} students",
        "count": count
    }), 200

@api_bp.route('/register-device', methods=['POST'])
@api_bp.route('/register_device', methods=['POST'])
def api_register_device():
    """
    Registers or reassigns an Expo push notification token for a student device.
    Supports auto-reassignment if a different student logs into the same physical device.
    """
    data = request.get_json() or {}
    student_id = data.get('student_id')
    token = data.get('token')
    platform = data.get('platform', 'android')

    if not student_id or not token:
        return jsonify({"status": "error", "message": "Missing student_id or token"}), 400

    raw_sid = str(student_id).strip()
    token = str(token).strip()
    if not raw_sid or not (token.startswith("ExponentPushToken[") or token.startswith("ExpoPushToken[")):
        return jsonify({"status": "error", "message": "Invalid student_id or Expo push token format"}), 400

    try:
        student = Student.query.filter(
            func.lower(func.trim(Student.id)) == func.lower(raw_sid)
        ).first()
        canonical_sid = student.id if student else raw_sid

        now = datetime.datetime.utcnow()
        device = DeviceToken.query.filter(func.lower(func.trim(DeviceToken.token)) == func.lower(token)).first()
        if device:
            device.student_id = canonical_sid
            device.platform = platform or 'android'
            device.is_active = True
            device.updated_at = now
        else:
            device = DeviceToken(
                student_id=canonical_sid,
                token=token,
                platform=platform or 'android',
                is_active=True,
                created_at=now,
                updated_at=now
            )
            db.session.add(device)

        db.session.commit()

        return jsonify({
            "status": "success",
            "message": "Device token registered successfully",
            "device": device.to_dict()
        }), 200

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error registering device token: {e}")
        return jsonify({"status": "error", "message": str(e)}), 500

@api_bp.route('/unregister-device', methods=['POST'])
@api_bp.route('/unregister_device', methods=['POST'])
def api_unregister_device():
    """
    Deactivates an Expo push token (e.g. on user logout).
    """
    data = request.get_json() or {}
    token = data.get('token')

    if not token:
        return jsonify({"status": "error", "message": "Missing token"}), 400

    token = str(token).strip()
    try:
        device = DeviceToken.query.filter(func.lower(func.trim(DeviceToken.token)) == func.lower(token)).first()
        if device:
            device.is_active = False
            device.updated_at = datetime.datetime.utcnow()
            db.session.commit()
            return jsonify({"status": "success", "message": "Device unregistered successfully"}), 200
        return jsonify({"status": "success", "message": "Token not found, already inactive"}), 200

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Error unregistering device token: {e}")
        return jsonify({"status": "error", "message": str(e)}), 500

@api_bp.route('/notifications/test-push', methods=['POST'])
def api_test_push_notification():
    """
    Sends an immediate test push notification to verify connectivity.
    Surfaces detailed diagnostics about registered device tokens and Expo API tickets.
    """
    data = request.get_json() or {}
    student_id = data.get('student_id')

    if not student_id:
        return jsonify({"status": "error", "message": "Missing student_id"}), 400

    student_id = str(student_id).strip()
    all_devices = DeviceToken.query.filter(
        func.lower(DeviceToken.student_id) == func.lower(student_id)
    ).all()
    active_devices = [d for d in all_devices if d.is_active]

    current_app.logger.info(
        f"[Test Push] Student {student_id}: {len(all_devices)} total device(s) in registry, {len(active_devices)} active."
    )

    result = send_expo_push(
        student_id=student_id,
        title="🔔 TCEA Library Connected",
        body="Active — Due notices and library alerts are connected.",
        data={"screen": "Notifications", "route": "Notifications"},
        channel_id="tcea-library-alerts"
    )

    current_app.logger.info(f"[Test Push] Result for {student_id}: {result}")

    return jsonify({
        "status": "success",
        "student_id": student_id,
        "device_summary": {
            "total_registered": len(all_devices),
            "active_registered": len(active_devices),
            "tokens": [d.token for d in active_devices],
            "inactive_tokens": [d.token for d in all_devices if not d.is_active]
        },
        "result": result
    }), 200

DEFAULT_CRON_SECRET = "qrblms-library-cron-secret-2026"

@api_bp.route('/cron/daily-notifications', methods=['GET', 'POST'])
@limiter.exempt
def api_cron_daily_notifications():
    """
    Cron trigger for automated daily library push notifications.
    Supports GET for status check and POST (protected by X-Cron-Secret or Authorization Bearer)
    to execute daily advance due reminders and overdue alerts.
    """
    if request.method == 'GET':
        return jsonify({
            "status": "ok",
            "message": "Daily notifications cron endpoint is active. Use POST with X-Cron-Secret or Bearer token to execute.",
            "timestamp": _to_utc_iso(datetime.datetime.utcnow())
        }), 200

    configured_secret = (os.environ.get('CRON_SECRET') or DEFAULT_CRON_SECRET).strip()

    header_secret = request.headers.get('X-Cron-Secret', '').strip()
    auth_header = request.headers.get('Authorization', '').strip()
    bearer_token = auth_header[7:].strip() if auth_header.startswith("Bearer ") else ""

    provided_secret = header_secret or bearer_token

    if not provided_secret or provided_secret != configured_secret:
        return jsonify({
            "status": "error",
            "message": "Unauthorized: Invalid or missing cron secret"
        }), 401

    try:
        from scripts.daily_notifications import run_daily_notifications
        summary = run_daily_notifications()
        return jsonify({
            "status": "success",
            "message": "Daily notifications executed successfully",
            "summary": summary
        }), 200
    except Exception as e:
        current_app.logger.error(f"Error executing daily notifications cron: {e}")
        return jsonify({
            "status": "error",
            "message": str(e)
        }), 500

@api_bp.route('/books/catalog/<student_id>', methods=['GET'])
def api_catalog(student_id):
    """Returns inventory automatically filtered by the student's demographics."""
    student = Student.query.get(student_id)
    if not student:
        return jsonify({"message": "Student not found"}), 404

    q = (request.args.get('q') or request.args.get('search') or '').strip()
    books_query = Book.query.filter_by(dept=student.dept, semester=str(student.semester))
    if q:
        escaped_q = escape_like_pattern(q)
        like_pattern = f"%{escaped_q}%"
        books_query = books_query.filter(
            Book.title.ilike(like_pattern, escape="\\")
            | Book.author.ilike(like_pattern, escape="\\")
            | Book.id.ilike(like_pattern, escape="\\")
        )

    books = books_query.all()
    catalog = []
    for b in books:
        catalog.append({
            "book_id": b.id,
            "title": b.title,
            "author": b.author,
            "is_in_stock": b.available > 0
        })
    return jsonify({"books": catalog}), 200

@api_bp.route('/student/history/<student_id>', methods=['GET'])
def api_history(student_id):
    """Returns vault of returned books."""
    student = Student.query.get(student_id)
    if not student:
        return jsonify({"message": "Student not found"}), 404

    return_records = IssueRecord.query.filter_by(student_id=student_id, action='Return').order_by(IssueRecord.timestamp.desc()).all()
    history = []
    book_ids = list({r.book_id for r in return_records})
    books_map = {b.id: b for b in Book.query.filter(Book.id.in_(book_ids)).all()} if book_ids else {}

    for r in return_records:
        b = books_map.get(r.book_id)
        last_issue = IssueRecord.query.filter_by(student_id=student_id, book_id=r.book_id, action='Issue').filter(IssueRecord.timestamp <= r.timestamp).order_by(IssueRecord.timestamp.desc()).first()
        issue_date_str = last_issue.timestamp.strftime('%Y-%m-%d') if last_issue else 'N/A'
        return_date_str = r.timestamp.strftime('%Y-%m-%d')

        history.append({
            "issue_id": r.id,
            "book_id": r.book_id,
            "book_name": b.title if b else "Unknown Book",
            "title": b.title if b else "Unknown Book",
            "author": b.author if b else "Unknown Author",
            "issue_date": issue_date_str,
            "return_date": return_date_str,
            "fine_paid": r.fine_paid or 0
        })

    return jsonify({"history": history}), 200

@api_bp.route('/pyq/<student_id>', methods=['GET'])
def api_pyq(student_id):
    """Returns academic papers automatically filtered by student demographics."""
    try:
        student = Student.query.get(student_id)
        if not student:
            return jsonify({"message": "Student not found"}), 404

        # Dynamically check if year column exists in paper table and migrate safely if missing
        from sqlalchemy import text
        has_year_col = True
        try:
            paper_cols = [row[1] for row in db.session.execute(text("PRAGMA table_info(paper)")).fetchall()]
            if 'year' not in paper_cols:
                has_year_col = False
                try:
                    db.session.execute(text("ALTER TABLE paper ADD COLUMN year VARCHAR(10) DEFAULT '2025'"))
                    db.session.commit()
                    has_year_col = True
                except Exception:
                    db.session.rollback()
        except Exception:
            pass

        # Normalize semester representation (e.g. "5", "5th Sem", 5)
        sem_str = str(student.semester) if student.semester is not None else ""
        sem_digits = ''.join(filter(str.isdigit, sem_str))

        query = Paper.query
        if student.course:
            escaped_course = escape_like_pattern(student.course)
            query = query.filter(
                (Paper.course == student.course)
                | Paper.course.ilike(f"%{escaped_course}%", escape="\\")
            )
        if student.dept:
            escaped_dept = escape_like_pattern(student.dept)
            query = query.filter(
                (Paper.dept == student.dept)
                | Paper.dept.ilike(f"%{escaped_dept}%", escape="\\")
            )

        if sem_digits:
            escaped_sem = escape_like_pattern(sem_digits)
            query = query.filter(
                (Paper.semester == sem_str) |
                (Paper.semester == sem_digits) |
                Paper.semester.ilike(f"%{escaped_sem}%", escape="\\")
            )
        elif sem_str:
            query = query.filter_by(semester=sem_str)

        q = (request.args.get('q') or request.args.get('search') or '').strip()
        if q:
            escaped_q = escape_like_pattern(q)
            like_pattern = f"%{escaped_q}%"
            query = query.filter(
                Paper.filename.ilike(like_pattern, escape="\\")
                | Paper.dept.ilike(like_pattern, escape="\\")
                | Paper.course.ilike(like_pattern, escape="\\")
            )

        papers = query.all()
        pyqs = []
        for p in papers:
            year_val = "2025"
            if has_year_col:
                raw_yr = getattr(p, 'year', None)
                if raw_yr and str(raw_yr).strip():
                    year_val = str(raw_yr).strip()

            pyqs.append({
                "paper_id": p.id,
                "title": p.filename or "Question Paper",
                "subject": f"{p.dept or 'General'} Sem {p.semester or ''}".strip(),
                "year": year_val,
                "pdf_url": f"/static/uploads/{p.filename}" if p.filename else ""
            })

        return jsonify({"pyqs": pyqs}), 200

    except Exception as e:
        current_app.logger.error(f"api_pyq error: {e}")
        db.session.rollback()
        # Fallback safe query using raw SQL if ORM has mapping or schema mismatch
        try:
            from sqlalchemy import text
            rows = db.session.execute(
                text("SELECT id, course, dept, semester, filename FROM paper")
            ).fetchall()
            pyqs = []
            for r in rows:
                p_id, p_course, p_dept, p_sem, p_file = r[0], r[1], r[2], r[3], r[4]
                pyqs.append({
                    "paper_id": p_id,
                    "title": p_file or "Question Paper",
                    "subject": f"{p_dept or 'General'} Sem {p_sem or ''}".strip(),
                    "year": "2025",
                    "pdf_url": f"/static/uploads/{p_file}" if p_file else ""
                })
            return jsonify({"pyqs": pyqs}), 200
        except Exception as fallback_e:
            current_app.logger.error(f"api_pyq fallback error: {fallback_e}")
            return jsonify({"pyqs": []}), 200
