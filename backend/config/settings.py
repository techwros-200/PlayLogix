import os
import re
from dotenv import load_dotenv

load_dotenv()

JUDGE0_URL = os.getenv("JUDGE0_URL", "http://localhost:2358").rstrip("/")
# Sent as X-Auth-Token when set (Judge0's AUTHN_HEADER / AUTHN_TOKEN). Required once Judge0 is reachable from the internet.
JUDGE0_AUTH_TOKEN = os.getenv("JUDGE0_AUTH_TOKEN", "")

# Which AI service answers: "gemini", "github" (GitHub Models) or "openai" (any OpenAI-style API).
LLM_PROVIDER = os.getenv("LLM_PROVIDER", "gemini").strip().lower()
LLM_MODEL = os.getenv("LLM_MODEL", "").strip()          # used by github and openai
# Tolerate copy-paste debris on the address: surrounding spaces or quotes, a trailing bracket, parenthesis or slash.
LLM_BASE_URL = re.sub(r"[\s'\"\]\)>/]+$", "", os.getenv("LLM_BASE_URL", "").strip().lstrip("'\"<([")) # openai only
LLM_API_KEY = os.getenv("LLM_API_KEY", "")              # openai only
GITHUB_MODELS_TOKEN = os.getenv("GITHUB_MODELS_TOKEN", "")  # github: a token with the models:read permission
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")

# Comma-separated list of allowed browser origins, e.g. "https://playlogix.vercel.app".
CORS_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",") if o.strip()]
PLAYLOGIX_API_KEY = os.getenv("PLAYLOGIX_API_KEY", "")
PLAYLOGIX_WEBHOOK_SECRET = os.getenv("PLAYLOGIX_WEBHOOK_SECRET", "")
PLAYLOGIX_APP_URL = os.getenv("PLAYLOGIX_APP_URL", "http://localhost:5173").strip().rstrip("/")

class AppSettings:
    CORS_ORIGINS: list = CORS_ORIGINS
    PLAYLOGIX_API_KEY: str = PLAYLOGIX_API_KEY
    PLAYLOGIX_WEBHOOK_SECRET: str = PLAYLOGIX_WEBHOOK_SECRET
    PLAYLOGIX_APP_URL: str = PLAYLOGIX_APP_URL
    JUDGE0_AUTH_TOKEN: str = JUDGE0_AUTH_TOKEN
    GEMINI_API_KEY: str = GEMINI_API_KEY
    LLM_PROVIDER: str = LLM_PROVIDER
    LLM_MODEL: str = LLM_MODEL
    LLM_BASE_URL: str = LLM_BASE_URL
    LLM_API_KEY: str = LLM_API_KEY
    GITHUB_MODELS_TOKEN: str = GITHUB_MODELS_TOKEN
    GEMINI_MODEL: str = GEMINI_MODEL
    JUDGE0_SUBMIT_URL: str = f"{JUDGE0_URL}/submissions"
    JUDGE0_RESULT_URL: str = f"{JUDGE0_URL}/submissions"
    
    LANGUAGES: dict = {
        "python3": 71,
        "javascript": 63,
        "c": 50,
        "cpp": 54,
        "java": 62
    }

settings = AppSettings()
