"""Local entrypoint so you can run `uvicorn main:app --reload` from server/.

Cloudflare Python Workers continue to use `src/main.py` (configured in wrangler.jsonc).
"""

from dev_server import app

__all__ = ["app"]
