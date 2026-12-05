from flask import Blueprint, render_template, request, redirect, session, url_for, flash, current_app
from sqlalchemy import func
from werkzeug.security import generate_password_hash
from models import Student, Librarian, db, log_audit
from extensions import limiter, verify_stored_password

auth_bp = Blueprint('auth', __name__)

_ROLE_AUTH_CONFIG = {
    'librarian': (Librarian, lambda _user: 'Admin', 'web.lib_dash', 'Librarian logged in successfully via web dashboard.'),
    'student': (Student, lambda user: user.name, 'web.stu_dash', 'Student logged in successfully via web dashboard.'),
}


@auth_bp.route('/')
@auth_bp.route('/login', methods=['GET'])
def login():
    return render_template('login.html')


@auth_bp.route('/auth', methods=['POST'])
@auth_bp.route('/login', methods=['POST'])
@limiter.limit("10 per minute; 30 per hour")
def auth():
    role = (request.form.get('role') or '').strip()
    uid = (request.form.get('uid') or '').strip()
    pwd = request.form.get('pwd') or ''

    try:
        config_entry = _ROLE_AUTH_CONFIG.get(role)
        if config_entry and uid and pwd:
            model_cls, user_label_fn, target_endpoint, audit_msg = config_entry
            account = model_cls.query.filter(func.lower(func.trim(model_cls.id)) == uid.lower()).first()
            is_valid, needs_upgrade = verify_stored_password(account.password if account else None, pwd)
            if account and is_valid:
                if needs_upgrade:
                    account.password = generate_password_hash(pwd)
                    db.session.commit()
                session['role'], session['user'], session['uid'] = role, user_label_fn(account), account.id
                log_audit(account.id, "Login Success", audit_msg)
                return redirect(url_for(target_endpoint))
    except Exception:
        db.session.rollback()
        current_app.logger.exception("Web login error")
        flash("An error occurred while signing in. Please try again.")
        return redirect(url_for('auth.login'))

    log_audit(uid[:50] if uid else None, "Login Failed", f"Failed web login attempt for role '{role}'.")
    flash("Invalid ID or Password.")
    return redirect(url_for('auth.login'))

@auth_bp.route('/change_password', methods=['POST'])
@limiter.limit("5 per minute")
def change_password():
    role = session.get('role')
    uid = session.get('uid')

    if not role:
        return redirect(url_for('auth.login'))

    current_pwd = request.form.get('current_pwd') or ''
    new_pwd = request.form.get('new_pwd') or ''
    if not current_pwd or not new_pwd:
        flash("Error: Both current and new passwords are required.")
        return redirect(url_for('web.stu_dash' if role == 'student' else 'web.lib_dash'))

    user = None
    redirect_page = 'auth.login'

    if role == 'student':
        user = Student.query.get(uid)
        redirect_page = 'web.stu_dash'
    elif role == 'librarian':
        user = Librarian.query.get(uid)
        redirect_page = 'web.lib_dash'

    if user:
        is_valid, _ = verify_stored_password(user.password, current_pwd)

        if is_valid:
            try:
                user.password = generate_password_hash(new_pwd)
                db.session.commit()
                if role == 'student':
                    try:
                        from notification_service import notify_password_changed
                        notify_password_changed(user.id)
                    except Exception as notif_err:
                        print(f"Error sending security notification on web password change: {notif_err}")
                flash("Success! Password changed successfully.")
            except Exception:
                db.session.rollback()
                flash("Error: Database error during password change.")
            finally:
                db.session.remove()
        else:
            flash("Error: Incorrect current password. Change failed.")

    return redirect(url_for(redirect_page))

@auth_bp.route('/reset_student_password', methods=['POST'])
@limiter.limit("5 per minute")
def reset_student_password():
    if session.get('role') != 'librarian':
        flash("Unauthorized access.")
        return redirect(url_for('auth.login'))

    student_id = request.form.get('student_id')
    student = Student.query.get(student_id)

    if student:
        try:
            student.password = generate_password_hash(student.id)
            db.session.commit()
            flash(f"Success! Password for {student.name} ({student.id}) has been reset to default.")
        except Exception:
            db.session.rollback()
            flash("Error: Database error during reset.")
        finally:
            db.session.remove()
    else:
        flash(f"Error: Student ID '{student_id}' not found in the database.")
    return redirect(url_for('web.lib_dash'))

@auth_bp.route('/logout')
def logout():
    session.clear()
    return redirect(url_for('auth.login'))
