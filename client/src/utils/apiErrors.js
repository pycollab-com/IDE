function stringifyDetail(detail) {
  if (typeof detail === "string") {
    return detail;
  }

  if (Array.isArray(detail)) {
    const joined = detail
      .map((entry) => {
        if (typeof entry === "string") {
          return entry;
        }
        if (entry && typeof entry === "object") {
          if (typeof entry.msg === "string") {
            return entry.msg;
          }
          if (typeof entry.message === "string") {
            return entry.message;
          }
        }
        return "";
      })
      .filter(Boolean)
      .join(" ");
    if (joined) {
      return joined;
    }
  }

  if (detail && typeof detail === "object") {
    if (typeof detail.msg === "string") {
      return detail.msg;
    }
    if (typeof detail.message === "string") {
      return detail.message;
    }
  }

  return "";
}

export function extractErrorDetail(error, fallback = "Request failed") {
  const detail = error?.response?.data?.detail;
  const message = stringifyDetail(detail);
  if (message) {
    return message;
  }

  if (typeof error?.message === "string" && error.message.trim()) {
    return error.message;
  }

  return fallback;
}
