#!/usr/bin/env python3
"""Sportif end-to-end smoke test - run after every deploy.

    python3 deploy/smoke_test.py --base https://your-domain

    # also cover the genetic path (needs a Premium/Professional account):
    python3 deploy/smoke_test.py --base https://your-domain \
        --email you@example.com --password '...' --vcf ../test_panel_hg38.vcf

Exercises the critical path (health -> auth -> profile -> plan -> rules) and,
when --vcf is given, upload -> quality check. Exits non-zero if any check fails,
so it can gate a deploy.

Without --email it registers a throwaway account. A throwaway account is Free,
and VCF upload is Premium/Professional only, so pass --email/--password to
actually cover the genetic path.
"""

import argparse
import os
import re
import sys
import time
import uuid

try:
    import requests
except ImportError:  # pragma: no cover - depends on the deploy venv
    sys.exit(
        "需要 requests：请用部署用的 venv 运行，"
        "例如 /srv/sportif/backend/venv/bin/python deploy/smoke_test.py"
    )

TIMEOUT = 30
UPLOAD_TIMEOUT = 600
# How long to wait for a background analysis job to finish before failing.
ANALYZE_TIMEOUT = 300
# Fixtures at or below this size are read into memory so a run-unique header can
# be injected (see unique_vcf_payload); larger ones are streamed unchanged.
MAX_INMEMORY_VCF = 64 * 1024 * 1024

FAILS = []


def check(name, ok, detail=""):
    suffix = f"  ({detail})" if detail else ""
    if ok:
        print(f"  ok    {name}{suffix}")
    else:
        print(f"  FAIL  {name}{suffix}")
        FAILS.append(name)


def envelope(response):
    """Return (body, success) for the standard APIResponse envelope."""
    try:
        body = response.json()
    except ValueError:
        return {"raw": response.text[:200]}, False
    return body, bool(body.get("success"))


def unique_vcf_payload(path):
    """Return (payload, needs_close) for the upload.

    The upload endpoint rejects a repeated file by SHA-256 ("该文件已上传"), so
    re-running the smoke test with the same fixture would fail. Injecting a
    run-unique '##' header changes the hash without touching any variant.
    Returns an open file handle (to close) for fixtures too large to hold in
    memory - a repeat run may then hit the duplicate check.
    """
    if os.path.getsize(path) > MAX_INMEMORY_VCF:
        return open(path, "rb"), True

    with open(path, "rb") as handle:
        raw = handle.read()
    marker = b"##sportif_smoke=" + str(time.time()).encode("ascii") + b"\n"
    insert_at = raw.find(b"#CHROM")
    if insert_at != -1:
        raw = raw[:insert_at] + marker + raw[insert_at:]
    return raw, False


def main():
    parser = argparse.ArgumentParser(description="Sportif deployment smoke test")
    parser.add_argument("--base", default="http://127.0.0.1:8000",
                        help="base URL of the deployed site (default: %(default)s)")
    parser.add_argument("--email", help="use an existing account instead of registering one")
    parser.add_argument("--password", help="password for --email")
    parser.add_argument("--vcf", help="path to a GRCh38 test VCF to upload")
    args = parser.parse_args()

    base = args.base.rstrip("/")
    api = f"{base}/api/v1"
    print(f"Sportif smoke test -> {base}\n")

    # ── 1. Health ───────────────────────────────────────────────────────────
    try:
        response = requests.get(f"{api}/health", timeout=TIMEOUT)
        body, ok = envelope(response)
        check("GET /api/v1/health", response.status_code == 200 and ok,
              f"HTTP {response.status_code}")
    except requests.RequestException as exc:
        check("GET /api/v1/health", False, str(exc))
        print("\n后端不可达，后续检查已跳过。")
        return 1

    # ── 2. Static frontend + body-map assets ────────────────────────────────
    # Real files, so require 200. The musclemap paths are exactly what
    # frontend/body-map-musclemap.js imports (ASSETS_BASE / CORE_BASE); a missing
    # frontend/node_modules is the documented cause of a blank body map, and this
    # is the check that catches it.
    static_files = (
        ("/", "首页"),
        ("/data/api-client.js", "前端 JS"),
        ("/node_modules/@musclemap/core/dist/heat-colors.js", "身体地图 core"),
        ("/node_modules/@musclemap/assets/dist/male-front.js", "身体地图 assets"),
        ("/node_modules/@musclemap/assets/bodies/male-front.webp", "身体地图贴图"),
    )
    for path, label in static_files:
        try:
            response = requests.get(f"{base}{path}", timeout=TIMEOUT, allow_redirects=True)
            check(f"GET {path}", response.status_code == 200,
                  f"{label} HTTP {response.status_code}")
        except requests.RequestException as exc:
            check(f"GET {path}", False, str(exc))

    # ── 2b. Exercise media (the part git does NOT carry) ────────────────────
    # data/exercises.json is tracked, but .gitignore excludes frontend/assets/
    # (1324 GIFs, ~123 MB), so a deploy that only ships the repo yields a library
    # whose data loads and whose images all 404 - the page looks half-broken and
    # nothing logs an error. This resolves a real filename from the dataset and
    # fetches it. Fix a failure with deploy/sync_assets.sh.
    try:
        status = None
        prefix = b""
        # Stream only the first few chunks: the file is ~16.7 MB and the first
        # entry is all we need.
        with requests.get(f"{base}/data/exercises.json", timeout=TIMEOUT,
                          stream=True) as response:
            status = response.status_code
            for chunk in response.iter_content(65536):
                prefix += chunk
                if b'"gif_url"' in prefix:
                    break
        check("GET /data/exercises.json", status == 200, f"HTTP {status}")

        match = re.search(rb'"gif_url"\s*:\s*"([^"]*)"', prefix)
        if match:
            gif = match.group(1).decode("utf-8", "replace").rsplit("/", 1)[-1]
            response = requests.get(f"{base}/assets/exercises/{gif}", timeout=TIMEOUT)
            check(f"GET /assets/exercises/{gif}", response.status_code == 200,
                  f"HTTP {response.status_code} - 动作 GIF 未同步？跑 deploy/sync_assets.sh")
        else:
            check("exercises.json is parseable", False, "no gif_url in the first chunks")
    except requests.RequestException as exc:
        check("GET /data/exercises.json", False, str(exc))

    # ── 3. Auth ─────────────────────────────────────────────────────────────
    if args.email:
        email, password = args.email, args.password
        if not password:
            sys.exit("--email 需要同时提供 --password")
    else:
        tag = uuid.uuid4().hex[:10]
        email, password = f"smoke+{tag}@example.com", f"Smoke-{tag}!"
        response = requests.post(f"{api}/auth/register",
                                 json={"email": email, "password": password},
                                 timeout=TIMEOUT)
        body, ok = envelope(response)
        check("POST /api/v1/auth/register", response.status_code in (200, 201) and ok,
              f"HTTP {response.status_code}")

    response = requests.post(f"{api}/auth/login",
                             json={"email": email, "password": password},
                             timeout=TIMEOUT)
    body, ok = envelope(response)
    token = (body.get("data") or {}).get("access_token")
    check("POST /api/v1/auth/login", response.status_code == 200 and bool(token),
          f"HTTP {response.status_code}")
    if not token:
        print("\n没有拿到 token，后续检查已跳过。")
        return len(FAILS) or 1

    session = requests.Session()
    session.headers["Authorization"] = f"Bearer {token}"

    response = session.get(f"{api}/auth/me", timeout=TIMEOUT)
    body, ok = envelope(response)
    check("GET /api/v1/auth/me", response.status_code == 200 and ok,
          f"HTTP {response.status_code}")

    # ── 4. Profile ──────────────────────────────────────────────────────────
    response = session.post(f"{api}/profiles/", timeout=TIMEOUT, json={
        "age": 30, "gender": "male", "height_cm": 180.0, "weight_kg": 75.0,
        "fitness_level": "中级", "current_goals": ["增肌"], "sports_experience": "2 年",
    })
    body, ok = envelope(response)
    check("POST /api/v1/profiles/", response.status_code in (200, 201) and ok,
          f"HTTP {response.status_code}")

    # ── 5. Training plan (this is where the rule engine runs) ───────────────
    response = session.post(f"{api}/training/plans", timeout=TIMEOUT, json={
        "goal": "增肌", "duration_weeks": 4,
        "available_days_per_week": 3, "fitness_level": "中级",
    })
    body, ok = envelope(response)
    plan_id = (body.get("data") or {}).get("plan_id") or (body.get("data") or {}).get("id")
    check("POST /api/v1/training/plans", response.status_code in (200, 201) and ok and bool(plan_id),
          f"HTTP {response.status_code}")

    if plan_id:
        response = session.get(f"{api}/training/plans/{plan_id}", timeout=TIMEOUT)
        body, ok = envelope(response)
        check(f"GET /api/v1/training/plans/<id>", response.status_code == 200 and ok,
              f"HTTP {response.status_code}")

        # The single source of truth for "why is the plan like this".
        response = session.get(f"{api}/training/plans/{plan_id}/optimization", timeout=TIMEOUT)
        body, ok = envelope(response)
        data = body.get("data") or {}
        check("GET /training/plans/<id>/optimization",
              response.status_code == 200 and ok and "current_parameters" in data,
              f"HTTP {response.status_code}")

    response = session.get(f"{api}/training/rules", timeout=TIMEOUT)
    body, ok = envelope(response)
    rules = body.get("data") or {}
    check("GET /api/v1/training/rules",
          response.status_code == 200 and ok and bool(rules.get("rules_version")),
          f"rules_version={rules.get('rules_version')} count={rules.get('rule_count')}")
    # A non-empty problems list means the rule registry failed its self-check.
    check("rule registry self-check (problems == [])", not rules.get("problems"),
          str(rules.get("problems"))[:120])

    # ── 6. Genetic path: upload -> consent -> analyze -> report ─────────────
    # Requires a Premium/Professional account (free accounts get
    # MEMBERSHIP_REQUIRED). This is the path most likely to break on a new
    # server, because it touches tmpdir, the encryption key and the background
    # worker all at once.
    if args.vcf:
        if not os.path.isfile(args.vcf):
            sys.exit(f"--vcf 指向的文件不存在：{args.vcf}")

        filename = os.path.basename(args.vcf)
        content_type = "application/gzip" if filename.lower().endswith(".gz") else "text/plain"
        payload, needs_close = unique_vcf_payload(args.vcf)
        try:
            response = session.post(
                f"{api}/genetic/files/upload",
                files={"file": (filename, payload, content_type)},
                timeout=UPLOAD_TIMEOUT,
            )
        finally:
            if needs_close:
                payload.close()

        body, ok = envelope(response)
        data = body.get("data") or {}
        # NOTE: this endpoint returns "id" (the code deliberately normalised on
        # it, see routes/genetic_v2.py) - not "file_id", whatever the docs say.
        file_id = data.get("id") or data.get("file_id")

        if response.status_code in (401, 403):
            check("POST /genetic/files/upload", False,
                  f"HTTP {response.status_code} - 该账号不是 Premium/Professional")
            file_id = None
        else:
            check("POST /genetic/files/upload",
                  response.status_code in (200, 201) and ok and bool(file_id),
                  f"HTTP {response.status_code}")

        if file_id:
            quality = data.get("quality_report") or {}
            check("upload quality report", quality.get("coverage_rate", 0) > 0,
                  f"coverage={quality.get('coverage_rate')} "
                  f"covered={quality.get('covered_snps')}/{quality.get('total_snps')}")

            response = session.post(
                f"{api}/genetic/files/{file_id}/consent",
                # v2 spelling. routes/genetic.py (v1) documents a DIFFERENT set
                # (save_original / analysis / upgrade_analysis / data_sharing) and
                # only "reinterpret" overlaps, so a consent stored through v1 can
                # never satisfy v2's analysis gate. Using v2's value here.
                json={"consent_type": "analyze", "consent_given": True,
                      "purpose": "deployment smoke test"},
                timeout=TIMEOUT,
            )
            body, ok = envelope(response)
            check("POST /genetic/files/<id>/consent",
                  response.status_code == 200 and ok, f"HTTP {response.status_code}")

            response = session.post(f"{api}/genetic/files/{file_id}/analyze",
                                    json={}, timeout=TIMEOUT)
            body, ok = envelope(response)
            job_id = (body.get("data") or {}).get("job_id")
            check("POST /genetic/files/<id>/analyze",
                  response.status_code in (200, 201) and ok and bool(job_id),
                  f"HTTP {response.status_code}")

            if job_id:
                deadline = time.time() + ANALYZE_TIMEOUT
                status, progress, report_id, error = "unknown", 0, None, None
                while time.time() < deadline:
                    response = session.get(f"{api}/genetic/jobs/{job_id}", timeout=TIMEOUT)
                    body, _ = envelope(response)
                    job = body.get("data") or {}
                    status = job.get("status", "unknown")
                    progress = job.get("progress", progress)
                    report_id = job.get("report_id") or report_id
                    error = job.get("error_message") or error
                    if status in ("completed", "failed"):
                        break
                    time.sleep(2)

                detail = f"status={status} progress={progress}"
                if error:
                    detail += f" error={str(error)[:100]}"
                check("analysis job completes", status == "completed", detail)

                if report_id:
                    response = session.get(f"{api}/genetic/reports/{report_id}", timeout=TIMEOUT)
                    body, ok = envelope(response)
                    report = body.get("data") or {}
                    check("GET /genetic/reports/<id>",
                          response.status_code == 200 and ok and bool(report.get("summary")),
                          f"HTTP {response.status_code}")

    # ── Summary ─────────────────────────────────────────────────────────────
    print()
    if FAILS:
        print(f"❌ {len(FAILS)} 项失败：{', '.join(FAILS)}")
        return len(FAILS)
    print("✅ 全部通过")
    return 0


if __name__ == "__main__":
    started = time.time()
    code = main()
    print(f"用时 {time.time() - started:.1f}s")
    sys.exit(code)
