"""从 PubMed 拉取面板引用的元数据，把 ``PMID: 12345`` 升级成标准引用格式。

为什么是一个**独立脚本**而不是运行时联网：

* 面板是**静态参考数据**，引用一旦定稿就是数据的一部分，不该在请求时去查 PubMed；
* 元数据（作者/卷期/页码）**必须人工过目** —— 拼错卷期比没有引用更糟，
  所以流程是「拉取 → 落盘缓存 → 人工复核 → ``--apply`` 写回面板」；
* 本仓库的开发环境**拿不到外网**（``web_fetch`` 对 ncbi/ensembl 一律返回
  ``resolves to a non-public IP address``），所以这个脚本要在**有外网的机器上跑**。

用法::

    cd backend
    python fetch_pubmed_citations.py --list                      # 只列出面板里的 PMID 清单
    python fetch_pubmed_citations.py --email you@example.com --dry-run
    python fetch_pubmed_citations.py --email you@example.com --apply
    python fetch_pubmed_citations.py --offline --apply           # 用缓存重跑，不联网

输出格式（与面板里已有的 Naval 2014 那条一致，GB/T 7714 风格）::

    作者1, 作者2, 作者3, et al. 标题[J]. 期刊, 年;卷(期):起页-止页. PMID: 12345678

⚠️ **绝不编造引用**：解析不出标题/期刊/年份的 PMID 会被列进「未能解析」，
   并且 ``--apply`` 直接中止（``--allow-partial`` 可强行跳过），
   而**不是**拼一条字段缺失、看起来像样子的引用。
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Dict, List, Optional, Sequence, Tuple

from gene_panel import GenePanel, PMID_PATTERN, looks_like_citation

#: NCBI E-utilities（efetch 返回结构化 XML，是引用的权威来源）。
EFETCH_URL = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi"

#: 面板文件与缓存位置（相对 ``backend/``），备份沿用 ``normalize_gene_panel.py`` 的目录。
DEFAULT_PANEL = "gene_panel_v3.json"
DEFAULT_CACHE = os.path.join("data", "pubmed_cache.json")
BACKUP_DIR = os.path.join("data", "panel_backups")

#: 已格式化的引用一定带这个标记，用来区分「裸 PMID」与「已升级的引用」。
CITATION_MARK = "[J]"

#: NCBI 允许 3 次/秒（带 API key 是 10 次/秒），这里保守一点。
SLEEP_WITH_KEY = 0.12
SLEEP_WITHOUT_KEY = 0.36

TOOL_NAME = "sportif-gene-panel"

#: 组成一条完整引用所必需的字段（缺一个就不生成，交给人工）。
REQUIRED_FIELDS = ("title", "journal", "year")


# --------------------------------------------------------------- 面板只读操作


def collect_pmids(data: Dict) -> List[str]:
    """按出现顺序收集面板 ``references`` 里的全部 PMID（去重、保持稳定顺序）。"""
    seen: Dict[str, None] = {}
    for snp in data.get("snps", []):
        references = snp.get("references")
        if isinstance(references, str):          # 防御：历史形态
            references = [references]
        if not isinstance(references, list):
            continue
        for reference in references:
            match = PMID_PATTERN.search(str(reference))
            if match:
                seen.setdefault(match.group(1), None)
    return list(seen)


def describe_pmids(data: Dict) -> List[Tuple[str, str, str, str]]:
    """``[(pmid, gene, rsid, 当前条目原文)]``，用于 ``--list`` 与预览。"""
    rows: List[Tuple[str, str, str, str]] = []
    for snp in data.get("snps", []):
        references = snp.get("references")
        if not isinstance(references, list):
            continue
        for reference in references:
            match = PMID_PATTERN.search(str(reference))
            if not match:
                continue
            rows.append((
                match.group(1),
                str(snp.get("gene") or ""),
                str(snp.get("rsid") or ""),
                str(reference),
            ))
    return rows


# ----------------------------------------------------------------- XML 解析


def _text(element: Optional[ET.Element]) -> str:
    """元素的可读文本（拼接所有子节点，折叠空白）。

    PubMed 的标题/刊名里会嵌 ``<i>``、``<sup>`` 之类的标签，直接取 ``.text``
    会截断，所以必须走 ``itertext()``。
    """
    if element is None:
        return ""
    return " ".join("".join(element.itertext()).split())


def _spaced_initials(initials: str) -> str:
    """``"MA"`` → ``"M A"``（对齐面板里 ``Herranz M A`` 的既有写法）。"""
    value = initials.strip()
    if not value:
        return ""
    if " " in value:
        return value
    return " ".join(value)


def _authors(article: ET.Element) -> List[str]:
    """作者列表：``LastName Initials``，团体作者取 ``CollectiveName``。"""
    authors: List[str] = []
    author_list = article.find("AuthorList")
    if author_list is None:
        return authors

    for author in author_list.findall("Author"):
        collective = _text(author.find("CollectiveName"))
        if collective:
            authors.append(collective)
            continue

        last = _text(author.find("LastName"))
        initials = _spaced_initials(_text(author.find("Initials")))
        if not initials:
            fore_name = _text(author.find("ForeName"))
            initials = " ".join(part[0] for part in fore_name.split() if part)
        if last:
            authors.append(f"{last} {initials}".strip())
    return authors


def _year(issue: Optional[ET.Element]) -> str:
    """出版年。``PubDate`` 可能是 ``Year``，也可能是 ``MedlineDate``（``2010 Jan-Feb``）。"""
    if issue is None:
        return ""
    pub_date = issue.find("PubDate")
    if pub_date is None:
        return ""
    year = _text(pub_date.find("Year"))
    if year:
        return year
    medline_date = _text(pub_date.find("MedlineDate"))
    for token in medline_date.split():
        if token[:2] in ("19", "20") and token.isdigit():
            return token
    return ""


def _pages(article: ET.Element) -> str:
    """页码：优先 ``起页-止页``，退回 ``MedlinePgn``（可能是 ``355-63`` 缩写形式）。"""
    pagination = article.find("Pagination")
    if pagination is None:
        return ""
    start = _text(pagination.find("StartPage"))
    end = _text(pagination.find("EndPage"))
    if start and end:
        return f"{start}-{end}"
    return _text(pagination.find("MedlinePgn")) or start


def parse_pubmed_xml(xml_text: str) -> Dict[str, Dict]:
    """``efetch`` 的 XML → ``{pmid: record}``。

    ``record`` 字段：``pmid`` / ``title`` / ``journal`` / ``year`` / ``volume`` /
    ``issue`` / ``pages`` / ``authors``。
    """
    records: Dict[str, Dict] = {}
    root = ET.fromstring(xml_text)

    for article in root.iter("PubmedArticle"):
        citation = article.find("MedlineCitation")
        if citation is None:
            continue
        pmid = _text(citation.find("PMID"))
        body = citation.find("Article")
        if not pmid or body is None:
            continue

        journal_element = body.find("Journal")
        journal = ""
        year = volume = issue = ""
        if journal_element is not None:
            journal = _text(journal_element.find("Title")) or _text(
                journal_element.find("ISOAbbreviation")
            )
            issue_element = journal_element.find("JournalIssue")
            if issue_element is not None:
                volume = _text(issue_element.find("Volume"))
                issue = _text(issue_element.find("Issue"))
                year = _year(issue_element)

        records[pmid] = {
            "pmid": pmid,
            "title": _text(body.find("ArticleTitle")).rstrip("."),
            "journal": journal.rstrip("."),
            "year": year,
            "volume": volume,
            "issue": issue,
            "pages": _pages(body),
            "authors": _authors(body),
        }

    return records


# --------------------------------------------------------------- 引用格式化


def format_citation(record: Dict, max_authors: int = 3) -> str:
    """把一条 PubMed 记录拼成标准引用（与面板既有的 Naval 2014 同风格）。

    作者超过 ``max_authors`` 位时截断并补 ``et al``（GB/T 7714 与 Vancouver 都是这个做法）。
    缺标题/期刊/年份时返回 ``""`` —— **调用方不得落盘空引用**。
    """
    missing = [field for field in REQUIRED_FIELDS if not str(record.get(field) or "").strip()]
    if missing:
        return ""

    authors = [str(author).strip() for author in (record.get("authors") or []) if str(author).strip()]
    if len(authors) > max_authors:
        author_text = ", ".join(authors[:max_authors]) + ", et al"
    else:
        author_text = ", ".join(authors)

    title = str(record["title"]).strip().rstrip(".")
    journal = str(record["journal"]).strip().rstrip(".")
    year = str(record["year"]).strip()
    volume = str(record.get("volume") or "").strip()
    issue = str(record.get("issue") or "").strip()
    pages = str(record.get("pages") or "").strip()

    citation = ""
    if author_text:
        citation += f"{author_text}. "
    citation += f"{title}[J]. {journal}"
    citation += f", {year}"
    if volume:
        citation += f";{volume}"
    if issue:
        citation += f"({issue})"
    if pages:
        citation += f":{pages}"
    citation += f". PMID: {record['pmid']}"
    return citation


# ------------------------------------------------------------------- 网络


def _fetch_once(pmids: Sequence[str], email: str, api_key: Optional[str], timeout: int) -> str:
    """一次 efetch 请求，返回原始 XML。"""
    params = {
        "db": "pubmed",
        "id": ",".join(pmids),
        "retmode": "xml",
        "rettype": "abstract",
        "tool": TOOL_NAME,
    }
    if email:
        params["email"] = email
    if api_key:
        params["api_key"] = api_key

    request = urllib.request.Request(
        f"{EFETCH_URL}?{urllib.parse.urlencode(params)}",
        headers={"User-Agent": f"{TOOL_NAME} (mailto:{email or 'unknown'})"},
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read().decode("utf-8", errors="replace")


def fetch_records(
    pmids: Sequence[str],
    email: str,
    api_key: Optional[str] = None,
    batch_size: int = 50,
    timeout: int = 30,
    retries: int = 4,
) -> Dict[str, Dict]:
    """分批拉取并解析。失败会重试（指数退避），最终仍失败则抛 ``RuntimeError``。"""
    if not email:
        raise RuntimeError(
            "NCBI 要求请求方留下联系方式：请传 --email（任意可收信邮箱即可）"
        )

    pause = SLEEP_WITH_KEY if api_key else SLEEP_WITHOUT_KEY
    records: Dict[str, Dict] = {}
    batches = [list(pmids[i:i + batch_size]) for i in range(0, len(pmids), batch_size)]

    for index, batch in enumerate(batches, start=1):
        last_error: Optional[Exception] = None
        for attempt in range(retries):
            try:
                payload = _fetch_once(batch, email, api_key, timeout)
                records.update(parse_pubmed_xml(payload))
                print(f"  [fetch] 第 {index}/{len(batches)} 批：{len(batch)} 个 PMID", flush=True)
                last_error = None
                break
            except urllib.error.HTTPError as error:      # 429/500/503 值得重试
                last_error = error
                wait = 2 ** attempt
                retry_after = error.headers.get("Retry-After") if error.headers else None
                if retry_after and retry_after.isdigit():
                    wait = max(wait, int(retry_after))
                print(f"  [retry] HTTP {error.code}，{wait}s 后重试", flush=True)
                time.sleep(wait)
            except (urllib.error.URLError, TimeoutError) as error:
                last_error = error
                wait = 2 ** attempt
                print(f"  [retry] {error}，{wait}s 后重试", flush=True)
                time.sleep(wait)

        if last_error is not None:
            raise RuntimeError(f"拉取 PubMed 失败（批次 {index}）：{last_error}")
        if index < len(batches):
            time.sleep(pause)

    return records


# ------------------------------------------------------------------- 缓存


def load_cache(path: str) -> Dict[str, Dict]:
    if not path or not os.path.exists(path):
        return {}
    with open(path, "r", encoding="utf-8") as handle:
        payload = json.load(handle)
    records = payload.get("records") if isinstance(payload, dict) else None
    return records if isinstance(records, dict) else {}


def save_cache(path: str, records: Dict[str, Dict]) -> None:
    directory = os.path.dirname(path)
    if directory:
        os.makedirs(directory, exist_ok=True)
    payload = {
        "source": EFETCH_URL,
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "count": len(records),
        "records": records,
    }
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, indent=2, ensure_ascii=False)
        handle.write("\n")


# ------------------------------------------------------------------- 合并


def merge_citations(
    data: Dict,
    records: Dict[str, Dict],
    max_authors: int = 3,
) -> Tuple[List[Tuple[str, str, str, str]], List[str]]:
    """就地升级 ``references``，返回 ``(变更清单, 未能解析的 PMID)``。

    * 裸 ``PMID: x``            → 标准引用（成功后仍带 ``PMID: x``，供前端做 PubMed 链接）
    * 非 PMID 条目（期刊引用）   → 原样保留，绝不改写
    * 缓存里没有的 PMID         → 保留原值并记进「未能解析」
    """
    changes: List[Tuple[str, str, str, str]] = []
    unresolved: List[str] = []

    for snp in data.get("snps", []):
        references = snp.get("references")
        if not isinstance(references, list):
            continue

        updated: List[str] = []
        for reference in references:
            text = str(reference)
            match = PMID_PATTERN.search(text)
            if not match:
                updated.append(reference)        # 期刊引用 / 无 PMID 说明：不动
                continue

            pmid = match.group(1)
            record = records.get(pmid)
            if not record:
                # 已经是格式化过的引用时，缓存缺失不算问题（--offline 重跑会遇到）
                if CITATION_MARK not in text:
                    unresolved.append(pmid)
                updated.append(reference)
                continue

            citation = format_citation(record, max_authors)
            if not citation:
                unresolved.append(pmid)
                updated.append(reference)
                continue

            if citation != text:
                changes.append((
                    f"{snp.get('gene')} ({snp.get('rsid')})", pmid, text, citation
                ))
            updated.append(citation)

        snp["references"] = updated

    return changes, sorted(set(unresolved))


def validate(data: Dict, source_path: str) -> List[str]:
    """写盘前的自检：引用必须仍是文献、每个位点的条目数不变、面板整体没问题。"""
    problems: List[str] = []

    for snp in data.get("snps", []):
        references = snp.get("references")
        label = f"{snp.get('gene')} ({snp.get('rsid')})"
        if not isinstance(references, list):
            problems.append(f"{label}: references 不是数组")
            continue
        for reference in references:
            if not isinstance(reference, str) or not looks_like_citation(reference):
                problems.append(f"{label}: 不是合格引用 → {str(reference)[:60]!r}")

    problems.extend(GenePanel(data, source_path=source_path).problems())
    return problems


def _backup(path: str) -> str:
    os.makedirs(BACKUP_DIR, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    target = os.path.join(BACKUP_DIR, f"{os.path.basename(path)}.{stamp}.bak")
    shutil.copy2(path, target)
    return target


# ------------------------------------------------------------------- CLI


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="把面板里的裸 PMID 升级成标准引用格式（PubMed E-utilities）",
    )
    parser.add_argument("--panel", default=DEFAULT_PANEL, help=f"面板路径（默认 {DEFAULT_PANEL}）")
    parser.add_argument("--cache", default=DEFAULT_CACHE, help=f"缓存路径（默认 {DEFAULT_CACHE}）")
    parser.add_argument("--email", default="", help="NCBI 要求的联系方式")
    parser.add_argument("--api-key", default="", help="可选：NCBI API key（10 次/秒）")
    parser.add_argument("--max-authors", type=int, default=3, help="超过则截断并加 et al（默认 3）")
    parser.add_argument("--batch-size", type=int, default=50, help="每批 PMID 数（默认 50）")
    parser.add_argument("--timeout", type=int, default=30, help="单次请求超时秒数（默认 30）")
    parser.add_argument("--list", action="store_true", help="只列出 PMID 清单后退出")
    parser.add_argument("--offline", action="store_true", help="只用缓存，不联网")
    parser.add_argument("--refresh", action="store_true", help="忽略缓存，全部重新拉取")
    parser.add_argument("--apply", action="store_true", help="写回面板（默认只预览）")
    parser.add_argument(
        "--dry-run", action="store_true",
        help="只预览不写盘（本来就是默认行为，显式给出便于写进命令记录）",
    )
    parser.add_argument(
        "--allow-partial", action="store_true",
        help="有未能解析的 PMID 时仍然写盘（默认中止）",
    )
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = _build_parser().parse_args(argv)

    if args.dry_run and args.apply:
        print("[error] --dry-run 与 --apply 不能同时使用", file=sys.stderr)
        return 2

    if not os.path.exists(args.panel):
        print(f"[error] 找不到面板文件：{args.panel}", file=sys.stderr)
        return 2

    with open(args.panel, "r", encoding="utf-8") as handle:
        data = json.load(handle)

    rows = describe_pmids(data)
    print(f"面板：{args.panel}")
    print(f"含 PMID 的引用条目：{len(rows)} 条 / 唯一 PMID {len(set(row[0] for row in rows))} 个")

    if args.list:
        for pmid, gene, rsid, reference in rows:
            mark = "已格式化" if CITATION_MARK in reference else "待升级"
            print(f"  {pmid:>9}  {gene:<10} {rsid:<12} [{mark}]")
        return 0

    pmids = collect_pmids(data)
    if not pmids:
        print("没有需要处理的 PMID。")
        return 0

    cache = {} if args.refresh else load_cache(args.cache)
    from_cache = [pmid for pmid in pmids if pmid in cache]
    missing = [pmid for pmid in pmids if pmid not in cache]

    if missing and args.offline:
        print(f"[warn] --offline：{len(missing)} 个 PMID 不在缓存里，将保持原样", file=sys.stderr)
    elif missing:
        print(f"需要联网拉取 {len(missing)} 个 PMID（缓存命中 {len(from_cache)} 个）")
        fetched = fetch_records(
            missing,
            email=args.email,
            api_key=args.api_key or None,
            batch_size=args.batch_size,
            timeout=args.timeout,
        )
        cache.update(fetched)
        save_cache(args.cache, cache)
        print(f"缓存已写入 {args.cache}（共 {len(cache)} 条记录）")

    changes, unresolved = merge_citations(data, cache, args.max_authors)

    print(f"\n可格式化：{len(changes)} 条")
    for label, pmid, before, after in changes:
        print(f"  · {label}  PMID {pmid}")
        print(f"      旧：{before}")
        print(f"      新：{after}")

    if unresolved:
        print(f"\n⚠️  未能解析 {len(unresolved)} 个 PMID（缓存里没有或字段不全）：")
        for pmid in unresolved:
            print(f"  - {pmid}   https://pubmed.ncbi.nlm.nih.gov/{pmid}/")
        print("   这些位置保持原样。请人工核对后再决定是否手工补写。")

    problems = validate(data, args.panel)
    if problems:
        print(f"\n❌ 自检未通过（{len(problems)} 项），不会写入：")
        for problem in problems:
            print(f"  - {problem}")
        return 1

    if not args.apply:
        print("\n[dry-run] 未写盘。确认无误后加 --apply。")
        return 0

    if unresolved and not args.allow_partial:
        print("\n❌ 仍有未能解析的 PMID，已中止写盘（--allow-partial 可强行继续）。")
        return 1

    if not changes:
        print("\n[skip] 无需改动。")
        return 0

    backup = _backup(args.panel)
    with open(args.panel, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2, ensure_ascii=False)
        handle.write("\n")

    print(f"\n[ok] {args.panel} 已更新（备份 {backup}）")
    print("     下一步：python -m pytest tests/ -q，确认面板校验与训练链路都没被影响。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
