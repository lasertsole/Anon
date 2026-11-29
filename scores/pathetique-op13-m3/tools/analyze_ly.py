#!/usr/bin/env python3
"""Analyse the Mutopia LilyPond 1.6 source of Beethoven Op.13 mvt III.

Read-only. Prints metre / rhythm / articulation / dynamics statistics and
per-measure notated duration sums.

Implements the two LilyPond rules that matter here:
  * a note without a duration repeats the previous duration (dots included);
  * \\times N/M scales the durations inside its group.
Pitch is NOT computed (\\relative needs the full 1.6 algorithm); the MIDI file
is the authority for pitch facts.

Usage: python3 analyze_ly.py pathetique-3.ly
"""
import re
import sys
import collections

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

NAMED = [
    (4.0, "whole(1)"), (3.0, "dotted-half(2.)"), (2.0, "half(2)"),
    (1.5, "dotted-quarter(4.)"), (1.0, "quarter(4)"),
    (0.75, "dotted-eighth(8.)"), (0.5, "eighth(8)"),
    (0.375, "dotted-16th(16.)"), (0.25, "16th(16)"),
    (0.1875, "dotted-32nd(32.)"), (0.125, "32nd(32)"),
    (0.09375, "dotted-64th(64.)"), (0.0625, "64th(64)"),
    (0.03125, "128th(128)"),
]


def fmt(q):
    for k, n in NAMED:
        if abs(q - k) < 1e-9:
            return n
    return "%.5f" % q


def base(dur):
    return 1.0 if not dur else 4.0 / float(dur)


def strip_comments(s):
    return re.sub(r"%[^\n]*", "", s)


def extract_block(src, name):
    start = re.search(r"^%s = \\notes" % name, src, re.M).start()
    rest = src[start:]
    # a staff block ends where the next one starts (or at \score)
    stops = [rest.find("\nbottom = \\notes"), rest.find("\ntop = \\notes"),
             rest.find("\n\\score {")]
    stop = min([s for s in stops if s > 0] or [len(rest)])
    return rest[:stop]


def strip_scheme(s):
    """Drop embedded Scheme: #'(name ...) / #\\name / #5 tokens.

    Text markup such as ^#'(italic "dolce") contains letters that would
    otherwise be parsed as note names.
    """
    out = []
    i = 0
    while i < len(s):
        if s[i] == "#":
            j = i + 1
            if j < len(s) and s[j] in "'\\":
                j += 1
            k = j
            if k < len(s) and s[k] == "(":
                depth = 0
                while k < len(s):
                    if s[k] == "(":
                        depth += 1
                    elif s[k] == ")":
                        depth -= 1
                        if depth == 0:
                            k += 1
                            break
                    k += 1
                i = k
                continue
            while k < len(s) and not s[k].isspace() and s[k] not in "{}<>|":
                k += 1
            i = k
            continue
        out.append(s[i])
        i += 1
    return "".join(out)


# commands whose argument words would otherwise look like note names
ARG_PATTERNS = [
    (r"\\relative\s+\S+", " "),
    (r"\\key\s+\S+\s+\\?\w+", " "),
    (r"\\clef\s+\S+", " "),
    (r"\\time\s+\d+/\d+", " "),
    (r"\\partial\s+[\d.]+", " "),
    (r"\\tempo\s+\S+\s*=\s*[\d.]+", " "),
    (r"\\bar\s+\S*", " "),
    (r"\\property[^\n{}]*", " "),
    (r"\\override[^\n{}]*", " "),
    (r"\\translator\b", " "),
    (r"\\remove\s+\w+", " "),
    (r"\\midiInstrument\s*=\s*\S*", " "),
]


def strip_cmd_args(s):
    """Remove command + arguments (\\clef treble, \\key c \\minor, ...)."""
    for pat, rep in ARG_PATTERNS:
        s = re.sub(pat, rep, s)
    return s


def voice0(body):
    """Keep voice 1 of every `< { A } \\\\ { B } >` group and drop the delimiters.

    In LilyPond 1.6, `<` starts either a chord (`<c e g>`) or a simultaneous
    voice group (`< { A } \\\\ { B } >`).  A voice group must not be mistaken
    for a chord, so its outer brackets are removed here; chord brackets survive.
    """
    out = []
    i, n = 0, len(body)
    while i < n:
        c = body[i]
        if body.startswith("\\\\", i):
            # drop the rest of this voice group, up to its closing '>'
            i += 2
            depth = 0
            while i < n:
                if body[i] in "{<":
                    depth += 1
                elif body[i] == "}":
                    depth -= 1
                elif body[i] == ">":
                    if depth == 0:
                        i += 1
                        break
                    depth -= 1
                i += 1
            continue
        if c == "<":
            j = i + 1
            while j < n and body[j].isspace():
                j += 1
            if j < n and body[j] == "{":
                i += 1          # voice group: drop '<'
                continue
            out.append(c)
            i += 1
            continue
        out.append(c)
        i += 1
    # remove the '>' that closed a dropped voice group: they are the ones
    # that have no matching '<' left in the output
    res = []
    depth = 0
    for ch in "".join(out):
        if ch == "<":
            depth += 1
            res.append(ch)
        elif ch == ">":
            if depth:
                depth -= 1
                res.append(ch)
        else:
            res.append(ch)
    return "".join(res)


def skip_grace_group(s, i):
    """s[i:] points just after \\grace. Return index past the {...} group."""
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


def walk(body, expand_grace=False):
    events = []
    s = strip_comments(body)
    s = strip_scheme(s)
    s = strip_cmd_args(s)
    s = re.sub(r'"[^"]*"', '""', s)
    s = TUPLET_OPEN.sub(lambda m: "\x01%s/%s\x02" % (m.group(1), m.group(2)), s)
    tup = []
    last = 1.0          # inherited (unscaled) duration, in quarters
    last_dots = 0
    i, n = 0, len(s)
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
        if c == "\\":
            m = CMD_RE.match(s, i)
            if not m:
                i += 1
                continue
            cmd = m.group(0)
            if cmd == "\\grace":
                j = skip_grace_group(s, m.end())
                events.append(("grace", s[m.end():j]))
                i = j
                continue
            events.append(("cmd", cmd))
            i = m.end()
            continue
        if c == "|":
            events.append(("bar", "|"))
            i += 1
            continue
        if c == "~":
            events.append(("art", "tie"))
            i += 1
            continue
        if c in "()":
            events.append(("art", "slur_start" if c == "(" else "slur_end"))
            i += 1
            continue
        if c in "<>":
            events.append(("bracket", c))
            i += 1
            continue
        m = re.match(r"[-^_]\s*\.", s[i:])
        if m and i > 0 and (s[i - 1].isalnum() or s[i - 1] in "'!."):
            events.append(("art", "staccato"))
            i += m.end()
            continue
        m = re.match(r"\^\s*\\trill", s[i:])
        if m:
            events.append(("art", "trill"))
            i += m.end()
            continue
        m = re.match(r"\^\s*\\fermata", s[i:])
        if m:
            events.append(("art", "fermata"))
            i += m.end()
            continue
        if c in "[]":
            i += 1
            continue
        mo = NOTE_RE.match(s, i)
        if mo and mo.group("name") in PITCHES:
            dur = mo.group("dur")
            dots = len(mo.group("dots"))
            if dur:
                raw = base(dur)
                last, last_dots = raw, dots
            else:
                raw, dots = last, last_dots
            val = raw * (2 - 0.5 ** dots)
            for num, den in tup:
                val *= num / den
            events.append(("note", (val, mo.group("acc"), raw, dots)))
            i = mo.end()
            continue
        mo = REST_RE.match(s, i)
        if mo and c in "rs":
            dur = mo.group("dur")
            dots = len(mo.group("dots"))
            if dur:
                raw = base(dur)
                last, last_dots = raw, dots
            else:
                raw, dots = last, last_dots
            val = raw * (2 - 0.5 ** dots)
            for num, den in tup:
                val *= num / den
            events.append(("rest" if c == "r" else "spacer", val))
            i = mo.end()
            continue
        if c == "R":
            # full-measure rest (does not disturb the inherited duration)
            mo = re.match(r"R(\d*)(\.*)", s[i:])
            if mo:
                raw = base(mo.group(1))
                val = raw * (2 - 0.5 ** len(mo.group(2)))
                events.append(("rest", val))
                i += mo.end()
                continue
        i += 1
    return events


def analyse(body, label):
    ev = walk(body)
    dur, acc, art, dyn, cnt = (collections.Counter() for _ in range(5))
    for kind, val in ev:
        if kind == "cmd":
            if val == "\\clef":
                cnt["clef_change"] += 1
            elif val in ("\\p", "\\pp", "\\f", "\\ff", "\\fp", "\\sf"):
                dyn[val[1:]] += 1
            elif val in ("\\trill", "\\fermata"):
                art[val[1:]] += 1
        elif kind == "note":
            dur[fmt(val[0])] += 1
            cnt["note"] += 1
            if val[1]:
                acc[val[1]] += 1
        elif kind == "rest":
            dur[fmt(val)] += 1
            cnt["rest"] += 1
        elif kind == "spacer":
            dur[fmt(val)] += 1
            cnt["spacer"] += 1
        elif kind == "grace":
            cnt["grace_groups"] += 1
            cnt["grace_notes"] += len(re.findall(r"[a-h][,']*(?:is|es|s)?\d*", val))
        elif kind == "art":
            art[val] += 1
        elif kind == "bar":
            cnt["bar"] += 1
    print("\n===== %s =====" % label)
    for k in ("note", "rest", "spacer", "bar", "grace_groups", "grace_notes"):
        print("  %-12s %d" % (k, cnt[k]))
    print("  clef changes %d (%s)" % (
        len(re.findall(r"\\clef", strip_comments(body))),
        collections.Counter(re.findall(r"\\clef\s+(\w+)", strip_comments(body)))))
    print("  accidental suffixes:", dict(acc))
    print("  articulations:", dict(art))
    print("  dynamics:", dict(dyn))
    print("  durations:")
    for k, v in sorted(dur.items(), key=lambda kv: -kv[1]):
        print("     %-20s x%d" % (k, v))


def per_measure(body, label, expected=4.0):
    ev = walk(voice0(body))
    measures, cur = [], []
    chord = 0
    group = []
    for kind, val in ev:
        if kind == "bar":
            measures.append(cur)
            cur = []
        elif kind == "bracket":
            if val == "<":
                chord += 1
                if chord == 1:
                    group = []
            elif chord:
                chord -= 1
                if chord == 0:
                    cur.append(max(group) if group else 0)
                    group = []
        elif kind == "note":
            if chord:
                group.append(val[0])
            else:
                cur.append(val[0])
        elif kind in ("rest", "spacer"):
            if chord:
                group.append(val)
            else:
                cur.append(val)
    measures.append(cur)
    first_with_notes = next((i for i, m in enumerate(measures) if m), 0)
    measures = measures[first_with_notes:]
    tot = sum(sum(m) for m in measures)
    bad = [(i, round(sum(m), 4)) for i, m in enumerate(measures, 1)
           if abs(sum(m) - expected) > 1e-6]
    print("\n--- %s per-measure sums ---" % label)
    print("  measures: %d  total quarters: %.4f  (flat 4.00 would be %.1f)"
          % (len(measures), tot, expected * len(measures)))
    print("  measures != %.2f : %d" % (expected, len(bad)))
    for i, s in bad[:30]:
        print("     m%-4d %s" % (i, s))
    return measures


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else "pathetique-3.ly"
    src = open(path, "rb").read().decode("latin-1")
    top, bot = extract_block(src, "top"), extract_block(src, "bottom")
    tm = per_measure(top, "TOP (treble / RH)")
    bm = per_measure(bot, "BOTTOM (bass / LH)")
    print("\n  pickup bar (measure 1) notated length: top=%s bottom=%s"
          % (round(sum(tm[0]), 3) if tm else None, round(sum(bm[0]), 3) if bm else None))
    analyse(top, "TOP (treble / RH)")
    analyse(bot, "BOTTOM (bass / LH)")

    full = strip_comments(src)
    print("\n===== GLOBAL DIRECTIVES =====")
    print("  \\key     :", re.findall(r"\\key\s+\w+\s+\w+", full))
    print("  \\time    :", re.findall(r"\\time\s+\d+/\d+", full))
    print("  \\partial :", re.findall(r"\\partial\s+[\d.]+", full))
    print("  \\clef    :", collections.Counter(re.findall(r"\\clef\s+\w+", full)))
    print("  \\tempo   :", re.findall(r"\\tempo\s+\S+\s*=\s*[\d.]+", full))
    print("  \\bar     :", re.findall(r'\\bar\s+"[^"]*"', full))
    print("  \\times   :", collections.Counter(re.findall(r"\\times\s+(\d+/\d+)", full)))
    print("  repeats  : \\repeat=%d  |:=%d  :|=%d  segno/coda=%d"
          % (full.count("\\repeat"), full.count("|:"), full.count(":|"),
             full.count("\\coda") + full.count("\\segno")))
    print('  midiInstrument:', re.findall(r'midiInstrument\s*=\s*#"([^"]+)"', full))
    print("  \\remove  :", re.findall(r"\\remove\s+\w+", full))
    print("  stem dirs:", collections.Counter(re.findall(r"\\stem\w+", full)))
    print("  copyright:", re.findall(r'copyright\s*=\s*"([^"]*)"', full))
    print("  text marks:", collections.Counter(
        re.findall(r"cresc\.|decresc\.|dolce|calando|Allegro", full)))
    print("  explicit naturals '!':", full.count("!"))


if __name__ == "__main__":
    main()
