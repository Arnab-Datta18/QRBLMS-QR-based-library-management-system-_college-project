import datetime
from datetime import timedelta
import json
import uuid
import urllib.request
import urllib.error
from sqlalchemy import func
from models import db, Student, Book, IssueRecord, Notification, DeviceToken, log_audit

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"

def _format_book_title(title, max_len=26):
    """Formats and truncates book titles cleanly for concise notification alerts."""
    if not title:
        return "Book"
    t = str(title).strip()
    return f"{t[:max_len].rstrip()}…" if len(t) > max_len else t

def _is_valid_expo_token(token):
    if not token:
        return False
    t = str(token).strip()
    return t.startswith("ExponentPushToken[") or t.startswith("ExpoPushToken[")

def send_expo_push(student_id=None, title="", body="", data=None, channel_id="tcea-library-alerts", student_ids=None, tokens=None):
    """
    Sends native OS push notifications via Expo Push API (https://exp.host/--/api/v2/push/send).
    Supports offline-queueing (ttl=28 days), high-priority native heads-up alerts,
    sound, channels, batching up to 100 tokens, and auto-deactivation of stale tokens (DeviceNotRegistered).
    """
    try:
        resolved_tokens = []
        if tokens is not None:
            resolved_tokens = [str(t).strip() for t in tokens if _is_valid_expo_token(t)]
        elif student_ids:
            s_ids_lower = [str(sid).strip().lower() for sid in student_ids if sid and str(sid).strip()]
            devices = DeviceToken.query.filter(
                func.lower(func.trim(DeviceToken.student_id)).in_(s_ids_lower),
                DeviceToken.is_active == True
            ).all() if s_ids_lower else []
            resolved_tokens = [str(d.token).strip() for d in devices if _is_valid_expo_token(d.token)]
            if not resolved_tokens and s_ids_lower:
                print(f"[Expo Push] No active valid device tokens for batch recipients={len(s_ids_lower)}")
        elif student_id:
            s_id = str(student_id).strip()
            all_devices = DeviceToken.query.filter(
                func.lower(func.trim(DeviceToken.student_id)) == func.lower(s_id)
            ).all()
            active_devices = [d for d in all_devices if d.is_active]
            resolved_tokens = [str(d.token).strip() for d in active_devices if _is_valid_expo_token(d.token)]
            if not resolved_tokens:
                print(
                    f"[Expo Push] No active valid device tokens for student_id={s_id!r} "
                    f"(total_registered={len(all_devices)}, active={len(active_devices)})"
                )

        # Deduplicate tokens
        resolved_tokens = list(dict.fromkeys(resolved_tokens))
        if not resolved_tokens:
            return {
                "status": "no_tokens",
                "delivered": 0,
                "tokens_count": 0,
                "tickets": [],
                "errors": [],
                "stale_tokens": [],
                "message": "No active device tokens found for recipient."
            }

        payload_data = dict(data) if data else {}
        if channel_id and "channelId" not in payload_data:
            payload_data["channelId"] = channel_id

        messages = []
        for tok in resolved_tokens:
            messages.append({
                "to": tok,
                "title": title or "TCEA Library",
                "body": body or "",
                "data": payload_data,
                "sound": "default",
                "priority": "high",
                "channelId": channel_id,
                "badge": 1,
                "ttl": 2419200  # 28 days for offline queuing in FCM
            })

        chunk_size = 100
        delivered_count = 0
        stale_tokens = []
        tickets = []
        errors = []

        for i in range(0, len(messages), chunk_size):
            chunk_messages = messages[i:i + chunk_size]
            chunk_tokens = resolved_tokens[i:i + chunk_size]
            json_bytes = json.dumps(chunk_messages).encode('utf-8')

            req = urllib.request.Request(
                EXPO_PUSH_URL,
                data=json_bytes,
                headers={
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                    "Accept-Encoding": "gzip, deflate"
                },
                method="POST"
            )

            try:
                with urllib.request.urlopen(req, timeout=8) as response:
                    res_body = response.read().decode('utf-8')
                    res_json = json.loads(res_body)
                    top_errors = res_json.get("errors")
                    if top_errors:
                        print(f"[Expo Push] Top-level API errors: {top_errors}")
                        errors.append({
                            "type": "expo_api_error",
                            "errors": top_errors,
                            "tokens": chunk_tokens
                        })
                    data_items = res_json.get("data", [])
                    print(f"[Expo Push] API Response status={getattr(response, 'status', 200)}, tickets={len(data_items)}")
                    for idx, item in enumerate(data_items):
                        tok = chunk_tokens[idx] if idx < len(chunk_tokens) else None
                        item_status = item.get("status")
                        ticket_entry = {
                            "token": tok,
                            "status": item_status,
                            "id": item.get("id"),
                            "message": item.get("message"),
                            "details": item.get("details", {})
                        }

                        if item_status == "ok":
                            delivered_count += 1
                            ticket_entry["delivered"] = True
                            print(f"[Expo Push] Delivered ticket id={item.get('id')} to token={tok}")
                        elif item_status == "error":
                            ticket_entry["delivered"] = False
                            err_details = item.get("details", {})
                            err_name = err_details.get("error") if isinstance(err_details, dict) else None
                            ticket_entry["error"] = err_name
                            print(f"[Expo Push] Ticket error for token={tok}: {err_name} - {item.get('message')}")
                            if err_name == "DeviceNotRegistered" and tok:
                                stale_tokens.append(tok)
                                ticket_entry["marked_stale"] = True

                        tickets.append(ticket_entry)

            except urllib.error.HTTPError as http_err:
                err_content = http_err.read().decode('utf-8') if http_err.fp else ""
                print(f"[Expo Push] HTTP Error {http_err.code}: {err_content}")
                errors.append({
                    "type": "http_error",
                    "code": http_err.code,
                    "content": err_content,
                    "tokens": chunk_tokens
                })
            except Exception as net_err:
                print(f"[Expo Push] Network Error: {net_err}")
                errors.append({
                    "type": "network_error",
                    "message": str(net_err),
                    "tokens": chunk_tokens
                })

        # Automatically deactivate stale tokens
        deactivated_count = 0
        if stale_tokens:
            try:
                deactivated_count = DeviceToken.query.filter(DeviceToken.token.in_(stale_tokens)).update({"is_active": False}, synchronize_session=False)
                db.session.commit()
                print(f"[Expo Push] Deactivated {len(stale_tokens)} stale device token(s).")
            except Exception as e:
                db.session.rollback()
                print(f"[Expo Push] Error deactivating stale tokens: {e}")

        # Update tickets with confirmation of whether token was deactivated in DB
        for t in tickets:
            t["is_stale_deactivated"] = bool(t.get("token") in stale_tokens)

        return {
            "status": "success",
            "delivered": delivered_count,
            "tokens_count": len(resolved_tokens),
            "tickets": tickets,
            "errors": errors,
            "stale_tokens": stale_tokens,
            "deactivated_count": deactivated_count
        }

    except Exception as e:
        print(f"[Expo Push] Dispatcher Exception: {e}")
        return {
            "status": "error",
            "message": str(e),
            "delivered": 0,
            "tokens_count": len(resolved_tokens) if 'resolved_tokens' in locals() else 0,
            "tickets": [],
            "errors": [{"type": "exception", "message": str(e)}],
            "stale_tokens": []
        }

def cleanup_old_notifications():
    try:
        cutoff_date = datetime.datetime.utcnow() - timedelta(days=30)
        deleted_count = Notification.query.filter(Notification.created_at < cutoff_date).delete(synchronize_session=False)
        db.session.commit()
        return deleted_count
    except Exception as e:
        db.session.rollback()
        print(f"Cleanup error: {e}")
        return 0

def get_ist_now():
    """Returns current IST (UTC+05:30) naive datetime for consistent institutional dates."""
    return datetime.datetime.utcnow() + timedelta(hours=5, minutes=30)

def _parse_notification_meta(notif):
    if not notif or not notif.meta_json:
        return {}
    try:
        parsed = json.loads(notif.meta_json)
        return parsed if isinstance(parsed, dict) else {}
    except Exception:
        return {}

def _is_push_already_sent(notif):
    return bool(_parse_notification_meta(notif).get("pushSent"))

def _mark_notification_push_sent(notif):
    if not notif:
        return
    meta = _parse_notification_meta(notif)
    meta["pushSent"] = True
    notif.meta_json = json.dumps(meta)
    try:
        db.session.commit()
    except Exception as e:
        db.session.rollback()
        print(f"Error marking pushSent on notification {notif.id}: {e}")

def find_notification_by_dedup(student_id, dedup_key):
    if not student_id or not dedup_key:
        return None
    s_id = str(student_id).strip()
    clean_dedup = str(dedup_key).strip()
    return Notification.query.filter(
        func.lower(func.trim(Notification.student_id)) == func.lower(s_id),
        func.lower(func.trim(Notification.dedup_key)) == func.lower(clean_dedup)
    ).first()

def build_loan_reminder_specs(canonical_sid, last_issue, book_id, b_title, today, today_str):
    """
    Computes daily advance due reminder (0-2 days) and overdue fine alert specs
    for a single active loan.
    """
    specs = []
    issue_date = last_issue.timestamp
    due_date = getattr(last_issue, 'due_date', None) or (issue_date + datetime.timedelta(days=14))
    due_date_date = due_date.date()
    due_date_str = due_date.strftime('%Y-%m-%d')
    due_date_display = due_date.strftime('%d %b %Y')
    days_until_due = (due_date_date - today).days

    if 0 <= days_until_due <= 2:
        dedup_key = f"due_soon:{last_issue.id}:{due_date_str}:{today_str}"
        if days_until_due == 1:
            title = "⏰ Book Due Tomorrow"
            push_channel_id = "tcea-library-alerts"
        elif days_until_due == 0:
            title = "⏰ Book Due Today"
            push_channel_id = "tcea-library-urgent"
        else:
            title = f"⏰ Due in {days_until_due} Days"
            push_channel_id = "tcea-library-alerts"
        body = f"Due {due_date_display} — '{b_title}'. Return or renew at desk."
        specs.append({
            "notif_type": "due",
            "title": title,
            "body": body,
            "in_app_channel": "updates",
            "push_channel_id": push_channel_id,
            "meta": {
                "dueDate": due_date_display,
                "chipText": f"Due {due_date_display}",
                "route": "Borrowed",
                "bookId": book_id,
            },
            "dedup_key": dedup_key,
            "push_data": {"screen": "Borrowed", "route": "Borrowed", "bookId": book_id},
        })
    elif today > due_date_date:
        overdue_days = (today - due_date_date).days
        pending_fine = overdue_days * 5
        dedup_key = f"overdue:{canonical_sid}:{last_issue.id}:{today_str}"
        title = f"🚨 Book Overdue ({overdue_days}d)"
        body = f"Overdue by {overdue_days}d (Fine ₹{pending_fine}) — '{b_title}'. Return to desk."
        specs.append({
            "notif_type": "overdue",
            "title": title,
            "body": body,
            "in_app_channel": "urgent",
            "push_channel_id": "tcea-library-urgent",
            "meta": {
                "amount": pending_fine,
                "dueDate": due_date_display,
                "chipText": f"Pending fine ₹{pending_fine}",
                "route": "Borrowed",
                "bookId": book_id,
            },
            "dedup_key": dedup_key,
            "push_data": {
                "screen": "Borrowed",
                "route": "Borrowed",
                "bookId": book_id,
                "amount": pending_fine,
            },
        })

    return specs

_UNSET = object()


def dispatch_loan_reminder_notification(
    student_id,
    notif_type,
    title,
    body,
    in_app_channel,
    meta,
    dedup_key,
    push_data,
    push_channel_id="tcea-library-urgent",
    send_push=True,
    existing_notif=_UNSET,
    preloaded_tokens=None,
):
    """
    Ensures an in-app loan reminder exists and sends an Expo push notification
    whenever send_push=True and pushSent is not yet marked True.
    """
    if existing_notif is _UNSET:
        notif = find_notification_by_dedup(student_id, dedup_key)
    else:
        notif = existing_notif

    notif_was_created = False
    if notif is None:
        notif = create_notification(
            student_id=student_id,
            notif_type=notif_type,
            title=title,
            body=body,
            channel_id=in_app_channel,
            meta=meta,
            dedup_key=dedup_key,
            skip_dedup_check=True,
        )
        notif_was_created = notif is not None

    if not send_push or _is_push_already_sent(notif):
        return {
            "notif": notif,
            "created": notif_was_created,
            "triggered": False,
            "delivered": 0,
            "push_result": None,
        }

    push_kwargs = {
        "title": title,
        "body": body,
        "data": push_data,
        "channel_id": push_channel_id,
    }
    if preloaded_tokens is not None:
        push_kwargs["tokens"] = preloaded_tokens
    else:
        push_kwargs["student_id"] = student_id

    push_res = send_expo_push(**push_kwargs)
    delivered = int(push_res.get("delivered", 0) or 0)
    print(
        f"[Reminder Push] student={student_id} dedup={dedup_key} "
        f"status={push_res.get('status')} tokens={push_res.get('tokens_count', 0)} "
        f"delivered={delivered}"
    )
    if delivered > 0 and notif is not None:
        _mark_notification_push_sent(notif)

    return {
        "notif": notif,
        "created": notif_was_created,
        "triggered": True,
        "delivered": delivered,
        "push_result": push_res,
    }

def create_notification(student_id, notif_type, title, body, channel_id='updates', meta=None, dedup_key=None, created_at=None, is_read=False, skip_dedup_check=False):
    """
    Creates a Notification for a student with deduplication support.
    """
    if dedup_key and not skip_dedup_check:
        existing = find_notification_by_dedup(student_id, dedup_key)
        if existing:
            return existing

    meta_json = json.dumps(meta) if meta else None
    notif = Notification(
        student_id=student_id,
        type=notif_type,
        title=title,
        body=body,
        channel_id=channel_id,
        meta_json=meta_json,
        is_read=is_read,
        created_at=created_at or datetime.datetime.utcnow(),
        dedup_key=dedup_key
    )
    db.session.add(notif)
    try:
        db.session.commit()
    except Exception as e:
        db.session.rollback()
        print(f"Error creating notification: {e}")
        return None
    return notif


def _bulk_create_notifications(student_ids, notif_type, title, body, meta=None, channel_id='updates'):
    """Inserts notifications for many students in a single DB transaction."""
    if not student_ids:
        return 0
    meta_json = json.dumps(meta) if meta else None
    now_utc = datetime.datetime.utcnow()
    rows = [
        Notification(
            student_id=sid,
            type=notif_type,
            title=title,
            body=body,
            channel_id=channel_id,
            meta_json=meta_json,
            is_read=False,
            created_at=now_utc,
            dedup_key=None,
        )
        for sid in student_ids
    ]
    try:
        db.session.add_all(rows)
        db.session.commit()
        return len(rows)
    except Exception as e:
        db.session.rollback()
        print(f"Error creating bulk notifications: {e}")
        return 0

def sync_student_loan_notifications(student_id, send_push=True, run_cleanup=True):
    """
    Rule 1: Keeps loan reminders synced for student_id (2-day advance due reminders and
    daily overdue alerts) and dispatches Expo push notifications for any unsent reminder
    (when pushSent != True) so reminders created in-app or prior to login/device registration
    still deliver reliably once an active DeviceToken exists.
    """
    if run_cleanup:
        cleanup_old_notifications()

    raw_sid = str(student_id).strip() if student_id else ""
    student = Student.query.filter(
        func.lower(func.trim(Student.id)) == func.lower(raw_sid)
    ).first() if raw_sid else None
    if not student:
        return {"student_id": raw_sid, "reminders_checked": 0, "push_triggered": 0, "push_delivered": 0}
    canonical_sid = student.id
    norm_sid = canonical_sid.strip().lower()

    # Fetch all Issue/Return rows for this student in one query ordered newest-first
    student_records = IssueRecord.query.filter(
        func.lower(func.trim(IssueRecord.student_id)) == norm_sid,
        IssueRecord.action.in_(['Issue', 'Return'])
    ).order_by(IssueRecord.timestamp.desc()).all()

    balance_by_book = {}
    latest_issue_by_book = {}
    for rec in student_records:
        if rec.action == 'Issue':
            balance_by_book[rec.book_id] = balance_by_book.get(rec.book_id, 0) + 1
            if rec.book_id not in latest_issue_by_book:
                latest_issue_by_book[rec.book_id] = rec
        elif rec.action == 'Return':
            balance_by_book[rec.book_id] = balance_by_book.get(rec.book_id, 0) - 1

    active_book_ids = [bid for bid, bal in balance_by_book.items() if bal > 0 and bid in latest_issue_by_book]
    if not active_book_ids:
        return {
            "student_id": canonical_sid,
            "reminders_checked": 0,
            "push_triggered": 0,
            "push_delivered": 0,
        }

    books_by_id = {b.id: b for b in Book.query.filter(Book.id.in_(active_book_ids)).all()}
    now = get_ist_now()
    today = now.date()
    today_str = today.strftime('%Y-%m-%d')

    all_specs = []
    for bid in active_book_ids:
        b = books_by_id.get(bid)
        if not b:
            continue
        last_issue = latest_issue_by_book[bid]
        b_title = _format_book_title(b.title)
        all_specs.extend(build_loan_reminder_specs(canonical_sid, last_issue, bid, b_title, today, today_str))

    dedup_keys_lower = [s["dedup_key"].strip().lower() for s in all_specs if s.get("dedup_key")]
    existing_by_dedup = {}
    if dedup_keys_lower:
        existing_rows = Notification.query.filter(
            func.lower(func.trim(Notification.student_id)) == norm_sid,
            Notification.dedup_key.isnot(None),
            func.lower(func.trim(Notification.dedup_key)).in_(dedup_keys_lower),
        ).all()
        existing_by_dedup = {
            str(row.dedup_key).strip().lower(): row
            for row in existing_rows
            if row.dedup_key
        }

    needs_push = send_push and any(
        (existing_by_dedup.get(s["dedup_key"].strip().lower()) is None)
        or (not _is_push_already_sent(existing_by_dedup.get(s["dedup_key"].strip().lower())))
        for s in all_specs
    )
    preloaded_tokens = None
    if needs_push:
        active_devices = DeviceToken.query.filter(
            func.lower(func.trim(DeviceToken.student_id)) == norm_sid,
            DeviceToken.is_active == True,
        ).all()
        preloaded_tokens = [str(d.token).strip() for d in active_devices if _is_valid_expo_token(d.token)]

    reminders_checked = 0
    push_triggered = 0
    push_delivered = 0

    for spec in all_specs:
        reminders_checked += 1
        dkey_norm = spec["dedup_key"].strip().lower()
        res = dispatch_loan_reminder_notification(
            student_id=canonical_sid,
            notif_type=spec["notif_type"],
            title=spec["title"],
            body=spec["body"],
            in_app_channel=spec["in_app_channel"],
            meta=spec["meta"],
            dedup_key=spec["dedup_key"],
            push_data=spec["push_data"],
            push_channel_id=spec["push_channel_id"],
            send_push=send_push,
            existing_notif=existing_by_dedup.get(dkey_norm),
            preloaded_tokens=preloaded_tokens,
        )
        if res["triggered"]:
            push_triggered += 1
            push_delivered += res["delivered"]

    return {
        "student_id": canonical_sid,
        "reminders_checked": reminders_checked,
        "push_triggered": push_triggered,
        "push_delivered": push_delivered,
    }

def sync_student_loan_notifications_if_past_cutoff(student_id, cutoff_hour=9, send_push=True):
    """
    IST time-gated fallback for student dashboard sync:
    Executes only when current IST hour >= cutoff_hour (09:00 AM IST by default)
    so pre-dawn / early-morning dashboard opens never send reminders before the 8:00 AM IST cron.
    Deduplication + pushSent prevent duplicate rows or duplicate Expo pushes if cron succeeded.
    """
    now_ist = get_ist_now()
    if now_ist.hour < cutoff_hour:
        return {
            "student_id": student_id,
            "skipped": True,
            "reason": "before_cutoff",
            "ist_time": now_ist.strftime("%H:%M:%S"),
            "reminders_checked": 0,
            "push_triggered": 0,
            "push_delivered": 0,
        }
    res = sync_student_loan_notifications(student_id, send_push=send_push, run_cleanup=False)
    res["skipped"] = False
    res["ist_time"] = now_ist.strftime("%H:%M:%S")
    return res

def notify_issue_book(student_id, book):
    """Rule 2a: Digital Issue Receipt"""
    b_title = _format_book_title(book.title if book else "Book")
    due_date = datetime.datetime.now() + datetime.timedelta(days=14)
    due_date_display = due_date.strftime('%d %b %Y')
    title = "📚 Book Issued"
    body = f"Due {due_date_display} — '{b_title}' issued at circulation desk."
    notif = create_notification(
        student_id=student_id,
        notif_type='issued',
        title=title,
        body=body,
        channel_id='updates',
        meta={"dueDate": due_date_display, "chipText": due_date_display, "route": "Borrowed"}
    )
    send_expo_push(
        student_id=student_id,
        title=title,
        body=body,
        data={"screen": "Borrowed", "route": "Borrowed", "bookId": book.id},
        channel_id="tcea-library-alerts"
    )
    return notif

def notify_return_book(student_id, book, fine_paid=0):
    """Rule 2b & 2c: Digital Return Receipt and Fine Added"""
    b_title = _format_book_title(book.title if book else "Book")
    today_display = datetime.datetime.now().strftime('%d %b %Y')
    if fine_paid > 0:
        title = "💸 Book Returned"
        body = f"Fine ₹{int(fine_paid)} paid — '{b_title}' returned at desk."
    else:
        title = "✅ Book Returned"
        body = f"No dues — '{b_title}' returned at circulation desk."

    notif_return = create_notification(
        student_id=student_id,
        notif_type='returned',
        title=title,
        body=body,
        channel_id='updates',
        meta={"returnedDate": today_display, "chipText": "No dues" if fine_paid == 0 else f"Fine ₹{int(fine_paid)}", "route": "Borrowed"}
    )

    send_expo_push(
        student_id=student_id,
        title=title,
        body=body,
        data={"screen": "Borrowed", "route": "Borrowed", "bookId": book.id},
        channel_id="tcea-library-alerts"
    )

    if fine_paid > 0:
        create_notification(
            student_id=student_id,
            notif_type='fine',
            title="💸 Library Fine Paid",
            body=f"Receipt ₹{int(fine_paid)} — Fine settled for '{b_title}'.",
            channel_id='urgent',
            meta={"amount": int(fine_paid), "chipText": f"+ ₹{int(fine_paid)}", "route": "Borrowed"}
        )

    return notif_return

def notify_new_paper(paper):
    """Rule 3a: Targeted Academic Alert on Question Paper upload"""
    dept = paper.dept
    sem = paper.semester
    query = Student.query
    if dept:
        query = query.filter_by(dept=dept)
    if sem:
        try:
            sem_int = int(sem)
            query = query.filter_by(semester=sem_int)
        except Exception:
            pass
    target_students = query.all()
    if not target_students and dept:
        target_students = Student.query.filter_by(dept=dept).all()

    chip_text = f"{dept or 'CST'} · Sem {sem or '5'}"
    target_ids = [stu.id for stu in target_students]
    title = "📄 New PYQ Available"
    body = f"{dept or 'CST'} Sem {sem or ''} papers added — Digital Archives."
    count = _bulk_create_notifications(
        student_ids=target_ids,
        notif_type='paper',
        title=title,
        body=body,
        channel_id='updates',
        meta={"department": dept, "semester": str(sem), "chipText": chip_text, "route": "Academics"},
    )

    if target_ids:
        send_expo_push(
            student_ids=target_ids,
            title=title,
            body=body,
            data={"screen": "Academics", "route": "Academics"},
            channel_id="tcea-library-alerts"
        )
    return count

def notify_new_book(book):
    """Rule 3b: Targeted Book Arrival Alert on Book addition"""
    dept = book.dept
    target_students = Student.query.filter_by(dept=dept).all() if dept else Student.query.all()
    chip_text = f"{dept or 'CST'} Catalog"
    b_title = _format_book_title(book.title if book else "Book")
    title = "✨ New Library Arrival"
    body = f"New arrival in {dept or 'Library'} — '{b_title}' added to catalog."
    target_ids = [stu.id for stu in target_students]
    count = _bulk_create_notifications(
        student_ids=target_ids,
        notif_type='book',
        title=title,
        body=body,
        channel_id='updates',
        meta={"chipText": chip_text, "route": "Borrowed"},
    )

    if target_ids:
        send_expo_push(
            student_ids=target_ids,
            title=title,
            body=body,
            data={"screen": "Borrowed", "route": "Borrowed", "bookId": getattr(book, 'id', None)},
            channel_id="tcea-library-alerts"
        )
    return count

def notify_password_changed(student_id):
    """Rule 4: Account Security Alert"""
    title = "🔐 Password Updated"
    body = "Portal password was updated. Contact desk if unauthorized."
    return create_notification(
        student_id=student_id,
        notif_type='security',
        title=title,
        body=body,
        channel_id='urgent',
        meta={"chipText": "Security", "route": "Profile"}
    )


def broadcast_general_notification(title, message, sent_by=None):
    """
    Creates an in-app `general` Notification for every registered student,
    dispatches high-priority Expo push alerts (ttl=28 days) to all active
    unique DeviceToken records, and records a single AuditLog entry.
    """
    clean_title = str(title or "").strip()[:100]
    clean_message = str(message or "").strip()[:500]
    if not clean_title or not clean_message:
        raise ValueError("Both title and message are required.")

    sender = str(sent_by or "librarian").strip() or "librarian"
    broadcast_id = uuid.uuid4().hex[:12]
    created_at_utc = datetime.datetime.utcnow()

    meta_payload = {
        "chipText": "General Information",
        "route": "Notifications",
        "screen": "Notifications",
        "sentBy": sender,
        "broadcastId": broadcast_id,
    }
    meta_json = json.dumps(meta_payload)

    students = Student.query.all()
    students_count = len(students)
    if students_count > 0:
        notif_rows = [
            Notification(
                student_id=stu.id,
                type="general",
                title=clean_title,
                body=clean_message,
                channel_id="updates",
                meta_json=meta_json,
                is_read=False,
                created_at=created_at_utc,
                dedup_key=None,
            )
            for stu in students
        ]
        try:
            db.session.add_all(notif_rows)
            db.session.commit()
        except Exception as e:
            db.session.rollback()
            raise RuntimeError(f"Failed to save general notifications: {e}") from e

    active_devices = DeviceToken.query.filter(DeviceToken.is_active == True).all()
    unique_tokens = list(dict.fromkeys(
        str(d.token).strip() for d in active_devices if _is_valid_expo_token(d.token)
    ))

    push_result = (
        send_expo_push(
            tokens=unique_tokens,
            title=clean_title,
            body=clean_message,
            data={
                "screen": "Notifications",
                "route": "Notifications",
                "type": "general",
                "broadcastId": broadcast_id,
            },
            channel_id="tcea-library-alerts",
        )
        if unique_tokens
        else {
            "status": "no_tokens",
            "delivered": 0,
            "tokens_count": 0,
            "tickets": [],
            "errors": [],
            "stale_tokens": [],
        }
    )

    active_devices_count = len(unique_tokens)
    delivered_count = int(push_result.get("delivered", 0) or 0)
    log_audit(
        sender,
        "General Notification",
        f"Broadcast '{clean_title}' to {students_count} student(s) across {active_devices_count} active device(s) (delivered tickets: {delivered_count}).",
    )

    return {
        "success": True,
        "title": clean_title,
        "message": clean_message,
        "students_notified": students_count,
        "active_devices": active_devices_count,
        "delivered": delivered_count,
        "push_result": push_result,
        "broadcast_id": broadcast_id,
    }

def notify_renewal_approved(student_id, book, requested_days, new_due_date):
    """Notifies student when librarian approves loan renewal"""
    due_str = new_due_date.strftime('%d %b %Y') if isinstance(new_due_date, (datetime.datetime, datetime.date)) else str(new_due_date)
    book_title = book.title if book else "Book"
    b_title = _format_book_title(book_title)
    book_id = book.id if book else ""
    title = "🔄 Loan Renewal Approved"
    body = f"Extended +{requested_days}d (Due {due_str}) — '{b_title}'."
    notif = create_notification(
        student_id=student_id,
        notif_type='renewed',
        title=title,
        body=body,
        channel_id='updates',
        meta={
            "chipText": f"+{requested_days} Days Extended",
            "dueDate": due_str,
            "route": "Borrowed",
            "bookTitle": book_title,
            "bookId": book_id
        }
    )
    send_expo_push(
        student_id=student_id,
        title=title,
        body=body,
        data={"screen": "Borrowed", "route": "Borrowed", "bookId": book_id},
        channel_id="tcea-library-alerts"
    )
    return notif

def notify_renewal_rejected(student_id, book, reason, current_due_date):
    """Notifies student when librarian rejects loan renewal"""
    due_str = current_due_date.strftime('%d %b %Y') if isinstance(current_due_date, (datetime.datetime, datetime.date)) else str(current_due_date)
    book_title = book.title if book else "Book"
    b_title = _format_book_title(book_title)
    book_id = book.id if book else ""
    title = "⚠️ Renewal Request Declined"
    reason_clean = f" ({reason[:16].rstrip()}…)" if reason and len(reason) > 18 else (f" ({reason})" if reason else "")
    body = f"Due {due_str} — '{b_title}' renewal declined{reason_clean}."
    notif = create_notification(
        student_id=student_id,
        notif_type='notice',
        title=title,
        body=body,
        channel_id='updates',
        meta={
            "chipText": "Renewal Declined",
            "dueDate": due_str,
            "route": "Borrowed",
            "bookTitle": book_title,
            "bookId": book_id,
            "reason": reason or ""
        }
    )
    send_expo_push(
        student_id=student_id,
        title=title,
        body=body,
        data={"screen": "Borrowed", "route": "Borrowed", "bookId": book_id},
        channel_id="tcea-library-alerts"
    )
    return notif

def ensure_initial_notifications(student_id):
    """
    Rule 6: Smart Initial Seed for Existing Demo Student.
    Seeds rich notifications across Today, Yesterday, and Earlier if none exist.
    """
    if Notification.query.filter_by(student_id=student_id).count() > 0:
        return

    student = Student.query.get(student_id)
    dept = (student.dept if student else None) or "CST"
    now = datetime.datetime.utcnow()

    initial_items = [
        # --- TODAY ---
        {
            "type": "due",
            "title": "⏰ Return Due Soon",
            "body": "Due in 2 days — 'Clean Architecture'. Return or renew.",
            "channel_id": "updates",
            "meta": {"dueDate": (now + datetime.timedelta(days=2)).strftime('%d %b %Y'), "chipText": "Due in 2 days", "route": "Borrowed"},
            "created_at": now - datetime.timedelta(minutes=10),
            "is_read": False,
        },
        {
            "type": "paper",
            "title": "📄 New PYQ Available",
            "body": f"{dept} Sem 5 papers added — Digital Archives.",
            "channel_id": "updates",
            "meta": {"department": dept, "semester": "5th", "chipText": f"{dept} · 5th Semester", "route": "Academics"},
            "created_at": now - datetime.timedelta(hours=2),
            "is_read": False,
        },
        {
            "type": "issued",
            "title": "📚 Book Issued",
            "body": "Due 01 Nov 2026 — 'Database System Concepts' issued at desk.",
            "channel_id": "updates",
            "meta": {"dueDate": "01 Nov 2026", "chipText": "01 Nov 2026", "route": "Borrowed"},
            "created_at": now - datetime.timedelta(hours=5),
            "is_read": True,
        },
        # --- YESTERDAY ---
        {
            "type": "reserve",
            "title": "📦 Ready for Pickup",
            "body": "Held for 48h at desk — 'Operating System Concepts'.",
            "channel_id": "updates",
            "meta": {"chipText": "Ready at Desk", "route": "Borrowed"},
            "created_at": now - datetime.timedelta(days=1, hours=2),
            "is_read": False,
        },
        {
            "type": "overdue",
            "title": "🚨 Book Overdue (3d)",
            "body": "Overdue by 3d (Fine ₹15) — 'Compilers'. Return to desk.",
            "channel_id": "urgent",
            "meta": {"amount": 15, "chipText": "Pending fine ₹15", "dueDate": "15 Oct 2026", "route": "Borrowed"},
            "created_at": now - datetime.timedelta(days=1, hours=6),
            "is_read": False,
        },
        {
            "type": "renewed",
            "title": "🔄 Loan Renewal Approved",
            "body": "Extended +14d (Due 02 Nov 2026) — 'AI: A Modern Approach'.",
            "channel_id": "updates",
            "meta": {"dueDate": "02 Nov 2026", "chipText": "02 Nov 2026", "route": "Borrowed"},
            "created_at": now - datetime.timedelta(days=1, hours=10),
            "is_read": True,
        },
        # --- EARLIER ---
        {
            "type": "fine",
            "title": "💸 Library Fine Paid",
            "body": "Receipt ₹15 — Fine settled for 'Compilers (CS-1082)'.",
            "channel_id": "urgent",
            "meta": {"amount": 15, "chipText": "+ ₹15", "route": "Borrowed"},
            "created_at": now - datetime.timedelta(days=4),
            "is_read": True,
        },
        {
            "type": "book",
            "title": "✨ New Library Arrival",
            "body": f"New in {dept} — 'Cloud Computing' added to catalog.",
            "channel_id": "updates",
            "meta": {"chipText": f"{dept} Catalog", "route": "Borrowed"},
            "created_at": now - datetime.timedelta(days=7),
            "is_read": True,
        },
        {
            "type": "returned",
            "title": "✅ Book Returned",
            "body": "No dues — 'Modern Operating Systems' returned at desk.",
            "channel_id": "updates",
            "meta": {"chipText": "No dues", "returnedDate": (now - datetime.timedelta(days=10)).strftime('%d %b %Y'), "route": "Borrowed"},
            "created_at": now - datetime.timedelta(days=10),
            "is_read": True,
        },
        {
            "type": "security",
            "title": "🔐 Password Updated",
            "body": "Portal password was updated. Contact desk if unauthorized.",
            "channel_id": "urgent",
            "meta": {"chipText": "Security", "route": "Profile"},
            "created_at": now - datetime.timedelta(days=12),
            "is_read": True,
        },
        {
            "type": "notice",
            "title": "📢 Central Library Notice",
            "body": "Reading hall open until 8:00 PM during mid-term exam week.",
            "channel_id": "updates",
            "meta": {"chipText": "Sent to all students"},
            "created_at": now - datetime.timedelta(days=14),
            "is_read": True,
        },
    ]

    rows = [
        Notification(
            student_id=student_id,
            type=item["type"],
            title=item["title"],
            body=item["body"],
            channel_id=item["channel_id"],
            meta_json=json.dumps(item["meta"]) if item.get("meta") else None,
            is_read=item["is_read"],
            created_at=item["created_at"],
            dedup_key=None,
        )
        for item in initial_items
    ]
    try:
        db.session.add_all(rows)
        db.session.commit()
    except Exception as e:
        db.session.rollback()
        print(f"Error seeding initial notifications: {e}")
