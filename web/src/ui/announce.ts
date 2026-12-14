// One polite live region for short messages to screen readers ("Copied",
// "Scan finished: …"). Progress itself is not announced every 100 ms.

let region: HTMLElement | null = null;
let timer: number | undefined;

export function setAnnouncer(element: HTMLElement): void {
  region = element;
}

export function announce(text: string): void {
  if (region === null) {
    return;
  }
  const target = region;
  // Clear first, so the same text twice is announced twice.
  target.textContent = '';
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    target.textContent = text;
  }, 50);
}
