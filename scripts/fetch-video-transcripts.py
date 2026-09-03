# Download the audio of the subject's own public videos and transcribe them
# locally, verbatim — the teaching-register evidence path for a living twin.
#
# Everything stays on this machine: yt-dlp pulls audio only, faster-whisper
# (large-v3, CUDA) transcribes locally, and the raw audio + transcripts land
# under data/twins/<id>/videos/ (gitignored). The point of transcribing the
# AUDIO instead of taking YouTube captions is disfluency: captions clean away
# the "um"s, restarts, and pet constructions that the speechstyle extractor
# feeds on. (Whisper still smooths some disfluencies — noted honestly in the
# import header — but far less than captions do.)
#
#   python scripts/fetch-video-transcripts.py resources/videoLinks.txt data/twins/colin/videos
#
# Resumable: a video with an existing .txt is skipped.
import json
import os
import re
import sys

from yt_dlp import YoutubeDL


def video_ids(path):
    ids = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            m = re.search(r"[?&]v=([\w-]{11})", line) or re.search(r"youtu\.be/([\w-]{11})", line)
            if m and m.group(1) not in ids:
                ids.append(m.group(1))
    return ids


def main():
    if len(sys.argv) != 3:
        print("usage: fetch-video-transcripts.py <urls-file> <out-dir>")
        sys.exit(2)
    urls_file, out_dir = sys.argv[1], sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)
    ids = video_ids(urls_file)
    print(f"{len(ids)} unique videos", flush=True)

    todo = []
    with YoutubeDL(
        {
            "format": "bestaudio/best",
            "outtmpl": os.path.join(out_dir, "%(id)s.%(ext)s"),
            "quiet": True,
            "no_warnings": True,
        }
    ) as ydl:
        for vid in ids:
            txt = os.path.join(out_dir, f"{vid}.txt")
            if os.path.exists(txt):
                print(f"[{vid}] transcript exists — skip", flush=True)
                continue
            info = ydl.extract_info(f"https://www.youtube.com/watch?v={vid}", download=True)
            audio = os.path.join(out_dir, f"{vid}.{info['ext']}")
            meta = {
                "id": vid,
                "title": info.get("title"),
                "duration": info.get("duration"),
                "url": f"https://www.youtube.com/watch?v={vid}",
            }
            with open(os.path.join(out_dir, f"{vid}.json"), "w", encoding="utf-8") as f:
                json.dump(meta, f, indent=2)
            todo.append((vid, audio, meta))
            print(f"[{vid}] downloaded: {meta['title']} ({meta['duration']}s)", flush=True)

    if not todo:
        print("nothing to transcribe", flush=True)
        return

    from faster_whisper import WhisperModel

    print("loading whisper large-v3 (cuda, float16)…", flush=True)
    model = WhisperModel("large-v3", device="cuda", compute_type="float16")
    for vid, audio, meta in todo:
        print(f"[{vid}] transcribing {meta['title']}…", flush=True)
        segments, _info = model.transcribe(audio, language="en", vad_filter=True)
        lines = [seg.text.strip() for seg in segments if seg.text.strip()]
        with open(os.path.join(out_dir, f"{vid}.txt"), "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
        print(f"[{vid}] done: {sum(len(l) for l in lines)} chars, {len(lines)} segments", flush=True)


if __name__ == "__main__":
    main()
