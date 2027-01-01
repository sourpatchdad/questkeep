"""Settings come from the environment and secrets from files, so nothing private is written here.

server/README.md lists every setting.
"""

import os
from ipaddress import ip_network
from pathlib import Path
from urllib.parse import SplitResult, urlsplit

from django.core.exceptions import ImproperlyConfigured
from django.utils.csp import CSP

VERSION = "0.1.0"
# The oldest app that still understands this server. Raise it, and BUILD in src/remote/http.ts, when an open page must reload.
OLDEST_APP = 1


def _secret(name: str) -> str:
    """Read from the file the environment names. A secret in the environment itself would show in `docker inspect`."""
    path = os.environ.get(f"{name}_FILE")
    value = Path(path).read_text(encoding="utf-8").strip() if path and Path(path).is_file() else ""
    if not value:
        raise ImproperlyConfigured(f"{name}_FILE must name a readable file that is not empty.")
    return value


def _public(url: str) -> SplitResult:
    """Exactly what a browser sends as its own address, because forms are checked against it letter for letter."""
    at = urlsplit(url)
    plain = f"{at.scheme}://{at.hostname}"
    try:
        port = at.port
    except ValueError:
        port = 0
    if port not in (None, {"https": 443, "http": 80}.get(at.scheme)):
        plain += f":{port}"
    if at.scheme not in ("https", "http") or not at.hostname or url != plain:
        raise ImproperlyConfigured(
            "QUESTKEEP_PUBLIC_URL must look like https://questkeep.example. Use lower case and put nothing after it."
        )
    if at.scheme == "http" and at.hostname not in ("localhost", "127.0.0.1"):
        raise ImproperlyConfigured("QUESTKEEP_PUBLIC_URL must use https. Only localhost may use http.")
    return at


# The one address people open. Cookies, links, and notifications follow it.
PUBLIC_URL = os.environ.get("QUESTKEEP_PUBLIC_URL", "http://localhost:8080").rstrip("/")
_at = _public(PUBLIC_URL)

# Whose word to take for where a request came from. Without it, everyone behind a proxy counts as one address.
try:
    TRUSTED_PROXIES = [ip_network(at) for at in os.environ.get("QUESTKEEP_TRUSTED_PROXIES", "").replace(",", " ").split()]
except ValueError as e:
    raise ImproperlyConfigured(f"QUESTKEEP_TRUSTED_PROXIES must list addresses or networks, such as 172.18.0.5. {e}") from None

# An install that is only for trying things out says so on every page, so nobody keeps real tasks in it.
_trial = os.environ.get("QUESTKEEP_TRIAL", "no")
if _trial not in ("yes", "no"):
    raise ImproperlyConfigured("QUESTKEEP_TRIAL must be yes or no.")
TRIAL = _trial == "yes"

DEBUG = False
SECRET_KEY = _secret("QUESTKEEP_SECRET_KEY")
# The container asks itself for its own health by address.
ALLOWED_HOSTS = [_at.hostname, "localhost", "127.0.0.1"]
CSRF_TRUSTED_ORIGINS = [PUBLIC_URL]

INSTALLED_APPS = ["django.contrib.auth", "django.contrib.contenttypes", "django.contrib.sessions", "household"]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.csp.ContentSecurityPolicyMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "questkeep.guard.keep_nothing",
    "questkeep.guard.right_version",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "questkeep.guard.CheckEveryWrite",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
ROOT_URLCONF = "questkeep.urls"
WSGI_APPLICATION = "questkeep.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "HOST": os.environ.get("QUESTKEEP_DB_HOST", "localhost"),
        "PORT": os.environ.get("QUESTKEEP_DB_PORT", "5432"),
        "NAME": os.environ.get("QUESTKEEP_DB_NAME", "questkeep"),
        "USER": os.environ.get("QUESTKEEP_DB_USER", "questkeep_app"),
        "PASSWORD": _secret("QUESTKEEP_DB_PASSWORD"),
        "CONN_MAX_AGE": 60,
        "CONN_HEALTH_CHECKS": True,
    }
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
AUTH_USER_MODEL = "household.Person"
PASSWORD_HASHERS = ["django.contrib.auth.hashers.Argon2PasswordHasher"]
AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator",
        "OPTIONS": {"user_attributes": ["username", "name"]},
    },
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 10}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
]

# Moments are stored in UTC. Each person's own zone decides their dates.
USE_TZ = True
TIME_ZONE = "UTC"
USE_I18N = False
APPEND_SLASH = False

SECURE = _at.scheme == "https"
SESSION_COOKIE_SECURE = CSRF_COOKIE_SECURE = SECURE
SESSION_COOKIE_NAME = "__Host-questkeep" if SECURE else "questkeep"
CSRF_COOKIE_NAME = "__Host-questkeep-csrf" if SECURE else "questkeep-csrf"
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_AGE = 60 * 24 * 60 * 60  # From the last use. See `current` in household/accounts.py.
CSRF_FAILURE_VIEW = "questkeep.urls.forged"
SESSION_COOKIE_SAMESITE = CSRF_COOKIE_SAMESITE = "Lax"
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
# The app is a few files from this address and talks to nothing else.
SECURE_CSP = {
    "default-src": [CSP.NONE],
    "script-src": [CSP.SELF],
    "style-src": [CSP.SELF],
    "font-src": [CSP.SELF],
    "img-src": [CSP.SELF, "data:", "blob:"],
    "connect-src": [CSP.SELF],
    "manifest-src": [CSP.SELF],
    "base-uri": [CSP.NONE],
    "form-action": [CSP.SELF],
    "frame-ancestors": [CSP.NONE],
}
# Where the built app is. The image has it. While working on the server alone there is none, and `/` says so.
APP_DIR = Path(os.environ.get("QUESTKEEP_APP_DIR", Path(__file__).parents[2] / "dist-server"))
WHITENOISE_ROOT = APP_DIR if APP_DIR.is_dir() else None
WHITENOISE_MAX_AGE = 0
# Their names change with what is in them, so a browser may keep them for good.
WHITENOISE_IMMUTABLE_FILE_TEST = r"^/assets/.+-[\w-]{8}\.\w+$"
# Sending people to HTTPS, and telling browsers to insist on it, is the proxy's job. W003 looks for Django's own forgery
# check by name. `CheckEveryWrite` is that check without a way around it.
SILENCED_SYSTEM_CHECKS = ["security.W003", "security.W004", "security.W008"]
DATA_UPLOAD_MAX_MEMORY_SIZE = 1024 * 1024

# Request lines never carry names or task text, and errors name only where they happened.
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"plain": {"format": "{asctime} {levelname} {name} {message}", "style": "{"}},
    "handlers": {"console": {"class": "logging.StreamHandler", "formatter": "plain"}},
    "root": {"handlers": ["console"], "level": "INFO"},
    "loggers": {
        "django": {"handlers": ["console"], "level": "INFO", "propagate": False},
        # Django would add the address of every refused request, and whole tracebacks. `questkeep.api` logs failures without either.
        "django.request": {"handlers": [], "level": "CRITICAL", "propagate": False},
        "django.security": {"handlers": [], "level": "CRITICAL", "propagate": False},
    },
}
