from urllib.parse import urljoin, urlparse
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address

# Proxy-aware in-memory rate limiter (no external Redis required for PythonAnywhere)
limiter = Limiter(
    key_func=get_remote_address,
    storage_uri="memory://",
    strategy="fixed-window",
    default_limits=[],
)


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
