import os
import csv
import qrcode
import datetime
from io import StringIO
from flask import Blueprint, render_template, request, redirect, session, url_for, jsonify, flash, make_response, current_app
from werkzeug.utils import secure_filename
from werkzeug.security import generate_password_hash
from models import Book, Student, Paper, IssueRecord, RenewalRequest, Notification, IST_TZ, db, log_audit
from sqlalchemy import func, case
from extensions import limiter, escape_like_pattern, normalize_phone, PHONE_REGEX
from notification_service import (
    notify_issue_book, notify_return_book, notify_new_paper, notify_new_book,
    notify_renewal_approved, notify_renewal_rejected, broadcast_general_notification
)

web_bp = Blueprint('web', __name__)


def _save_qr(prefix, entity_id, payload):
    file_name = f"{prefix}_{entity_id}.png"
    qr_dir = current_app.config['QR_FOLDER']
    os.makedirs(qr_dir, exist_ok=True)
    qrcode.make(payload).save(os.path.join(qr_dir, file_name))
    return file_name


def _delete_qr(prefix, entity_id):
    qr_path = os.path.join(current_app.config['QR_FOLDER'], f"{prefix}_{entity_id}.png")
    if os.path.exists(qr_path):
        os.remove(qr_path)


def _get_pending_renewal_or_error(request_id):
    if session.get('role') != 'librarian':
        if request.is_json:
            return None, (jsonify({'status': 'error', 'message': 'Unauthorized'}), 401)
        flash("Unauthorized access.")
        return None, redirect(url_for('auth.login'))

    req = RenewalRequest.query.get(request_id)
    if not req:
        if request.is_json:
            return None, (jsonify({'status': 'error', 'message': 'Renewal request not found'}), 404)
        flash("Renewal request not found.")
        return None, redirect(url_for('web.lib_dash'))

    if req.status != 'pending':
        msg = f"Request #{request_id} is already {req.status}."
        if request.is_json:
            return None, (jsonify({'status': 'error', 'message': msg}), 400)
        flash(msg)
        return None, redirect(url_for('web.lib_dash'))

    return req, None


@web_bp.route('/scanning')
def scanning(): 
    return render_template('scanning.html')

@web_bp.route('/lib_dash')
def lib_dash():
    if session.get('role') != 'librarian':
        return redirect(url_for('auth.login'))

    book_metrics = db.session.query(
        func.coalesce(func.sum(Book.available), 0),
        func.count(Book.id),
        func.coalesce(func.sum(case((Book.course == 'B.Tech', 1), else_=0)), 0),
        func.coalesce(func.sum(case((Book.course == 'Diploma', 1), else_=0)), 0),
        func.coalesce(func.sum(case((Book.course == 'M.Tech', 1), else_=0)), 0),
    ).one()
    total_physical, total_unique, btech_books, diploma_books, mtech_books = [int(v or 0) for v in book_metrics]

    total_students = Student.query.count()
    total_papers = Paper.query.count()

    now = datetime.datetime.now()
    start_of_month = datetime.datetime(now.year, now.month, 1)

    month_metrics = db.session.query(
        func.coalesce(func.sum(case((IssueRecord.action == 'Issue', 1), else_=0)), 0),
        func.coalesce(func.sum(case((IssueRecord.action == 'Return', 1), else_=0)), 0),
        func.coalesce(func.sum(case((IssueRecord.action == 'Return', func.coalesce(IssueRecord.fine_paid, 0)), else_=0)), 0),
    ).filter(IssueRecord.timestamp >= start_of_month).one()
    issues_this_month, returns_this_month, fines_collected = [int(v or 0) for v in month_metrics]

    # Query loan renewal requests
    renewal_requests = RenewalRequest.query.order_by(RenewalRequest.created_at.desc()).all()
    student_ids = list({r.student_id for r in renewal_requests})
    book_ids = list({r.book_id for r in renewal_requests})
    students_map = {s.id: s for s in Student.query.filter(Student.id.in_(student_ids)).all()} if student_ids else {}
    books_map = {b.id: b for b in Book.query.filter(Book.id.in_(book_ids)).all()} if book_ids else {}

    renewals_data = []
    pending_renewals_count = 0
    for r in renewal_requests:
        if r.status == 'pending':
            pending_renewals_count += 1
        s = students_map.get(r.student_id)
        b = books_map.get(r.book_id)
        renewals_data.append({
            'id': r.id,
            'loan_id': r.loan_id,
            'student_id': r.student_id,
            'student_name': s.name if s else r.student_id,
            'student_dept': f"{s.course} {s.dept} (Sem {s.semester})" if s else "",
            'book_id': r.book_id,
            'book_title': b.title if b else r.book_id,
            'requested_days': r.requested_days,
            'current_due_date': r.current_due_date.strftime('%Y-%m-%d') if r.current_due_date else '',
            'proposed_due_date': r.proposed_due_date.strftime('%Y-%m-%d') if r.proposed_due_date else '',
            'status': r.status,
            'librarian_note': r.librarian_note or '',
            'created_at': r.created_at.strftime('%Y-%m-%d %H:%M') if r.created_at else '',
            'resolved_at': r.resolved_at.strftime('%Y-%m-%d %H:%M') if r.resolved_at else ''
        })

    recent_general_rows = (
        db.session.query(
            Notification.title,
            Notification.body,
            func.max(Notification.created_at).label('sent_at'),
            func.count(Notification.id).label('recipient_count'),
        )
        .filter(Notification.type == 'general')
        .group_by(Notification.meta_json, Notification.title, Notification.body)
        .order_by(func.max(Notification.created_at).desc())
        .limit(5)
        .all()
    )
    recent_general_notifications = []
    for row in recent_general_rows:
        sent_at_str = ''
        if row.sent_at:
            dt_utc = (
                row.sent_at.replace(tzinfo=datetime.timezone.utc)
                if row.sent_at.tzinfo is None
                else row.sent_at.astimezone(datetime.timezone.utc)
            )
            sent_at_str = dt_utc.astimezone(IST_TZ).strftime('%d %b %Y, %I:%M %p IST')
        body_text = (row.body or '').strip()
        snippet = f"{body_text[:110].rstrip()}..." if len(body_text) > 110 else body_text
        recent_general_notifications.append({
            'title': row.title,
            'message_snippet': snippet,
            'sent_at_ist': sent_at_str,
            'recipient_count': row.recipient_count or 0,
        })

    return render_template('lib_dash.html',
                           total_physical=total_physical,
                           total_unique=total_unique,
                           user_count=total_students,
                           paper_count=total_papers,
                           issues_month=issues_this_month,
                           returns_month=returns_this_month,
                           fines_month=fines_collected,
                           btech_books=btech_books,
                           diploma_books=diploma_books,
                           mtech_books=mtech_books,
                           renewals=renewals_data,
                           pending_renewals_count=pending_renewals_count,
                           recent_general_notifications=recent_general_notifications)


@web_bp.route('/librarian/general-notification', methods=['POST'])
def send_general_notification():
    if session.get('role') != 'librarian':
        flash("Unauthorized access.")
        return redirect(url_for('auth.login'))

    title = (request.form.get('title') or '').strip()
    message = (request.form.get('message') or '').strip()

    if not title or not message:
        flash("Error: Both announcement title and message are required.")
        return redirect(url_for('web.lib_dash') + '#generalInfoSection')
    if len(title) > 100:
        flash("Error: Announcement title must be 100 characters or fewer.")
        return redirect(url_for('web.lib_dash') + '#generalInfoSection')
    if len(message) > 500:
        flash("Error: Announcement message must be 500 characters or fewer.")
        return redirect(url_for('web.lib_dash') + '#generalInfoSection')

    try:
        librarian_uid = session.get('uid', 'librarian')
        res = broadcast_general_notification(title, message, sent_by=librarian_uid)
        flash(
            f"General notification sent to {res['students_notified']} students ({res['active_devices']} active devices)."
        )
    except Exception as e:
        db.session.rollback()
        flash(f"Error sending general notification: {e}")
    finally:
        db.session.remove()

    return redirect(url_for('web.lib_dash'))

@web_bp.route('/stu_dash')
def stu_dash():
    sid = session.get('uid')
    if not sid:
        return redirect(url_for('auth.login'))

    student = Student.query.get(sid)
    if not student:
        flash("Student record not found.")
        return redirect(url_for('auth.login'))

    history_records = IssueRecord.query.filter_by(student_id=sid).order_by(IssueRecord.timestamp.desc()).limit(5).all()
    history = []
    
    # Batch fetch books for history
    book_ids = [h.book_id for h in history_records]
    if book_ids:
        books_for_history = {b.id: b for b in Book.query.filter(Book.id.in_(book_ids)).all()}
    else:
        books_for_history = {}
        
    for h in history_records:
        b = books_for_history.get(h.book_id)
        title = b.title if b else "Unknown Book"
        history.append({'title': title, 'action': h.action, 'time': h.timestamp})

    borrowed_books = []

    # Single query across Issue & Return rows avoids per-book latest issue lookups
    student_txs = IssueRecord.query.filter(
        IssueRecord.student_id == sid,
        IssueRecord.action.in_(['Issue', 'Return'])
    ).order_by(IssueRecord.timestamp.desc()).all()

    balance_by_book = {}
    latest_issue_by_book = {}
    for rec in student_txs:
        if rec.action == 'Issue':
            balance_by_book[rec.book_id] = balance_by_book.get(rec.book_id, 0) + 1
            if rec.book_id not in latest_issue_by_book:
                latest_issue_by_book[rec.book_id] = rec
        elif rec.action == 'Return':
            balance_by_book[rec.book_id] = balance_by_book.get(rec.book_id, 0) - 1

    active_book_ids = [bid for bid, bal in balance_by_book.items() if bal > 0 and bid in latest_issue_by_book]
    active_books_map = {b.id: b for b in Book.query.filter(Book.id.in_(active_book_ids)).all()} if active_book_ids else {}
    today = datetime.datetime.now()

    for bid in active_book_ids:
        b = active_books_map.get(bid)
        last_issue = latest_issue_by_book.get(bid)
        if not b or not last_issue:
            continue
        issue_date = last_issue.timestamp
        due_date = getattr(last_issue, 'due_date', None) or (issue_date + datetime.timedelta(days=14))

        is_overdue = False
        fine = 0
        if today > due_date:
            is_overdue = True
            days_late = (today - due_date).days
            fine = days_late * 5

        borrowed_books.append({
            'title': b.title,
            'id': b.id,
            'issue_date': issue_date.strftime('%Y-%m-%d'),
            'due_date': due_date.strftime('%Y-%m-%d'),
            'is_overdue': is_overdue,
            'fine': fine
        })

    available_books = Book.query.filter_by(dept=student.dept, semester=student.semester).all()
    return render_template('stu_dash.html', student=student, books=available_books, history=history, borrowed_books=borrowed_books)


@web_bp.route('/registration')
def registration():
    qr_file = request.args.get('qr_file')
    return render_template('registration.html', qr_file=qr_file)

@web_bp.route('/add_book', methods=['POST'])
def add_book():
    bid = request.form['bid']
    qty = int(request.form['qty'])

    existing_book = Book.query.get(bid)
    file_name = f"book_{bid}.png"

    if existing_book:
        try:
            existing_book.available += qty
            db.session.commit()
            log_audit(session.get('uid'), "Update Book", f"Added {qty} copies to book '{bid}'.")
            flash(f"Update: Book '{bid}' already exists! Added {qty} more copies. Total stock is now {existing_book.available}.")
        except Exception as e:
            db.session.rollback()
            flash(f"Error updating book: {e}")
        finally:
            db.session.remove()
    else:
        try:
            new_book = Book(id=bid, title=request.form['title'], author=request.form['author'],
                            course=request.form.get('course'), dept=request.form.get('dept'),
                            semester=request.form.get('sem'), available=qty)
            db.session.add(new_book)
            db.session.commit()
            try:
                notify_new_book(new_book)
            except Exception as notif_err:
                print(f"Error notifying new book: {notif_err}")
            log_audit(session.get('uid'), "Add Book", f"Registered new book '{bid}' with {qty} copies.")

            _save_qr("book", bid, f"BOOK:{bid}")
            flash(f"Success! New book '{bid}' registered and QR code generated.")
        except Exception as e:
            db.session.rollback()
            flash(f"Error registering new book: {e}")
        finally:
            db.session.remove()

    return redirect(url_for('web.registration', qr_file=file_name))

@web_bp.route('/download_csv_template')
def download_csv_template():
    if session.get('role') != 'librarian':
        flash("Unauthorized access.")
        return redirect(url_for('auth.login'))

    si = StringIO()
    cw = csv.writer(si)
    cw.writerow(['Book ID', 'Title', 'Author', 'Course', 'Department', 'Semester', 'Quantity'])
    cw.writerow(['CS-101', 'Python Basics', 'John Doe', 'B.Tech', 'CSE', '1', '10'])

    output = make_response(si.getvalue())
    output.headers["Content-Disposition"] = "attachment; filename=book_upload_template.csv"
    output.headers["Content-type"] = "text/csv"
    return output


@web_bp.route('/bulk_upload_books', methods=['POST'])
def bulk_upload_books():
    if session.get('role') != 'librarian':
        flash("Unauthorized access.")
        return redirect(url_for('auth.login'))

    file = request.files.get('csv_file')
    if not file or file.filename == '':
        flash("No file selected!")
        return redirect(url_for('web.registration'))
    if not file.filename.endswith('.csv'):
        flash("Only CSV files are allowed!")
        return redirect(url_for('web.registration'))

    VALID_RULES = {
        "Diploma": {"max_sem": 6, "depts": ["CST", "ECE", "EE", "ME", "CE"]},
        "B.Tech": {"max_sem": 8, "depts": ["CSE", "ECE", "EE", "ME", "CE", "AIML"]},
        "M.Tech": {"max_sem": 4, "depts": ["Microelectronics and VLSI"]}
    }

    try:
        stream = StringIO(file.stream.read().decode("UTF8"), newline=None)
        csv_reader = csv.reader(stream)
        next(csv_reader, None)

        success_count = 0
        error_messages = []
        parsed_rows = []
        row_number = 1

        for row in csv_reader:
            row_number += 1
            if len(row) < 7:
                error_messages.append(f"Row {row_number}: Missing columns.")
                continue

            bid, title, author, course, dept, sem_str, qty_str = [item.strip() for item in row[:7]]

            try:
                sem = int(sem_str)
                qty = int(qty_str)
            except ValueError:
                error_messages.append(f"Row {row_number}: Semester & Quantity must be numbers.")
                continue

            if course not in VALID_RULES:
                error_messages.append(f"Row {row_number}: Invalid Course '{course}'.")
                continue
            if dept not in VALID_RULES[course]["depts"]:
                error_messages.append(f"Row {row_number}: Dept '{dept}' invalid for {course}.")
                continue
            if sem < 1 or sem > VALID_RULES[course]["max_sem"]:
                error_messages.append(f"Row {row_number}: Semester {sem} invalid for {course}.")
                continue

            parsed_rows.append((bid, title, author, course, dept, sem, qty))

        candidate_bids = list({row[0] for row in parsed_rows})
        existing_books_map = {
            b.id: b for b in Book.query.filter(Book.id.in_(candidate_bids)).all()
        } if candidate_bids else {}

        for bid, title, author, course, dept, sem, qty in parsed_rows:
            existing_book = existing_books_map.get(bid)
            if existing_book:
                existing_book.available += qty
            else:
                new_book = Book(id=bid, title=title, author=author, course=course,
                                dept=dept, semester=str(sem), available=qty)
                db.session.add(new_book)
                existing_books_map[bid] = new_book

            _save_qr("book", bid, f"BOOK:{bid}")
            success_count += 1

        db.session.commit()

        if error_messages:
            display_errors = " | ".join(error_messages[:3])
            if len(error_messages) > 3:
                display_errors += f" ...and {len(error_messages) - 3} more."
            flash(f"Error: Uploaded {success_count} books, but found issues: {display_errors}")
        else:
            flash(f"Success All {success_count} books uploaded and QR codes generated perfectly!")

    except Exception as e:
        db.session.rollback()
        print(f"CSV UPLOAD ERROR: {e}")
        flash("Error: Failed processing the CSV file. Please check the format.")
    finally:
        db.session.remove()
    return redirect(url_for('web.registration'))

@web_bp.route('/add_student', methods=['POST'])
def add_student():
    sid = request.form['sid']
    existing_student = Student.query.get(sid)
    if existing_student:
        flash(f"Error:Student with '{sid}' Roll Number already exists in the system!")
        return redirect(url_for('web.registration'))

    hashed_password = generate_password_hash(sid)
    new_stu = Student(id=sid, name=request.form['name'], course=request.form.get('course'), email=request.form.get('email'), dept=request.form['dept'],
                      semester=request.form['sem'], password=hashed_password)
    file_name = None
    try:
        db.session.add(new_stu)
        db.session.commit()
        file_name = _save_qr("student", sid, f"STUDENT:{sid}")
    except Exception as e:
        db.session.rollback()
        flash(f"Error registering student: {e}")
        return redirect(url_for('web.registration'))
    finally:
        db.session.remove()
    return redirect(url_for('web.registration', qr_file=file_name))

def _handle_issue_transaction(book, student, currently_holding, force_issue):
    if currently_holding:
        return jsonify({"status": "error", "message": f"{student.name} already holds this book!"})

    if not force_issue:
        if book.dept != student.dept or book.semester != str(student.semester) or book.course != student.course:
            return jsonify({
                "status": "warning",
                "message": f"Mismatch Detected: Book is {book.course} {book.dept} (Sem {book.semester}), but {student.name} is {student.course} {student.dept} (Sem {student.semester})."
            })

    if book.available <= 0:
        return jsonify({"status": "error", "message": "Book is Out of Stock!"})

    book.available -= 1
    issue_now = datetime.datetime.now()
    new_rec = IssueRecord(
        book_id=book.id,
        student_id=student.id,
        action='Issue',
        timestamp=issue_now,
        due_date=issue_now + datetime.timedelta(days=14),
        renewal_count=0
    )
    db.session.add(new_rec)
    db.session.commit()
    try:
        notify_issue_book(student.id, book)
    except Exception as notif_err:
        print(f"Error notifying book issue: {notif_err}")
    return jsonify({"status": "success", "message": f"Issued to {student.name} Successfully!"})


def _handle_return_transaction(book, student, currently_holding, last_issue, fine_status):
    if not currently_holding:
        return jsonify({"status": "error", "message": f"{student.name} does not have this book to return!"})

    if last_issue and last_issue.due_date:
        effective_due = last_issue.due_date
    elif last_issue:
        effective_due = last_issue.timestamp + datetime.timedelta(days=14)
    else:
        effective_due = datetime.datetime.now()

    today = datetime.datetime.now()
    fine_amount = 0
    days_late = 0

    if today > effective_due:
        days_late = (today - effective_due).days
        fine_amount = days_late * 5

    if fine_amount > 0 and not fine_status:
        return jsonify({
            "status": "payment_required",
            "fine_amount": fine_amount,
            "days_late": days_late,
            "book_title": book.title,
            "student_name": student.name
        })

    actual_fine_paid = fine_amount if fine_status == 'pay' else 0
    book.available += 1
    new_rec = IssueRecord(book_id=book.id, student_id=student.id, action='Return', fine_paid=actual_fine_paid)
    db.session.add(new_rec)

    pending_renewals = RenewalRequest.query.filter_by(student_id=student.id, book_id=book.id, status='pending').all()
    for pr in pending_renewals:
        pr.status = 'cancelled'
        pr.librarian_note = 'Auto-cancelled upon book return'
        pr.resolved_at = datetime.datetime.now()

    db.session.commit()
    try:
        notify_return_book(student.id, book, fine_paid=actual_fine_paid)
    except Exception as notif_err:
        print(f"Error notifying book return: {notif_err}")

    msg = f"Returned by {student.name} Successfully!"
    if fine_status == 'pay':
        msg += f" (₹{actual_fine_paid} Fine Collected)"
    elif fine_status == 'waive':
        msg += f" (₹{fine_amount} Fine Waived)"

    return jsonify({"status": "success", "message": msg})


@web_bp.route('/process_transaction', methods=['POST'])
@limiter.limit("30 per minute")
def process_transaction():
    try:
        data = request.get_json() or {}
        bid = data.get('bid')
        sid = data.get('sid')
        action = str(data.get('type')).title()
        force_issue = data.get('force_issue', False)
        fine_status = data.get('fine_status')

        book = Book.query.filter_by(id=bid).first()
        if not book:
            return jsonify({"status": "error", "message": f"Book '{bid}' not found!"})

        student = Student.query.get(sid)
        if not student:
            return jsonify({"status": "error", "message": f"Student '{sid}' not found!"})

        pair_records = IssueRecord.query.filter(
            IssueRecord.student_id == sid,
            IssueRecord.book_id == bid,
            IssueRecord.action.in_(['Issue', 'Return'])
        ).order_by(IssueRecord.timestamp.desc()).all()

        issues = 0
        returns = 0
        last_issue = None
        for rec in pair_records:
            if rec.action == 'Issue':
                issues += 1
                if last_issue is None:
                    last_issue = rec
            elif rec.action == 'Return':
                returns += 1

        currently_holding = (issues > returns)

        if action == 'Issue':
            return _handle_issue_transaction(book, student, currently_holding, force_issue)
        if action == 'Return':
            return _handle_return_transaction(book, student, currently_holding, last_issue, fine_status)
        return jsonify({"status": "error", "message": f"Unknown action: {action}"})

    except Exception as e:
        print(f"TRANSACTION ERROR: {str(e)}")
        db.session.rollback()
        return jsonify({"status": "error", "message": f"Backend Error: {str(e)}"})
    finally:
        db.session.remove()

@web_bp.route('/renewals/<int:request_id>/approve', methods=['POST'])
@limiter.limit("30 per minute")
def approve_renewal(request_id):
    req, err_response = _get_pending_renewal_or_error(request_id)
    if err_response is not None:
        return err_response

    loan = IssueRecord.query.get(req.loan_id) if req.loan_id else None
    if not loan:
        loan = IssueRecord.query.filter_by(student_id=req.student_id, book_id=req.book_id, action='Issue').order_by(IssueRecord.timestamp.desc()).first()

    if not loan:
        msg = "Active loan record not found for this request."
        if request.is_json:
            return jsonify({'status': 'error', 'message': msg}), 404
        flash(msg)
        return redirect(url_for('web.lib_dash'))

    try:
        new_due_date = req.proposed_due_date or (loan.due_date + datetime.timedelta(days=req.requested_days) if loan.due_date else loan.timestamp + datetime.timedelta(days=14 + req.requested_days))
        loan.due_date = new_due_date
        loan.renewal_count = (loan.renewal_count or 0) + 1

        req.status = 'approved'
        req.resolved_at = datetime.datetime.now()
        db.session.commit()

        librarian_uid = session.get('uid', 'librarian')
        log_audit(librarian_uid, "Approve Renewal", f"Approved {req.requested_days} days extension for student {req.student_id}, book {req.book_id}. New due date: {new_due_date.strftime('%Y-%m-%d')}.")

        # Send in-app notification to student
        book = Book.query.get(req.book_id)
        try:
            notify_renewal_approved(req.student_id, book, req.requested_days, new_due_date)
        except Exception as notif_err:
            print(f"Error sending renewal approved notification: {notif_err}")

        msg = f"Renewal request #{req.id} approved successfully. Due date extended to {new_due_date.strftime('%Y-%m-%d')}."
        if request.is_json:
            return jsonify({'status': 'success', 'message': msg, 'new_due_date': new_due_date.strftime('%Y-%m-%d')})
        flash(msg)
        return redirect(url_for('web.lib_dash'))
    except Exception as e:
        db.session.rollback()
        msg = f"Error approving renewal: {str(e)}"
        if request.is_json:
            return jsonify({'status': 'error', 'message': msg}), 500
        flash(msg)
        return redirect(url_for('web.lib_dash'))
    finally:
        db.session.remove()

@web_bp.route('/renewals/<int:request_id>/reject', methods=['POST'])
@limiter.limit("30 per minute")
def reject_renewal(request_id):
    req, err_response = _get_pending_renewal_or_error(request_id)
    if err_response is not None:
        return err_response

    if request.is_json:
        data = request.get_json() or {}
        reason = data.get('reason', '').strip()
    else:
        reason = request.form.get('reason', '').strip()

    if not reason:
        reason = "Rejected by librarian"

    try:
        req.status = 'rejected'
        req.librarian_note = reason
        req.resolved_at = datetime.datetime.now()
        db.session.commit()

        librarian_uid = session.get('uid', 'librarian')
        log_audit(librarian_uid, "Reject Renewal", f"Rejected renewal request #{req.id} for student {req.student_id}, book {req.book_id}. Reason: {reason}")

        # Send in-app notification to student
        book = Book.query.get(req.book_id)
        current_due = req.current_due_date
        try:
            notify_renewal_rejected(req.student_id, book, reason, current_due)
        except Exception as notif_err:
            print(f"Error sending renewal rejected notification: {notif_err}")

        msg = f"Renewal request #{req.id} rejected."
        if request.is_json:
            return jsonify({'status': 'success', 'message': msg})
        flash(msg)
        return redirect(url_for('web.lib_dash'))
    except Exception as e:
        db.session.rollback()
        msg = f"Error rejecting renewal: {str(e)}"
        if request.is_json:
            return jsonify({'status': 'error', 'message': msg}), 500
        flash(msg)
        return redirect(url_for('web.lib_dash'))
    finally:
        db.session.remove()

@web_bp.route('/inventory')
def inventory():
    if session.get('role') != 'librarian':
        return redirect(url_for('auth.login'))

    q = (request.args.get('q') or request.args.get('search') or '').strip()
    books_query = Book.query
    students_query = Student.query
    if q:
        like_pattern = f"%{escape_like_pattern(q)}%"
        books_query = books_query.filter(
            Book.id.ilike(like_pattern, escape="\\")
            | Book.title.ilike(like_pattern, escape="\\")
            | Book.author.ilike(like_pattern, escape="\\")
        )
        students_query = students_query.filter(
            Student.id.ilike(like_pattern, escape="\\")
            | Student.name.ilike(like_pattern, escape="\\")
            | Student.dept.ilike(like_pattern, escape="\\")
        )

    books = books_query.all()
    students = students_query.all()
    student_map = {s.id: s.name for s in students}

    # Single IssueRecord query scoped to matched books (avoids redundant subqueries & full-table scans)
    matched_book_ids = [b.id for b in books]
    total_issues_by_book = {}
    total_returns_by_book = {}
    book_active_balances = {}
    book_latest_issues = {}

    if matched_book_ids:
        tx_rows = IssueRecord.query.filter(
            IssueRecord.book_id.in_(matched_book_ids),
            IssueRecord.action.in_(['Issue', 'Return'])
        ).order_by(IssueRecord.timestamp.desc()).all()

        for r in tx_rows:
            if r.action == 'Issue':
                total_issues_by_book[r.book_id] = total_issues_by_book.get(r.book_id, 0) + 1
                balances = book_active_balances.setdefault(r.book_id, {})
                balances[r.student_id] = balances.get(r.student_id, 0) + 1
                book_latest_issues.setdefault(r.book_id, {}).setdefault(r.student_id, []).append(r)
            elif r.action == 'Return':
                total_returns_by_book[r.book_id] = total_returns_by_book.get(r.book_id, 0) + 1
                balances = book_active_balances.setdefault(r.book_id, {})
                balances[r.student_id] = balances.get(r.student_id, 0) - 1

    # Ensure active borrower names still resolve when search filters students out
    missing_borrower_ids = {
        sid
        for balances in book_active_balances.values()
        for sid, bal in balances.items()
        if bal > 0 and sid not in student_map
    }
    if missing_borrower_ids:
        for extra_stu in Student.query.filter(Student.id.in_(missing_borrower_ids)).all():
            student_map[extra_stu.id] = extra_stu.name

    for b in books:
        t_issues = total_issues_by_book.get(b.id, 0)
        t_returns = total_returns_by_book.get(b.id, 0)
        b.issued = t_issues - t_returns
        b.active_issues_list = []

        if b.issued > 0 and b.id in book_active_balances:
            for sid, balance in book_active_balances[b.id].items():
                if balance > 0:
                    student_name = student_map.get(sid, "Unknown Student")
                    issues_for_pair = book_latest_issues.get(b.id, {}).get(sid, [])
                    for i in range(balance):
                        rec = issues_for_pair[i] if i < len(issues_for_pair) else None
                        issue_date = rec.timestamp if rec else datetime.datetime.now()
                        due_date = (getattr(rec, 'due_date', None) if rec else None) or (issue_date + datetime.timedelta(days=14))
                        b.active_issues_list.append({
                            'student_id': sid,
                            'student_name': student_name,
                            'issue_date': issue_date.strftime('%Y-%m-%d'),
                            'due_date': due_date.strftime('%Y-%m-%d')
                        })

    return render_template('inventory.html', books=books, students=students)

@web_bp.route('/update_student', methods=['POST'])
def update_student():
    if session.get('role') != 'librarian':
        return redirect(url_for('auth.login'))

    sid = request.form.get('sid')
    student = Student.query.get(sid)

    if student:
        try:
            student.name = request.form.get('name')
            student.email = request.form.get('email')
            student.course = request.form.get('course')
            student.dept = request.form.get('dept')
            student.semester = request.form.get('sem')
            db.session.commit()
            flash(f"Success! Details for Student {sid} have been updated.")
        except Exception as e:
            db.session.rollback()
            flash(f"Error updating student: {e}")
        finally:
            db.session.remove()
    else:
        flash("Error: Could not find that student.")

    return redirect(url_for('web.inventory'))

@web_bp.route('/delete_book/<bid>')
def delete_book(bid):
    if session.get('role') != 'librarian':
        return redirect(url_for('auth.login'))

    book = Book.query.get(bid)
    if book:
        try:
            db.session.delete(book)
            db.session.commit()
            log_audit(session.get('uid'), "Delete Book", f"Deleted book '{bid}'.")
            _delete_qr("book", bid)
            flash(f"Book '{bid}' deleted successfully!")
        except Exception as e:
            db.session.rollback()
            flash(f"Error deleting book: {e}")
        finally:
            db.session.remove()
    return redirect(url_for('web.inventory'))

@web_bp.route('/delete_student/<sid>')
def delete_student(sid):
    if session.get('role') != 'librarian':
        return redirect(url_for('auth.login'))
    
    student = Student.query.get(sid)
    if student:
        try:
            db.session.delete(student)
            db.session.commit()
            _delete_qr("student", sid)
            flash(f"Student '{sid}' deleted successfully!")
        except Exception as e:
            db.session.rollback()
            flash(f"Error deleting student: {e}")
        finally:
            db.session.remove()
    else:
        flash(f"Error: Student '{sid}' not found.")
    return redirect(url_for('web.inventory'))

@web_bp.route('/update_book', methods=['POST'])
def update_book():
    if session.get('role') != 'librarian':
        return redirect(url_for('auth.login'))

    bid = request.form.get('bid')
    book = Book.query.get(bid)
    if book:
        try:
            book.title = request.form.get('title')
            book.author = request.form.get('author')
            book.course = request.form.get('course')
            book.dept = request.form.get('dept')
            book.semester = request.form.get('sem')
            book.available = int(request.form.get('qty'))
            db.session.commit()
            flash(f"Book '{bid}' updated successfully!")
        except Exception as e:
            db.session.rollback()
            flash(f"Error updating book: {e}")
        finally:
            db.session.remove()

    return redirect(url_for('web.inventory'))

@web_bp.route('/papers')
def papers_page():
    role = session.get('role')
    student_id = session.get('uid')
    current_student = None
    q = (request.args.get('q') or request.args.get('search') or '').strip()

    if role == 'student':
        current_student = Student.query.get(student_id)
        if current_student:
            papers_query = Paper.query.filter_by(
                course=current_student.course,
                dept=current_student.dept,
                semester=str(current_student.semester),
            )
            if q:
                like_pattern = f"%{escape_like_pattern(q)}%"
                papers_query = papers_query.filter(Paper.filename.ilike(like_pattern, escape="\\"))
            papers = papers_query.all()
        else:
            papers = []
    else:
        papers_query = Paper.query
        if q:
            like_pattern = f"%{escape_like_pattern(q)}%"
            papers_query = papers_query.filter(
                Paper.filename.ilike(like_pattern, escape="\\")
                | Paper.dept.ilike(like_pattern, escape="\\")
                | Paper.course.ilike(like_pattern, escape="\\")
            )
        papers = papers_query.all()
    return render_template('paper.html', papers=papers, student=current_student)

@web_bp.route('/upload_paper', methods=['POST'])
def upload_paper():
    file = request.files.get('file')
    course = request.form.get('course') 
    dept = request.form.get('dept')
    sem = request.form.get('sem')
    year = request.form.get('year', '2025')
    if not year or not year.strip():
        year = '2025'
    else:
        year = year.strip()

    if file and file.filename != '':
        try:
            filename = secure_filename(file.filename)
            file.save(os.path.join(current_app.config['UPLOAD_FOLDER'], filename))
            new_paper = Paper(course=course, dept=dept, semester=sem, filename=filename, year=year)
            db.session.add(new_paper)
            db.session.commit()
            try:
                notify_new_paper(new_paper)
            except Exception as notif_err:
                print(f"Error notifying new paper: {notif_err}")
            flash("Paper Uploaded!")
        except Exception as e:
            db.session.rollback()
            flash(f"Error uploading paper: {e}")
        finally:
            db.session.remove()
    return redirect(url_for('web.papers_page'))

@web_bp.route('/delete_paper/<int:paper_id>')
def delete_paper(paper_id):
    if session.get('role') != 'librarian':
        flash("Unauthorized access.")
        return redirect(url_for('auth.login'))

    paper = Paper.query.get(paper_id)
    if paper:
        try:
            file_path = os.path.join(current_app.config['UPLOAD_FOLDER'], paper.filename)
            if os.path.exists(file_path):
                os.remove(file_path)
            db.session.delete(paper)
            db.session.commit()
            flash("Paper deleted successfully!")
        except Exception as e:
            db.session.rollback()
            flash(f"Error deleting paper: {e}")
            print(f"Error removing file from folder: {e}")
        finally:
            db.session.remove()
    else:
        flash("Paper not found.")
    return redirect(url_for('web.papers_page'))

@web_bp.route('/export_report')
def export_report():
    if session.get('role') != 'librarian':
        flash("Unauthorized access.")
        return redirect(url_for('auth.login'))

    q = (request.args.get('q') or request.args.get('search') or '').strip()
    records_query = IssueRecord.query
    if q:
        like_pattern = f"%{escape_like_pattern(q)}%"
        records_query = records_query.filter(
            IssueRecord.book_id.ilike(like_pattern, escape="\\")
            | IssueRecord.student_id.ilike(like_pattern, escape="\\")
            | IssueRecord.action.ilike(like_pattern, escape="\\")
        )
    records = records_query.order_by(IssueRecord.timestamp.desc()).all()
    si = StringIO()
    cw = csv.writer(si)
    cw.writerow(['Transaction ID', 'Book ID', 'Student ID', 'Action', 'Date and Time'])

    for r in records:
        cw.writerow([r.id, r.book_id, r.student_id, r.action, r.timestamp.strftime('%Y-%m-%d %H:%M')])

    output = make_response(si.getvalue())
    output.headers["Content-Disposition"] = "attachment; filename=library_transaction_report.csv"
    output.headers["Content-type"] = "text/csv"
    return output

@web_bp.route('/print_qrs')
def print_qrs():
    if session.get('role') != 'librarian':
        return redirect(url_for('auth.login'))
    books = Book.query.all()
    students = Student.query.all()

    qr_dir = current_app.config['QR_FOLDER']
    valid_books = [b for b in books if os.path.exists(os.path.join(qr_dir, f"book_{b.id}.png"))]
    valid_students = [s for s in students if os.path.exists(os.path.join(qr_dir, f"student_{s.id}.png"))]

    return render_template('print_qrs.html', books=valid_books, students=valid_students)

@web_bp.route('/update_student_profile', methods=['POST'])
def update_student_profile():
    sid = session.get('uid')
    if session.get('role') != 'student' or not sid:
        return redirect(url_for('auth.login'))

    student = Student.query.get(sid)
    if not student:
        flash("Student record not found.")
        return redirect(url_for('auth.login'))

    current_email = (student.email or '').strip()
    current_phone = normalize_phone(student.phone)

    submitted_email = request.form.get('email')
    submitted_phone = request.form.get('phone')

    next_email = submitted_email.strip() if submitted_email is not None else current_email
    next_phone_norm = normalize_phone(submitted_phone) if submitted_phone is not None else current_phone
    if next_phone_norm and not PHONE_REGEX.fullmatch(next_phone_norm):
        flash("Error: Please enter a valid phone number (10-15 digits) or leave blank.")
        return redirect(url_for('web.stu_dash'))
    next_phone = next_phone_norm if next_phone_norm != '' else None

    email_changed = (
        submitted_email is not None
        and next_email.lower() != current_email.lower()
    )
    phone_changed = (
        submitted_phone is not None
        and next_phone_norm != current_phone
    )
    photo_changed = False

    file = request.files.get('profile_pic')
    if file and file.filename != '':
        allowed_extensions = {'.jpg', '.jpeg', '.png'}
        ext = os.path.splitext(file.filename)[1].lower()
        if ext not in allowed_extensions:
            flash("Error: Invalid file type. Only JPG and PNG allowed.")
            return redirect(url_for('web.stu_dash'))
        
        file.seek(0, os.SEEK_END)
        file_length = file.tell()
        file.seek(0, os.SEEK_SET)
        if file_length > 2 * 1024 * 1024:
            flash("Error: File size exceeds 2MB limit.")
            return redirect(url_for('web.stu_dash'))

        try:
            filename = secure_filename(f"student_{sid}_pic{ext}")
            filepath = os.path.join(current_app.config['UPLOAD_FOLDER'], filename)
            file.save(filepath)
            student.profile_pic_url = filename
            photo_changed = True
        except Exception as e:
            flash(f"Error saving profile picture: {e}")
            return redirect(url_for('web.stu_dash'))

    if not (email_changed or phone_changed or photo_changed):
        flash("No changes were made.")
        return redirect(url_for('web.stu_dash'))

    if email_changed:
        student.email = next_email if next_email != '' else None
    if phone_changed:
        student.phone = next_phone

    try:
        db.session.commit()
        log_audit(sid, "Update Profile", "Updated student profile details.")
        flash("Profile updated successfully!")
    except Exception as e:
        db.session.rollback()
        flash(f"Database error updating profile: {e}")
    finally:
        db.session.remove()

    return redirect(url_for('web.stu_dash'))


@web_bp.route('/project-info')
def project_info():
    return render_template('project_info.html')


@web_bp.route('/contact')
def contact_page():
    return render_template('contact.html')


@web_bp.route('/policies')
def policies_page():
    return render_template('policies.html')
