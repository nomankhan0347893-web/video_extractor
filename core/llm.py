import os

from langchain_groq import ChatGroq


def get_llm(temperature: float = 0.3) -> ChatGroq:
    return ChatGroq(
        model=os.getenv("GROQ_MODEL", "openai/gpt-oss-20b"),
        temperature=temperature,
        timeout=60,
        max_retries=2,
    )
