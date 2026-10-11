"""Test-suite configuration.

**Every test in this directory runs against a throwaway SQLite file.**

This is not cosmetic: ``test_phase1.py`` and ``test_phase2.py`` call
``db.drop_all()``, and Flask-SQLAlchemy puts a relative SQLite URL inside
``backend/instance/`` - which is the database the running application uses.
Before this guard, ``pytest`` from ``backend/`` silently dropped every table of
the live development database (including the ``genetic_files`` rows of already
uploaded, already encrypted VCFs).

Setting ``DB_PATH`` to an absolute path here - pytest imports ``conftest.py``
before any test module - keeps the suite hermetic: Flask-SQLAlchemy only rebases
*relative* SQLite paths.
"""

import os
import tempfile

TEST_DB_DIR = tempfile.mkdtemp(prefix="sportif_tests_")

os.environ.setdefault("DB_TYPE", "sqlite")
os.environ["DB_PATH"] = os.path.join(TEST_DB_DIR, "sportif_test.db")
# Never derive upload encryption from a real deployment key while testing.
os.environ.setdefault("GENETIC_FILE_KEY", "sportif-test-key")
