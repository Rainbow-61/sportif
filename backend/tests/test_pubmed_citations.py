"""``fetch_pubmed_citations.py`` 的离线单测。

这个脚本平时要在**有外网的机器**上跑（本仓库的开发环境连不上 PubMed），
所以这里把"网络"那一层换成固定 XML：解析、格式化、合并、写盘前自检
全部在本地验证，只有 ``_fetch_once`` 不被覆盖。

关键契约：
  1. 作者/期刊/卷期/页码必须从 XML 正确取出（标题里的 ``<i>`` 不能吃掉后面的字）；
  2. 拼出来的引用必须能过 ``gene_panel.looks_like_citation()``；
  3. 缺标题/期刊/年份时**返回空串**，绝不拼半条引用；
  4. 合并是幂等的，且**绝不改写非 PMID 条目**（期刊引用 / "无PMID" 说明）；
  5. 用真实面板跑一遍合并后，``GenePanel.problems()`` 必须仍然为空。
"""

import copy
import json
import os

import pytest

from fetch_pubmed_citations import (
    collect_pmids,
    describe_pmids,
    format_citation,
    merge_citations,
    parse_pubmed_xml,
    validate,
)
from gene_panel import looks_like_citation

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PANEL_PATH = os.path.join(BACKEND_DIR, "gene_panel_v3.json")

EFETCH_FIXTURE = """<?xml version="1.0" ?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation Status="MEDLINE">
      <PMID Version="1">12879365</PMID>
      <Article PubModel="Print">
        <Journal>
          <ISOAbbreviation>J Sports Sci</ISOAbbreviation>
          <Title>Journal of sports sciences</Title>
          <JournalIssue CitedMedium="Internet">
            <Volume>30</Volume>
            <Issue>4</Issue>
            <PubDate><Year>2010</Year><Month>Feb</Month></PubDate>
          </JournalIssue>
        </Journal>
        <ArticleTitle>ACTN3 <i>R577X</i> and sprint performance.</ArticleTitle>
        <Pagination>
          <StartPage>355</StartPage><EndPage>363</EndPage><MedlinePgn>355-63</MedlinePgn>
        </Pagination>
        <AuthorList CompleteYN="Y">
          <Author><LastName>Pimenta</LastName><ForeName>Eduardo M</ForeName><Initials>EM</Initials></Author>
          <Author><LastName>Coelho</LastName><Initials>DB</Initials></Author>
          <Author><LastName>Valente</LastName><Initials>A</Initials></Author>
          <Author><LastName>Silva</LastName><Initials>RS</Initials></Author>
        </AuthorList>
      </Article>
    </MedlineCitation>
  </PubmedArticle>
  <PubmedArticle>
    <MedlineCitation Status="MEDLINE">
      <PMID Version="1">18043716</PMID>
      <Article PubModel="Print">
        <Journal>
          <ISOAbbreviation>Med Sci Sports Exerc</ISOAbbreviation>
          <JournalIssue>
            <PubDate><MedlineDate>2007 Nov-Dec</MedlineDate></PubDate>
          </JournalIssue>
        </Journal>
        <ArticleTitle>Loss of ACTN3 gene function</ArticleTitle>
        <Pagination><MedlinePgn>e1</MedlinePgn></Pagination>
        <AuthorList CompleteYN="Y">
          <Author><CollectiveName>The ACTN3 Study Group</CollectiveName></Author>
        </AuthorList>
      </Article>
    </MedlineCitation>
  </PubmedArticle>
  <PubmedArticle>
    <MedlineCitation Status="MEDLINE">
      <PMID Version="1">99999999</PMID>
      <Article PubModel="Print">
        <Journal>
          <Title>Journal of testing</Title>
          <JournalIssue><Volume>1</Volume><PubDate><Year>2020</Year></PubDate></JournalIssue>
        </Journal>
        <ArticleTitle>No page numbers</ArticleTitle>
        <AuthorList CompleteYN="Y">
          <Author><LastName>Only</LastName><ForeName>Anne</ForeName></Author>
        </AuthorList>
      </Article>
    </MedlineCitation>
  </PubmedArticle>
</PubmedArticleSet>
"""


@pytest.fixture()
def records():
    return parse_pubmed_xml(EFETCH_FIXTURE)


# ------------------------------------------------------------------ 解析


def test_parses_all_articles(records):
    assert set(records) == {"12879365", "18043716", "99999999"}


def test_title_keeps_text_after_inline_markup(records):
    """``<i>`` 之后的正文不能被吃掉（直接取 .text 就会截断）。"""
    assert records["12879365"]["title"] == "ACTN3 R577X and sprint performance"


def test_author_names_are_spaced_initials(records):
    assert records["12879365"]["authors"] == [
        "Pimenta E M", "Coelho D B", "Valente A", "Silva R S",
    ]


def test_collective_author_and_forename_fallback(records):
    assert records["18043716"]["authors"] == ["The ACTN3 Study Group"]
    # 没有 Initials 时用 ForeName 的首字母
    assert records["99999999"]["authors"] == ["Only A"]


def test_journal_falls_back_to_iso_abbreviation(records):
    assert records["12879365"]["journal"] == "Journal of sports sciences"
    assert records["18043716"]["journal"] == "Med Sci Sports Exerc"


def test_year_from_medline_date_and_pages(records):
    assert records["18043716"]["year"] == "2007"
    assert records["18043716"]["pages"] == "e1"
    assert records["12879365"]["pages"] == "355-363"


# --------------------------------------------------------------- 格式化


def test_citation_matches_panel_style(records):
    citation = format_citation(records["12879365"])
    assert citation == (
        "Pimenta E M, Coelho D B, Valente A, et al. ACTN3 R577X and sprint performance"
        "[J]. Journal of sports sciences, 2010;30(4):355-363. PMID: 12879365"
    )


def test_citation_omits_missing_issue_and_pages(records):
    citation = format_citation(records["99999999"])
    assert citation == (
        "Only A. No page numbers[J]. Journal of testing, 2020;1. PMID: 99999999"
    )


def test_citation_omits_missing_volume(records):
    """完全没有卷期时不能留下 ``, 2007;:e1`` 这种破碎片段。"""
    citation = format_citation(records["18043716"])
    assert citation == (
        "The ACTN3 Study Group. Loss of ACTN3 gene function[J]. "
        "Med Sci Sports Exerc, 2007:e1. PMID: 18043716"
    )


def test_author_list_is_truncated_with_et_al(records):
    assert "et al" in format_citation(records["12879365"], max_authors=3)
    assert "Silva" not in format_citation(records["12879365"], max_authors=3)
    # 放宽上限后不再截断
    assert "Silva R S" in format_citation(records["12879365"], max_authors=4)


def test_formatted_citation_passes_panel_validator(records):
    for record in records.values():
        assert looks_like_citation(format_citation(record))


def test_missing_required_field_returns_empty_string():
    """缺标题/期刊/年份时必须返回空串 —— 不许拼一条字段缺失的引用。"""
    base = {"pmid": "1", "title": "T", "journal": "J", "year": "2020", "authors": ["A B"]}
    for field in ("title", "journal", "year"):
        broken = dict(base)
        broken[field] = ""
        assert format_citation(broken) == "", field
    assert format_citation(base) != ""


# ------------------------------------------------------------------ 合并


def _synthetic_records(pmids):
    """给任意 PMID 造一条确定性的记录（只用于离线验证合并逻辑）。"""
    return {
        pmid: {
            "pmid": pmid,
            "title": f"Study of locus {pmid}",
            "journal": f"Journal of locus {pmid}",
            "year": "2020",
            "volume": "12",
            "issue": "3",
            "pages": "100-110",
            "authors": ["Author A B", "Author C D"],
        }
        for pmid in pmids
    }


def test_merge_rewrites_only_pmid_entries(records):
    data = {"snps": [{
        "gene": "ACTN3", "rsid": "rs1",
        "references": [
            "PMID: 12879365",
            "J Sci Med Sport 2025;28(9)（无PMID）",
        ],
    }]}

    changes, unresolved = merge_citations(data, records)

    assert unresolved == []
    assert len(changes) == 1
    refs = data["snps"][0]["references"]
    assert refs[0].startswith("Pimenta E M")
    assert refs[0].endswith("PMID: 12879365")
    assert refs[1] == "J Sci Med Sport 2025;28(9)（无PMID）"   # 非 PMID 条目原样保留


def test_merge_is_idempotent(records):
    data = {"snps": [{"gene": "ACTN3", "rsid": "rs1", "references": ["PMID: 12879365"]}]}

    first, _ = merge_citations(data, records)
    second, _ = merge_citations(data, records)

    assert len(first) == 1
    assert second == [], "第二次合并不应再产生变化"


def test_merge_reports_unresolved_pmid(records):
    data = {"snps": [{"gene": "MMP3", "rsid": "rs2", "references": ["PMID: 77777777"]}]}

    changes, unresolved = merge_citations(data, records)

    assert changes == []
    assert unresolved == ["77777777"]
    assert data["snps"][0]["references"] == ["PMID: 77777777"], "解析不了就保持原样"


def test_already_formatted_reference_without_cache_is_not_reported(records):
    """``--offline`` 重跑时缓存可能缺失，已格式化的引用不该被当成"未能解析"。"""
    citation = format_citation(records["12879365"])
    data = {"snps": [{"gene": "ACTN3", "rsid": "rs1", "references": [citation]}]}

    changes, unresolved = merge_citations(data, {})

    assert changes == []
    assert unresolved == []


# ------------------------------------------------------- 真实面板端到端


def _load_panel():
    with open(PANEL_PATH, "r", encoding="utf-8") as handle:
        return json.load(handle)


def test_collect_pmids_is_deduped_and_stable():
    data = _load_panel()
    pmids = collect_pmids(data)

    assert len(pmids) == len(set(pmids)) > 0
    assert pmids[0] == "12879365", "顺序应跟随面板出现顺序"


def test_describe_pmids_covers_panel():
    rows = describe_pmids(_load_panel())
    assert rows, "真实面板里应当有 PMID 条目"
    assert all(len(row) == 4 for row in rows)
    assert {row[1] for row in rows} >= {"ACTN3", "LMNA"}


def test_real_panel_merge_keeps_validator_clean():
    """用真实面板跑完整合并 → 写盘前自检必须通过（引用合法、面板无问题）。"""
    original = _load_panel()
    data = copy.deepcopy(original)
    records = _synthetic_records(collect_pmids(original))

    changes, unresolved = merge_citations(data, records)

    assert unresolved == []
    assert changes, "真实面板里应当确实有裸 PMID 条目"
    assert validate(data, PANEL_PATH) == []


def test_real_panel_merge_preserves_reference_counts():
    original = _load_panel()
    data = copy.deepcopy(original)
    merge_citations(data, _synthetic_records(collect_pmids(original)))

    before = {snp["rsid"]: len(snp["references"]) for snp in original["snps"]}
    after = {snp["rsid"]: len(snp["references"]) for snp in data["snps"]}
    assert before == after, "合并不允许增删条目"


def test_real_panel_merge_is_idempotent():
    original = _load_panel()
    records = _synthetic_records(collect_pmids(original))

    first_data = copy.deepcopy(original)
    merge_citations(first_data, records)

    second_changes, _ = merge_citations(first_data, records)
    assert second_changes == []

    # 两次独立合并的结果必须逐字相同
    second_data = copy.deepcopy(original)
    merge_citations(second_data, records)
    assert first_data == second_data
