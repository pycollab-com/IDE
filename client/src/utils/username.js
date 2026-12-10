// Mirrors the server's rule (accounts.py USERNAME_RE): 1-32 letters or numbers.
export const USERNAME_HINT = "Letters and numbers only, up to 32 characters.";

export function usernameProblem(username) {
  if (!username) return "";
  if (!/^[a-zA-Z0-9]*$/.test(username)) return "Usernames can only use letters and numbers (no spaces, dots or underscores).";
  if (username.length > 32) return "Usernames can be at most 32 characters.";
  return "";
}
