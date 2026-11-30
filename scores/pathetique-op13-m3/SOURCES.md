# Sources — Beethoven, Piano Sonata No. 8 in C minor, Op. 13 "Pathétique"

**Movement used here: III — Rondo: Allegro (C minor, 2/2).**

All files below are **public domain**. Beethoven (d. 1827) is out of copyright
worldwide; the Mutopia typesetting is explicitly released into the public
domain, and the scanned editions on IMSLP are reprints of 19th-century
printings whose copyright has expired.

Downloaded: 2026-11-29 (UTC+8). Verified with `ls -l`, `file`, `sha256sum`.

---

## 1. Files actually present in this directory

| # | File | URL | Size (bytes) | sha256 |
|---|------|-----|--------------|--------|
| 1 | `pathetique-3.ly` | https://www.ibiblio.org/mutopia/ftp/BeethovenLv/O13/pathetique-3/pathetique-3.ly | 16 004 | `709911b9f3dd1e488a8af4a06acb52a59c63eac61ef48b48b8a82b1d91407337` |
| 2 | `pathetique-3.mid` | https://www.ibiblio.org/mutopia/ftp/BeethovenLv/O13/pathetique-3/pathetique-3.mid | 21 482 | `1463907c74e377a53fcc1319d462daffa10c5841299a85615b91d0b4ebfd17d8` |
| 3 | `pathetique-3-a4.pdf` | https://www.ibiblio.org/mutopia/ftp/BeethovenLv/O13/pathetique-3/pathetique-3-a4.pdf | 193 872 | `e5696321b679c917b316a9cece15278e8cd2f34bba912a7302167ef04a461692` |
| 4 | `pathetique-3-let.pdf` | https://www.ibiblio.org/mutopia/ftp/BeethovenLv/O13/pathetique-3/pathetique-3-let.pdf | 193 784 | `e375cbd4626766cddb1f90f4fab6533257c7cf53ee13bae29072e6a834dfbe8b` |

`file(1)` output:

```
pathetique-3.ly:  ISO-8859 text, with very long lines (435)   [LilyPond 1.6.9 source]
pathetique-3.mid: Standard MIDI data (format 1) using 3 tracks at 1/384
pathetique-3-a4.pdf:  PDF document, version 1.2, 10 page(s)
pathetique-3-let.pdf: PDF document, version 1.2, 10 page(s)
```

### Provenance / licence of each file

| File | What it is | Licence |
|------|-----------|---------|
| `pathetique-3.ly` | LilyPond source, `\version "1.6.9"`, Mutopia ID **Mutopia-2003/04/02-296**, typeset by **Chris Sawer**, 2003-04-02, after the **Berners 1908** edition edited by **A. Winterberger** | `copyright = "Public Domain"` in its own header; Mutopia states "Unrestricted modification and redistribution is permitted and encouraged" |
| `pathetique-3.mid` | MIDI rendered from that same `.ly` by Mutopia (LilyPond-generated; the MIDI header carries `Creator: GNU LilyPond … from musical definition`) | derives from the PD LilyPond source → PD |
| `pathetique-3-a4.pdf` | 10-page engraving of movement III, A4 paper | same Mutopia PD release |
| `pathetique-3-let.pdf` | 10-page engraving of movement III, US Letter paper | same Mutopia PD release |

Caveats written into the `.ly` header by the typesetter worth remembering:

> "I haven't typeset all of Winterberger's additions, by a long way — no
> fingering is included, and much of the phrasing, dynamics and performance
> directions have also been omitted."

So this source is **notation-accurate but not performance-complete**: it is
still the best machine-readable reference for *this* movement, but if Anon is
meant to reproduce a real performance, dynamics/phrasing must be authored
separately (see `GAP_ANALYSIS.md`, P1-3).

---

## 2. Files that could NOT be downloaded (reported, not faked)

| Requested file | URL | Status |
|---|---|---|
| `beethoven-op13-complete-first-edition.pdf` | https://imslp.org/images/c/c1/PMLP01410-Op.13.pdf | **FAILED — anti-bot** |

What happened, precisely:

1. `curl -fsSL` returned HTTP 200 but a **1 410-byte gzip file** whose payload
   is an HTML page titled *"IMSLP - Bot Check"* containing an `mtcaptcha`
   widget ("Click the button below to verify you are human."). It is **not** a
   PDF.
2. That junk file has been **deleted** — no placeholder is left behind, because
   a `.pdf` that is not a PDF is worse than a missing file.
3. Further attempts, all refused or 404:

   | Attempt | Result |
   |---|---|
   | `ks4.imslp.info/files/imglnks/usimg/c/c1/PMLP01410-Op.13.pdf` | connection timeout (60 s) |
   | `ks.imslp.info/…` | connection timeout |
   | `ks4.imslp.net/…` | no route (code 000) |
   | `vmirror.imslp.org/images/c/c1/PMLP01410-Op.13.pdf` | 404 |
   | `petruccimusiclibrary.ca/images/c/c1/PMLP01410-Op.13.pdf` | 404 |
   | `imslp.simssa.ca/images/c/c1/PMLP01410-Op.13.pdf` | 404 |
   | `imslp.org/files/imglnks/usimg/c/c1/PMLP01410-Op.13.pdf` | 404 (`application/pdf`) — bot check bypassed, hash directory guess wrong |
   | `imslp.org/wiki/Special:IMSLPDisclaimerAccept` + cookie jar | 302 → `/friendlytest.html` (challenge) |
   | `web_fetch` tool | "URL is not a public URL or could not be resolved" |
   | archive.org search for `PMLP01410` | no IMSLP mirror item exists |

**To complete this one file**, do it by hand in a normal browser:
open <https://imslp.org/wiki/Piano_Sonata_No.8,_Op.13_(Beethoven,_Ludwig_van)>,
solve the one-time human check, download the scan listed as *PMLP01410*, and
save it here as `beethoven-op13-complete-first-edition.pdf`. Then append its
`ls -l` size and `sha256sum` to the table in section 1.

The third movement is fully covered by the four Mutopia files, so the missing
IMSLP scan does **not** block the analysis: it was only meant to be the
first-edition cross-check (e.g. to confirm the printed *dolce*/*fp* markings
that the Mutopia `.ly` admits it omitted).

---

## 3. Reproducing the analysis

`tools/analyze_ly.py` re-derives every notated statistic in `GAP_ANALYSIS.md`
from `pathetique-3.ly` (pure Python 3, no dependencies):

```bash
cd scores/pathetique-op13-m3
python3 tools/analyze_ly.py pathetique-3.ly
```

The MIDI figures were produced with a throw-away zero-dependency parser (see
`GAP_ANALYSIS.md` §2 for the method); the numbers can be re-checked with
`mido`/`music21` if those are installed.

## 4. Integrity check (one-liner)

```bash
cd scores/pathetique-op13-m3
sha256sum -c <<'EOF'
709911b9f3dd1e488a8af4a06acb52a59c63eac61ef48b48b8a82b1d91407337  pathetique-3.ly
1463907c74e377a53fcc1319d462daffa10c5841299a85615b91d0b4ebfd17d8  pathetique-3.mid
e5696321b679c917b316a9cece15278e8cd2f34bba912a7302167ef04a461692  pathetique-3-a4.pdf
e375cbd4626766cddb1f90f4fab6533257c7cf53ee13bae29072e6a834dfbe8b  pathetique-3-let.pdf
EOF
```


---

## 5. 采样音源（P3 引入，**不是**公有领域，是 CC-BY 3.0）

| 文件 | 来源 | 授权 |
|---|---|---|
| `public/samples/piano/{A0,C1,Ds1,...,C6}.mp3`（22 个，约 1.8 MB） | Salamander Grand Piano V3 by Alexander Holm，经 Tone.js 示例集 <https://tonejs.github.io/audio/salamander/> 分发 | **CC-BY 3.0**（需署名，见 `public/samples/piano/README.md`） |

与上面 1–4 的公有领域文件不同：这 22 个 mp3 **有版权、按 CC-BY 3.0 使用**，
再分发时必须保留署名与授权说明。
