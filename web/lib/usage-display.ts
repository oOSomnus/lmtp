export function hitRate(read?: number, inputs?: number | null) {
  if (read == null || !inputs || !(read >= 0 && read <= inputs) || !Number.isFinite(inputs)) return null;
  return (100 * read / inputs).toFixed(1) + "%";
}

export function cacheRate(tokens: {input: number; cacheRead: number; cacheWrite: number}) {
  return hitRate(tokens.cacheRead, tokens.input + tokens.cacheRead + tokens.cacheWrite);
}
