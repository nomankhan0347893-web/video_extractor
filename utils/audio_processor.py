import yt_dlp
from pydub import AudioSegment
import os

DOWNLOAD_DIR = 'downloades'
import shutil
import subprocess

def download_youtube_audio(url :str, directory=DOWNLOAD_DIR) ->str:
    os.makedirs(directory, exist_ok=True)
    output_path = os.path.join(directory, "%(id)s.%(ext)s")
    ydl_opts = {
        "format": "bestaudio/best",
        "outtmpl": output_path,
        "quiet": True,
        "noplaylist": True,
        "js_runtimes": {"node": {}, "deno": {}},
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=True)
        filename = ydl.prepare_filename(info)
    return convert_to_wav(filename)



def convert_to_wav(input_path: str) -> str:
    output_path = os.path.splitext(input_path)[0] + "_converted.wav"
    executable = shutil.which("ffmpeg")
    if not executable:
        from imageio_ffmpeg import get_ffmpeg_exe
        executable = get_ffmpeg_exe()
    subprocess.run([
        executable, "-nostdin", "-loglevel", "error", "-y", "-i", input_path,
        "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", output_path
    ], check=True)
    return output_path



def chunk_audio(wav_path : str , chunk_minutes: float = 10) -> list:
    audio = AudioSegment.from_wav(wav_path)
    chunk_ms = int(chunk_minutes * 60 * 1000)

    chunks = []

    for i, start in enumerate(range(0,len(audio),chunk_ms)):
        chunk = audio[start : start + chunk_ms]
        chunk_path = f"{wav_path}_chunk_{i}.wav"
        chunk.export(chunk_path , format = "wav")

        chunks.append(chunk_path)
    
    return chunks

def process_input(source: str, directory=DOWNLOAD_DIR, *, chunk_minutes: float = 10) -> list:
    if source.startswith("http://") or source.startswith("https://"):
        print("Detected YouTube URL. Downloading audio...")
        wav_path = download_youtube_audio(source, directory)
    else:
        print("Detected local file. Converting to WAV...")
        wav_path = convert_to_wav(source)

    print("Chunking audio...")
    chunks = chunk_audio(wav_path, chunk_minutes)
    print(f"Audio ready — {len(chunks)} chunk(s) created.")
    return chunks
