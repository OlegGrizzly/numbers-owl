#!/usr/bin/env python3
"""Озвучка всех фраз из js/phrases.js → папка audio/.

Два движка:
  edge        — бесплатные голоса Microsoft Edge (пакет edge-tts), без ключа.
  elevenlabs  — эмоциональные голоса ElevenLabs (модель eleven_v4), нужен API-ключ.

Ключ ElevenLabs берётся из переменной ELEVENLABS_API_KEY или из файла
~/.config/numbers-game/elevenlabs_key (вне папки игры, чтобы случайно не опубликовать).

Примеры:
  tools/generate_audio.sh                                   # доозвучить изменённые фразы текущим голосом
  tools/generate_audio.sh --engine elevenlabs --list-voices # список голосов
  tools/generate_audio.sh --engine elevenlabs --samples     # пробные фразы 3 голосами → samples/index.html
  tools/generate_audio.sh --engine elevenlabs --voice <ID>  # переозвучить всё выбранным голосом

Выбранный движок и голос запоминаются в tools/voice.json и используются по умолчанию.
Перегенерируются только изменившиеся фразы (хэши в audio/.manifest.json); --force — всё заново.
"""
import argparse
import asyncio
import hashlib
import html
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PHRASES_JS = ROOT / "js" / "phrases.js"
AUDIO_DIR = ROOT / "audio"
MANIFEST = AUDIO_DIR / ".manifest.json"
CONFIG = ROOT / "tools" / "voice.json"
SAMPLES_DIR = ROOT / "samples"
KEY_FILE = Path.home() / ".config" / "numbers-game" / "elevenlabs_key"
EL_API = "https://api.elevenlabs.io"
EL_MODEL = "eleven_v4"

# Фразы для сравнения голосов: приветствие, название цифры, стишок, похвала, вопрос, мягкая подсказка, счёт
SAMPLE_KEYS = ["welcome", "this5", "rhyme3", "praise1", "find2", "f_many", "n3"]

DEFAULT_CONFIG = {"engine": "edge", "voice": "ru-RU-SvetlanaNeural", "stability": 0.4}


def load_phrases() -> dict:
    src = PHRASES_JS.read_text(encoding="utf-8")
    start = src.index("{", src.index("\nwindow.PHRASES"))
    end = src.rindex("}") + 1
    return json.loads(src[start:end])


def load_config() -> dict:
    cfg = dict(DEFAULT_CONFIG)
    if CONFIG.exists():
        cfg.update(json.loads(CONFIG.read_text(encoding="utf-8")))
    return cfg


def trim(raw: Path, out: Path, rate: int = 24000, bitrate: str = "64k") -> None:
    """Обрезает тишину в начале и конце, сохраняет моно mp3."""
    flt = (
        "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03,"
        "areverse,"
        "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.12,"
        "areverse"
    )
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(raw), "-af", flt,
         "-ac", "1", "-ar", str(rate), "-b:a", bitrate, str(out)],
        check=True,
    )


# ---------------------------------------------------------------- edge-tts
EDGE_RATE_DEFAULT = "-12%"
EDGE_RATE_COUNT = "-5%"
EDGE_PITCH = "+6Hz"


async def edge_synth(key: str, text: str, voice: str, raw: Path) -> None:
    import edge_tts  # импорт здесь: для ElevenLabs пакет не нужен

    rate = EDGE_RATE_COUNT if re.fullmatch(r"n\d+", key) else EDGE_RATE_DEFAULT
    await asyncio.wait_for(
        edge_tts.Communicate(text, voice, rate=rate, pitch=EDGE_PITCH).save(str(raw)),
        timeout=25,
    )


# ---------------------------------------------------------------- ElevenLabs
class ElevenLabsError(Exception):
    def __init__(self, status, message, retry=False):
        super().__init__(f"HTTP {status}: {message}")
        self.status = status
        self.retry = retry


def el_key() -> str:
    key = os.environ.get("ELEVENLABS_API_KEY", "").strip()
    if not key and KEY_FILE.exists():
        key = KEY_FILE.read_text(encoding="utf-8").strip()
    if not key:
        sys.exit(
            "Не найден ключ ElevenLabs.\n"
            "Скопируйте ключ в буфер обмена и выполните в Терминале:\n"
            "  mkdir -p ~/.config/numbers-game && pbpaste > ~/.config/numbers-game/elevenlabs_key "
            "&& chmod 600 ~/.config/numbers-game/elevenlabs_key"
        )
    return key


def el_call(path: str, key: str, payload=None, params=None) -> bytes:
    url = EL_API + path + ("?" + urllib.parse.urlencode(params, doseq=True) if params else "")
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(
        url, data=data, method="POST" if data else "GET",
        headers={"xi-api-key": key, "Content-Type": "application/json", "Accept": "*/*"},
    )
    try:
        with urllib.request.urlopen(req, timeout=90) as resp:
            return resp.read()
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8", "replace")
        try:
            detail = json.loads(body).get("detail", body)
            if isinstance(detail, dict):
                detail = detail.get("message") or detail.get("status") or json.dumps(detail, ensure_ascii=False)
        except ValueError:
            detail = body
        raise ElevenLabsError(err.code, str(detail)[:300], retry=err.code in (429, 500, 502, 503, 504)) from None


# Интонация для каждой группы фраз: теги эмоций Eleven v4 (в подписи на экране не попадают)
def el_tag(key: str) -> str:
    if re.fullmatch(r"n\d+", key):
        return ""  # короткие числа при счёте — без тегов, чтобы не было артефактов
    if key.startswith(("praise", "traced", "star", "fok", "total")) or key in ("welcome", "game_done", "board_win"):
        return "[excited]"
    if key.startswith("this"):
        return "[happily]"
    if key.startswith("rhyme"):
        return "[playfully]"
    if key.startswith(("find", "c_")) or key in ("f_how", "count_which", "say_ask", "say_ask10"):
        return "[curious]"
    if key in ("try_again", "hint_star", "f_many", "count_left", "together", "rest", "say_repeat", "say_heard"):
        return "[warmly]"
    return "[cheerfully]"


# Словарь произношения для ElevenLabs: подсказки ударения, только для синтеза (на экран не попадают).
# Проверено на слух: «оди́н» со знаком ударения звучит правильно, без него — странно.
PRONOUNCE = {
    "один": "оди́н",
}


def el_pronounce(text: str) -> str:
    for word, spoken in PRONOUNCE.items():
        text = re.sub(
            rf"\b{word}\b",
            lambda m: spoken.capitalize() if m.group(0)[0].isupper() else spoken,
            text,
            flags=re.IGNORECASE,
        )
    return text


def el_text(key: str, text: str) -> str:
    tag = el_tag(key)
    text = el_pronounce(text)
    return f"{tag} {text}" if tag else text


def el_synth_blocking(key: str, text: str, voice_id: str, stability: float, raw: Path, api_key: str) -> None:
    payload = {
        "text": el_text(key, text),
        "model_id": EL_MODEL,
        "language_code": "ru",
        "voice_settings": {"stability": stability, "similarity_boost": 0.75},
        "seed": 7,
    }
    audio = el_call(f"/v1/text-to-speech/{voice_id}", api_key, payload, {"output_format": "mp3_44100_128"})
    raw.write_bytes(audio)


def el_voices(api_key: str) -> list:
    voices, token = [], None
    for _ in range(10):
        params = {"page_size": 100}
        if token:
            params["next_page_token"] = token
        data = json.loads(el_call("/v2/voices", api_key, params=params))
        voices += data.get("voices", [])
        token = data.get("next_page_token")
        if not data.get("has_more") or not token:
            break
    return voices


def voice_row(v: dict) -> str:
    lab = v.get("labels") or {}
    desc = (v.get("description") or lab.get("descriptive") or "").replace("\n", " ")[:70]
    return (f"{v.get('voice_id', ''):22}  {v.get('name', '')[:28]:28}  {lab.get('gender', ''):7} "
            f"{lab.get('age', ''):12} {lab.get('accent', '')[:14]:14} {desc}")


def auto_pick(voices: list, n: int = 3) -> list:
    """Тёплые/весёлые женские голоса — первыми."""
    good = ("warm", "friendly", "cheer", "playful", "bright", "young", "soft", "child", "animated",
            "expressive", "upbeat", "sweet", "gentle", "energetic")

    def score(v):
        lab = v.get("labels") or {}
        text = " ".join([v.get("name") or "", v.get("description") or "", " ".join(map(str, lab.values()))]).lower()
        return (lab.get("gender") == "female") * 10 + sum(w in text for w in good) + (lab.get("age") == "young") * 2

    return sorted(voices, key=score, reverse=True)[:n]


# ---------------------------------------------------------------- общий запуск
async def synth_one(engine, key, text, voice, stability, out: Path, api_key, sem):
    raw = out.with_name(f".{out.stem}.raw.mp3")
    async with sem:
        for attempt in range(5):
            try:
                if engine == "edge":
                    await edge_synth(key, text, voice, raw)
                else:
                    await asyncio.to_thread(el_synth_blocking, key, text, voice, stability, raw, api_key)
                if raw.stat().st_size == 0:
                    raise RuntimeError("пустой ответ")
                break
            except ElevenLabsError as exc:
                if not exc.retry or attempt == 4:
                    raise
                print(f"  повтор {key}: {exc}", file=sys.stderr)
                await asyncio.sleep(3 * (attempt + 1))
            except (Exception, asyncio.TimeoutError) as exc:
                if attempt == 4:
                    raise
                print(f"  повтор {key}: {exc}", file=sys.stderr)
                await asyncio.sleep(1.5)
    if engine == "edge":
        await asyncio.to_thread(trim, raw, out)
    else:
        await asyncio.to_thread(trim, raw, out, 44100, "96k")
    raw.unlink(missing_ok=True)


def digest_for(engine, voice, stability, key, text) -> str:
    style = f"{EL_MODEL}|{stability}|{el_text(key, text)}" if engine == "elevenlabs" else text
    return hashlib.sha1(f"{engine}|{voice}|{style}".encode()).hexdigest()


async def run_full(args, cfg, phrases, api_key):
    AUDIO_DIR.mkdir(exist_ok=True)
    manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}
    todo = {}
    for key, text in phrases.items():
        d = digest_for(cfg["engine"], cfg["voice"], cfg["stability"], key, text)
        legacy = hashlib.sha1(f"{cfg['voice']}|{text}".encode()).hexdigest()  # формат первой версии
        if cfg["engine"] == "edge" and manifest.get(key) == legacy:
            manifest[key] = d
        if args.force or manifest.get(key) != d or not (AUDIO_DIR / f"{key}.mp3").exists():
            todo[key] = (text, d)
    chars = sum(len(el_text(k, t)) if cfg["engine"] == "elevenlabs" else len(t) for k, (t, _) in todo.items())
    print(f"Движок: {cfg['engine']}, голос: {cfg['voice']}. Фраз: {len(phrases)}, к озвучке: {len(todo)} ({chars} символов)")
    if not todo:
        return 0
    sem = asyncio.Semaphore(2 if cfg["engine"] == "elevenlabs" else 4)

    async def job(key, text, d):
        await synth_one(cfg["engine"], key, text, cfg["voice"], cfg["stability"], AUDIO_DIR / f"{key}.mp3", api_key, sem)
        manifest[key] = d
        MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=1))
        print(f"  ✓ {key}: {text}", flush=True)

    results = await asyncio.gather(*(job(k, t, d) for k, (t, d) in todo.items()), return_exceptions=True)
    failed = [(k, r) for k, r in zip(todo, results) if isinstance(r, BaseException)]
    for k, r in failed:
        print(f"  ✗ {k}: {r}", file=sys.stderr)
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=1))
    return len(failed)


async def run_samples(args, cfg, phrases, api_key):
    voices = el_voices(api_key)
    by_id = {v["voice_id"]: v for v in voices}
    if args.voices:
        chosen = [by_id.get(i, {"voice_id": i, "name": i}) for i in args.voices.split(",")]
    else:
        chosen = auto_pick(voices)
    keys = [k for k in SAMPLE_KEYS if k in phrases]
    chars = sum(len(el_text(k, phrases[k])) for k in keys) * len(chosen)
    print(f"Пробные фразы: {len(keys)} × {len(chosen)} голоса ≈ {chars} символов")
    sem = asyncio.Semaphore(2)
    cols = []
    for v in chosen:
        safe = re.sub(r"[^A-Za-z0-9_-]+", "_", v.get("name") or v["voice_id"]).strip("_") or v["voice_id"]
        folder = SAMPLES_DIR / f"{safe}-{v['voice_id'][:6]}"
        folder.mkdir(parents=True, exist_ok=True)
        print(f"• {v.get('name')} ({v['voice_id']})")
        res = await asyncio.gather(*(
            synth_one("elevenlabs", k, phrases[k], v["voice_id"], cfg["stability"], folder / f"{k}.mp3", api_key, sem)
            for k in keys), return_exceptions=True)
        for k, r in zip(keys, res):
            print(f"  {'✗ ' + str(r) if isinstance(r, BaseException) else '✓'} {k}")
        cols.append((v, folder))
    write_samples_page(keys, phrases, cols)
    print(f"\nОткройте и послушайте: {SAMPLES_DIR / 'index.html'}")


def write_samples_page(keys, phrases, cols):
    head = "".join(
        f"<th>{html.escape(v.get('name') or '')}<br><code>{html.escape(v['voice_id'])}</code>"
        f"<br><small>{html.escape(((v.get('labels') or {}).get('gender') or '') + ' ' + ((v.get('labels') or {}).get('age') or ''))}</small></th>"
        for v, _ in cols)
    rows = []
    for k in keys:
        cells = f"<td><audio controls preload='none' src='../audio/{k}.mp3'></audio></td>"
        for _, folder in cols:
            cells += f"<td><audio controls preload='none' src='{folder.name}/{k}.mp3'></audio></td>"
        rows.append(f"<tr><td><b>{html.escape(phrases[k])}</b><br><small>{html.escape(el_tag(k))}</small></td>{cells}</tr>")
    SAMPLES_DIR.joinpath("index.html").write_text(f"""<!doctype html><meta charset="utf-8">
<title>Сравнение голосов</title>
<style>body{{font-family:system-ui;margin:24px;color:#2B2350}}table{{border-collapse:collapse}}
td,th{{border:1px solid #ddd;padding:8px;vertical-align:top;text-align:left}}th{{background:#F4F1FF}}
audio{{width:210px}}code{{font-size:12px}}</style>
<h1>Сравнение голосов для совёнка</h1>
<p>Первая колонка — текущий голос. Понравившийся голос: скопируйте его ID и озвучьте всё командой
<code>tools/generate_audio.sh --engine elevenlabs --voice ID</code></p>
<table><tr><th>Фраза</th><th>Сейчас</th>{head}</tr>{''.join(rows)}</table>""", encoding="utf-8")


async def main() -> None:
    ap = argparse.ArgumentParser(description="Озвучка фраз игры")
    ap.add_argument("--engine", choices=["edge", "elevenlabs"])
    ap.add_argument("--voice", help="голос: имя для edge (ru-RU-DmitryNeural) или voice_id ElevenLabs")
    ap.add_argument("--stability", type=float, help="ElevenLabs: 0–1, ниже — эмоциональнее (по умолчанию 0.4)")
    ap.add_argument("--force", action="store_true", help="переозвучить всё")
    ap.add_argument("--list-voices", action="store_true", help="ElevenLabs: показать доступные голоса")
    ap.add_argument("--samples", action="store_true", help="ElevenLabs: пробные фразы для сравнения голосов")
    ap.add_argument("--voices", help="для --samples: свои voice_id через запятую")
    args = ap.parse_args()

    cfg = load_config()
    switching = bool(args.engine or args.voice or args.stability is not None)
    if args.engine and args.engine != cfg["engine"] and not args.voice and args.engine == "edge":
        cfg["voice"] = DEFAULT_CONFIG["voice"]
    if args.engine:
        cfg["engine"] = args.engine
    if args.voice:
        cfg["voice"] = args.voice
    if args.stability is not None:
        cfg["stability"] = args.stability
    phrases = load_phrases()

    if args.list_voices or args.samples:
        api_key = el_key()
        if args.list_voices:
            voices = el_voices(api_key)
            print(f"Доступно голосов: {len(voices)}\n")
            for v in voices:
                print(voice_row(v))
        else:
            await run_samples(args, cfg, phrases, api_key)
        return

    if cfg["engine"] == "elevenlabs" and cfg["voice"].startswith("ru-RU-"):
        sys.exit("Укажите голос ElevenLabs: --voice <voice_id> (список: --list-voices, сравнение: --samples)")
    api_key = el_key() if cfg["engine"] == "elevenlabs" else None
    failed = await run_full(args, cfg, phrases, api_key)
    if failed:
        print(f"Ошибок: {failed}. Запустите ещё раз — будут доозвучены только недостающие фразы.")
        sys.exit(1)
    if switching:
        CONFIG.write_text(json.dumps(cfg, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"Голос сохранён в {CONFIG.relative_to(ROOT)}")
    print("Готово.")


if __name__ == "__main__":
    asyncio.run(main())
