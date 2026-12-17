#!/usr/bin/env python3
"""将 content/lessons/*.md 渲染为结构化 HTML 片段（含术语自动链接）。

依赖：python3 + markdown-it-py（系统已安装）。
输出：content/rendered-lessons.json
"""
import json
import re
from html import escape
from pathlib import Path

from markdown_it import MarkdownIt
from markdown_it.token import Token

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content"
TERM_HREF = "../terms/{id}.html"


def load_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def strip_md_inline(text):
    return re.sub(r"[`*]", "", text).strip()


META = load_json(CONTENT / "meta.json")
GLOSSARY = load_json(CONTENT / "glossary.json")
TERMS = GLOSSARY["terms"]
ORDER = GLOSSARY["order"]

# ---------- 别名映射 ----------
alias_exact = {}
alias_dupes = []


def register_alias(alias, term_id):
    alias = alias.strip()
    if not alias:
        return
    if alias in alias_exact and alias_exact[alias] != term_id:
        alias_dupes.append((alias, alias_exact[alias], term_id))
        return
    alias_exact[alias] = term_id


for tid in ORDER:
    t = TERMS[tid]
    for a in t.get("aliases", []):
        register_alias(a, tid)
        if a.endswith("()"):
            register_alias(a[:-2], tid)
        if a.endswith("()") and len(a) > 4:
            register_alias(a[:-2], tid)

# 常见的“带参数调用”形式：查 token 时去掉括号参数再试
plain_terms = []
for tid in ORDER:
    name = TERMS[tid].get("name", "")
    if re.search(r"[\u4e00-\u9fff]", name) and len(name) >= 2:
        plain_terms.append((tid, name))
# 少量适合在正文（非行内代码）中自动挂链的英文短语
PLAIN_EXTRA = {
    "aidl": ["AIDL"],
    "gralloc": ["gralloc buffer"],
    "shared-stream": ["shared stream"],
    "constrained-high-speed-session": ["constrained high speed session"],
}
for tid, phrases in PLAIN_EXTRA.items():
    if tid in TERMS:
        for phrase in phrases:
            plain_terms.append((tid, phrase))
plain_terms = list({(tid, name) for tid, name in plain_terms})
plain_terms.sort(key=lambda x: (-len(x[1]), x[1]))


def lookup_code_token(token):
    token = token.strip()
    if not token:
        return None
    if token in alias_exact:
        return alias_exact[token]
    # 去掉末尾 (...) 再试，支持 BufferRecords::foo(args)
    base = re.sub(r"\([^()]*\)$", "", token).strip()
    if base and base != token:
        if base in alias_exact:
            return alias_exact[base]
        if (base + "()") in alias_exact:
            return alias_exact[base + "()"]
    if token.endswith("()"):
        b2 = token[:-2]
        if b2 in alias_exact:
            return alias_exact[b2]
    # 支持 HalStream[] / StreamBuffer[] 这类数组写法
    if token.endswith("[]"):
        b3 = token[:-2].strip()
        if b3 in alias_exact:
            return alias_exact[b3]
        if (b3 + "()") in alias_exact:
            return alias_exact[b3 + "()"]
    return None


def term_link_html(term_id, token_text, mono):
    cls = "term term-mono" if mono else "term"
    href = TERM_HREF.format(id=term_id)
    return (
        f'<a class="{cls}" href="{href}" data-term="{escape(term_id)}">'
        f"{escape(token_text)}</a>"
    )


def make_html_inline(html):
    tok = Token("html_inline", "", 0)
    tok.content = html
    return tok


def plain_link_tokens(text, counts, allow_new=True):
    """把一段纯文本按术语中文名（每个术语每节最多 1 次）拆成 token 列表。"""
    if not allow_new or not text or not plain_terms:
        return [Token("text", "", 0, content=text)]
    out = []
    remaining = text
    while remaining:
        best = None  # (pos, -len, tid, name)
        for tid, name in plain_terms:
            if counts.get(tid, 0) >= 1:
                continue
            pos = remaining.find(name)
            if pos >= 0:
                cand = (pos, -len(name), tid, name)
                if best is None or cand < best:
                    best = cand
        if best is None:
            out.append(Token("text", "", 0, content=remaining))
            break
        pos, _, tid, name = best
        if pos > 0:
            out.append(Token("text", "", 0, content=remaining[:pos]))
        out.append(make_html_inline(term_link_html(tid, name, mono=False)))
        counts[tid] = counts.get(tid, 0) + 1
        remaining = remaining[pos + len(name):]
    return out


def transform_inline_tokens(children, counts, allow_links=True):
    """处理 markdown-it inline token 的 children：给术语加链接。"""
    new_children = []
    for child in children:
        if allow_links and child.type == "code_inline":
            tid = lookup_code_token(child.content)
            if tid and counts.get(tid, 0) < 1:
                counts[tid] = counts.get(tid, 0) + 1
                new_children.append(make_html_inline(term_link_html(tid, child.content, mono=True)))
            else:
                new_children.append(child)
        elif allow_links and child.type == "text":
            new_children.extend(plain_link_tokens(child.content, counts, allow_new=True))
        else:
            new_children.append(child)
    children[:] = new_children


def make_md():
    md = MarkdownIt(
        "commonmark",
        {"html": False, "linkify": False, "typographer": False, "breaks": False},
    ).enable("table")

    def fence(tokens, idx, options, env):
        token = tokens[idx]
        info = (token.info or "").strip()
        code = token.content.rstrip("\n")
        if not info:
            return f'<div class="diagram-block"><pre>{escape(code)}</pre></div>\n'
        lang = info.split()[0].upper()
        label = {"CPP": "C++", "CXX": "C++", "TEXT": "TEXT", "AIDL": "AIDL", "BASH": "BASH"}.get(lang, lang)
        return (
            '<div class="code-block">'
            f'<div class="code-bar"><span class="code-lang">{escape(label)}</span>'
            '<button type="button" class="code-copy" aria-label="复制代码">复制</button></div>'
            f"<pre><code>{escape(code)}</code></pre></div>\n"
        )

    def table_open(tokens, idx, options, env):
        return '<div class="table-wrap"><table class="compare-table">\n'

    def table_close(tokens, idx, options, env):
        return "</table></div>\n"

    md.renderer.rules["fence"] = fence
    md.renderer.rules["table_open"] = table_open
    md.renderer.rules["table_close"] = table_close
    return md


MD = make_md()


def render_section(md_text, plain_title):
    tokens = MD.parse(md_text, {})
    counts = {}
    in_heading = 0
    for tok in tokens:
        if tok.type == "heading_open":
            in_heading += 1
        elif tok.type == "heading_close":
            in_heading = max(0, in_heading - 1)
        elif tok.type == "inline":
            transform_inline_tokens(tok.children or [], counts, allow_links=(in_heading == 0))
        if tok.type == "blockquote_open" and plain_title == "一句话":
            tok.attrSet("class", "key-quote")
    return MD.renderer.render(tokens, MD.options, {})


def split_sections(markdown_text):
    sections = []
    current = None
    in_fence = False
    for line in markdown_text.splitlines():
        if line.startswith("```"):
            in_fence = not in_fence
            if current is not None:
                current["lines"].append(line)
            continue
        if not in_fence and re.match(r"^##\s+", line):
            if current is not None:
                sections.append(current)
            current = {"heading_raw": line[3:].strip(), "lines": []}
            continue
        if current is not None:
            current["lines"].append(line)
    if current is not None:
        sections.append(current)
    return sections


def html_to_plain(html):
    text = re.sub(r"<pre[^>]*>.*?</pre>", lambda m: re.sub(r"<[^>]+>", "", m.group(0)), html, flags=re.S)
    text = re.sub(r"<[^>]+>", "", text)
    text = (
        text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
        .replace("&quot;", '"')
        .replace("&#x27;", "'")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
    )
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def main():
    result = {}
    for lesson in META:
        lid = lesson["id"]
        src = (CONTENT / "lessons" / lesson["sourceFile"]).read_text(encoding="utf-8")
        rendered_sections = []
        ai_parts = []
        idx = 0
        for sec in split_sections(src):
            plain = strip_md_inline(sec["heading_raw"])
            if re.match(r"^(小测|最终小测|答案)", plain):
                continue
            idx += 1
            sid = f"s{idx}"
            md_text = "\n".join(sec["lines"]).strip()
            body_html = render_section(md_text, plain)
            title_html = MD.renderInline(sec["heading_raw"]).strip()
            rendered_sections.append(
                {
                    "id": sid,
                    "titleHtml": title_html,
                    "titlePlain": plain,
                    "isNoncore": plain.startswith("非核心"),
                    "html": body_html,
                }
            )
            ai_parts.append(plain + "\n" + html_to_plain(body_html))
        result[lid] = {
            "sections": rendered_sections,
            "aiText": "\n\n".join(ai_parts),
        }
    out = CONTENT / "rendered-lessons.json"
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"rendered {len(result)} lessons -> {out}")
    for lid, data in result.items():
        print(f"  {lid}: {len(data['sections'])} sections, aiText {len(data['aiText'])} chars")
    if alias_dupes:
        print("DUPLICATE ALIASES:")
        for a, x, y in alias_dupes:
            print(f"  {a!r}: {x} vs {y}")


if __name__ == "__main__":
    main()
