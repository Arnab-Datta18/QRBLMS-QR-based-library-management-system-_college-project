import re
from urllib.parse import urljoin, urlparse
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from werkzeug.security import check_password_hash

PHONE_REGEX = re.compile(r'^\+?[0-9]{10,15}$')


def normalize_phone(raw_phone):
    """Strip common formatting characters from a phone number, or return '' if empty."""
    if raw_phone is None:
        return ""
    return re.sub(r'[\s\-().]', '', str(raw_phone).strip())

# Proxy-aware in-memory rate limiter (no external Redis required for PythonAnywhere)
limiter = Limiter(
    key_func=get_remote_address,
    storage_uri="memory://",
    strategy="fixed-window",
    default_limits=[],
    swallow_errors=True,
)


def verify_stored_password(stored_password, candidate_password):
    """Verify a candidate password against a hashed or legacy plaintext password.

    Returns (is_valid, needs_hash_upgrade).
    """
    if not stored_password or candidate_password is None:
        return False, False
    candidate = str(candidate_password)
    if not candidate:
        return False, False
    if stored_password.startswith(('scrypt:', 'pbkdf2:')):
        return check_password_hash(stored_password, candidate), False
    return (stored_password == candidate), True


def escape_like_pattern(value):
    """Escapes SQL LIKE/ILIKE wildcard characters (\\, %, _) for literal matching."""
    if value is None:
        return ""
    return (
        str(value)
        .replace("\\", "\\\\")
        .replace("%", "\\%")
        .replace("_", "\\_")
    )


def is_safe_redirect_url(target_url, host_url):
    """Returns True only when target_url stays on the same origin as host_url."""
    if not target_url or not host_url:
        return False
    ref_url = urlparse(host_url)
    test_url = urlparse(urljoin(host_url, target_url))
    return test_url.scheme in ("http", "https") and ref_url.netloc == test_url.netloc
