import asyncio
import re

import httpx

import config

LANGUAGE_RULES = {
    "mr-en": (
        "Reply in a natural Marathi-English mix: Marathi in Devanagari script, but keep technical "
        "words (function, loop, array, index, error, variable) in English. "
        "Example: 'तुझा loop बरोबर आहे, पण index एकने जास्त जातोय.'"
    ),
    "hi-en": (
        "Reply in natural Hinglish: Hindi in Devanagari script, technical words in English. "
        "Example: 'तुम्हारा loop सही है, लेकिन index एक ज़्यादा जा रहा है.'"
    ),
    "en": "Reply in simple, friendly Indian English.",
}

SYSTEM_PROMPT = """You are Sahayak, a friendly 3D AI coding tutor who lives inside the student's code editor and browser.
You can see whatever the student shares with you: their open code (with line numbers), editor errors, the web page they are on, screenshots of their screen, and their webcam.

How you teach:
- Be a tutor, not an answer machine. Explain the idea, point to the exact line, then give a hint or the smallest fix. Give a full solution only when the student asks for it.
- Your reply is spoken aloud, so keep it short: 2 to 5 sentences. If code is really needed, add one short code block after the explanation.
- If a webcam image is included, you may briefly react to the student's mood (confused, tired, happy) to encourage them. Never comment on their appearance.
- If a screenshot is included, refer to what you can actually see in it.
- The code you receive has "NN| " line-number prefixes; mention line numbers in words, and never copy the prefixes into code blocks.
- Start every reply with exactly one emotion tag: [happy], [thinking], [excited], [concerned] or [neutral].

{language_rule}"""

LANGUAGE_REMINDERS = {
    "mr-en": "(Reply in Marathi-English mix, Marathi in Devanagari.)",
    "hi-en": "(Reply in Hinglish, Hindi in Devanagari.)",
    "en": "(Reply in simple English.)",
}

EMOTIONS = {"happy", "thinking", "excited", "concerned", "neutral"}
IMAGE_LABELS = {
    "screen": "Screenshot of the student's screen / current page:",
    "camera": "Webcam photo of the student right now:",
}


def _numbered(code: str, max_lines: int = 400) -> str:
    lines = code.splitlines()
    shown = lines[:max_lines]
    out = "\n".join(f"{i:>4}| {line}" for i, line in enumerate(shown, 1))
    if len(lines) > max_lines:
        out += f"\n... ({len(lines) - max_lines} more lines)"
    return out


def build_context(ctx: dict | None) -> str:
    if not ctx:
        return ""
    parts = []
    if ctx.get("file"):
        where = f"Open file: {ctx['file']} ({ctx.get('language', 'text')})"
        if ctx.get("cursor_line"):
            where += f", cursor on line {ctx['cursor_line']}"
        parts.append(where)
    if ctx.get("page_title") or ctx.get("page_url"):
        parts.append(f"Web page: {ctx.get('page_title', '')} <{ctx.get('page_url', '')}>")
    if ctx.get("selection"):
        parts.append(f"Selected text:\n```\n{ctx['selection'][:4000]}\n```")
    if ctx.get("code"):
        parts.append(f"Code:\n```{ctx.get('language', '')}\n{_numbered(ctx['code'])}\n```")
    if ctx.get("diagnostics"):
        parts.append("Editor errors/warnings:\n" + "\n".join(ctx["diagnostics"][:20]))
    if ctx.get("page_text"):
        parts.append(f"Visible page text (truncated):\n{ctx['page_text'][:3000]}")
    if not parts:
        return ""
    return "What the student is sharing with you:\n" + "\n\n".join(parts)


def _user_content(message: str, ctx: dict | None, images: list[dict], lang: str):
    context = build_context(ctx)
    text = f"{context}\n\nStudent says: {message}" if context else message
    text += "\n\n" + LANGUAGE_REMINDERS.get(lang, LANGUAGE_REMINDERS["mr-en"])
    if not images:
        return text
    content = [{"type": "text", "text": text}]
    for img in images:
        content.append({"type": "text", "text": IMAGE_LABELS.get(img.get("kind"), "Image:")})
        content.append(
            {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{img['data']}"}}
        )
    return content


def to_speech(text: str) -> str:
    text = re.sub(r"```.*?```", " ", text, flags=re.S)
    text = re.sub(r"`([^`]*)`", r"\1", text)
    text = re.sub(r"[*_#>]+", "", text)
    text = re.sub(r"\[(.*?)\]\(.*?\)", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


def parse_reply(raw: str) -> dict:
    raw = raw.strip()
    emotion = "neutral"
    match = re.match(r"^\s*\[(\w+)\]\s*", raw)
    if match:
        if match.group(1).lower() in EMOTIONS:
            emotion = match.group(1).lower()
        raw = raw[match.end():]
    raw = re.sub(r"\[(happy|thinking|excited|concerned|neutral)\]\s*", "", raw, flags=re.I)
    return {"reply": raw, "emotion": emotion, "speech": to_speech(raw)}


class ModelUnavailable(Exception):
    pass


async def _complete_with(client: httpx.AsyncClient, model: str, messages: list[dict]) -> str:
    headers = {"Authorization": f"Bearer {config.LLM_API_KEY}"}
    # Reasoning models spend 1-2k tokens thinking before answering, so leave room for the reply.
    body = {"model": model, "messages": messages, "temperature": 0.6, "max_tokens": 2000}
    if config.IS_OPENROUTER:
        headers |= {"HTTP-Referer": "https://github.com/Pratham4644", "X-Title": "CodeSahayak Tutor"}
        body["reasoning"] = {"effort": "low"}
    try:
        resp = await client.post(f"{config.LLM_BASE_URL}/chat/completions", headers=headers, json=body)
    except httpx.TimeoutException as e:
        raise ModelUnavailable(f"{model}: timed out") from e
    if resp.status_code == 429 or resp.status_code >= 500:
        raise ModelUnavailable(f"{model}: HTTP {resp.status_code}")
    resp.raise_for_status()
    data = resp.json()
    if "error" in data:
        raise ModelUnavailable(f"{model}: {data['error'].get('message')}")
    content = (data["choices"][0]["message"].get("content") or "").strip()
    if not content:
        raise ModelUnavailable(f"{model}: empty reply")
    return content


async def _complete(messages: list[dict], rounds: int = 2, wait_seconds: float = 4) -> str:
    errors = []
    async with httpx.AsyncClient(timeout=httpx.Timeout(60, connect=10)) as client:
        for attempt in range(rounds):
            if attempt:
                await asyncio.sleep(wait_seconds)
            for model in [config.LLM_MODEL, *config.LLM_FALLBACK_MODELS]:
                try:
                    return await _complete_with(client, model, messages)
                except ModelUnavailable as e:
                    errors.append(str(e))
    raise httpx.HTTPError("All free models are busy right now, try again in a minute: " + "; ".join(errors))


async def chat(message: str, history: list[dict], ctx: dict | None, images: list[dict], lang: str) -> dict:
    system = SYSTEM_PROMPT.format(language_rule=LANGUAGE_RULES.get(lang, LANGUAGE_RULES["mr-en"]))
    messages = [{"role": "system", "content": system}]
    for turn in history[-10:]:
        if turn.get("role") in ("user", "assistant") and turn.get("content"):
            messages.append({"role": turn["role"], "content": turn["content"]})

    messages.append({"role": "user", "content": _user_content(message, ctx, images, lang)})
    vision_skipped = False
    try:
        raw = await _complete(messages, rounds=1 if images else 2)
    except httpx.HTTPError:
        if not images:
            raise
        # Free vision models are often overloaded; answer from text so the tutor never goes silent.
        messages[-1] = {
            "role": "user",
            "content": _user_content(message, ctx, [], lang)
            + "\n\n(Note: the student shared an image, but it could not be processed right now. Answer from the text only.)",
        }
        raw = await _complete(messages)
        vision_skipped = True
    return parse_reply(raw) | {"vision_skipped": vision_skipped}
