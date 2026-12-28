#!/usr/bin/env python3
"""Cut Glance's portrait into the six parts that `src/glance.rs` moves.

    python3 cut-glance.py /path/to/art/Glance-avatar-4K.png [preview.png]

The portrait is not in the repository (`art/` is ignored); `assets/glance.png` is. It holds the
parts side by side, each on a cell the size of the whole figure, in the order feet, body, arms,
head, which is also the order they are painted in. Coordinates below are in the 4096 px portrait.
Change a number here, run this, and copy the printed constants into `src/glance.rs`.
"""
import sys

import numpy as np
from PIL import Image, ImageDraw

HIGH = 240  # the height of a cell
BOX = (699, 211, 3325, 3789)  # the figure in the portrait


def at(points):
    """Points measured on a half-size crop that starts at (600, 2000)."""
    return [(600 + 2 * x, 2000 + 2 * y) for x, y in points]


# Just under the helmet, left to right.
CHIN = at([(0, 140), (230, 120), (300, 145), (400, 172), (500, 184), (560, 184), (700, 170),
           (850, 146), (940, 124), (1000, 106), (1100, 80), (1350, 40)])
ARM_LEFT = at([(200, 186), (545, 186), (552, 260), (532, 335), (500, 405), (468, 475),
               (432, 540), (398, 612), (200, 620)])
ARM_RIGHT = at([(983, 160), (1230, 160), (1230, 610), (1072, 610), (1070, 540), (1064, 470),
                (1050, 390), (1030, 310), (1002, 235), (985, 175)])
# The seam between the body and the feet, left to right.
HEM = at([(300, 690), (450, 694), (560, 716), (700, 726), (850, 716), (960, 700), (1100, 690)])
INSET = 14
SPLIT = 600 + 2 * 722  # between the feet
# Where each part turns: neck, shoulders, the tops of the feet and the base of the body.
PIVOTS = {
    "NECK": at([(760, 170)])[0],
    "SHOULDER_LEFT": at([(520, 240)])[0],
    "SHOULDER_RIGHT": at([(1010, 215)])[0],
    "FOOT_LEFT": at([(540, 720)])[0],
    "FOOT_RIGHT": at([(895, 720)])[0],
    "BASE": at([(720, 890)])[0],
}
# The eyes, for blinking: centre and radii.
EYES = {"EYE_LEFT": (1643, 1622, 215, 258), "EYE_RIGHT": (2612, 1331, 205, 254)}


def below(line, size):
    """Everything under a line that runs the width of the picture."""
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).polygon([(0, size[1])] + [(0, line[0][1])] + line +
                                 [(size[0], line[-1][1]), (size[0], size[1])], fill=255)
    return np.array(mask) > 0


def inside(points, size):
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).polygon(points, fill=255)
    return np.array(mask) > 0


def smear(part, axis, reach, sign):
    """Grow a part past its cut, so that no hole opens when the part in front of it moves."""
    out = part.copy()
    solid = part[..., 3] > 200
    for step in range(1, reach + 1):
        # Take the colour from a little way in: the very edge is shaded and half clear.
        moved = np.roll(part, sign * (step + INSET), axis=axis)
        was = np.roll(solid, sign * (step + INSET), axis=axis) & np.roll(solid, sign * step, axis=axis)
        fill = was & (out[..., 3] < 200)
        out[fill] = moved[fill]
    return out


def main():
    source = Image.open(sys.argv[1]).convert("RGBA")
    pixels = np.array(source)
    size = source.size
    head = ~below(CHIN, size)
    feet = below(HEM, size) & ~head
    arm_left = inside(ARM_LEFT, size) & ~head & ~feet
    arm_right = inside(ARM_RIGHT, size) & ~head & ~feet
    body = ~(head | feet | arm_left | arm_right)
    columns = np.arange(size[0])[None, :] < SPLIT

    def cut(mask):
        part = pixels.copy()
        part[~mask] = 0
        return part

    body_part = cut(body)
    # Under the arms and up under the chin.
    for axis, sign in ((1, 1), (1, -1)):
        body_part = smear(body_part, axis, 70, sign)
    body_part = smear(body_part, 0, 110, -1)
    parts = [
        smear(cut(feet & columns), 0, 80, -1),
        smear(cut(feet & ~columns), 0, 80, -1),
        body_part,
        cut(arm_left),
        cut(arm_right),
        cut(head),
    ]
    scale = HIGH / (BOX[3] - BOX[1])
    wide = round((BOX[2] - BOX[0]) * scale)
    sheet = Image.new("RGBA", (wide * len(parts), HIGH))
    for i, part in enumerate(parts):
        cell = Image.fromarray(part).crop(BOX).convert("RGBa")
        cell = cell.resize((wide, HIGH), Image.LANCZOS).convert("RGBA")
        sheet.paste(cell, (i * wide, 0))
    sheet.save("assets/glance.png", optimize=True)
    print(f"const CELL: (usize, usize) = ({wide}, {HIGH});")
    for name, (x, y) in PIVOTS.items():
        print(f"const {name}: (f32, f32) = ({(x - BOX[0]) * scale:.1f}, {(y - BOX[1]) * scale:.1f});")
    for name, (x, y, rx, ry) in EYES.items():
        print(f"const {name}: [f32; 4] = [{(x - BOX[0]) * scale:.1f}, {(y - BOX[1]) * scale:.1f}, "
              f"{rx * scale:.1f}, {ry * scale:.1f}];")
    if len(sys.argv) > 2:
        # The parts pulled apart on a plain ground, to check the cuts by eye.
        gap = 30
        preview = Image.new("RGBA", ((wide + gap) * len(parts) * 3, HIGH * 3), (40, 90, 160, 255))
        big = sheet.resize((sheet.width * 3, HIGH * 3), Image.LANCZOS)
        for i in range(len(parts)):
            cell = big.crop((i * wide * 3, 0, (i + 1) * wide * 3, HIGH * 3))
            preview.alpha_composite(cell, (i * (wide + gap) * 3, 0))
        preview.save(sys.argv[2])


if __name__ == "__main__":
    main()
