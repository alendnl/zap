from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute

from app.auth.access import current_user, require_admin
from app.main import app

# Routes that may be called without a Bearer session token.
PUBLIC_ROUTES = {
    ("GET", "/health"),
    ("POST", "/api/v1/auth/signup"),
    ("POST", "/api/v1/auth/login"),
    ("POST", "/api/v1/auth/password/code"),
    ("POST", "/api/v1/auth/password/reset"),
    ("GET", "/api/v1/auth/colleges"),
    # FastAPI docs/schema routes
    ("GET", "/openapi.json"),
    ("GET", "/docs"),
    ("GET", "/docs/oauth2-redirect"),
    ("GET", "/redoc"),
}


def iter_api_routes(routes, prefix: str = ""):
    """Walks both top-level APIRoutes and FastAPI's _IncludedRouter wrappers."""
    for route in routes:
        if isinstance(route, APIRoute):
            yield prefix + route.path, route
        elif hasattr(route, "original_router"):
            ctx_prefix = getattr(getattr(route, "include_context", None), "prefix", "") or ""
            yield from iter_api_routes(route.original_router.routes, prefix + ctx_prefix)


def _collect_callables(dependant: Dependant) -> set:
    found = set()
    if dependant.call is not None:
        found.add(dependant.call)
    for sub in dependant.dependencies:
        found.update(_collect_callables(sub))
    return found


def test_every_route_requires_auth_or_is_public():
    checked = 0
    missing = []
    for full_path, route in iter_api_routes(app.routes):
        deps = _collect_callables(route.dependant)
        has_guard = current_user in deps or require_admin in deps
        for method in route.methods:
            if method in ("HEAD", "OPTIONS"):
                continue
            checked += 1
            if (method, full_path) in PUBLIC_ROUTES:
                continue
            if not has_guard:
                missing.append(f"{method} {full_path}")
    assert checked >= 50, f"Expected to walk all routes, only saw {checked}"
    assert not missing, f"Routes without current_user or require_admin: {sorted(missing)}"
