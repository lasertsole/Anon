"""Measure the original Mutopia PDF layout: systems per page and bars per system.

Renders every page with pypdfium2, finds staff lines (long dark rows) and
barlines (tall dark columns inside a staff), then prints a per-system bar count.
Used to verify that the Anon renderer's 4-bars-per-system layout matches the
source edition. Pure-python (PIL only, no numpy) so it runs on the dev box.
"""

import sys

import pypdfium2 as pdfium


def analyze(path):
    pdf = pdfium.PdfDocument(path)
    totals = 0
    for page_index in range(len(pdf)):
        page = pdf[page_index]
        image = page.render(scale=2.0).to_pil().convert("L")
        width, height = image.size
        data = image.tobytes()
        dark = [[data[y * width + x] < 128 for x in range(width)] for y in range(height)]

        row_counts = [sum(row) for row in dark]
        rows = [y for y in range(height) if row_counts[y] > width * 0.2]
        groups = []
        for row in rows:
            if groups and row - groups[-1][-1] <= 2:
                groups[-1].append(row)
            else:
                groups.append([row])
        lines = [sum(group) // len(group) for group in groups]

        staves = [lines[i : i + 5] for i in range(0, len(lines), 5) if len(lines[i : i + 5]) == 5]
        systems = [(staves[i], staves[i + 1]) for i in range(0, len(staves), 2) if i + 1 < len(staves)]

        print(f"page {page_index + 1}: {len(systems)} systems")
        for index, (upper, lower) in enumerate(systems, 1):
            top = upper[0] - 4
            bottom = lower[-1] + 4
            height_band = bottom - top
            columns = []
            for x in range(width):
                count = 0
                for y in range(top, bottom):
                    count += dark[y][x]
                if count > height_band * 0.55:
                    columns.append(x)
            merged = []
            for col in columns:
                if merged and col - merged[-1][-1] <= 3:
                    merged[-1].append(col)
                else:
                    merged.append([col])
            xs = [sum(m) // len(m) for m in merged]
            # Ignore the brace on the far left, count the remaining barlines.
            print(f"  system {index}: {len(xs)} barlines x={xs}")
            totals += len(xs)
    print("total barlines:", totals)


if __name__ == "__main__":
    analyze(sys.argv[1])
