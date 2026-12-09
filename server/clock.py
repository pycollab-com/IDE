import datetime as dt


def utcnow() -> dt.datetime:
    """Naive UTC timestamp, matching the naive DateTime columns in the schema."""
    return dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)
