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

from flask import has_app_context, current_app
from App import create_app
from models import db, Student, Book, IssueRecord, Notification
from sqlalchemy import func
from notification_service import (
    _format_book_title,
    cleanup_old_notifications,
    get_ist_now,
    build_loan_reminder_specs,
    dispatch_loan_reminder_notification,
)

def _dispatch_daily_loan_reminder(
    canonical_sid,
    notif_type,
    title,
    body,
    in_app_channel,
    meta,
    dedup_key,
    push_data,
    push_channel_id="tcea-library-urgent",
):
    """
    Creates the in-app reminder record if missing and dispatches an independent
    high-priority Expo push notification unless this dedup_key was already pushed.
    Returns (was_triggered: bool, push_delivered: int, push_result: dict|None).
    """
    res = dispatch_loan_reminder_notification(
        student_id=canonical_sid,
        notif_type=notif_type,
        title=title,
        body=body,
        in_app_channel=in_app_channel,
        meta=meta,
        dedup_key=dedup_key,
        push_data=push_data,
        push_channel_id=push_channel_id,
        send_push=True,
    )
    return res["triggered"], res["delivered"], res["push_result"]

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

    due_reminders_count = 0
    overdue_alerts_count = 0
    push_delivered_count = 0
    skipped_count = 0
    no_token_students = set()
    push_errors = []
    processed_students = set()

    for stu_id, book_id, book_title in active_loans:
        raw_sid = str(stu_id).strip() if stu_id else ""
        student = Student.query.filter(
            func.lower(func.trim(Student.id)) == func.lower(raw_sid)
        ).first() if raw_sid else None
        canonical_sid = student.id if student else raw_sid
        if not canonical_sid:
            continue
        processed_students.add(canonical_sid)

        last_issue = IssueRecord.query.filter(
            func.lower(func.trim(IssueRecord.student_id)) == func.lower(canonical_sid),
            IssueRecord.book_id == book_id,
            IssueRecord.action == 'Issue'
        ).order_by(IssueRecord.timestamp.desc()).first()

        if not last_issue:
            continue

        b_title = _format_book_title(book_title)
        specs = build_loan_reminder_specs(canonical_sid, last_issue, book_id, b_title, today, today_str)

        for spec in specs:
            triggered, delivered, push_res = _dispatch_daily_loan_reminder(
                canonical_sid=canonical_sid,
                notif_type=spec["notif_type"],
                title=spec["title"],
                body=spec["body"],
                in_app_channel=spec["in_app_channel"],
                meta=spec["meta"],
                dedup_key=spec["dedup_key"],
                push_data=spec["push_data"],
                push_channel_id=spec["push_channel_id"],
            )
            if triggered:
                if spec["notif_type"] == "due":
                    due_reminders_count += 1
                else:
                    overdue_alerts_count += 1
                push_delivered_count += delivered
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
    print(f"  • Advance due reminders sent: {due_reminders_count}")
    print(f"  • Overdue fine alerts sent: {overdue_alerts_count}")
    print(f"  • Expo push tickets delivered: {push_delivered_count} (skipped/deduped: {skipped_count})")
    if no_token_students:
        print(f"  • Students missing active DeviceToken: {sorted(no_token_students)}")
    if push_errors:
        print(f"  • Expo push errors: {push_errors}")

    ist_tz = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
    return {
        "status": "success",
        "processed_students": len(processed_students),
        "active_loans": len(active_loans),
        "due_reminders_sent": due_reminders_count,
        "overdue_alerts_sent": overdue_alerts_count,
        "push_delivered_count": push_delivered_count,
        "skipped_count": skipped_count,
        "no_token_students": sorted(no_token_students),
        "push_errors": push_errors,
        "cleaned_notifications": deleted_old or 0,
        "duration_seconds": round(duration, 3),
        "timestamp": end_time.replace(tzinfo=ist_tz).isoformat()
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
