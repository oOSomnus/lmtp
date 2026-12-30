export function projectLabels(paths: readonly string[], home?: string, aliases: ReadonlyMap<string,string> = new Map()) {
  const clean = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
  const base = (path: string) => clean(path).split("/").pop() || path;
  const names = new Map(Array.from(aliases, ([path, alias]) => [clean(path), alias] as const));
  const counts = new Map<string, number>();
  for (const path of new Set(paths.map(clean))) {
    const name = base(path);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const user = home && clean(home);
  return (path: string) => {
    const normalized = clean(path);
    const alias = names.get(normalized);
    if (alias) return alias;
    const name = base(path);
    if ((counts.get(name) ?? 0) < 2) return name;
    return user && (normalized === user || normalized.startsWith(user + "/"))
      ? "~" + normalized.slice(user.length) : path;
  };
}
