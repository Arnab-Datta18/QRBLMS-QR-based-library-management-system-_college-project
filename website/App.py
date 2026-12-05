import os
from flask import Flask, request, jsonify, send_from_directory, flash, redirect, url_for, session
from flask_cors import CORS
from dotenv import load_dotenv
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import generate_password_hash
from models import db, Librarian, DeviceToken
from extensions import limiter, is_safe_redirect_url
from routes.auth_routes import auth_bp
from routes.web_routes import web_bp
from routes.api_routes import api_bp

# Load environment variables from .env file
load_dotenv()

_DEFAULT_SECRET_KEY = "tcea-qrblms-production-secret-key-9f3c7e1a5b2d8046c7e29a4f1b8d305c"
_DEFAULT_DIRECT_APK_URL = (
    "https://github.com/Arnab-Datta18/"
    "QRBLMS-QR-based-library-management-system-_college-project/"
    "releases/latest/download/QRBLMS.apk"
)
_DEFAULT_APP_RELEASES_URL = (
    "https://github.com/Arnab-Datta18/"
    "QRBLMS-QR-based-library-management-system-_college-project/releases"
)

def create_app(test_config=None):
    app = Flask(__name__)
    # Respect PythonAnywhere / reverse-proxy forwarded IP, protocol, and host headers
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
    CORS(app, resources={r"/*": {"origins": "*"}})
    
    # Configure app from environment variables
    app.config['SECRET_KEY'] = (
        os.environ.get("SECRET_KEY")
        or os.environ.get("FLASK_SECRET_KEY")
        or _DEFAULT_SECRET_KEY
    )
    app.config['SQLALCHEMY_DATABASE_URI'] = os.environ.get("DATABASE_URL") or 'sqlite:///library.db'
    app.config['UPLOAD_FOLDER'] = 'static/uploads'
    app.config['QR_FOLDER'] = 'static/qrcodes'
    app.config['DIRECT_APK_URL'] = os.environ.get("DIRECT_APK_URL") or _DEFAULT_DIRECT_APK_URL
    app.config['APP_RELEASES_URL'] = os.environ.get("APP_RELEASES_URL") or _DEFAULT_APP_RELEASES_URL

    # Hardened session cookies (Secure enabled in production/PythonAnywhere, disabled on local HTTP dev)
    is_production = bool(
        os.environ.get("PYTHONANYWHERE_DOMAIN")
        or os.environ.get("FLASK_ENV", "").strip().lower() == "production"
    )
    app.config['SESSION_COOKIE_HTTPONLY'] = True
    app.config['SESSION_COOKIE_SAMESITE'] = "Lax"
    app.config['SESSION_COOKIE_SECURE'] = is_production

    if test_config:
        app.config.update(test_config)

    os.makedirs(app.config['UPLOAD_FOLDER'], exist_ok=True)
    os.makedirs(app.config['QR_FOLDER'], exist_ok=True)

    # Initialize extensions
    db.init_app(app)
    limiter.init_app(app)

    # Register Blueprints
    app.register_blueprint(auth_bp)
    app.register_blueprint(web_bp)
    app.register_blueprint(api_bp)

    # Run safe, idempotent database migrations on startup (WSGI and CLI compatible)
    with app.app_context():
        try:
            from sqlalchemy import text
            db.create_all()

            # Ensure student table columns exist
            student_cols = [row[1] for row in db.session.execute(text("PRAGMA table_info(student)")).fetchall()]
            if 'phone' not in student_cols:
                try:
                    db.session.execute(text("ALTER TABLE student ADD COLUMN phone VARCHAR(20)"))
                    db.session.commit()
                except Exception:
                    db.session.rollback()
            if 'profile_pic_url' not in student_cols:
                try:
                    db.session.execute(text("ALTER TABLE student ADD COLUMN profile_pic_url VARCHAR(200)"))
                    db.session.commit()
                except Exception:
                    db.session.rollback()

            # Ensure paper table year column exists
            paper_cols = [row[1] for row in db.session.execute(text("PRAGMA table_info(paper)")).fetchall()]
            if 'year' not in paper_cols:
                try:
                    db.session.execute(text("ALTER TABLE paper ADD COLUMN year VARCHAR(10) DEFAULT '2025'"))
                    db.session.commit()
                except Exception:
                    db.session.rollback()

            # Ensure issue_record columns exist for loan renewal tracking
            issue_cols = [row[1] for row in db.session.execute(text("PRAGMA table_info(issue_record)")).fetchall()]
            if 'due_date' not in issue_cols:
                try:
                    db.session.execute(text("ALTER TABLE issue_record ADD COLUMN due_date DATETIME"))
                    db.session.commit()
                except Exception:
                    db.session.rollback()
            if 'renewal_count' not in issue_cols:
                try:
                    db.session.execute(text("ALTER TABLE issue_record ADD COLUMN renewal_count INTEGER DEFAULT 0"))
                    db.session.commit()
                except Exception:
                    db.session.rollback()

            # Populate due_date for any existing active issues lacking an explicit due date
            try:
                db.session.execute(text("UPDATE issue_record SET due_date = datetime(timestamp, '+14 days') WHERE action = 'Issue' AND due_date IS NULL"))
                db.session.commit()
            except Exception:
                db.session.rollback()

            # Ensure device_token table and indexes exist for native push notifications
            try:
                db.session.execute(text("""
                    CREATE TABLE IF NOT EXISTS device_token (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        student_id VARCHAR(50) NOT NULL,
                        token VARCHAR(255) UNIQUE NOT NULL,
                        platform VARCHAR(20) DEFAULT 'android',
                        is_active BOOLEAN DEFAULT 1,
                        created_at DATETIME,
                        updated_at DATETIME,
                        FOREIGN KEY(student_id) REFERENCES student(id)
                    )
                """))
                db.session.execute(text("CREATE INDEX IF NOT EXISTS ix_device_token_student_id ON device_token (student_id)"))
                db.session.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_device_token_token ON device_token (token)"))
                db.session.commit()
            except Exception:
                db.session.rollback()

            # Ensure default admin account exists
            try:
                if not Librarian.query.filter_by(id='admin').first():
                    hashed_pw = generate_password_hash('1234')
                    default_admin = Librarian(id='admin', password=hashed_pw)
                    db.session.add(default_admin)
                    db.session.commit()
            except Exception:
                db.session.rollback()

            # Clean up legacy book title typo in catalog books & stored notifications
            try:
                db.session.execute(text("""
                    UPDATE book
                    SET title = 'Database management system'
                    WHERE lower(trim(title)) IN ('data base managment system', 'database managment system')
                """))
                db.session.execute(text("""
                    UPDATE notification
                    SET body = replace(replace(replace(body,
                        'Data base managment system', 'Database management system'),
                        'data base managment system', 'Database management system'),
                        'managment', 'management')
                    WHERE lower(body) LIKE '%managment%' OR lower(body) LIKE '%data base managment%'
                """))
                db.session.execute(text("""
                    UPDATE notification
                    SET meta_json = replace(replace(replace(meta_json,
                        'Data base managment system', 'Database management system'),
                        'data base managment system', 'Database management system'),
                        'managment', 'management')
                    WHERE meta_json IS NOT NULL
                      AND (lower(meta_json) LIKE '%managment%' OR lower(meta_json) LIKE '%data base managment%')
                """))
                db.session.commit()
            except Exception:
                db.session.rollback()
        except Exception as e:
            app.logger.warning(f"Database migration notice: {e}")
        finally:
            db.session.remove()

    def is_api_request():
        return request.path.startswith('/api/')

    @app.after_request
    def add_security_headers(response):
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        return response

    @app.errorhandler(429)
    def rate_limit_exceeded_error(e):
        if is_api_request():
            return jsonify({
                "success": False,
                "error": "Too many requests. Please wait a moment and try again.",
            }), 429

        if request.is_json or request.path == '/process_transaction':
            return jsonify({
                "success": False,
                "status": "error",
                "error": "Too many requests. Please wait a moment and try again.",
                "message": "Too many requests. Please wait a moment and try again.",
            }), 429

        flash("Warning: Too many requests. Please wait a moment and try again.")
        if request.referrer and is_safe_redirect_url(request.referrer, request.host_url):
            return redirect(request.referrer)

        if request.path.startswith('/reset_student_password') or request.path.startswith('/renewals/'):
            return redirect(url_for('web.lib_dash'))
        if request.path.startswith('/change_password'):
            role = session.get('role')
            if role == 'librarian':
                return redirect(url_for('web.lib_dash'))
            if role == 'student':
                return redirect(url_for('web.stu_dash'))
        return redirect(url_for('auth.login'))

    @app.errorhandler(400)
    def bad_request_error(e):
        if is_api_request():
            return jsonify({"error": "Bad Request", "message": str(e.description if hasattr(e, 'description') else e)}), 400
        return "<h1>400 Bad Request</h1><p>The request could not be understood by the server.</p>", 400

    @app.errorhandler(401)
    def unauthorized_error(e):
        if is_api_request():
            return jsonify({"error": "Unauthorized", "message": str(e.description if hasattr(e, 'description') else e)}), 401
        return "<h1>401 Unauthorized</h1><p>You are not authorized to access this resource.</p>", 401

    @app.errorhandler(403)
    def forbidden_error(e):
        if is_api_request():
            return jsonify({"error": "Forbidden", "message": str(e.description if hasattr(e, 'description') else e)}), 403
        return "<h1>403 Forbidden</h1><p>You don't have permission to access this resource.</p>", 403

    @app.errorhandler(404)
    def not_found_error(e):
        if is_api_request():
            return jsonify({"error": "Not Found", "message": "The requested URL was not found on the server."}), 404
        return "<h1>404 Not Found</h1><p>The page you are looking for does not exist.</p>", 404

    @app.errorhandler(500)
    def internal_server_error(e):
        if is_api_request():
            return jsonify({"error": "Internal Server Error", "message": "An unexpected error occurred."}), 500
        return "<h1>500 Internal Server Error</h1><p>An unexpected error occurred. Please try again later.</p>", 500

    @app.route('/robots.txt')
    def robots_txt():
        return send_from_directory(app.static_folder, 'robots.txt')

    @app.route('/sitemap.xml')
    def sitemap_xml():
        return send_from_directory(app.static_folder, 'sitemap.xml')

    return app

app = create_app()

if __name__ == '__main__':
    flask_debug = os.getenv("FLASK_DEBUG", "True").lower() in ['true', '1', 't', 'yes', 'y']
    app.run(host='0.0.0.0', port=5000, debug=flask_debug)