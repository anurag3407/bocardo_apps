#!/usr/bin/env python3
"""
Builds the Rider and Partner launcher icons from the customer app's B mark, so the three apps
are told apart on the home screen: each gets its own background colour and a corner badge
(moped for Rider, storefront for Partner). The customer app's icons are the source and are
not changed.

  python3 scripts/generate-app-icons.py

Writes, per app, assets/images/{icon,android-icon-foreground,android-icon-background,
android-icon-monochrome,splash-icon}.png. Needs Pillow and the apps' node_modules (for the
MaterialCommunityIcons font that @expo/vector-icons ships).
"""
from __future__ import annotations

import json
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'customer-app' / 'assets' / 'images'
VI = ROOT / 'rider-app' / 'node_modules' / '@expo' / 'vector-icons' / 'build' / 'vendor' / 'react-native-vector-icons'
FONT = VI / 'Fonts' / 'MaterialCommunityIcons.ttf'
GLYPHS = json.loads((VI / 'glyphmaps' / 'MaterialCommunityIcons.json').read_text())

INK = '#0B1B26'
SKY = '#6CDCF9'
LIME = '#B4F55A'
SUN = '#FFD452'
WHITE = '#FFFFFF'

VARIANTS = {
    # bg: tile colour. halo: ring drawn around the B so its ink outline reads on a dark tile.
    # badge: disc fill, glyph colour and MaterialCommunityIcons name.
    'rider-app': dict(bg=SUN, halo=None, badge=INK, glyph_color=SUN, glyph='moped'),
    'restaurant-app': dict(bg=INK, halo=SKY, badge=LIME, glyph_color=INK, glyph='storefront'),
}

# Adaptive-icon layout on the 512 px foreground canvas. Android shows the inner 72/108 of it
# (radius ~171 px from centre) and masks it to the launcher's shape, so the badge stays within
# radius ~165.
CANVAS = 512
B_SCALE = 0.86  # the B shrinks a little and moves up-left to make room for the badge
B_CENTRE = (248, 244)
BADGE_C = (330, 344)
BADGE_R = 52
BADGE_GAP = 8  # ring of tile colour separating the badge from the B
GLYPH_PX = 70
HALO_PX = 8


def hex_rgba(h: str, a: int = 255) -> tuple[int, int, int, int]:
    h = h.lstrip('#')
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def disc_mask(size: int, centre: tuple[int, int], r: int) -> Image.Image:
    m = Image.new('L', (size * 4, size * 4), 0)
    cx, cy = centre[0] * 4, centre[1] * 4
    ImageDraw.Draw(m).ellipse((cx - r * 4, cy - r * 4, cx + r * 4, cy + r * 4), fill=255)
    return m.resize((size, size), Image.LANCZOS)


def glyph_mask(size: int, centre: tuple[int, int], name: str, px: int) -> Image.Image:
    scale = 4
    font = ImageFont.truetype(str(FONT), px * scale)
    ch = chr(GLYPHS[name])
    m = Image.new('L', (size * scale, size * scale), 0)
    d = ImageDraw.Draw(m)
    l, t, r, b = d.textbbox((0, 0), ch, font=font)
    x = centre[0] * scale - (l + r) / 2
    y = centre[1] * scale - (t + b) / 2
    d.text((x, y), ch, font=font, fill=255)
    return m.resize((size, size), Image.LANCZOS)


def build_mark(v: dict) -> tuple[Image.Image, Image.Image]:
    """Returns (colour mark, monochrome silhouette) on the 512 transparent canvas."""
    src = Image.open(SRC / 'android-icon-foreground.png').convert('RGBA')
    assert src.size == (CANVAS, CANVAS)
    l, t, r, btm = src.getchannel('A').getbbox()
    logo = src.crop((l, t, r, btm))
    logo = logo.resize((round(logo.width * B_SCALE), round(logo.height * B_SCALE)), Image.LANCZOS)
    b = Image.new('RGBA', src.size, (0, 0, 0, 0))
    b.alpha_composite(logo, (B_CENTRE[0] - logo.width // 2, B_CENTRE[1] - logo.height // 2))
    mark = Image.new('RGBA', b.size, (0, 0, 0, 0))

    b_alpha = b.getchannel('A')
    if v['halo']:
        grown = b_alpha.filter(ImageFilter.MaxFilter(HALO_PX * 2 + 1)).filter(ImageFilter.GaussianBlur(1))
        mark.paste(Image.new('RGBA', b.size, hex_rgba(v['halo'])), (0, 0), grown)
    mark.alpha_composite(b)

    # punch a gap around the badge, then draw the disc and glyph
    gap = disc_mask(CANVAS, BADGE_C, BADGE_R + BADGE_GAP)
    mark.putalpha(ImageChops.subtract(mark.getchannel('A'), gap))
    disc = disc_mask(CANVAS, BADGE_C, BADGE_R)
    mark.paste(Image.new('RGBA', b.size, hex_rgba(v['badge'])), (0, 0), disc)
    glyph = glyph_mask(CANVAS, BADGE_C, v['glyph'], GLYPH_PX)
    mark.paste(Image.new('RGBA', b.size, hex_rgba(v['glyph_color'])), (0, 0), glyph)

    # themed (Material You) icon: one-colour silhouette, glyph knocked out of the disc
    mono_a = ImageChops.subtract(b_alpha, gap)
    mono_a = ImageChops.lighter(mono_a, disc)
    mono_a = ImageChops.subtract(mono_a, glyph)
    mono = Image.new('RGBA', b.size, (255, 255, 255, 0))
    mono.putalpha(mono_a)
    return mark, mono


def scaled_centre(layer: Image.Image, factor: float, out: int) -> Image.Image:
    big = layer.resize((round(CANVAS * factor),) * 2, Image.LANCZOS)
    off = (big.size[0] - out) // 2
    if off >= 0:
        return big.crop((off, off, off + out, off + out))
    canvas = Image.new('RGBA', (out, out), (0, 0, 0, 0))
    canvas.alpha_composite(big, (-off, -off))
    return canvas


def bbox_width(path: Path, bg: tuple[int, int, int] | None = None) -> int:
    im = Image.open(path).convert('RGBA')
    if bg is None:
        box = im.getchannel('A').getbbox()
    else:
        diff = ImageChops.difference(im.convert('RGB'), Image.new('RGB', im.size, bg)).convert('L')
        box = diff.point(lambda p: 255 if p > 40 else 0).getbbox()
    return box[2] - box[0]


def main() -> None:
    fg_w = bbox_width(SRC / 'android-icon-foreground.png')
    splash_k = bbox_width(SRC / 'splash-icon.png') / fg_w
    icon_k = bbox_width(SRC / 'icon.png', hex_rgba(SKY)[:3]) / fg_w

    for app, v in VARIANTS.items():
        out = ROOT / app / 'assets' / 'images'
        mark, mono = build_mark(v)
        mark.save(out / 'android-icon-foreground.png', optimize=True)
        Image.new('RGBA', (CANVAS, CANVAS), hex_rgba(v['bg'])).save(out / 'android-icon-background.png', optimize=True)
        mono.resize((432, 432), Image.LANCZOS).save(out / 'android-icon-monochrome.png', optimize=True)
        scaled_centre(mark, splash_k, 512).save(out / 'splash-icon.png', optimize=True)
        icon = Image.new('RGBA', (1024, 1024), hex_rgba(v['bg']))
        icon.alpha_composite(scaled_centre(mark, icon_k, 1024))
        icon.convert('RGB').save(out / 'icon.png', optimize=True)
        print(f'{app}: icons written')


if __name__ == '__main__':
    main()
