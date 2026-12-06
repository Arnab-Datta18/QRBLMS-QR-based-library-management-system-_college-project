"""
Daily Notification Engine for TCEA Library (QRBLMS).
Scans all active loans across all students, generates advance due reminders (due in 0-2 days)
and high-priority overdue alerts with fine tallies. Dispatches native Expo push notifications
with offline queueing (ttl=28 days) and records deduplicated in-app notification history.

Usage:
    python website/scripts/daily_notifications.py
"""

import sys
import os
import datetime

# Add website directory to sys.path
website_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
if website_dir not in sys.path:
    sys.path.insert(0, website_dir)

from flask import has_app_context
from App import create_app
from models import db, Student, Book, IssueRecord, Notification, DeviceToken, IST_TZ, log_audit
from sqlalchemy import func
from notification_service import (
    _format_book_title,
    _is_valid_expo_token,
    _is_push_already_sent,
    cleanup_old_notifications,
    get_ist_now,
    build_loan_reminder_specs,
    dispatch_loan_reminder_notification,
)


def _execute_daily_notifications_core():
    start_time = get_ist_now()
    print(f"[{start_time.strftime('%Y-%m-%d %H:%M:%S')} IST] Starting daily notification engine...")

    # 1. Cleanup old notifications (older than 30 days)
    deleted_old = cleanup_old_notifications()
    if deleted_old:
        print(f"Cleaned up {deleted_old} notification(s) older than 30 days.")

    today = start_time.date()
    today_str = today.strftime('%Y-%m-%d')

    # 2. Find all active loans across all students (case/whitespace-safe student_id pairing)
    norm_issue_sid = func.lower(func.trim(IssueRecord.student_id))
    issue_counts = db.session.query(
        norm_issue_sid.label('norm_sid'),
        func.max(IssueRecord.student_id).label('student_id'),
        IssueRecord.book_id,
        func.count(IssueRecord.id).label('issue_count')
    ).filter_by(action='Issue').group_by(norm_issue_sid, IssueRecord.book_id).subquery()

    norm_return_sid = func.lower(func.trim(IssueRecord.student_id))
    return_counts = db.session.query(
        norm_return_sid.label('norm_sid'),
        IssueRecord.book_id,
        func.count(IssueRecord.id).label('return_count')
    ).filter_by(action='Return').group_by(norm_return_sid, IssueRecord.book_id).subquery()

    active_loans = db.session.query(
        issue_counts.c.student_id,
        issue_counts.c.book_id,
        Book.title.label('book_title')
    ).outerjoin(
        return_counts,
        (issue_counts.c.norm_sid == return_counts.c.norm_sid) &
        (issue_counts.c.book_id == return_counts.c.book_id)
    ).outerjoin(Book, issue_counts.c.book_id == Book.id).filter(
        func.coalesce(issue_counts.c.issue_count, 0) > func.coalesce(return_counts.c.return_count, 0)
    ).all()

    print(f"Discovered {len(active_loans)} active loan(s) across catalog.")

    # Batch prefetch students, latest issue records, existing dedup notifications, and active device tokens
    raw_norm_sids = {str(stu_id).strip().lower() for stu_id, _, _ in active_loans if stu_id and str(stu_id).strip()}
    students_by_norm = {}
    if raw_norm_sids:
        for stu in Student.query.filter(func.lower(func.trim(Student.id)).in_(raw_norm_sids)).all():
            students_by_norm[stu.id.strip().lower()] = stu

    loan_pairs = []
    processed_students = set()
    for stu_id, book_id, book_title in active_loans:
        raw_sid = str(stu_id).strip() if stu_id else ""
        if not raw_sid:
            continue
        stu = students_by_norm.get(raw_sid.lower())
        canonical_sid = stu.id if stu else raw_sid
        processed_students.add(canonical_sid)
        loan_pairs.append((canonical_sid, canonical_sid.strip().lower(), book_id, book_title))

    active_book_ids = {book_id for _, _, book_id, _ in loan_pairs}
    canonical_norm_sids = {norm_sid for _, norm_sid, _, _ in loan_pairs}
    latest_issue_map = {}
    if active_book_ids and canonical_norm_sids:
        issue_rows = IssueRecord.query.filter(
            func.lower(func.trim(IssueRecord.student_id)).in_(canonical_norm_sids),
            IssueRecord.book_id.in_(active_book_ids),
            IssueRecord.action == 'Issue'
        ).order_by(IssueRecord.timestamp.desc()).all()
        for row in issue_rows:
            pair_key = (str(row.student_id).strip().lower(), row.book_id)
            if pair_key not in latest_issue_map:
                latest_issue_map[pair_key] = row

    loan_specs = []
    candidate_dedup_keys = set()
    for canonical_sid, norm_sid, book_id, book_title in loan_pairs:
        last_issue = latest_issue_map.get((norm_sid, book_id))
        if not last_issue:
            continue
        b_title = _format_book_title(book_title)
        specs = build_loan_reminder_specs(canonical_sid, last_issue, book_id, b_title, today, today_str)
        for spec in specs:
            dkey = spec["dedup_key"].strip().lower()
            candidate_dedup_keys.add(dkey)
            loan_specs.append((canonical_sid, norm_sid, spec, dkey))

    existing_notifs = {}
    if candidate_dedup_keys and canonical_norm_sids:
        rows = Notification.query.filter(
            func.lower(func.trim(Notification.student_id)).in_(canonical_norm_sids),
            Notification.dedup_key.isnot(None),
            func.lower(func.trim(Notification.dedup_key)).in_(candidate_dedup_keys),
        ).all()
        for row in rows:
            if row.student_id and row.dedup_key:
                existing_notifs[(row.student_id.strip().lower(), row.dedup_key.strip().lower())] = row

    pending_push_sids = {
        norm_sid
        for _, norm_sid, _, dkey in loan_specs
        if not _is_push_already_sent(existing_notifs.get((norm_sid, dkey)))
    }
    tokens_by_norm_sid = {sid: [] for sid in pending_push_sids}
    if pending_push_sids:
        for tok in DeviceToken.query.filter(
            func.lower(func.trim(DeviceToken.student_id)).in_(pending_push_sids),
            DeviceToken.is_active == True,
        ).all():
            if _is_valid_expo_token(tok.token):
                tokens_by_norm_sid.setdefault(tok.student_id.strip().lower(), []).append(str(tok.token).strip())

    notifications_created = 0
    due_reminders_count = 0
    overdue_alerts_count = 0
    push_delivered_count = 0
    skipped_count = 0
    no_token_students = set()
    push_errors = []

    for canonical_sid, norm_sid, spec, dkey in loan_specs:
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
            send_push=True,
            existing_notif=existing_notifs.get((norm_sid, dkey)),
            preloaded_tokens=tokens_by_norm_sid.get(norm_sid, []),
        )
        if res.get("created"):
            notifications_created += 1
        if res["triggered"]:
            if spec["notif_type"] == "due":
                due_reminders_count += 1
            else:
                overdue_alerts_count += 1
            push_delivered_count += res["delivered"]
            push_res = res["push_result"]
            if push_res:
                if push_res.get("status") == "no_tokens":
                    no_token_students.add(canonical_sid)
                elif push_res.get("errors"):
                    push_errors.extend(push_res["errors"])
        else:
            skipped_count += 1

    end_time = get_ist_now()
    duration = (end_time - start_time).total_seconds()
    print(f"[{end_time.strftime('%Y-%m-%d %H:%M:%S')} IST] Daily notification engine run complete in {duration:.2f}s:")
    print(f"  • Unique students processed: {len(processed_students)}")
    print(f"  • In-app notifications created: {notifications_created}")
    print(f"  • Advance due reminders triggered: {due_reminders_count}")
    print(f"  • Overdue fine alerts triggered: {overdue_alerts_count}")
    print(f"  • Expo push tickets delivered: {push_delivered_count} (skipped/deduped: {skipped_count})")
    if no_token_students:
        print(f"  • Students missing active DeviceToken: {sorted(no_token_students)}")
    if push_errors:
        print(f"  • Expo push errors: {push_errors}")

    audit_details = (
        f"students={len(processed_students)}, active_loans={len(active_loans)}, "
        f"notifications_created={notifications_created}, "
        f"due_reminders={due_reminders_count}, overdue_alerts={overdue_alerts_count}, "
        f"push_tickets_delivered={push_delivered_count}, skipped={skipped_count}, "
        f"cleaned={deleted_old or 0}, duration={round(duration, 3)}s"
    )
    log_audit("SYSTEM_CRON", "Daily Cron Notification Run", audit_details)

    return {
        "status": "success",
        "processed_students": len(processed_students),
        "active_loans": len(active_loans),
        "notifications_created": notifications_created,
        "due_reminders_sent": due_reminders_count,
        "overdue_alerts_sent": overdue_alerts_count,
        "push_tickets_delivered": push_delivered_count,
        "push_delivered_count": push_delivered_count,
        "skipped_count": skipped_count,
        "no_token_students": sorted(no_token_students),
        "push_errors": push_errors,
        "cleaned_notifications": deleted_old or 0,
        "duration_seconds": round(duration, 3),
        "timestamp": end_time.replace(tzinfo=IST_TZ).isoformat()
    }

def run_daily_notifications(app=None):
    """
    Executes the daily notification engine. Can be called directly from CLI or inside
    a web/cron endpoint. Automatically handles Flask application context if not already active.
    """
    if has_app_context():
        return _execute_daily_notifications_core()
    
    app = app or create_app()
    with app.app_context():
        return _execute_daily_notifications_core()

if __name__ == '__main__':
    run_daily_notifications()
