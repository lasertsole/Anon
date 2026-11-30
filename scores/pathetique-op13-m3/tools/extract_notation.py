#!/usr/bin/env python3
r"""从 Mutopia 的 LilyPond 1.6 源文件里抽出「换谱号」与「音高拼写」两类真值。

为什么需要这一步：

1. 谱号：pathetique-3.mid 里根本没有谱号事件（SMF 不表达谱号），导入器只能给
   「上谱表 treble / 下谱表 bass」。而 .ly 里右手在曲中换了 4 次谱号、左手换了
   16 次（连行首声明共 22 处 \clef）。不把这些位置导出来，页面上低音谱号区域的
   高音就会变成一堆上加线。
2. 拼写：MIDI 只给半音，gis / as 是同一个音高。只按调号猜拼写会把少数升号音画成
   等音降号（音高对、写法错）。.ly 的字母音名是拼写真值。

位置追踪的规则（全部是踩过的坑）：
  * 时值继承：不写时值的音符继承前一个音的（含附点）；
  * \times N/M 是乘 N/M（三连音 3 个音占 2 个的时间）；
  * <c e g> 是和弦，只推进一次时间；< { A } \\ { B } > 是双声部，用
    analyze_ly.voice0() 只保留第一声部——两声部时值相同，保留一支就够定位，
    否则小节线会被数成两倍（曾经数出 236 个小节）；
  * \grace 组不占记谱时间；
  * \relative / \key / \clef 的参数里全是会被误认成音名的字母（c、e、b…），
    必须先跳过；\notes 不带参数（给它 skip 一个 token 会把 \relative 吃掉）。

用法（在 scores/pathetique-op13-m3 目录下）：

  python3 tools/extract_notation.py pathetique-3.ly > ../../app/assets/data/pathetique-notation.json
"""
import json
import re
import sys

from analyze_ly import voice0
from extract_dynamics import (
    CMD_RE,
    REST_RE,
    TUPLET_OPEN,
    extract_block,
    read_markup,
    skip_group,
    skip_tokens,
    strip_comments,
    tup_scale,
)

# 比 extract_dynamics 的音符正则多捕一个「还原号 !」。
NOTE_SPELL_RE = re.compile(
    r"(?P<name>[a-h])"
    r"(?P<acc>isis|eses|is|es|s)?"
    r"(?P<oct>[,']*)"
    r"(?P<bang>!?)"
    r"(?P<dur>\d*)"
    r"(?P<dots>\.*)"
)

REST_SPELL_RE = re.compile(r"(?P<rest>[rRsS])(?P<dur>\d*)(?P<dots>\.*)")

LETTER_INDEX = {"c": 0, "d": 1, "e": 2, "f": 3, "g": 4, "a": 5, "b": 6, "h": 6}
ALTER_OF = {"isis": 2, "eses": -2, "is": 1, "es": -1, "s": -1}
PICKUP = 1.5      # \partial 4. = 1.5 个四分音符
LAST_MEASURE = 210
NATURAL_PC = [0, 2, 4, 5, 7, 9, 11]

# LilyPond 1.6 的谱号名 -> 本项目模型的四种谱号
CLEF_NAMES = {
    "treble": "treble", "violin": "treble", "g": "treble",
    "bass": "bass", "f": "bass",
    "alto": "alto", "c": "alto",
    "tenor": "tenor",
}


def scan(body, part):
    """扫描一个声部，返回 (谱号事件, 拼写事件, 小节时值)。"""
    # 先去掉第二声部（否则小节线会被数成两倍），再统一处理 \times
    s = TUPLET_OPEN.sub(
        lambda m: "\x01%s/%s\x02" % (m.group(1), m.group(2)),
        voice0(strip_comments(body)),
    )

    clefs = []
    spellings = {}
    measure_lengths = {}

    measures = 1
    tick = 0.0
    # 从曲首累计的绝对位置（四分音符）。**不依赖小节线计数**：双声部组里两个声部
    # 各自的小节线只保留第一声部，所以「数竖线」会少算 1 小节（实测从 m89 起整体
    # 偏 1 小节），而累计时值不受影响。
    pos = 0.0
    tup = []
    last_dur = 1.0
    last_dots = 0
    chord_depth = 0
    chord_dur = 0.0
    chord_active = False
    i, n = 0, len(s)

    def spell_of(text):
        m = NOTE_SPELL_RE.match(text)
        if not m:
            return None
        letter = LETTER_INDEX.get(m.group("name"))
        if letter is None:
            return None
        acc = m.group("acc") or ""
        alter = 0 if m.group("bang") else ALTER_OF.get(acc, 0)
        return letter, alter, (NATURAL_PC[letter] + alter) % 12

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
            measure_lengths[measures] = round(tick, 4)
            measures += 1
            tick = 0.0
            i += 1
            continue

        if c == "<":
            chord_depth += 1
            chord_active = True
            chord_dur = 0.0
            i += 1
            continue

        if c == ">":
            if chord_depth > 0:
                chord_depth -= 1
                if chord_depth == 0 and chord_active:
                    # 和弦的时值写在 `>` 之后：<c e g>4 / <c e g>2.
                    j = i + 1
                    dur_match = re.match(r"(\d*)(\.*)", s[j:])
                    if dur_match and dur_match.group(1):
                        base = 4.0 / float(dur_match.group(1))
                        dots = len(dur_match.group(2))
                        value = base
                        add = base
                        for _ in range(dots):
                            add /= 2.0
                            value += add
                        chord_dur = value
                        last_dur = base
                        last_dots = dots
                        j += dur_match.end()
                    i = j
                    tick += chord_dur * tup_scale(tup)
                    pos += chord_dur * tup_scale(tup)
                    chord_active = False
                    continue
            i += 1
            continue

        if c == "\\":
            m = CMD_RE.match(s, i)
            if not m:
                i += 1
                continue
            cmd = m.group(0)[1:]
            i = m.end()

            if cmd == "grace":
                i = skip_group(s, i)
                continue

            if cmd == "clef":
                j = i
                while j < n and s[j].isspace():
                    j += 1
                if j < n and s[j] == '"':
                    end = s.find('"', j + 1)
                    token = s[j + 1:end] if end > 0 else ""
                    i = (end + 1) if end > 0 else n
                else:
                    start = j
                    while j < n and not s[j].isspace() and s[j] not in "{}<>|":
                        j += 1
                    token = s[start:j]
                    i = j
                name = CLEF_NAMES.get(token.strip().lower())
                if name:
                    clefs.append({"part": part, "pos": round(pos, 4), "clef": name})
                continue

            if cmd in ("property", "override", "revert", "translator", "midiInstrument"):
                while i < n and s[i] != "\n":
                    i += 1
                continue

            if cmd == "relative":
                # \relative c' / \relative c —— 后面这个 token 是参考音，不是音符
                i = skip_tokens(s, i, 1)
                continue
            if cmd == "notes":
                # \notes 不带参数；给它 skip 一个 token 会把 \relative 吃掉，
                # 随后 c' 被当成音符推进 1 拍，谱号位置就全错。
                continue
            if cmd in ("key", "time", "bar", "partial", "tempo"):
                take = {"key": 2, "tempo": 3}.get(cmd, 1)
                i = skip_tokens(s, i, take)
                continue
            continue

        if c == "#":
            _words, i = read_markup(s, i)
            continue

        if c == '"':
            j = s.find('"', i + 1)
            i = (j + 1) if j > 0 else n
            continue

        if c in "-^_~":
            # 演奏法记号 / 连音线：不占时间，`-.` 里的 `.` 也不能被当成附点
            i += 1
            continue

        m = NOTE_SPELL_RE.match(s, i)
        is_rest = False
        if not m:
            # R1（整小节休止）是大写，extract_dynamics 的 [rs] 匹配不到
            m = REST_SPELL_RE.match(s, i)
            is_rest = m is not None
        if m:
            text = m.group(0)
            dur_match = re.search(r"(\d+)(\.*)", text)
            if dur_match:
                base = 4.0 / float(dur_match.group(1))
                dots = len(dur_match.group(2))
                last_dur = base
                last_dots = dots
            else:
                # 时值继承：连附点一起继承（`<g2. e>` 里的 e 也是附点二分）
                base = last_dur
                dots = last_dots
            value = base
            add = base
            for _ in range(dots):
                add /= 2.0
                value += add

            first = text[0]
            if not is_rest and first != "s":
                info = spell_of(text)
                if info is not None:
                    letter, alter, pc = info
                    spellings.setdefault(round(pos, 4), {})[pc] = (letter, alter)

            if chord_depth > 0:
                chord_dur = value
            else:
                tick += value * tup_scale(tup)
                pos += value * tup_scale(tup)
            i = m.end()
            continue

        i += 1

    measure_lengths[measures] = round(tick, 4)

    # 绝对位置 ->（小节号, 小节内偏移）。小节网格是纯算术的：第 1 小节 = 弱起 1.5 拍，
    # 之后每小节 4 拍（末小节允许 5 拍，LilyPond 的尾部处理）。不用「数小节线」的
    # 结果，理由见上面 pos 的注释。
    def grid(pos_quarters):
        if pos_quarters < PICKUP:
            return 1, round(pos_quarters, 4)
        index = int((pos_quarters - PICKUP) // 4)
        measure = 2 + index
        offset = pos_quarters - (PICKUP + 4 * index)
        if measure > LAST_MEASURE:
            return LAST_MEASURE, round(offset + 4 * (measure - LAST_MEASURE), 4)
        return measure, round(offset, 4)

    clef_events = []
    for item in clefs:
        measure, offset = grid(item["pos"])
        # 写在 `|` 之前的谱号其实作用于下一小节（LilyPond 里小节线只是分隔符）
        if offset >= 4 - 0.001 and 1 < measure < LAST_MEASURE:
            measure += 1
            offset = 0.0
        clef_events.append({"part": part, "measure": measure, "offset": offset,
                            "clef": item["clef"], "position": item["pos"]})

    spelling_events = []
    for pos_quarters, pitches in sorted(spellings.items()):
        if not pitches:
            continue
        measure, offset = grid(pos_quarters)
        spelling_events.append({
            "part": part,
            "measure": measure,
            "offset": offset,
            "position": pos_quarters,
            "notes": [{"letter": letter, "alter": alter} for letter, alter in pitches.values()],
        })
    return clef_events, spelling_events, measure_lengths


def read_block(src, name, end_markers):
    """取出 `name = \notes \relative ... { ... }` 里的内容。

    必须从第一个 `{` 开始扫：块名本身可能是音名字母（`bottom` 的首字母 b 会被
    音符正则当成 B 音，凭空推进 1 拍——这正是下谱表「第 1 小节 2.5 拍」的成因）。
    """
    block = extract_block(src, name, end_markers)
    start = block.find("{")
    return block[start:] if start >= 0 else block


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else "pathetique-3.ly"
    with open(path, encoding="latin-1") as handle:
        src = handle.read()

    top = read_block(src, "top", ["\nbottom = \\notes", "\n\\score {"])
    bottom = read_block(src, "bottom", ["\ntop = \\notes", "\n\\score {"])

    up_clefs, up_spell, up_len = scan(top, "up")
    down_clefs, down_spell, down_len = scan(bottom, "down")

    clefs = sorted(up_clefs + down_clefs, key=lambda item: (item["measure"], item["offset"], item["part"]))
    spellings = up_spell + down_spell
    spellings.sort(key=lambda item: (item["measure"], item["offset"], item["part"]))

    per_part = {}
    for item in clefs:
        per_part[item["part"]] = per_part.get(item["part"], 0) + 1

    payload = {
        "source": "pathetique-3.ly",
        "note": "position = 1-based measure number + quarter-note offset inside the bar",
        "clefCount": len(clefs),
        "clefCounts": per_part,
        "clefs": clefs,
        "spellingCount": sum(len(item["notes"]) for item in spellings),
        "spellings": spellings,
        "measureCounts": {"up": len(up_len), "down": len(down_len)},
    }
    json.dump(payload, sys.stdout, ensure_ascii=False, indent=1)
    sys.stderr.write(
        "clefs: %d %s\nspellings: %d notes in %d groups | measures up=%d down=%d\n"
        % (len(clefs), per_part, payload["spellingCount"], len(spellings), len(up_len), len(down_len))
    )


if __name__ == "__main__":
    main()
