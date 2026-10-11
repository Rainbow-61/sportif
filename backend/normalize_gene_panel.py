"""One-off data repair for the sport gene panels.

Run from ``backend/``::

    python normalize_gene_panel.py

What it does
------------
1. Applies the audited coordinate corrections (see ``COORDINATE_FIXES``).  The
   ACTN3 entry ``rs1815739`` had ``position_grch38`` and ``position_grch37``
   transposed, so the engine - which looks up ``position_grch38`` only - could
   never find the most important power/endurance locus in the panel.
2. Normalises every entry through :func:`gene_panel.normalize_snp`:
   * ``ALT(Hom)`` becomes the plain allele plus ``alt_requires_homozygous``;
   * ``genotype_effects`` keys become plain nucleotide genotypes (``A(Hom)G`` ->
     ``AG``) so the training rules can actually match them;
   * heterozygous carriers of a ``(Hom)`` allele get the reference phenotype and
     an explicit note instead of a genotype-specific effect.
3. Writes a timestamped backup of the original file before overwriting.

4. Normalises the evidence fields of every locus (2026-10-11): ``references``
   keeps **citations only**, ``evidence_note`` keeps caveats and source markers,
   ``source_label`` records the source system.  The live panel used to mix all
   three in one field with mixed types (6 arrays, 23 strings), which crashed the
   front-end with ``(item.references || []).map is not a function`` and was then
   mis-reported as "analysis failed".

   ``万因`` is **not** a citation: in
   《万因趣享版-报告结构与内容总表V1.15》 it is the ``所属体系`` /
   ``人群频率数据来源`` label.  That workbook contains no literature for the
   loci marked ``万因``, so no citation is invented here; the only citation it
   does provide for this panel is :data:`MASTER_TABLE_CITATIONS`.

The script is idempotent: running it twice changes nothing.
"""

from __future__ import annotations

import json
import os
import shutil
from datetime import datetime, timezone

from gene_panel import GenePanel, normalize_evidence_fields, normalize_snp

BACKUP_DIR = os.path.join("data", "panel_backups")

#: Audited corrections, verified against Ensembl (GRCh37 + GRCh38) and against
#: the GRCh38 call set ``HG00759.hard-filtered.vcf.gz``, which carries
#: ``chr11:66560624 C>T`` for ACTN3 rs1815739.
COORDINATE_FIXES = {
    "rs1815739": {"position_grch38": 66560624, "position_grch37": 66328095},
}

#: 从《万因趣享版-报告结构与内容总表V1.15-20260318》的「6. 位点列表详情 → 备注」列
#: 取到的真实文献。该列全表仅 6 处非空（另 2 处是"晒伤/晒黑"），其中 4 处是文献：
#:   · MMP9 rs3918242 / IL6 rs1800795 → Naval J 等 2014（唯一落在本面板的）
#:   · UCP1 rs45539933              → Herrmann S M 等 2003（UCP1 不在面板）
#:   · FUT2 rs1047781               → Surendran S 等 2018（FUT2 不在面板）
#: 被标注 `万因` 的 6 个位点（NAT2/VEGFA/PAPSS2/PPARD/HIF1A/MMP3）在该表中
#: **没有**对应文献，因此这里保持 references 为空，只记录来源标注，不编造引用。
MASTER_TABLE_CITATIONS = {
    "rs1800795": [
        "Naval J, Alonso V, Herranz M A. Genetic polymorphisms and skin aging: the "
        "identification of population genotypic groups holds potential for personalized "
        "treatments[J]. Clinical, cosmetic and investigational dermatology, 2014: 207-214."
    ],
}

PANEL_FILES = ["gene_panel_v3.json", "gene_panel.json", "gene_panel_v2.json"]


def _backup(path: str) -> str:
    os.makedirs(BACKUP_DIR, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    target = os.path.join(BACKUP_DIR, f"{os.path.basename(path)}.{stamp}.bak")
    shutil.copy2(path, target)
    return target


def _latest_backup(path: str) -> str | None:
    """Return the newest backup of ``path`` (taken before the last change)."""
    if not os.path.isdir(BACKUP_DIR):
        return None
    prefix = os.path.basename(path) + "."
    candidates = sorted(name for name in os.listdir(BACKUP_DIR) if name.startswith(prefix))
    return os.path.join(BACKUP_DIR, candidates[-1]) if candidates else None


def restore_raw_markers(path: str, data: dict) -> int:
    """Copy the source spreadsheet alleles back into the ``*_raw`` fields.

    The ``(Hom)`` marker carries meaning, so the raw column must keep it even
    though ``alt_allele`` itself is normalised to a plain base.
    """
    backup = _latest_backup(path)
    if not backup:
        return 0

    with open(backup, "r", encoding="utf-8") as handle:
        previous = json.load(handle)
    previous_by_rsid = {str(snp.get("rsid")): snp for snp in previous.get("snps", [])}

    restored = 0
    for snp in data.get("snps", []):
        old_snp = previous_by_rsid.get(str(snp.get("rsid")))
        if not old_snp:
            continue
        for field, raw_field in (("ref_allele", "ref_allele_raw"), ("alt_allele", "alt_allele_raw")):
            old_value = str(old_snp.get(raw_field) or old_snp.get(field) or "").strip()
            if old_value and old_value != snp.get(raw_field):
                snp[raw_field] = old_value
                restored += 1
    return restored


def normalize_all_evidence_fields(data: dict) -> list[str]:
    """把每个位点的证据字段整理规范，并合入总表里真实存在的文献。

    Returns:
        list[str]：人类可读的变更清单（幂等，第二次运行为空）
    """
    changes: list[str] = []
    for snp in data.get("snps", []):
        snp, snp_changes = normalize_evidence_fields(snp)
        rsid = str(snp.get("rsid"))
        for citation in MASTER_TABLE_CITATIONS.get(rsid, []):
            if citation not in snp["references"]:
                snp["references"].append(citation)
                snp_changes.append("补入总表文献")
        if snp_changes:
            changes.append(f"{snp.get('gene')} ({rsid}): {', '.join(snp_changes)}")
    return changes


def repair(path: str) -> None:
    with open(path, "r", encoding="utf-8") as handle:
        data = json.load(handle)

    original = json.dumps(data, ensure_ascii=False, sort_keys=True)

    fixes_applied = []
    for snp in data.get("snps", []):
        rsid = str(snp.get("rsid"))
        if rsid in COORDINATE_FIXES and snp.get("position_grch38"):
            for field, value in COORDINATE_FIXES[rsid].items():
                if snp.get(field) != value:
                    fixes_applied.append(
                        f"{rsid}.{field}: {snp.get(field)} -> {value}"
                    )
                    snp[field] = value

    restored = restore_raw_markers(path, data)
    data["snps"] = [normalize_snp(snp) for snp in data.get("snps", [])]
    evidence_changes = normalize_all_evidence_fields(data)
    data["total_snps"] = len(data["snps"])
    data["reference_genome"] = data.get("reference_genome", "GRCh38/hg38")
    data["lookup_method"] = "position_based"
    data["evidence_schema_version"] = 2

    updated = json.dumps(data, ensure_ascii=False, sort_keys=True)
    if updated == original:
        print(f"[skip] {path}: 无变化")
        return

    backup = _backup(path)
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2, ensure_ascii=False)
        handle.write("\n")

    print(f"[ok]   {path}: 已更新（备份 {backup}）")
    for fix in fixes_applied:
        print(f"       坐标修正 {fix}")
    if restored:
        print(f"       还原原始等位基因标记 {restored} 处（含 (Hom)）")
    if evidence_changes:
        print(f"       证据字段整理 {len(evidence_changes)} 个位点:")
        for change in evidence_changes:
            print(f"         - {change}")

    panel = GenePanel(data, source_path=path)
    problems = panel.problems()
    if problems:
        print(f"       ⚠️  剩余数据问题 {len(problems)} 项:")
        for problem in problems:
            print(f"         - {problem}")
    else:
        print("       ✅ 面板数据校验通过")


def main() -> None:
    for filename in PANEL_FILES:
        if os.path.exists(filename):
            repair(filename)
        else:
            print(f"[miss] {filename}: 不存在，跳过")


if __name__ == "__main__":
    main()
