"""Fine Print."""

from fine_print.agent import FinePrintAgent
from fine_print.models import (
    ACCEPTED,
    Clause,
    DocumentMeta,
    FinePrintInput,
    FinePrintOutput,
    KeyTerm,
    MarginNote,
    MissingProtection,
    NegotiationItem,
)

__version__ = "0.1.0"

__all__ = [
    "ACCEPTED",
    "Clause",
    "DocumentMeta",
    "FinePrintAgent",
    "FinePrintInput",
    "FinePrintOutput",
    "KeyTerm",
    "MarginNote",
    "MissingProtection",
    "NegotiationItem",
    "__version__",
]
