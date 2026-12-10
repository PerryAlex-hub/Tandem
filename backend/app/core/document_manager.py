"""The shared code editor for a room (a CRDT text document)."""

from pycrdt import Text

from app.core.crdt_manager import CRDTManager

DOC_TYPE = "editor"
ROOT_NAME = "content"

document_manager = CRDTManager(doc_type=DOC_TYPE, root_name=ROOT_NAME, root_type=Text)
