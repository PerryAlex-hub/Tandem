"""Signed participant tokens.

Tandem has no user accounts: you prove who you are by holding a token that the
server handed you when you joined a room. The token carries the participant id
and the room code, so a token issued for one room cannot be used to open a
socket on another. It is signed with HMAC-SHA256 so the client cannot edit it.

Format:  base64url(payload_json) + "." + base64url(hmac_digest)
"""

import base64
import hashlib
import hmac
import json
import time
import uuid

from app.core.config import settings


class InvalidToken(Exception):
    """Raised when a participant token is missing, malformed, forged or expired."""


def _b64encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64decode(value: str) -> bytes:
    padding = "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode(value + padding)


def _sign(payload_segment: str) -> str:
    digest = hmac.new(
        settings.secret_key.encode("utf-8"),
        payload_segment.encode("ascii"),
        hashlib.sha256,
    ).digest()
    return _b64encode(digest)


def create_participant_token(participant_id: uuid.UUID, room_code: str) -> str:
    payload = {
        "pid": str(participant_id),
        "room": room_code,
        "exp": int(time.time()) + settings.token_ttl_minutes * 60,
    }
    payload_segment = _b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    return f"{payload_segment}.{_sign(payload_segment)}"


def read_participant_token(token: str, expected_room_code: str) -> uuid.UUID:
    """Verify a token and return the participant id it belongs to.

    Raises InvalidToken for anything we don't fully trust.
    """
    if not token:
        raise InvalidToken("Missing token")

    try:
        payload_segment, signature = token.split(".", 1)
    except ValueError:
        raise InvalidToken("Malformed token") from None

    # compare_digest keeps the check constant-time so the signature can't be
    # guessed one byte at a time
    if not hmac.compare_digest(signature, _sign(payload_segment)):
        raise InvalidToken("Bad signature")

    try:
        payload = json.loads(_b64decode(payload_segment))
    except (ValueError, json.JSONDecodeError):
        raise InvalidToken("Unreadable payload") from None

    if payload.get("exp", 0) < time.time():
        raise InvalidToken("Token expired")

    if payload.get("room") != expected_room_code:
        raise InvalidToken("Token was issued for a different room")

    try:
        return uuid.UUID(payload["pid"])
    except (KeyError, ValueError):
        raise InvalidToken("Token has no valid participant id") from None
