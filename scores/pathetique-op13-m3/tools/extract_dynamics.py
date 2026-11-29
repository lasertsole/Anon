#!/usr/bin/env python3
"""从 Mutopia 的 LilyPond 1.6 源文件里抽出全部力度记号及其小节位置。

为什么需要这一步：`pathetique-3.mid` 的 velocity **全是 127**（源文件的
`\\midi { \\translator { \\VoiceContext \\remove Dynamic_performer } }` 主动把力度
演奏器移除了），所以力度真值只能从记谱记号重建。本脚本把 `.ly` 里的
`\\p` / `\\f` / `\\sf` / `\\fp` / `\\ff` / `\\pp` 以及
`#'(italic "cresc.")` 这类文字标记，连同它们所在的（小节，小节内位置）一起导出成
JSON，供前端把它们映射到 tick 与 velocity。

位置追踪复用了 analyze_ly.py 的两条 LilyPond 规则：
  * 没有写时值的音符继承前一个音的时值（含附点）；
  * \\times N/M 把组内时值乘以 N/M。
另外处理了和弦（<c e g> 只推进一次时间）、双声部（< {A} \\\\ {B} >）与装饰音
（\\grace 组不占记谱时间）。

用法：
  python3 extract_dynamics.py pathetique-3.ly > dynamics.json
"""
import json
import re
import sys

PITCHES = "cdefgab"
NOTE_RE = re.compile(
    r"(?P<name>[a-h])"
    r"(?P<acc>isis|eses|is|es|s)?"
    r"(?P<oct>[,']*)"
    r"!?"
    r"(?P<dur>\d*)"
    r"(?P<dots>\.*)"
)
REST_RE = re.compile(r"(?P<rest>[rs])(?P<dur>\d*)(?P<dots>\.*)")
CMD_RE = re.compile(r"\\[A-Za-z]+")
TUPLET_OPEN = re.compile(r"\\times\s+(\d+)/(\d+)\s*\{")

# 单点力度记号 -> 档位
LEVELS = {"pp": "pp", "p": "p", "mp": "mp", "mf": "mf", "f": "f", "ff": "ff"}
ACCENTS = {"sf": "sf", "sfz": "sf", "fp": "fp", "fz": "sf"}
# 文字渐变 / 表情术语
RAMPS = {"cresc.": "cresc", "cresc": "cresc", "decresc.": "decresc",
         "decresc": "decresc", "calando": "calando"}
TEXTS = {"dolce": "dolce", "Allegro": "allegro"}
# 演奏法记号：命令形式与符号形式
ARTICULATION_CMDS = {"fermata": "fermata", "trill": "trill", "staccato": "staccato"}
ARTICULATION_CHARS = {".": "staccato", "-": "tenuto", ">": "accent", "|": "accent"}


def strip_comments(s):
    return re.sub(r"%[^\n]*", "", s)


def extract_block(src, name, end_markers):
    m = re.search(r"^%s = \\notes" % name, src, re.M)
    if not m:
        raise SystemExit("cannot find block %s" % name)
    rest = src[m.start():]
    stops = [rest.find(marker) for marker in end_markers]
    stop = min([s for s in stops if s > 0] or [len(rest)])
    return rest[:stop]


def skip_group(s, i):
    """s[i:] 指向 '{' 或 '<'，返回配对结束后的下标。"""
    j = i
    while j < len(s) and s[j] not in "{<":
        j += 1
    if j >= len(s):
        return len(s)
    depth = 0
    while j < len(s):
        if s[j] in "{<":
            depth += 1
        elif s[j] in "}>":
            depth -= 1
            if depth == 0:
                return j + 1
        j += 1
    return len(s)


def skip_tokens(s, i, count):
    """跳过 count 个空白分隔的 token（命令参数）。遇到 { } < > | 立即停手。"""
    n = len(s)
    for _ in range(count):
        while i < n and s[i].isspace():
            i += 1
        while i < n and not s[i].isspace() and s[i] not in "{}<>|":
            i += 1
    return i


def parse_duration(text, last):
    """LilyPond 时值 -> 四分音符数（含附点），并处理「时值继承」。"""
    m = NOTE_RE.search(text) or REST_RE.search(text)
    if not m:
        return last, last
    dur = m.group("dur")
    dots = len(m.group("dots") or "")
    if dur:
        base = 4.0 / float(dur)
    else:
        base = last
    value = base
    add = base
    for _ in range(dots):
        add /= 2.0
        value += add
    return value, base


def read_markup(s, i):
    """s[i:] 指向 '#'。返回 (标记文本或 None, 消费到的下标)。

    `#'(italic "cresc.")` / `#'(columns (dynamic "p") (italic " dolce"))`
    这类 Scheme 文本标记藏在 # 里，必须先看它写了什么，再整体跳过。
    """
    j = i + 1
    if j < len(s) and s[j] in "'\\":
        j += 1
    if j < len(s) and s[j] == "(":
        depth = 0
        start = j
        while j < len(s):
            if s[j] == "(":
                depth += 1
            elif s[j] == ")":
                depth -= 1
                if depth == 0:
                    j += 1
                    break
            j += 1
        body = s[start:j]
        words = re.findall(r'"([^"]*)"', body)
        return [w.strip() for w in words if w.strip()], j
    while j < len(s) and not s[j].isspace() and s[j] not in "{}<>|":
        j += 1
    return None, j


def scan(body, part):
    """扫描一个声部，产出 (小节号, 小节内位置(四分音符), 记号) 列表。"""
    s = strip_comments(body)
    s = TUPLET_OPEN.sub(lambda m: "\x01%s/%s\x02" % (m.group(1), m.group(2)), s)
    marks = []
    articulations = {}    # (measure, offset) -> set(kinds)
    measures = 1          # 1-based，第 1 小节是弱起
    tick = 0.0            # 当前小节内位置（四分音符）
    last_note_pos = None  # 上一个音的（小节, 位置），演奏法记号挂在它上面
    tup = []              # 连音系数栈
    last_dur = 1.0        # 继承的（未缩放）时值
    chord_depth = 0
    chord_dur = 0.0
    chord_active = False
    voice_stack = []      # 双声部：记录 (组起点, 已结束声部的最大时长)
    i, n = 0, len(s)

    def advance(quarters):
        nonlocal tick
        tick += quarters

    def add_articulation(kind):
        if last_note_pos is None:
            return
        key = last_note_pos
        articulations.setdefault(key, set()).add(kind)

    while i < n:
        c = s[i]

        if c == "\x01":
            j = s.index("\x02", i)
            num, den = s[i + 1:j].split("/")
            tup.append((int(num), int(den)))
            i = j + 1
            continue

        if c == "}":
            if tup:
                tup.pop()
            i += 1
            continue

        if c == "|":
            # 小节线：小节号 +1，小节内位置清零
            measures += 1
            tick = 0.0
            last_note_pos = None
            i += 1
            continue

        if c == "-":
            # -. 断奏 / -- 保持音
            follow = s[i + 1] if i + 1 < n else ""
            if follow in ARTICULATION_CHARS:
                add_articulation(ARTICULATION_CHARS[follow])
                i += 2
                continue
            i += 1
            continue

        if c in "^_":
            # ^> 重音 / ^.- 之类；^ 后面还能跟 #'... 或 \fermata
            follow = s[i + 1] if i + 1 < n else ""
            if follow in ARTICULATION_CHARS:
                add_articulation(ARTICULATION_CHARS[follow])
                i += 2
                continue
            i += 1
            continue

        if c == "<":
            # 区分和弦 <c e g> 与双声部 < { A } \\ { B } >
            j = i + 1
            while j < n and s[j].isspace():
                j += 1
            if j < n and s[j] == "{":
                voice_stack.append({"start": tick, "ends": [], "measure": measures, "measure_end": measures})
                i += 1
                continue
            chord_depth += 1
            chord_active = True
            chord_dur = 0.0
            i += 1
            continue

        if c == ">":
            if chord_depth > 0:
                chord_depth -= 1
                if chord_depth == 0 and chord_active:
                    advance(chord_dur * tup_scale(tup))
                    chord_active = False
            elif voice_stack:
                group = voice_stack.pop()
                group["ends"].append(tick)
                tick = group["start"] + max(group["ends"] or [0])
                measures = group["measure_end"]
            i += 1
            continue

        if c == "\\":
            if s.startswith("\\\\", i):
                # 声部切换：记下本声部结束位置，回到组起点（小节号也要回退，
                # 否则两个声部的小节线会被重复计数）
                if voice_stack:
                    group = voice_stack[-1]
                    group["ends"].append(tick)
                    group["measure_end"] = max(group["measure_end"], measures)
                    tick = group["start"]
                    measures = group["measure"]
                i += 2
                continue
            m = CMD_RE.match(s, i)
            if not m:
                i += 1
                continue
            cmd = m.group(0)[1:]
            i = m.end()
            if cmd == "grace":
                # 装饰音不占记谱时间：整组跳过
                i = skip_group(s, i)
                continue
            if cmd in ARTICULATION_CMDS:
                add_articulation(ARTICULATION_CMDS[cmd])
                continue
            if cmd in LEVELS or cmd in ACCENTS:
                marks.append({"part": part, "measure": measures, "offset": round(tick, 4),
                              "text": cmd, "kind": "accent" if cmd in ACCENTS else "level"})
                continue
            if cmd in ("property", "override", "revert", "translator", "midiInstrument"):
                # 这些命令一直到行尾都是参数，里面全是会被误认成音名的字母
                while i < n and s[i] != "\n":
                    i += 1
                continue
            if cmd in ("key", "clef", "time", "bar", "partial", "tempo", "relative", "notes"):
                # 固定个数的参数 token（\key c \minor -> 2 个；\clef treble -> 1 个）
                take = {"key": 2, "tempo": 3}.get(cmd, 1)
                i = skip_tokens(s, i, take)
                continue
            continue

        if c == "#":
            words, i = read_markup(s, i)
            if words:
                joined = " ".join(words)
                for word in words:
                    key = word.rstrip(".")
                    if key in RAMPS or (key + ".") in RAMPS:
                        marks.append({"part": part, "measure": measures, "offset": round(tick, 4),
                                      "text": "cresc." if key.startswith("cresc") else
                                              ("decresc." if key.startswith("decresc") else "calando"),
                                      "kind": "ramp"})
                        break
                    if word in TEXTS:
                        marks.append({"part": part, "measure": measures, "offset": round(tick, 4),
                                      "text": word, "kind": "text"})
                        break
                del joined
            continue

        if c == '"':
            j = s.find('"', i + 1)
            i = (j + 1) if j > 0 else n
            continue

        # 音符 / 休止符
        m = NOTE_RE.match(s, i) or REST_RE.match(s, i)
        if m:
            value, base = parse_duration(m.group(0), last_dur)
            last_dur = base
            scaled = value * tup_scale(tup)
            # 演奏法记号（-. ^\fermata …）挂在「刚写完的这个音」上
            if m.group(0)[0] != "r" and m.group(0)[0] != "s":
                last_note_pos = (measures, round(tick, 4))
            if chord_depth > 0:
                chord_dur = value
            else:
                advance(scaled)
            i = m.end()
            continue

        i += 1

    notations = [
        {"part": part, "measure": measure, "offset": offset, "kinds": sorted(kinds)}
        for (measure, offset), kinds in sorted(articulations.items())
    ]
    return marks, notations


def tup_scale(tup):
    scale = 1.0
    for num, den in tup:
        scale *= float(num) / float(den)
    return scale


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else "pathetique-3.ly"
    with open(path, encoding="latin-1") as handle:
        src = handle.read()

    top = extract_block(src, "top", ["\nbottom = \\notes", "\n\\score {"])
    bottom = extract_block(src, "bottom", ["\ntop = \\notes", "\n\\score {"])

    up_marks, up_notations = scan(top, "up")
    down_marks, down_notations = scan(bottom, "down")
    marks = up_marks + down_marks
    notations = up_notations + down_notations
    marks.sort(key=lambda item: (item["measure"], item["offset"], item["part"]))
    notations.sort(key=lambda item: (item["measure"], item["offset"], item["part"]))

    counts = {}
    for mark in marks:
        counts[mark["text"]] = counts.get(mark["text"], 0) + 1
    articulation_counts = {}
    for notation in notations:
        for kind in notation["kinds"]:
            articulation_counts[kind] = articulation_counts.get(kind, 0) + 1

    payload = {
        "source": "pathetique-3.ly",
        "note": "positions are 1-based measure numbers plus quarter-note offset inside the bar",
        "count": len(marks),
        "counts": counts,
        "marks": marks,
        "articulationCounts": articulation_counts,
        "notations": notations,
    }
    json.dump(payload, sys.stdout, ensure_ascii=False, indent=1)
    sys.stderr.write("marks: %d  counts: %s\narticulations: %d  %s\n"
                     % (len(marks), counts, len(notations), articulation_counts))


if __name__ == "__main__":
    main()
