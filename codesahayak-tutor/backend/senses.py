"""Eyes of the tutor: desktop screenshots and the webcam."""

import base64
import io
import threading
import time

from PIL import Image

import config


def _encode(img: Image.Image, max_side: int = 1024, quality: int = 80) -> str:
    img = img.convert("RGB")
    img.thumbnail((max_side, max_side))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality)
    return base64.b64encode(buf.getvalue()).decode()


def screenshot() -> str:
    import mss

    with mss.mss() as sct:
        shot = sct.grab(sct.monitors[1])
        img = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
    return _encode(img)


class Camera:
    """Keeps the webcam open while someone is using it and closes it when idle."""

    IDLE_SECONDS = 15

    def __init__(self, index: int):
        self.index = index
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._frame: bytes | None = None
        self._last_used = 0.0
        self.error: str | None = None

    def _run(self):
        import cv2

        cap = cv2.VideoCapture(self.index, cv2.CAP_DSHOW)
        if not cap.isOpened():
            cap = cv2.VideoCapture(self.index)
        if not cap.isOpened():
            self.error = f"Could not open webcam {self.index}"
            self._thread = None
            return
        self.error = None
        warmup = 8  # first webcam frames are often black while exposure adjusts
        try:
            while time.time() - self._last_used < self.IDLE_SECONDS:
                ok, frame = cap.read()
                if not ok:
                    time.sleep(0.05)
                    continue
                if warmup:
                    warmup -= 1
                    continue
                frame = cv2.flip(frame, 1)
                ok, jpg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 75])
                if ok:
                    self._frame = jpg.tobytes()
        finally:
            cap.release()
            self._frame = None
            with self._lock:
                self._thread = None

    def _ensure_running(self):
        self._last_used = time.time()
        with self._lock:
            if self._thread is None:
                self._thread = threading.Thread(target=self._run, daemon=True)
                self._thread.start()

    def latest_jpeg(self, wait: float = 4.0) -> bytes | None:
        self._ensure_running()
        deadline = time.time() + wait
        while self._frame is None and time.time() < deadline and self.error is None:
            time.sleep(0.05)
        return self._frame

    def snapshot(self) -> str | None:
        jpg = self.latest_jpeg()
        if jpg is None:
            return None
        return _encode(Image.open(io.BytesIO(jpg)), max_side=768)

    def mjpeg(self):
        while True:
            jpg = self.latest_jpeg(wait=2.0)
            if jpg is None:
                return
            yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpg + b"\r\n"
            time.sleep(1 / 15)


camera = Camera(config.CAMERA_INDEX)
