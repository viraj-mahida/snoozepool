#!/usr/bin/env python3
"""Build the Solana dApp Store listing images from the app icon and emulator screenshots.

    python3 docs/dapp-store/make_assets.py <dir with raw 1080x2340 screenshots> [more dirs]

Writes, next to this file:
  icon-512.png      512x512, opaque (the store rejects transparency)
  banner-1200x600.png
  screenshots/NN-*.jpg  1080x1920 portrait (9:16), captioned, each well under 3 MB
Requires Pillow and the Inter font (falls back to DejaVu Sans).
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
INK = (242, 240, 236)
NIGHT = (11, 10, 9)
PAPER = (26, 23, 21)
DIM = (87, 81, 75)
DAWN = (194, 65, 12)

# (raw screenshot file, caption, sub-caption). First one sets the gallery size.
SHOTS = [
    ("10-practice-ring-lockscreen.png", "An alarm you can't sleep through", "Stake SKR on waking up. Doze and it goes to the pool."),
    ("r2-scan-mission.png", "Get out of bed to turn it off", "Scan the code you stuck in the kitchen or bathroom."),
    ("29-walk-mission.png", "Walk to wake up", "Choose a walk as your alarm activity."),
    ("challenge-booking.png", "Set a challenge", "Lock 10 test SKR on your alarm."),
    ("wake-signature.png", "Sign once in your wallet", "Finish your activity and sign within 10 minutes."),
    ("r2-tx-status.png", "Every transaction, step by step", "Approve in Seed Vault, watch it confirm, open the explorer."),
    ("42-you-made-it-confirm-awake.png", "Wake up, keep your stake", "Winners split what the sleepers left behind."),
    ("15-challenge-tab.png", "Your vault, your keys", "Withdraw unlocked SKR any time. Pause challenges any time."),
]


def font(size, bold=False):
    for path in (
        "/usr/share/fonts/truetype/sand-box/google/Inter/Inter-VariableFont_opsz,wght.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ):
        if os.path.exists(path):
            f = ImageFont.truetype(path, size)
            if bold and "Inter" in path:
                try:
                    f.set_variation_by_axes([size if size < 32 else 32, 700])
                except Exception:
                    pass
            return f
    return ImageFont.load_default()


def icon():
    src = Image.open(os.path.join(ROOT, "app/assets/icon.png")).convert("RGBA")
    flat = Image.new("RGB", src.size, NIGHT)
    flat.paste(src, mask=src.split()[3])
    flat.resize((512, 512), Image.LANCZOS).save(os.path.join(HERE, "icon-512.png"))
    return flat


def banner(flat_icon):
    im = Image.new("RGB", (1200, 600), NIGHT)
    d = ImageDraw.Draw(im)
    # A sunrise arc behind the clock.
    for r in range(420, 180, -6):
        t = (420 - r) / 240
        c = tuple(int(NIGHT[i] + (DAWN[i] - NIGHT[i]) * t * 0.55) for i in range(3))
        d.ellipse((900 - r, 600 - r * 0.9, 900 + r, 600 + r * 0.9), fill=c)
    clock = flat_icon.resize((360, 360), Image.LANCZOS)
    mask = Image.new("L", clock.size, 0)
    ImageDraw.Draw(mask).ellipse((62, 62, 298, 298), fill=255)
    im.paste(clock, (720, 110), mask)
    d.text((80, 190), "SnoozePool", font=font(84, True), fill=INK)
    d.text((84, 300), "Stake on waking up.", font=font(40), fill=(232, 165, 92))
    d.text((84, 356), "One activity. One signature.", font=font(32), fill=(200, 195, 188))
    im.save(os.path.join(HERE, "banner-1200x600.png"))


def wrap(draw, text, fnt, width):
    words, lines, line = text.split(), [], ""
    for w in words:
        trial = (line + " " + w).strip()
        if draw.textlength(trial, font=fnt) > width and line:
            lines.append(line)
            line = w
        else:
            line = trial
    return lines + [line]


def screenshot(raw_dirs, index, name, title, sub):
    found = [os.path.join(d, name) for d in raw_dirs if os.path.exists(os.path.join(d, name))]
    if not found:
        print("missing", name)
        return False
    path = found[-1]
    shot = Image.open(path).convert("RGB")
    im = Image.new("RGB", (1080, 1920), INK)
    d = ImageDraw.Draw(im)
    y = 90
    for line in wrap(d, title, font(64, True), 940):
        d.text((540, y), line, font=font(64, True), fill=PAPER, anchor="ma")
        y += 78
    y += 10
    for line in wrap(d, sub, font(36), 900):
        d.text((540, y), line, font=font(36), fill=DIM, anchor="ma")
        y += 48
    top = y + 40
    h = 1920 - top - 60
    w = int(shot.width * h / shot.height)
    shot = shot.resize((w, h), Image.LANCZOS)
    radius = 42
    mask = Image.new("L", shot.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, w - 1, h - 1), radius, fill=255)
    x = (1080 - w) // 2
    d.rounded_rectangle((x - 10, top - 10, x + w + 10, top + h + 10), radius + 10, fill=PAPER)
    im.paste(shot, (x, top), mask)
    out = os.path.join(HERE, "screenshots", f"{index:02d}-{os.path.splitext(name)[0]}.jpg")
    im.save(out, quality=88, optimize=True)
    return True


def main():
    raw_dirs = sys.argv[1:] or ["."]
    os.makedirs(os.path.join(HERE, "screenshots"), exist_ok=True)
    banner(icon())
    made = sum(screenshot(raw_dirs, i + 1, *spec) for i, spec in enumerate(SHOTS))
    print(f"icon, banner, {made} screenshots")


if __name__ == "__main__":
    main()
