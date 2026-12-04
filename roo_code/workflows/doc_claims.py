"""Утверждения документов о кодах отказа — против кода, машиной.

    python3 doc_claims.py --root <checkout> <документ.md> [...]

Класс брака, который пропускали машинные проверки и пропустила тень DeepSeek (повтор
2026-12-04, 05bh): документ домена говорит «ошибок нет», а мок в указанных строках бросает
`*_NOT_FOUND`; или код отказа подпёрт ссылкой на строку, где его нет (05bu — семь кодов на
одном номере). Резолвер ссылок (`contractRefs.ts`) этого не видит: при нескольких ссылках
на строке он отдаёт их «глазам».

Два правила, по предложению документа:
- **код рядом со ссылкой** — `` `CODE_NAME` (`файл:строка`) `` или `` `CODE` — `файл:строка` ``:
  код обязан стоять в целевых строках, или в теле функции, на объявление которой указывает
  ссылка, или в теле функции того же файла, вызванной на целевых строках (`assertVersion`);
- **отрицание** — «ошибок нет», «ни одного кода», «не бросает», «пустой массив» и подобное
  рядом со ссылкой: в целевых строках (с теми же расширениями) не должно быть `throw`,
  `refuse(` или `deny(`.

Унаследованное не валит задачу: красным считается утверждение, которое ложно СЕЙЧАС и в HEAD
либо не существовало, либо было верным (сравниваются оба дерева, ключ — предложение без цифр,
чтобы перенумерация ссылок не делала старое утверждение новым). Путь ссылки разрешается так
же, как в `contractRefs.ts`: от корня, `frontend_vue`, `frontend_vue/src`, `backend`, затем по
хвосту пути; утверждение верно, если его подтверждает хоть один подходящий файл.
"""

import argparse
import re
import subprocess
import sys
from pathlib import Path

PREFIXES = ("", "frontend_vue/", "frontend_vue/src/", "backend/")
REF = re.compile(r"`(?:([A-Za-z0-9_./-]*[A-Za-z0-9_-]\.(?:ts|tsx|vue|py|mjs|js)))?:(\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*)`")
CODE = re.compile(r"`([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)`")
# Код, за которым сразу идут ссылки: в скобках или через тире/двоеточие.
CODE_WITH_REFS = re.compile(
    r"`(?P<code>[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)`\s*(?:\(\s*|[—–:-]\s*)"
    r"(?P<refs>`[^`]*:\d[^`]*`(?:\s*(?:,|и)\s*`[^`]*:\d[^`]*`)*)")
NEGATION = re.compile(
    r"ошибок\s+нет|кодов?\s+(?:ошибок\s+|отказа\s+)?нет|ни\s+одного(?:\s+кода)?|ни\s+одной|"
    r"не\s+бросает(?:ся)?|не\s+бросаются|не\s+отказывает|молчаливый\s+выход|"
    r"(?:отвеча\w*|отда\w*|возвраща\w*)\s+(?:\*\*)?пуст\w+\s+массив\w*", re.IGNORECASE)
THROWS = re.compile(r"\bthrow\b|\brefuse\(|\bdeny\(")
DECL = re.compile(r"^(\s*)(?:export\s+)?(?:async\s+)?function\s+(\w+)|"
                  r"^(\s*)(?:export\s+)?const\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\(|function\b|\w+\s*=>)")
CALL = re.compile(r"\b([A-Za-z_]\w*)\s*\(")
UNIT_START = re.compile(r"^\s*(?:[-*]\s|\d+\.\s|\||#)")
# Противопоставление делит предложение: «ошибок нет (`:1962`), тогда как DELETE бросает (`:1971`)» —
# отрицание судится только по ссылкам своей части, иначе правдивая вторая половина делала
# ложной первую (и в HEAD тоже — то есть прятала новое враньё под «унаследованное»).
CONTRAST = re.compile(r",?\s+(?:тогда как|в отличие от|против|но|а)\s+")
COMMENT = re.compile(r"^\s*(?://|/\*|\*|$)")
SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=[«(`*A-ZА-ЯЁ])")


class Tree:
    """Файлы одного состояния checkout: HEAD (`rev`) или рабочее дерево (`rev=None`)."""

    def __init__(self, root, rev=None):
        self.root, self.rev, self._lines = Path(root), rev, {}
        args = (["ls-tree", "-r", "--name-only", rev] if rev
                else ["ls-files", "--cached", "--others", "--exclude-standard"])
        self.files = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True,
                                    check=True).stdout.split("\n")
        self.names = set(self.files) - {""}

    def text(self, path):
        if path not in self.names:
            return None
        if self.rev:
            done = subprocess.run(["git", "-C", str(self.root), "show", f"{self.rev}:{path}"],
                                  capture_output=True, text=True)
            return done.stdout if done.returncode == 0 else None
        try:
            return (self.root / path).read_text(errors="replace")
        except OSError:
            return None

    def lines(self, path):
        if path not in self._lines:
            text = self.text(path)
            self._lines[path] = None if text is None else text.split("\n")
        return self._lines[path]

    def resolve(self, path):
        out = [p + path for p in PREFIXES if p + path in self.names]
        tail = "/" + path.lstrip("./")
        out += [name for name in sorted(self.names) if name.endswith(tail) and name not in out]
        return out


def units(text):
    """(первая строка, текст) — абзацы, пункты списков и строки таблиц документа."""
    out, start, buf = [], 0, []
    for number, line in enumerate(text.split("\n"), 1):
        if not line.strip() or UNIT_START.match(line):
            if buf:
                out.append((start, " ".join(buf)))
            buf, start = ([line.strip()], number) if line.strip() else ([], 0)
        else:
            if not buf:
                start = number
            buf.append(line.strip())
    if buf:
        out.append((start, " ".join(buf)))
    return out


def ranges(spec):
    out = []
    for part in spec.split(","):
        first, _, last = part.partition("-")
        out.append((int(first), int(last or first)))
    return out


def claims(text):
    """[(вид, токен, [(путь, диапазоны)], предложение, строка документа)]."""
    found = []
    for start, unit in units(text):
        last_path = None
        for sentence in SENTENCE_END.split(unit):
            refs = []
            for match in REF.finditer(sentence):
                last_path = match.group(1) or last_path
                if last_path:
                    refs.append((match.start(), last_path, ranges(match.group(2))))
            if not refs:
                continue
            for match in CODE_WITH_REFS.finditer(sentence):
                own = [(p, r) for at, p, r in refs if match.start("refs") <= at < match.end("refs")]
                if own:
                    found.append(("код", match.group("code"), own, sentence, start))
            negation = NEGATION.search(sentence)
            if negation and "массив" in negation.group(0) and re.search(r"\bне\s+$", sentence[:negation.start()][-12:]):
                negation = None   # «больше не отвечает пустым массивом» — отрицание отрицания
            if negation:
                cuts = [0, *(m.start() for m in CONTRAST.finditer(sentence)), len(sentence)]
                lo, hi = next((a, b) for a, b in zip(cuts, cuts[1:]) if a <= negation.start() < b)
                own = [(p, r) for at, p, r in refs if lo <= at < hi]
                if own:
                    found.append(("отрицание", negation.group(0), own, sentence, start))
    return found


def body(lines, index):
    """Строки функции, к которой относится строка `index` (с нуля), иначе одна строка.

    Объявление — тело функции. Комментарий или пустая строка над объявлением — тело следующей
    за ними функции. Закрывающая `}` — тело функции, которую она закрывает. Так ссылаются на
    функцию целиком, и 05bh («отвечают пустым массивом (`:1498,1536`)») указывал именно так.
    """
    if COMMENT.match(lines[index]):
        for ahead in range(index + 1, min(len(lines), index + 8)):
            if DECL.match(lines[ahead]):
                return [index, *body(lines, ahead)]
            if not COMMENT.match(lines[ahead]):
                break
        return [index]
    if lines[index].strip().startswith("}"):
        indent = lines[index][:len(lines[index]) - len(lines[index].lstrip())]
        for back in range(index - 1, max(-1, index - 600), -1):
            match = DECL.match(lines[back])
            if match and (match.group(1) if match.group(1) is not None else match.group(3)) == indent:
                return list(range(back, index + 1))
        return [index]
    match = DECL.match(lines[index])
    if not match:
        return [index]
    indent = match.group(1) if match.group(1) is not None else match.group(3)
    for end in range(index + 1, min(len(lines), index + 600)):
        if lines[end].startswith(indent + "}") and lines[end].strip().startswith("}"):
            return list(range(index, end + 1))
    return [index]


def definitions(lines):
    out = {}
    for number, line in enumerate(lines):
        match = DECL.match(line)
        if match:
            out.setdefault(match.group(2) or match.group(4), number)
    return out


def target_text(lines, spans):
    """Текст целевых строк с телами объявленных там функций и вызванных на них хелперов файла."""
    picked = set()
    for first, last in spans:
        for index in range(first - 1, min(last, len(lines))):
            if index >= 0:
                picked.update(body(lines, index))
    defs = definitions(lines)
    for index in sorted(picked):
        for name in CALL.findall(lines[index]):
            if name in defs and defs[name] not in picked:
                picked.update(body(lines, defs[name]))
    return "\n".join(lines[i] for i in sorted(picked))


def holds(claim, tree):
    """True — утверждение подтверждается; None — судить нечем (файла нет в дереве)."""
    kind, token, refs, _, _ = claim
    judged = False
    for path, spans in refs:
        for name in tree.resolve(path):
            lines = tree.lines(name)
            if lines is None:
                continue
            judged = True
            text = target_text(lines, spans)
            if kind == "код" and token in text:
                return True
            if kind == "отрицание" and THROWS.search(text):
                return False
    if not judged:
        return None
    return kind == "отрицание"


def key(claim):
    kind, token, _, sentence, _ = claim
    return kind, token, re.sub(r"\d+", "#", sentence)


def check(root, docs):
    """Ложные утверждения, которых не было ложными в HEAD: [(документ, строка, вид, токен, предложение)]."""
    head, work = Tree(root, "HEAD"), Tree(root)
    red = []
    for doc in docs:
        now = work.text(doc)
        if now is None:
            continue
        before = head.text(doc)
        inherited = {key(c) for c in claims(before) if holds(c, head) is False} if before else set()
        for claim in claims(now):
            if holds(claim, work) is False and key(claim) not in inherited:
                red.append((doc, claim[4], claim[0], claim[1], claim[3]))
    return red


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("docs", nargs="+")
    args = parser.parse_args(argv)
    red = check(args.root.resolve(), args.docs)
    for doc, line, kind, token, sentence in red:
        what = (f"код `{token}` не стоит в целевых строках ссылки" if kind == "код"
                else f"«{token}», а в целевых строках есть throw/refuse(/deny(")
        print(f"✗ {doc}:{line} — {what}: {sentence[:300]}")
    print(f"утверждений о кодах отказа, ставших ложью: {len(red)}")
    return 1 if red else 0


if __name__ == "__main__":
    sys.exit(main())
