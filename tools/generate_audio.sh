#!/bin/sh
# Перегенерация озвучки. Нужны python3 и ffmpeg.
set -e
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ]; then
  python3 -m venv .venv
  ./.venv/bin/pip install -q edge-tts
fi
exec ./.venv/bin/python generate_audio.py "$@"
