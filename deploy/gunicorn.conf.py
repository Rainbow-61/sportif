"""Gunicorn configuration for the Sportif backend (production).

Start with:

    gunicorn -c /srv/sportif/deploy/gunicorn.conf.py app:app

Every non-obvious value below is tied to a property of this codebase; read the
comments before changing them.
"""

import os

# --- Where to listen --------------------------------------------------------
# nginx terminates TLS and proxies here. Keep it on loopback: the Flask app has
# no TLS of its own and must never be reachable directly.
bind = os.getenv("GUNICORN_BIND", "127.0.0.1:8000")

# --- Workers ----------------------------------------------------------------
# Genetic analysis runs in an in-process ``threading`` worker
# (see genetic_analysis_service_v2 + database.get_background_session), and there
# is currently NO reaper for jobs left in "running" after a crash. A small number
# of workers keeps the blast radius of a restart small, while ``threads``
# provides the real request concurrency.
#
# ⚠️ Do not raise this above 1 while DB_TYPE=sqlite: SQLite serialises writers and
# the second worker will start failing with "database is locked".
workers = int(os.getenv("GUNICORN_WORKERS", "2"))
threads = int(os.getenv("GUNICORN_THREADS", "4"))
worker_class = "gthread"

# Never preload. ``app.py`` builds the SQLAlchemy engine at import time, so with
# --preload that engine (and any pooled connections) would be created in the
# master process and inherited by forked workers - the classic PostgreSQL
# "server closed the connection unexpectedly" corruption.
preload_app = False

# --- Timeouts ---------------------------------------------------------------
# Uploads are whole-genome VCFs of up to 500 MB (genetic_file_service.MAX_FILE_SIZE).
# gunicorn's default 30s timeout kills those mid-upload. Keep this ABOVE nginx's
# proxy_read_timeout so a slow client gets nginx's error page rather than a bare
# connection reset.
timeout = int(os.getenv("GUNICORN_TIMEOUT", "600"))
graceful_timeout = 60
keepalive = 5

# --- Worker recycling -------------------------------------------------------
# Deliberately disabled. ``max_requests`` recycles a worker between requests, but
# gunicorn cannot see the analysis threads, so recycling would silently kill an
# in-flight analysis and leave its AnalysisJob stuck at "running" forever.
# Revisit together with the task-queue migration (Celery/RQ).
max_requests = 0

# --- Logging ----------------------------------------------------------------
# "-" means stdout/stderr, which systemd captures into the journal.
accesslog = os.getenv("GUNICORN_ACCESS_LOG", "-")
errorlog = os.getenv("GUNICORN_ERROR_LOG", "-")
loglevel = os.getenv("GUNICORN_LOG_LEVEL", "info")
# Log the real client IP instead of 127.0.0.1 (nginx sets X-Forwarded-For).
access_log_format = (
    '%({x-forwarded-for}i)s %(l)s %(u)s %(t)s "%(r)s" %(s)s %(b)s "%(f)s" %(D)sus'
)
forwarded_allow_ips = "127.0.0.1"

# --- Misc -------------------------------------------------------------------
proc_name = "sportif"
