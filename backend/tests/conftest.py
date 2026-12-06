import pytest

from app.core.config import get_settings


@pytest.fixture(scope="session", autouse=True)
def enforce_strict_admin_auth_in_tests():
    settings = get_settings()
    prev = settings.ADMIN_AUTH_REQUIRED
    settings.ADMIN_AUTH_REQUIRED = True
    yield
    settings.ADMIN_AUTH_REQUIRED = prev
