import httpx
import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

import config
import ears
import llm
import senses
import voice

app = FastAPI(title="CodeSahayak Tutor Backend")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


class Image(BaseModel):
    kind: str = "screen"
    data: str


class ChatRequest(BaseModel):
    message: str
    history: list[dict] = Field(default_factory=list)
    context: dict | None = None
    images: list[Image] = Field(default_factory=list)
    lang: str = "mr-en"


class SpeakRequest(BaseModel):
    text: str
    lang: str = "mr-en"


class ListenRequest(BaseModel):
    max_seconds: float = 15


@app.on_event("startup")
def startup():
    ears.preload()


@app.get("/health")
async def health():
    llm_ok = False
    try:
        async with httpx.AsyncClient(timeout=3) as client:
            # OpenRouter's /models is public, so check the key itself there.
            path = "/key" if config.IS_OPENROUTER else "/models"
            r = await client.get(
                f"{config.LLM_BASE_URL}{path}",
                headers={"Authorization": f"Bearer {config.LLM_API_KEY}"},
            )
            llm_ok = r.status_code == 200
    except httpx.HTTPError:
        pass
    return {"ok": True, "llm": llm_ok, "model": config.LLM_MODEL, "whisper_ready": ears._model is not None}


@app.post("/chat")
async def chat(req: ChatRequest):
    try:
        return await llm.chat(
            req.message, req.history, req.context, [i.model_dump() for i in req.images], req.lang
        )
    except httpx.HTTPError as e:
        raise HTTPException(502, f"AI model not reachable at {config.LLM_BASE_URL}: {e}") from e


@app.post("/speak")
async def speak(req: SpeakRequest):
    text = req.text.strip()[:1500]
    if not text:
        raise HTTPException(400, "Nothing to say")
    audio, media_type = await voice.speak(text, req.lang)
    return Response(audio, media_type=media_type)


@app.post("/listen")
def listen(req: ListenRequest):
    try:
        return ears.listen(max_seconds=req.max_seconds)
    except RuntimeError as e:
        raise HTTPException(409, str(e)) from e
    except Exception as e:
        raise HTTPException(500, f"Microphone error: {e}") from e


@app.get("/see/screen")
def see_screen():
    return {"image": senses.screenshot()}


@app.get("/see/camera")
def see_camera():
    image = senses.camera.snapshot()
    if image is None:
        raise HTTPException(503, senses.camera.error or "Webcam not available")
    return {"image": image}


@app.get("/camera/stream")
def camera_stream():
    return StreamingResponse(
        senses.camera.mjpeg(), media_type="multipart/x-mixed-replace; boundary=frame"
    )


if __name__ == "__main__":
    uvicorn.run(app, host=config.HOST, port=config.PORT)
