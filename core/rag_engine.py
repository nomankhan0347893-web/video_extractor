from core.llm import get_llm
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.output_parsers import StrOutputParser
from langchain_core.runnables import RunnablePassthrough, RunnableLambda
from importlib.util import find_spec
import re


def format_docs(docs):
    return "\n\n".join([doc.page_content for doc in docs])

def build_rag_chain(transcript: str, *, ephemeral=False):

    if ephemeral and not find_spec("sentence_transformers"):
        from langchain_text_splitters import RecursiveCharacterTextSplitter
        chunks = RecursiveCharacterTextSplitter(chunk_size=1800, chunk_overlap=150).split_text(transcript)

        def select_context(question):
            if len(transcript) <= 12000:
                return transcript
            terms = set(re.findall(r"\w{3,}", question.casefold()))
            def relevance(chunk):
                return len(terms.intersection(re.findall(r"\w+", chunk.casefold())))
            return "\n\n".join(sorted(chunks, key=relevance, reverse=True)[:6])

        context = RunnableLambda(select_context)
    else:
        from core.vector_store import build_vector_store, get_embeddings, get_retriever
        if ephemeral:
            from langchain_core.vectorstores import InMemoryVectorStore
            from langchain_text_splitters import RecursiveCharacterTextSplitter
            chunks = RecursiveCharacterTextSplitter(chunk_size=500, chunk_overlap=50)
            vector_store = InMemoryVectorStore.from_texts(chunks.split_text(transcript), get_embeddings())
        else:
            vector_store = build_vector_store(transcript)
        context = get_retriever(vector_store, k=4) | RunnableLambda(format_docs)

    llm = get_llm()

    prompt = ChatPromptTemplate.from_messages(

        [(
            "system",
            """You are an expert video assistant. Answer the user's question
based ONLY on the video transcript context provided below.

If the answer is not found in the context, say: 
"I could not find this information in the video transcript."

Use plain text without Markdown or emphasis markers. Put topic headings on separate lines ending in a colon. Always be concise and precise. If quoting someone, mention it clearly.

Context from video transcript:
{context}""",
        ),
        ("human", "{question}"),
    ]
    )

    #full LCEL Rag pipeline 

    rag_chain = (

        {"context" : context,
         "question": RunnablePassthrough()
         }
         |prompt|llm|StrOutputParser()
    )

    return rag_chain


def load_rag_chain():
    from core.vector_store import load_vector_store, get_retriever
    vector_store = load_vector_store()
    retriver = get_retriever(vector_store)

    llm = get_llm()
    prompt = ChatPromptTemplate.from_messages([
        (
            "system",
            """You are an expert video assistant. Answer the user's question
based ONLY on the video transcript context provided below.

If the answer is not found in the context, say: 
"I could not find this information in the video transcript."

Use plain text without Markdown or emphasis markers. Put topic headings on separate lines ending in a colon. Always be concise and precise. If quoting someone, mention it clearly.

Context from video transcript:
{context}""",
        ),
        ("human", "{question}"),
    ])

    rag_chain = (
        {
            "context":  retriver| RunnableLambda(format_docs),
            "question": RunnablePassthrough(),
        }
        | prompt
        | llm
        | StrOutputParser()
    )

    return rag_chain


def ask_question(rag_chain, question:str) -> str:
    print(f"Question : {question}")
    answer = rag_chain.invoke(question)
    print(f"answer :{answer}")
    return answer
