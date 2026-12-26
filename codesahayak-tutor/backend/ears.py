"""Ears of the tutor: records from the microphone until the student stops talking, then transcribes with faster-whisper."""

import threading

import numpy as np

import config

SAMPLE_RATE = 16000
BLOCK_SECONDS = 0.1
PROMPT = "हा माझा code आहे, please check कर. मेरा loop सही है क्या? Explain this function."

_model = None
_model_lock = threading.Lock()
_listen_lock = threading.Lock()


def get_model():
    global _model
    with _model_lock:
        if _model is None:
            from faster_whisper import WhisperModel

            _model = WhisperModel(config.WHISPER_MODEL, device="cpu", compute_type="int8")
        return _model


def preload():
    threading.Thread(target=get_model, daemon=True).start()


def _record(max_seconds: float, silence_seconds: float, wait_seconds: float) -> np.ndarray:
    import sounddevice as sd

    block = int(SAMPLE_RATE * BLOCK_SECONDS)
    chunks: list[np.ndarray] = []
    noise_levels: list[float] = []
    speaking = False
    silent_for = 0.0
    elapsed = 0.0

    with sd.InputStream(samplerate=SAMPLE_RATE, channels=1, dtype="float32", blocksize=block) as stream:
        while elapsed < max_seconds:
            data, _ = stream.read(block)
            data = data[:, 0].copy()
            elapsed += BLOCK_SECONDS
            level = float(np.sqrt(np.mean(data**2)))

            if len(noise_levels) < 3:
                noise_levels.append(level)
                continue
            threshold = max(0.012, float(np.mean(noise_levels)) * 3)

            if level > threshold:
                speaking = True
                silent_for = 0.0
            elif speaking:
                silent_for += BLOCK_SECONDS

            if speaking:
                chunks.append(data)
                if silent_for >= silence_seconds:
                    break
            else:
                chunks = (chunks + [data])[-3:]
                if elapsed > wait_seconds:
                    return np.zeros(0, dtype=np.float32)

    return np.concatenate(chunks) if speaking else np.zeros(0, dtype=np.float32)


def listen(max_seconds: float = 15, silence_seconds: float = 1.2, wait_seconds: float = 7) -> dict:
    if not _listen_lock.acquire(blocking=False):
        raise RuntimeError("Already listening")
    try:
        audio = _record(max_seconds, silence_seconds, wait_seconds)
    finally:
        _listen_lock.release()

    if audio.size < SAMPLE_RATE * 0.3:
        return {"text": "", "language": None}

    segments, info = get_model().transcribe(
        audio, beam_size=1, vad_filter=True, initial_prompt=PROMPT
    )
    text = " ".join(seg.text.strip() for seg in segments).strip()
    return {"text": text, "language": info.language}
