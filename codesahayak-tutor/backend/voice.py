"""Voice of the tutor: edge-tts (free neural Indian voices) with an offline pyttsx3 fallback."""

import os
import tempfile
import threading

VOICES = {
    "mr-en": "mr-IN-AarohiNeural",
    "hi-en": "hi-IN-SwaraNeural",
    "en": "en-IN-NeerjaNeural",
}


async def _edge_tts(text: str, voice: str) -> bytes:
    import edge_tts

    audio = bytearray()
    async for chunk in edge_tts.Communicate(text, voice, rate="+5%").stream():
        if chunk["type"] == "audio":
            audio.extend(chunk["data"])
    if not audio:
        raise RuntimeError("edge-tts returned no audio")
    return bytes(audio)


def _pyttsx3(text: str) -> bytes:
    result: dict = {}

    def run():
        import pyttsx3

        path = os.path.join(tempfile.gettempdir(), f"sahayak_{threading.get_ident()}.wav")
        engine = pyttsx3.init()
        engine.save_to_file(text, path)
        engine.runAndWait()
        with open(path, "rb") as f:
            result["audio"] = f.read()
        os.remove(path)

    # pyttsx3 uses COM on Windows, which must live on its own thread.
    t = threading.Thread(target=run)
    t.start()
    t.join(60)
    if "audio" not in result:
        raise RuntimeError("Offline TTS failed")
    return result["audio"]


async def speak(text: str, lang: str) -> tuple[bytes, str]:
    try:
        return await _edge_tts(text, VOICES.get(lang, VOICES["mr-en"])), "audio/mpeg"
    except Exception:
        import asyncio

        return await asyncio.to_thread(_pyttsx3, text), "audio/wav"
