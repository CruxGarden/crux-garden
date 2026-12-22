// Shared Qt and Home routing module. The browser imports only the local parser.
export function temperature(line: string):
  | { target: number; name: string; unit: string }
  | { invalid: true }
  | null;
export function timerRequest(line: string):
  | { seconds: number; label: string }
  | { invalid: true }
  | null;
