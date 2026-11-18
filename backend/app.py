#!/usr/bin/env python3
"""Sportif backend API with authentication, database, and genetic analysis."""

import os
import logging
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask, send_from_directory, jsonify
from flask_jwt_extended import JWTManager
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy.orm import scoped_session, sessionmaker
from flask_cors import CORS

from database import get_database_url, init_db
from models import Base

# Setup
BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_DIR = BACKEND_DIR.parent
FRONTEND_DIR = PROJECT_DIR / "frontend"

# ``.env`` must be loaded explicitly.  The ``flask run`` CLI loads it on its own,
# but the documented start command (``python app.py``) does not - so without this
# call ``JWT_SECRET_KEY``, ``DEEPSEEK_API_KEY``/``USE_LLM_EXPLANATION`` and
# ``GENETIC_FILE_KEY`` silently fell back to their development defaults (LLM
# explanation effectively disabled, dev JWT secret, dev-derived file key).
# ``database``/``models`` do not read the environment at import time, so loading
# here happens before every configuration value below is resolved.
load_dotenv(PROJECT_DIR / ".env")

# Logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Flask app
app = Flask(__name__, static_folder=str(FRONTEND_DIR), static_url_path="")
app.config["SQLALCHEMY_DATABASE_URI"] = get_database_url()
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
app.config["SQLALCHEMY_COMMIT_ON_TEARDOWN"] = True  # 自动提交每个请求的数据库更改
app.config["JWT_SECRET_KEY"] = os.getenv("JWT_SECRET_KEY", "dev-secret-key-change-in-production")

# Genetic uploads are whole-genome VCFs; Werkzeug must not buffer/limit them
# below the application-level limit enforced in routes/genetic_v2.py.
from genetic_file_service import GeneticFileService as _GeneticFileService  # noqa: E402

app.config["MAX_CONTENT_LENGTH"] = _GeneticFileService.MAX_FILE_SIZE + (8 * 1024 * 1024)

# Database
db = SQLAlchemy(app, model_class=Base)
app.db = db.session

# CORS - the backend serves the frontend itself (static_folder above), so the API
# is normally same-origin and CORS is only needed when a page is opened from a
# separate dev server. The allowed origins live in one place and can be
# overridden with CORS_ALLOWED_ORIGINS (comma separated).
ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ALLOWED_ORIGINS",
        "http://localhost:8000,http://127.0.0.1:8000",
    ).split(",")
    if origin.strip()
]

CORS(app,
     origins=ALLOWED_ORIGINS,
     methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
     allow_headers=["Content-Type", "Authorization"],
     expose_headers=["Content-Type", "Authorization"],
     supports_credentials=True)


def _add_cors_headers(response, origin):
    """Attach CORS headers for an allowed origin; leave other origins alone."""
    if origin in ALLOWED_ORIGINS:
        response.headers['Access-Control-Allow-Origin'] = origin
        response.headers['Access-Control-Allow-Headers'] = 'Content-Type,Authorization'
        response.headers['Access-Control-Allow-Methods'] = 'GET,POST,PUT,DELETE,OPTIONS'
        response.headers['Access-Control-Allow-Credentials'] = 'true'
    return response


# 手动添加 CORS 头部
@app.after_request
def after_request(response):
    from flask import request
    return _add_cors_headers(response, request.headers.get('Origin'))


# 处理 OPTIONS 预检请求
@app.before_request
def handle_preflight():
    from flask import request, make_response
    if request.method == "OPTIONS":
        return _add_cors_headers(make_response('', 200), request.headers.get('Origin'))
    return None

# JWT
jwt = JWTManager(app)


@jwt.token_in_blocklist_loader
def check_if_token_revoked(jwt_header, jwt_data):
    """Revoke tokens issued before the user's last password change.

    There is no token store (that would need Redis), so instead of a real
    blocklist this compares the token's issue time against
    ``users.password_changed_at``. Changing or resetting a password therefore
    invalidates every session signed in before it, on every device - which is
    the whole point of forcing a reset after a compromise.

    Two cases fail closed:
    * **Deleted user** - the row is gone, so the token is dead immediately
      rather than staying valid until it expires.
    * **No ``iat``** - nothing to compare against, so treat it as revoked.
    """
    from datetime import datetime, timezone
    from uuid import UUID

    from models import User

    issued_at = jwt_data.get("iat")
    if issued_at is None:
        return True

    try:
        user_id = UUID(jwt_data.get("sub"))
    except (ValueError, TypeError):
        return True

    with app.app_context():
        user = db.session.query(User).filter(User.id == user_id).first()
        if user is None:
            return True

        changed_at = user.password_changed_at
        if changed_at is None:
            return False

        # ``iat`` is a POSIX timestamp with **second** precision while the column
        # is naive UTC with microseconds, so compare like for like (an aware
        # datetime raises TypeError here) and drop the fraction. Without the
        # truncation a token minted in the same second as the change - exactly
        # what happens when a user resets and logs straight back in - would be
        # treated as older and the user would be logged out immediately.
        issued_naive_utc = datetime.fromtimestamp(issued_at, tz=timezone.utc).replace(tzinfo=None)
        return issued_naive_utc < changed_at.replace(microsecond=0)


# Database session management
@app.teardown_appcontext
def shutdown_session(exception=None):
    """
    Ensure database session is properly closed after each request.
    Flask-SQLAlchemy handles commits automatically, but this ensures cleanup.
    """
    db.session.remove()


@app.errorhandler(401)
def unauthorized(e):
    """Handle unauthorized requests."""
    return jsonify({
        "success": False,
        "data": None,
        "error": {
            "code": "UNAUTHORIZED",
            "message": "未授权的请求",
            "details": {}
        },
        "timestamp": ""
    }), 401


@app.errorhandler(403)
def forbidden(e):
    """Handle forbidden requests."""
    return jsonify({
        "success": False,
        "data": None,
        "error": {
            "code": "FORBIDDEN",
            "message": "禁止访问",
            "details": {}
        },
        "timestamp": ""
    }), 403


@app.errorhandler(404)
def not_found(e):
    """Handle not found requests."""
    return jsonify({
        "success": False,
        "data": None,
        "error": {
            "code": "NOT_FOUND",
            "message": "资源不存在",
            "details": {}
        },
        "timestamp": ""
    }), 404


@app.errorhandler(413)
def payload_too_large(e):
    """Reject uploads above MAX_CONTENT_LENGTH with the standard envelope."""
    limit_mb = app.config.get("MAX_CONTENT_LENGTH", 0) / 1024 / 1024
    return jsonify({
        "success": False,
        "data": None,
        "error": {
            "code": "FILE_TOO_LARGE",
            "message": f"上传文件过大（上限约 {limit_mb:.0f} MB）",
            "details": {}
        },
        "timestamp": ""
    }), 413


# Register blueprints
from routes.auth import auth_bp
from routes.profiles import profile_bp
from routes.genetic import genetic_bp
from routes.genetic_v2 import genetic_bp as genetic_v2_bp
from routes.training import training_bp, body_map_bp

app.register_blueprint(auth_bp)
app.register_blueprint(profile_bp)
app.register_blueprint(genetic_bp)
app.register_blueprint(genetic_v2_bp)
app.register_blueprint(training_bp)
app.register_blueprint(body_map_bp)


# Frontend routes
@app.route("/")
def index():
    """Serve frontend index."""
    return send_from_directory(FRONTEND_DIR, "index.html")


@app.route("/<path:path>")
def frontend_files(path):
    """Serve frontend files."""
    return send_from_directory(FRONTEND_DIR, path)


@app.route("/api/v1/health", methods=["GET"])
def health_check():
    """Health check endpoint."""
    return jsonify({
        "success": True,
        "status": "healthy",
        "version": "0.1.0"
    })


if __name__ == "__main__":
    with app.app_context():
        logger.info("Initializing database...")
        db.create_all()
        logger.info("Database initialized.")

        # 运行迁移以初始化动作库
        logger.info("Running migrations...")
        from migrations import run_migrations_flask
        run_migrations_flask(db)
        logger.info("Migrations completed.")

    logger.info("Starting Sportif backend server...")
    app.run(host="127.0.0.1", port=8000, debug=True)
