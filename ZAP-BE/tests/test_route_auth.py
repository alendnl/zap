from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute

from app.auth.access import current_user, require_admin
from app.main import app

# Routes that may be called without a Bearer session token.
PUBLIC_ROUTES = {
    ("GET", "/health"),
    ("POST", "/api/v1/auth/signup"),
    ("POST", "/api/v1/auth/login"),
    ("GET", "/api/v1/auth/colleges"),
    # FastAPI docs/schema routes
    ("GET", "/openapi.json"),
    ("GET", "/docs"),
    ("GET", "/docs/oauth2-redirect"),
    ("GET", "/redoc"),
}


def _collect_callables(dependant: Dependant) -> set:
    found = set()
    if dependant.call is not None:
        found.add(dependant.call)
    for sub in dependant.dependencies:
        found.update(_collect_callables(sub))
    return found


def test_every_route_requires_auth_or_is_public():
    missing = []
    for route in app.routes:
        if not isinstance(route, APIRoute):
            continue
        deps = _collect_callables(route.dependant)
        has_guard = current_user in deps or require_admin in deps
        for method in route.methods:
            if method in ("HEAD", "OPTIONS"):
                continue
            if (method, route.path) in PUBLIC_ROUTES:
                continue
            if not has_guard:
                missing.append(f"{method} {route.path}")
    assert not missing, f"Routes without current_user or require_admin: {sorted(missing)}"
