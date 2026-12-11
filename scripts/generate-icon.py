#!/usr/bin/env python3
"""生成 S3Brow 应用图标（PNG / ICNS / ICO / Linux 多尺寸）。"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build"
BUILD.mkdir(exist_ok=True)

SIZE = 1024
MARGIN = 64
RADIUS = 216

# 配色：深蓝 -> 青
C1 = (43, 92, 255)
C2 = (0, 196, 232)


def diagonal_gradient(size: int) -> Image.Image:
    small = Image.new("RGB", (256, 256))
    px = small.load()
    for y in range(256):
        for x in range(256):
            t = x / 255 * 0.42 + y / 255 * 0.58
            px[x, y] = (
                round(C1[0] + (C2[0] - C1[0]) * t),
                round(C1[1] + (C2[1] - C1[1]) * t),
                round(C1[2] + (C2[2] - C1[2]) * t),
            )
    return small.resize((size, size), Image.BICUBIC)


def build_icon() -> Image.Image:
    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

    # 圆角背景 + 渐变
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [MARGIN, MARGIN, SIZE - MARGIN, SIZE - MARGIN], radius=RADIUS, fill=255
    )
    canvas.paste(diagonal_gradient(SIZE), (0, 0), mask)
    draw = ImageDraw.Draw(canvas, "RGBA")

    # 轻微内描边，提升质感
    draw.rounded_rectangle(
        [MARGIN, MARGIN, SIZE - MARGIN, SIZE - MARGIN],
        radius=RADIUS,
        outline=(255, 255, 255, 46),
        width=3,
    )

    white = (255, 255, 255, 255)

    # 云朵：多个椭圆 + 底部圆角矩形组合
    draw.ellipse([240, 400, 505, 645], fill=white)
    draw.ellipse([318, 336, 668, 646], fill=white)
    draw.ellipse([520, 292, 812, 596], fill=white)
    draw.rounded_rectangle([330, 470, 790, 646], radius=88, fill=white)

    # 云上高光
    highlight = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    hd = ImageDraw.Draw(highlight)
    hd.ellipse([520, 318, 760, 430], fill=(255, 255, 255, 70))
    canvas = Image.alpha_composite(canvas, highlight)
    draw = ImageDraw.Draw(canvas, "RGBA")

    # 上传箭头（向上）
    draw.rounded_rectangle([385, 728, 415, 842], radius=15, fill=white)
    draw.polygon([(343, 742), (457, 742), (400, 662)], fill=white)

    # 下载箭头（向下）
    draw.rounded_rectangle([609, 662, 639, 776], radius=15, fill=white)
    draw.polygon([(567, 762), (681, 762), (624, 842)], fill=white)

    return canvas


def main() -> None:
    icon = build_icon()
    png_path = BUILD / "icon.png"
    icon.save(png_path)
    print(f"生成 {png_path}")

    # Windows ico（多尺寸）
    icon.save(BUILD / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("生成 build/icon.ico")

    # Linux 多尺寸
    icons_dir = BUILD / "icons"
    icons_dir.mkdir(exist_ok=True)
    for size in (16, 24, 32, 48, 64, 128, 256, 512, 1024):
        icon.resize((size, size), Image.LANCZOS).save(icons_dir / f"{size}x{size}.png")
    print("生成 build/icons/")

    # macOS iconset（供 iconutil 转 icns）
    iconset = BUILD / "icon.iconset"
    iconset.mkdir(exist_ok=True)
    variants = {
        "icon_16x16.png": 16,
        "icon_16x16@2x.png": 32,
        "icon_32x32.png": 32,
        "icon_32x32@2x.png": 64,
        "icon_128x128.png": 128,
        "icon_128x128@2x.png": 256,
        "icon_256x256.png": 256,
        "icon_256x256@2x.png": 512,
        "icon_512x512.png": 512,
        "icon_512x512@2x.png": 1024,
    }
    for name, size in variants.items():
        icon.resize((size, size), Image.LANCZOS).save(iconset / name)
    print("生成 build/icon.iconset/")


if __name__ == "__main__":
    main()
