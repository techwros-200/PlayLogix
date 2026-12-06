import ipaddress
import json
import socket
import time
from urllib.parse import urlsplit

import requests
from fastapi import HTTPException

from config.settings import settings
from database.models import CodingAssessment


def validate_public_webhook_url(url: str) -> None:
    parsed = urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise HTTPException(status_code=422, detail="Webhook callback_url must be a public HTTPS URL.")
    try:
        addresses = {item[4][0] for item in socket.getaddrinfo(parsed.hostname, parsed.port or 443, type=socket.SOCK_STREAM)}
        if not addresses or any(not ipaddress.ip_address(address).is_global for address in addresses):
            raise ValueError("non-public address")
    except (OSError, ValueError):
        raise HTTPException(status_code=422, detail="Webhook callback_url must resolve only to public IP addresses.") from None


def result_payload(assessment: CodingAssessment) -> dict:
    details = json.loads(assessment.details or "{}")
    return {
        "assessment_id": assessment.id,
        "provider_assessment_id": assessment.id,
        "candidate_id": assessment.candidate_id,
        "candidate_email": assessment.candidate_email,
        "status": "completed",
        "integrity_violation_count": assessment.integrity_violation_count,
        "score": assessment.score,
        "dsa_score": details.get("dsa_score"),
        "aptitude_score": details.get("aptitude_score"),
        "summary": details.get("summary"),
        "details": details,
    }


def deliver_result_webhook(url: str, payload: dict) -> None:
    """Try the callback three times with short backoff; callback failure never rolls back a score."""
    if not settings.PLAYLOGIX_WEBHOOK_SECRET:
        return
    for attempt, delay in enumerate((0, 1, 2)):
        if delay:
            time.sleep(delay)
        try:
            validate_public_webhook_url(url)
            response = requests.post(
                url,
                json=payload,
                headers={"X-Playlogix-Secret": settings.PLAYLOGIX_WEBHOOK_SECRET},
                timeout=(3, 5),
                allow_redirects=False,
            )
            if 200 <= response.status_code < 300:
                return
            if response.status_code < 500 and response.status_code != 429:
                return
        except (requests.RequestException, HTTPException):
            pass
