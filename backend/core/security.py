import os
import requests
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session
from database.connection import get_db
from database.models import User

SUPABASE_URL = os.getenv("SUPABASE_URL", "")
SUPABASE_ANON_KEY = os.getenv("SUPABASE_ANON_KEY", "")

security = HTTPBearer()

def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security), db: Session = Depends(get_db)):
    token = credentials.credentials
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate Supabase credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    
    if not SUPABASE_URL or not SUPABASE_ANON_KEY:
        raise HTTPException(status_code=500, detail="Supabase URL or Key not configured.")

    # Call Supabase Auth to securely verify the token remotely
    response = requests.get(
        f"{SUPABASE_URL}/auth/v1/user",
        headers={
            "Authorization": f"Bearer {token}",
            "apikey": SUPABASE_ANON_KEY
        }
    )

    if response.status_code != 200:
        raise credentials_exception

    user_data = response.json()
    user_id = user_data.get("id")
    email = user_data.get("email")
    email_verified = bool(user_data.get("email_confirmed_at") or user_data.get("confirmed_at"))
    user_metadata = user_data.get("user_metadata", {})
    full_name = user_metadata.get("full_name", "")
    photo_url = user_metadata.get("photo_url", None)

    if not user_id:
        raise credentials_exception

    user = db.query(User).filter(User.id == user_id).first()
    
    # Auto-Registration logic: If Supabase authenticated them but they don't exist in our DB, create them!
    if user is None:
        user_count = db.query(User).count()
        role = "admin" if user_count == 0 else "user"
        user = User(
            id=user_id,
            email=email if email else f"{user_id}@supabase.auth",
            email_verified=email_verified,
            name=full_name,
            photo_url=photo_url,
            score=0,
            questions_solved=0,
            role=role
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    elif user.email_verified != email_verified:
        user.email_verified = email_verified
        db.commit()

    return user
