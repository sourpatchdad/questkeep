"""Settings come from the environment and secrets from files, so nothing private is written here.

server/README.md lists every setting.
"""

import os
from pathlib import Path
from urllib.parse import SplitResult, urlsplit

from django.core.exceptions import ImproperlyConfigured

VERSION = "0.1.0"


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

DEBUG = False
SECRET_KEY = _secret("QUESTKEEP_SECRET_KEY")
# The container asks itself for its own health by address.
ALLOWED_HOSTS = [_at.hostname, "localhost", "127.0.0.1"]
CSRF_TRUSTED_ORIGINS = [PUBLIC_URL]

INSTALLED_APPS = ["django.contrib.auth", "django.contrib.contenttypes", "household"]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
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
SESSION_COOKIE_SAMESITE = CSRF_COOKIE_SAMESITE = "Lax"
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
# Sending people to HTTPS, and telling browsers to insist on it, is the proxy's job.
SILENCED_SYSTEM_CHECKS = ["security.W004", "security.W008"]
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
