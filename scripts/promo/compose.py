"""Puts the promo video together from the recorded scenes.

  python3 scripts/promo/compose.py                 all frames, one worker per core
  python3 scripts/promo/compose.py --at 3.5,17     only these moments, for a look
  python3 scripts/promo/compose.py --screenshots   the store screenshots instead

Reads dist/promo/{frames,ui,shots}; writes dist/promo/out/ and dist/promo/pack/.
"""

import functools
import json
import os
import sys
from multiprocessing import Pool
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
WORK = HERE.parent.parent / "dist" / "promo"
PLAN = json.loads((HERE / "scenes.json").read_text())
FPS, END, SCENES = PLAN["fps"], PLAN["end"], PLAN["scenes"]

FULL = (1920, 1080)
WINDOW = (160, 130, 1600, 900)  # the page in the first part of the video
POPUP = (816, 176, 920)  # x, y, width; the popup is 800x600
PAGE_WIDTH, PLAYER_WIDTH, POPUP_WIDTH = 1680, 1440, 800  # CSS pixels
LAUNCHER = (1643.5, 917)  # the player button in the page's bottom bar

PLAYER_AT = 14  # the player opens; the window grows into it just before
ZOOM = (13.85, 14.5)
TITLES = {
    "stock": (0.15, 1.95),
    "wide": (2.0, 4.35),
    "queue": (4.45, 7.0),
    "themes": (7.1, 12.65),
    "fonts": (12.75, 13.85),
}
CAPTIONS = {
    "player": (14.35, 16.9),
    "contours": (17.1, 20.3),
    "visuals": (20.6, 25.8),
    "karaoke": (26.3, 33.8),
    "cover": (34.4, 39.8),
    "clock": (40.3, 42.0),
}
# When the pointer shows in the fullscreen scenes: in from, out by.
POINTER = {"visuals": (20.1, 25.9, 0.3), "queue": (34.6, 39.9, 0.2)}


def clamp(u):
    return min(1, max(0, u))


def smooth(u):
    u = clamp(u)
    return u * u * (3 - 2 * u)


def ease(u):
    u = clamp(u)
    return 4 * u**3 if u < 0.5 else 1 - (-2 * u + 2) ** 3 / 2


def fade(t, start, end, fade_in, fade_out):
    return min(smooth((t - start) / fade_in), smooth((end - t) / fade_out))


@functools.lru_cache(None)
def ui(name):
    return Image.open(WORK / "ui" / f"{name}.png").convert("RGBA")


@functools.lru_cache(None)
def pointers(scene):
    return json.loads((WORK / "frames" / f"{scene}.json").read_text())


@functools.lru_cache(None)
def last_index(scene):
    return len(list((WORK / "frames" / scene).glob("*.jpg"))) - 1


def load(scene, index):
    return Image.open(WORK / "frames" / scene / f"{index:05d}.jpg").convert("RGB")


def index_at(scene, t):
    index = round((t - SCENES[scene]["from"]) * FPS)
    return max(0, min(index, last_index(scene)))


def scene_frame(scene, t):
    return load(scene, index_at(scene, t))


@functools.lru_cache(8)
def rounded(width, height, radius):
    mask = Image.new("L", (width * 2, height * 2), 0)
    box = (0, 0, width * 2 - 1, height * 2 - 1)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius * 2, fill=255)
    return mask.resize((width, height), Image.LANCZOS)


@functools.lru_cache(2)
def shadow(width, height):
    image = Image.new("RGBA", (width + 120, height + 120), (0, 0, 0, 0))
    image.paste((0, 0, 0, 170), (60, 76, 60 + width, 76 + height))
    return image.filter(ImageFilter.GaussianBlur(24))


def overlay(frame, image, x, y, opacity=1.0):
    if opacity <= 0:
        return
    if opacity < 1:
        image = image.copy()
        image.putalpha(image.getchannel("A").point(lambda v: int(v * opacity)))
    frame.paste(image, (round(x), round(y)), image)


def draw_pointer(frame, x, y, pressed, opacity=1.0):
    if opacity <= 0:
        return
    if pressed > 0:
        radius = int(14 + 30 * (1 - pressed))
        ring = Image.new("RGBA", (120, 120), (0, 0, 0, 0))
        box = (60 - radius, 60 - radius, 60 + radius, 60 + radius)
        color = (255, 255, 255, int(220 * pressed))
        ImageDraw.Draw(ring).ellipse(box, outline=color, width=4)
        overlay(frame, ring, x - 60, y - 60, opacity)
    arrow = ui("cursor")
    if pressed > 0:
        scale = 1 - 0.12 * pressed
        size = (int(arrow.width * scale), int(arrow.height * scale))
        arrow = arrow.resize(size, Image.LANCZOS)
    overlay(frame, arrow, x - 4, y - 4, opacity)


def on_screen(pointer):
    """A recorded pointer place, in the pixels of the windowed part."""
    if pointer["surface"] == "popup":
        scale = POPUP[2] / POPUP_WIDTH
        return POPUP[0] + pointer["x"] * scale, POPUP[1] + pointer["y"] * scale
    scale = WINDOW[2] / PAGE_WIDTH
    return WINDOW[0] + pointer["x"] * scale, WINDOW[1] + pointer["y"] * scale


def page_image(t):
    """The page inside the window, with soft changes between its states."""
    if t < SCENES["panel"]["from"]:
        image = scene_frame("page", t)
        if 2 <= t < 2.35:  # stock SoundCloud to the toolkit
            image = Image.blend(load("page", 2 * FPS - 1), image, smooth((t - 2) / 0.35))
        return image
    image = scene_frame("panel", t)
    if t < 7.3:
        image = Image.blend(load("page", last_index("page")), image, smooth((t - 7) / 0.3))
    return image


def draw_popup(frame, t):
    opacity = fade(t, 7.15, 13.75, 0.25, 0.25)
    if opacity <= 0:
        return
    x, y, width = POPUP
    height = width * 3 // 4
    popup = load("popup", index_at("panel", t)).resize((width, height), Image.LANCZOS)
    popup = popup.convert("RGBA")
    popup.putalpha(rounded(width, height, 14))
    overlay(frame, shadow(width, height), x - 60, y - 60, opacity)
    overlay(frame, popup, x, y - 14 * (1 - opacity), opacity)


def draw_window_pointer(frame, t):
    if t < 13:
        scene = "page" if t < SCENES["panel"]["from"] else "panel"
        pointer = pointers(scene)[index_at(scene, t)]
        opacity = smooth((t - 2.9) / 0.3)
        draw_pointer(frame, *on_screen(pointer), pointer["pressed"], opacity)
        return
    # From the popup to the player button, across both surfaces.
    x0, y0 = on_screen(pointers("panel")[index_at("panel", 12.95) - 1])
    scale = WINDOW[2] / PAGE_WIDTH
    x1, y1 = WINDOW[0] + LAUNCHER[0] * scale, WINDOW[1] + LAUNCHER[1] * scale
    u = ease((t - 13.05) / 0.6)
    pressed = max(0, 1 - (t - 13.75) * 5) if t >= 13.75 else 0
    draw_pointer(frame, x0 + (x1 - x0) * u, y0 + (y1 - y0) * u, pressed)


def windowed(t):
    """The first part: the page in a window, which then grows into the player."""
    grow = ease((t - ZOOM[0]) / (ZOOM[1] - ZOOM[0]))
    x, y, width, height = (round(a + (b - a) * grow) for a, b in zip(WINDOW, (0, 0, *FULL)))
    image = page_image(min(t, PLAYER_AT - 1 / FPS))
    if t >= PLAYER_AT:
        image = Image.blend(image, scene_frame("contours", t), smooth((t - PLAYER_AT) / 0.45))
    frame = ui("backdrop").convert("RGB")
    corners = rounded(width, height, max(0, round(16 * (1 - grow))))
    frame.paste(image.resize((width, height), Image.LANCZOS), (x, y), corners)
    draw_popup(frame, t)
    if t < ZOOM[0]:
        draw_window_pointer(frame, t)
    for name, (start, end) in TITLES.items():
        rise = (1 - smooth((t - start) / 0.3)) * 10
        overlay(frame, ui(f"title-{name}"), 0, rise, fade(t, start, end, 0.3, 0.25) * (1 - grow))
    return frame


def fullscreen(t):
    order = ["contours", "visuals", "lyrics", "queue", "clock", "outro"]
    at = max(i for i, name in enumerate(order) if t >= SCENES[name]["from"])
    scene, start = order[at], SCENES[order[at]]["from"]
    frame = scene_frame(scene, t)
    if at and t < start + 0.4:
        frame = Image.blend(scene_frame(order[at - 1], t), frame, smooth((t - start) / 0.4))
    if scene in POINTER:
        shown, gone, fade_out = POINTER[scene]
        pointer = pointers(scene)[index_at(scene, t)]
        scale = FULL[0] / PLAYER_WIDTH
        opacity = fade(t, shown, gone, 0.25, fade_out)
        draw_pointer(frame, pointer["x"] * scale, pointer["y"] * scale, pointer["pressed"], opacity)
    if scene == "outro":
        overlay(frame, ui("end"), 0, 0, smooth((t - 42.25) / 0.5))
    return frame


def compose(t):
    frame = windowed(t) if t < ZOOM[1] else fullscreen(t)
    for name, (start, end) in CAPTIONS.items():
        rise = (1 - smooth((t - start) / 0.35)) * 12
        overlay(frame, ui(f"caption-{name}"), 0, 750 + rise, fade(t, start, end, 0.35, 0.3))
    light = min(smooth(t / 0.35), smooth((END - t) / 0.8))
    return frame if light >= 1 else Image.blend(Image.new("RGB", FULL), frame, light)


def save(index):
    compose(index / FPS).save(WORK / "out" / f"{index:05d}.jpg", quality=95, subsampling=0)


def save_screenshots():
    (WORK / "pack").mkdir(parents=True, exist_ok=True)
    shots = sorted((WORK / "shots").glob("*.png"))
    for shot in shots:
        # The store takes 1280x800 without an alpha channel.
        image = Image.open(shot).convert("RGB").resize((1280, 800), Image.LANCZOS)
        image.save(WORK / "pack" / shot.name, optimize=True)
    print(f"store screenshots: {len(shots)}")


def main():
    args = sys.argv[1:]
    if args == ["--screenshots"]:
        save_screenshots()
        return
    out = WORK / "out"
    out.mkdir(parents=True, exist_ok=True)
    if args and args[0] == "--at":
        for t in map(float, args[1].split(",")):
            compose(t).save(out / f"at-{t:05.2f}.jpg", quality=92)
        return
    for old in out.glob("*.jpg"):
        old.unlink()
    count = round(END * FPS)
    with Pool(os.cpu_count()) as pool:
        for _ in pool.imap_unordered(save, range(count), chunksize=16):
            pass
    print(f"composed frames: {count}")


if __name__ == "__main__":
    main()
