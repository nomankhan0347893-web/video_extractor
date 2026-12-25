import asyncio
import json
import logging
import os
import re
import secrets
from pathlib import Path
import shutil
from urllib.parse import parse_qs, urlsplit

import uvicorn
from dotenv import load_dotenv
from starlette.applications import Starlette
from starlette.datastructures import UploadFile
from starlette.responses import FileResponse, JSONResponse, StreamingResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

load_dotenv()
WEB = Path(__file__).parent / "web"
sessions = {}
quiz_sources = {}
worker = asyncio.Lock()


def youtube_url(value):
    try:
        url = urlsplit(value if "://" in value else "https://" + value)
        host = url.hostname
    except ValueError:
        return
    if url.scheme not in ("https", "http"):
        return
    if host in ("youtu.be", "www.youtu.be"):
        key = url.path.strip("/")
    elif host in ("youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"):
        if url.path == "/watch":
            key = parse_qs(url.query).get("v", [""])[0]
        elif url.path.startswith(("/shorts/", "/embed/", "/live/")):
            key = url.path.rstrip("/").split("/")[-1]
        else:
            return
    else:
        return
    if re.fullmatch(r"[\w-]{11}", key, re.ASCII):
        return "https://www.youtube.com/watch?v=" + key


def event(**fields):
    return json.dumps(fields) + "\n"


def pipeline(source, language, directory):
    stage = "Loading the video tools"
    try:
        yield event(stage=stage)
        from utils.audio_processor import process_input
        from core.transcriber import SARVAM_PIECE_SECONDS, transcribe_chunk
        from core.summarizer import summarize, generate_title
        from core.extractor import extract_action_items, extract_key_decisions, extract_questions
        from core.rag_engine import build_rag_chain

        transcript = source if language == "text" else ""
        if language != "text" and source.startswith("https://"):
            from core.captions import get_captions, translate_captions
            stage = "Checking YouTube captions"
            yield event(stage=stage)
            transcript, code = get_captions(source, language)
            if transcript and code != "en":
                stage = "Translating captions to English"
                yield event(stage=stage)
                translated = []
                for part in translate_captions(transcript):
                    translated.append(part)
                    yield event(stage=f"{stage} · {len(translated)} sections complete")
                transcript = " ".join(translated)
        if not transcript:
            if language == "hinglish" and not os.getenv("SARVAM_API_KEY"):
                yield event(error="No usable captions found. Set SARVAM_API_KEY to translate audio.")
                return
            stage = "Preparing audio"
            yield event(stage=stage)
            chunk_minutes = SARVAM_PIECE_SECONDS / 60 if language == "hinglish" else 1
            chunks = process_input(source, directory, chunk_minutes=chunk_minutes)
            stage = "Translating to English" if language == "hinglish" else "Transcribing audio"
            parts = []
            total = len(chunks)
            yield event(stage=f"{stage} · 0 of {total} segments")
            for completed, chunk in enumerate(chunks, start=1):
                parts.append(transcribe_chunk(chunk, language).strip())
                yield event(stage=f"{stage} · {completed} of {total} segments")
            transcript = " ".join(part for part in parts if part)
        if not transcript.strip():
            yield event(error="No speech detected. Try a video with clearer audio.")
            return
        result = dict(title="Video notes", transcript=transcript)
        try:
            stage = "Writing your summary"
            yield event(stage=stage)
            result["title"] = generate_title(transcript)
            result["summary"] = summarize(transcript)
            stage = "Finding actions, decisions and questions"
            yield event(stage=stage)
            result["actions"] = extract_action_items(transcript)
            result["decisions"] = extract_key_decisions(transcript)
            result["questions"] = extract_questions(transcript)
        except Exception:
            logging.exception(stage)
            result["warning"] = "Some notes are unavailable. Check your Groq configuration."
        token = secrets.token_urlsafe(32)
        if len(quiz_sources) >= 10:
            oldest = next(iter(quiz_sources))
            quiz_sources.pop(oldest)
            sessions.pop(oldest, None)
        quiz_sources[token] = transcript
        result["quizToken"] = token
        try:
            stage = "Preparing video chat"
            yield event(stage=stage)
            sessions[token] = build_rag_chain(transcript, ephemeral=True)
            result["token"] = token
        except Exception:
            logging.exception(stage)
        yield event(result=result)
    except Exception as exc:
        logging.exception(stage)
        if stage == "Preparing audio" and source.startswith("https://"):
            reason = "YouTube requested human verification from our server." if "not a bot" in str(exc).lower() else "The server could not prepare this YouTube video."
            yield event(error=reason + " Choose Paste transcript to use YouTube’s Show transcript text, or upload a file.")
        else:
            yield event(error=f"{stage} failed. Check the video and server log, then try again.")


def error(message, status=400):
    return JSONResponse({"error": message}, status_code=status)


async def analyze(request):
    if request.headers.get("x-reelnote") != "1":
        return error("Invalid request.")
    if worker.locked():
        return error("Another video is processing. Please try again shortly.", 409)
    async with request.form(max_files=1, max_fields=3) as form:
        language = form.get("language")
        if language not in ("english", "hinglish", "text"):
            return error("Choose English or Hinglish.")
        if not os.getenv("GROQ_API_KEY"):
            return error("Set GROQ_API_KEY to analyze videos.")
        root = Path("/tmp") if os.getenv("VERCEL") else WEB.parent / "downloads"
        directory = root / secrets.token_hex(16)
        directory.mkdir(parents=True)
        try:
            upload = form.get("file")
            if language == "text":
                source = str(form.get("transcript", "")).strip()
                if not 1 <= len(source) <= 100000:
                    return error("Paste a transcript of up to 100,000 characters.")
            elif isinstance(upload, UploadFile):
                suffix = Path(upload.filename or "").suffix.lower()
                if suffix not in {".mp4", ".mov", ".webm", ".mkv", ".wav", ".mp3", ".m4a"}:
                    return error("Choose a supported video or audio file.")
                source = str(directory / ("media" + suffix))
                with open(source, "wb") as dest:
                    while data := await upload.read(1024 * 1024):
                        dest.write(data)
            else:
                source = youtube_url(str(form.get("url", "")).strip())
                if not source:
                    return error("Paste a YouTube video link, including its video ID.")

            async def stream():
                try:
                    async with worker:
                        steps = pipeline(source, language, str(directory))
                        while line := await asyncio.to_thread(next, steps, None):
                            yield line
                finally:
                    shutil.rmtree(directory)

            response = StreamingResponse(stream(), media_type="application/x-ndjson")
            return response
        finally:
            if "response" not in locals():
                shutil.rmtree(directory)


async def ask(request):
    if not request.headers.get("content-type", "").startswith("application/json"):
        return error("Expected JSON.")
    try:
        body = await request.json()
        question = str(body.get("question", "")).strip()
        chain = sessions.get(str(body.get("token")))
    except (ValueError, AttributeError):
        return error("Invalid question.")
    if not chain:
        return error("Chat expired. Analyze the video again to restart chat.", 410)
    if not 0 < len(question) <= 2000:
        return error("Enter a question up to 2,000 characters.")
    try:
        return JSONResponse({"answer": await asyncio.to_thread(chain.invoke, question)})
    except Exception:
        logging.exception("Video chat failed")
        return error("Couldn’t answer right now. Please try again.", 502)


async def quiz(request):
    try:
        body = await request.json()
        transcript = quiz_sources.get(str(body.get("token")))
    except (ValueError, AttributeError):
        return error("Invalid quiz request.")
    if not transcript:
        return error("This video session expired. Analyze the video again to create a quiz.", 410)
    try:
        from core.quiz import generate_quiz
        return JSONResponse(await asyncio.to_thread(generate_quiz, transcript))
    except Exception:
        logging.exception("Quiz generation failed")
        return error("Could not create a quiz right now. Please try again.", 502)


async def home(request):
    return FileResponse(WEB / "index.html")


app = Starlette(routes=[
    Route("/", home),
    Route("/api/analyze", analyze, methods=["POST"]),
    Route("/api/quiz", quiz, methods=["POST"]),
    Route("/api/ask", ask, methods=["POST"]),
    Mount("/static", StaticFiles(directory=WEB)),
])

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8000)
