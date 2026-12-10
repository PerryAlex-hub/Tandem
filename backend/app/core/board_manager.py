"""The shared whiteboard for a room (a CRDT map of drawable objects)."""

from pycrdt import Map

from app.core.crdt_manager import CRDTManager

DOC_TYPE = "board"
ROOT_NAME = "objects"

board_manager = CRDTManager(doc_type=DOC_TYPE, root_name=ROOT_NAME, root_type=Map)
