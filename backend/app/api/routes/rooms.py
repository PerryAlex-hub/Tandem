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
from app.services.piston_service import ExecutionError, UnsupportedLanguage, execute_code
from app.services.problem_service import get_problem, problem_to_schema
from app.services.room_service import create_room, get_room_by_code, set_current_problem
from app.services.submission_service import run_submission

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
        problem = await get_problem(db, room.current_problem_id)
        if problem is not None:
            current_problem = problem_to_schema(problem)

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

    problem = await get_problem(db, payload.frontend_id)
    if problem is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Problem not found")

    await set_current_problem(db, room, problem.frontend_id)

    problem_out = problem_to_schema(problem)
    await manager.broadcast(
        room.code,
        {"type": "set_problem", "payload": problem_out.model_dump(mode="json")},
    )

    return problem_out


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


@router.post("/{code}/submit", response_model=SubmissionResult)
async def submit_code_endpoint(
    code: str,
    payload: SubmitRequest,
    db: AsyncSession = Depends(get_db),
):
    """Grade code against the current problem's worked examples."""
    room = await _require_room(db, code)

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

    result = await run_submission(problem, payload.code)

    await manager.broadcast(room.code, {"type": "submission_result", "payload": result})

    return result
