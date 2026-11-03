#!/usr/bin/env python3
"""Generate crisp PNG icons (16, 32, 48, 128) for YouTube Halfway Thumbnails using stdlib only."""

import pathlib
import struct
import zlib

ICONS_DIR = pathlib.Path(__file__).resolve().parent.parent / "icons"


def make_png(size: int) -> bytes:
    width = height = size
    raw_rows = bytearray()

    center = (size - 1) / 2.0
    radius = size * 0.44
    corner = size * 0.22

    for y in range(height):
        raw_rows.append(0)  # Filter type 0 (None)
        for x in range(width):
            # Rounded square distance check
            dx = max(abs(x - center) - (radius - corner), 0.0)
            dy = max(abs(y - center) - (radius - corner), 0.0)
            dist = (dx * dx + dy * dy) ** 0.5

            if dist > corner + 0.8:
                raw_rows.extend((0, 0, 0, 0))
                continue

            # Left half = dark slate (uploaded), Right half = vibrant red (halfway 50% split)
            nx = x / float(size)
            ny = y / float(size)

            # Vertical split line right down the middle (50% halfway mark!)
            if abs(nx - 0.5) < max(0.03, 1.2 / size):
                r, g, b, a = (255, 255, 255, 255)
            elif nx < 0.5:
                # Left side: dark charcoal
                r, g, b, a = (30, 41, 59, 255)
            else:
                # Right side: YouTube crimson red
                r, g, b, a = (239, 68, 68, 255)

            # Draw a play triangle in the center
            # Triangle bounds: x in [0.36, 0.68], y centered at 0.5
            if 0.36 <= nx <= 0.68:
                half_h = (0.68 - nx) * 0.62
                if abs(ny - 0.5) <= half_h:
                    r, g, b, a = (255, 255, 255, 255)

            # Anti-alias edge
            if dist > corner - 0.5:
                alpha_scale = max(0.0, min(1.0, (corner + 0.8 - dist) / 1.3))
                a = int(a * alpha_scale)

            raw_rows.extend((r, g, b, a))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw_rows), level=9)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def main() -> None:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    for sz in (16, 32, 48, 128):
        out = ICONS_DIR / f"icon{sz}.png"
        out.write_bytes(make_png(sz))
        print(f"Generated {out} ({out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
