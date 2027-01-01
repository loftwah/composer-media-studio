// A second authorised read can cover the same dates after a retained output
// has disappeared. Ignore only the new read time, never the evidence itself.
export function matchingCapture(shown: Record<string, unknown>, current: Record<string, unknown>) {
  return JSON.stringify(shown) === JSON.stringify({ ...current, generatedAt: shown.generatedAt }) ? shown : null;
}
