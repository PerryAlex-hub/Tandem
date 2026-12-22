import base64
import logging

from pycrdt import Text

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import presence
from app.core.connection_manager import manager
from app.core.security import create_participant_token
from app.db.session import get_db
from app.models.room import Room
from app.schemas.participant import JoinResponse, ParticipantJoin, ParticipantOut, PresenceEntry
from app.schemas.problem import ProblemOut
from app.schemas.room import RoomDetail, RoomOut, SetProblemRequest
from app.schemas.submission import RunRequest, RunResult, SubmissionResult, SubmitRequest
from app.services.participant_service import create_participant, list_participants
from app.services.runners import ExecutionError, UnsupportedLanguage, execute_code
from app.services.problem_service import get_problem, get_problem_out, problem_to_schema
from app.core.document_manager import ROOT_NAME as DOCUMENT_ROOT, document_manager
from app.services.room_service import create_room, get_room_by_code, set_current_problem
from app.services.problem_test_service import load_cases
from app.services.submission_service import RUN_SAMPLE_SIZE, run_submission

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/rooms", tags=["rooms"])


async def _require_room(db: AsyncSession, code: str) -> Room:
    """Fetch a room or 404. Every route below starts this way."""
    room = await get_room_by_code(db, code)
    if room is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")
    return room


@router.post("/", response_model=RoomOut, status_code=status.HTTP_201_CREATED)
async def create_room_endpoint(db: AsyncSession = Depends(get_db)):
    return await create_room(db)


@router.get("/{code}", response_model=RoomDetail)
async def get_room_endpoint(code: str, db: AsyncSession = Depends(get_db)):
    """The whole room in one call: problem, roster, and who is online."""
    room = await _require_room(db, code)

    current_problem = None
    if room.current_problem_id is not None:
        # Cached: opening a room should not wait on a cross-region read of a
        # problem statement that can never have changed.
        current_problem = await get_problem_out(db, room.current_problem_id)

    participants = await list_participants(db, room.id)

    return RoomDetail(
        id=room.id,
        code=room.code,
        created_at=room.created_at,
        current_problem_id=room.current_problem_id,
        current_problem=current_problem,
        participants=[ParticipantOut.model_validate(p) for p in participants],
        online=[PresenceEntry(**entry) for entry in await presence.roster(room.code)],
    )


@router.post("/{code}/join", response_model=JoinResponse)
async def join_room_endpoint(
    code: str,
    payload: ParticipantJoin,
    db: AsyncSession = Depends(get_db),
):
    """Join a room and receive the token that identifies you inside it."""
    room = await _require_room(db, code)
    participant = await create_participant(db, room.id, payload.display_name)

    return JoinResponse(
        participant=ParticipantOut.model_validate(participant),
        token=create_participant_token(participant.id, room.code),
        room_code=room.code,
    )


@router.get("/{code}/participants", response_model=list[ParticipantOut])
async def list_participants_endpoint(code: str, db: AsyncSession = Depends(get_db)):
    """Everyone who has ever joined this room."""
    room = await _require_room(db, code)
    return await list_participants(db, room.id)


@router.get("/{code}/online", response_model=list[PresenceEntry])
async def room_presence_endpoint(code: str, db: AsyncSession = Depends(get_db)):
    """Who has a socket open on this room right now."""
    room = await _require_room(db, code)
    return [PresenceEntry(**entry) for entry in await presence.roster(room.code)]


@router.post("/{code}/problem", response_model=ProblemOut)
async def set_room_problem_endpoint(
    code: str,
    payload: SetProblemRequest,
    db: AsyncSession = Depends(get_db),
):
    room = await _require_room(db, code)

    # The cached form: picking a problem is a click everyone in the room is
    # waiting on, so it must not pay for a cross-region read of static data.
    problem_out = await get_problem_out(db, payload.frontend_id)
    if problem_out is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found")

    await set_current_problem(db, room, problem_out.frontend_id)

    await manager.broadcast(
        room.code,
        {"type": "set_problem", "payload": problem_out.model_dump(mode="json")},
    )

    await _seed_starter_code(room.code, problem_out.code_snippets, db)

    return problem_out


def _python_snippet(code_snippets) -> str | None:
    """The Python starter code for a problem, if it ships one."""
    if not isinstance(code_snippets, list):
        return None
    for wanted in ("python3", "python"):
        for snippet in code_snippets:
            if isinstance(snippet, dict) and snippet.get("langSlug") == wanted:
                code = snippet.get("code")
                if isinstance(code, str) and code.strip():
                    return code
    return None


async def _seed_starter_code(room_code: str, code_snippets, db: AsyncSession) -> None:
    """Put the problem's starter code into the shared editor, once.

    This has to happen on the server. It used to be done by each client the
    moment it saw a new problem, guarded by a check that the document was
    empty -- but that check is racy by construction: every client in the room
    looks at an empty document at the same instant, every client decides it
    should seed, and a CRDT faithfully merges all of those concurrent inserts
    instead of discarding the duplicates. Two people in a room reliably got
    two copies of the starter code.

    There is exactly one server, so doing it here makes "seed if empty" a
    decision taken once rather than a race between peers.
    """
    code = _python_snippet(code_snippets)
    if code is None:
        return

    try:
        doc = await document_manager.get_or_create(room_code, db)
        text = doc.get(DOCUMENT_ROOT, type=Text)

        # Never overwrite work in progress: a room that already has code in it
        # keeps it, even when the problem changes.
        if len(text) > 0:
            return

        text += code
        await document_manager.save(room_code)

        # Hand everyone the new document state. Clients merge it into their own
        # copy, so a client that somehow already had it is unaffected.
        await manager.broadcast(
            room_code,
            {
                "type": "editor_update",
                "payload": {"update": base64.b64encode(doc.get_update()).decode("ascii")},
            },
        )
    except Exception:
        # Seeding is a convenience. If it fails, the room still works and the
        # pair can type the signature themselves.
        logger.exception("Could not seed starter code for room %s", room_code)


@router.post("/{code}/run", response_model=RunResult)
async def run_code_endpoint(
    code: str,
    payload: RunRequest,
    db: AsyncSession = Depends(get_db),
):
    """Run code with your own input and get the raw output back.

    Unlike Submit this does not need the problem's test cases, so it works for
    every problem and in every language the runner has installed. The result is
    broadcast so the whole room sees it.
    """
    room = await _require_room(db, code)

    try:
        result = await execute_code(payload.code, language=payload.language, stdin=payload.stdin)
    except UnsupportedLanguage as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc
    except ExecutionError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)
        ) from exc

    run_result = RunResult(
        language=payload.language,
        stdout=result.get("stdout") or "",
        stderr=result.get("stderr") or "",
        exit_code=result.get("code"),
        signal=result.get("signal"),
        # Piston kills an over-running program with SIGKILL, which is how a
        # timeout reaches us.
        timed_out=result.get("signal") == "SIGKILL",
    )

    await manager.broadcast(
        room.code,
        {"type": "run_result", "payload": run_result.model_dump(mode="json")},
    )

    return run_result


async def _grade(db: AsyncSession, room, submitted: str, *, limit: int | None) -> dict:
    """Load the room's problem and grade against it.

    Shared by Run-tests and Submit so the two can never disagree about which
    cases exist or what order they are in; `limit` is the only difference.
    """
    if room.current_problem_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Room has no problem selected",
        )

    problem = await get_problem(db, room.current_problem_id)
    if problem is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="The room's problem could not be loaded",
        )

    return await run_submission(
        problem,
        submitted,
        imported_cases=await load_cases(db, problem.frontend_id),
        limit=limit,
    )


@router.post("/{code}/run-tests", response_model=SubmissionResult)
async def run_tests_endpoint(
    code: str,
    payload: SubmitRequest,
    db: AsyncSession = Depends(get_db),
):
    """Check code against the first few test cases.

    The quick half of grading: same cases as Submit, same order, just the
    first few, so it comes back in a second or two. Passing it means you are
    not obviously wrong, which is what you want while still writing.
    """
    room = await _require_room(db, code)
    result = await _grade(db, room, payload.code, limit=RUN_SAMPLE_SIZE)
    result["kind"] = "run"

    await manager.broadcast(room.code, {"type": "submission_result", "payload": result})
    return result


@router.post("/{code}/submit", response_model=SubmissionResult)
async def submit_code_endpoint(
    code: str,
    payload: SubmitRequest,
    db: AsyncSession = Depends(get_db),
):
    """Grade code against the problem's full test set.

    That is the imported set where one exists, and the worked examples
    otherwise. The response shape is the same either way.
    """
    room = await _require_room(db, code)
    result = await _grade(db, room, payload.code, limit=None)
    result["kind"] = "submit"

    await manager.broadcast(room.code, {"type": "submission_result", "payload": result})

    return result
