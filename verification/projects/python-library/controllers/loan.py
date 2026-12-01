from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

Loan = Any


class LoanService(Protocol):
    def get_loan(self, loan_id: Any) -> Any: ...


class LoanController:
    """Takes what the caller gives, calls LoanService and returns its result. It has nothing of HTTP: the endpoints go
    on top of it.
    """

    def __init__(self, loan_service: LoanService) -> None:
        self._loan_service = loan_service

    def get_loan(self, loan_id):
        """Passed on as it is: what it does waits for review. Calls LoanService.get_loan."""
        # TODO: confirm what get_loan does in CRUD2Controller's design: it reads as get (review). Until then the call is passed on as it is.
        return self._loan_service.get_loan(loan_id)

    def list(self, member_id: int) -> list["Loan"]:
        """The loans. Calls LoanService.list_loans."""
        return self._loan_service.list_loans(member_id)

    def lend_book(self, isbn: str, member_id: int) -> "Loan":
        """An operation of its own of the loan. Calls LoanService.lend_book."""
        return self._loan_service.lend_book(isbn, member_id)

    def return_book(self, loan_id: int) -> None:
        """An operation of its own of the loan. Calls LoanService.return_book."""
        self._loan_service.return_book(loan_id)

