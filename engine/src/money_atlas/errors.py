class MoneyAtlasError(Exception):
    """Base error containing a cause and an actionable fix."""

    def __init__(self, what: str, why: str, fix: str):
        super().__init__(f"{what}\nWhy: {why}\nHow to fix: {fix}")
        self.what, self.why, self.fix = what, why, fix


class PermanentError(MoneyAtlasError):
    """Input or configuration errors that retrying cannot repair."""


class RetryableError(MoneyAtlasError):
    """Transient I/O or network errors that may succeed on retry."""

