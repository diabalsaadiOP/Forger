// Carries the chat text to the New run form without putting it in the URL (a long non-English message
// percent-encodes to more than the server's header limit). localStorage, not sessionStorage, so a middle-click
// that opens a new tab still finds it. The form takes it once and clears it.
const KEY = "forger:run-request";

export function stashRunRequest(text: string) {
  try {
    localStorage.setItem(KEY, text);
  } catch {
    // storage blocked: the form just opens empty
  }
}

export function takeRunRequest(): string | null {
  try {
    const text = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    return text;
  } catch {
    return null;
  }
}
