export function filterFreeSources(sources) {
  if (!Array.isArray(sources)) return [];

  return sources.filter((source) => {
    if (!source || typeof source !== "object") return false;
    const label = typeof source.label === "string" ? source.label : "";
    return source.premium !== true && !/(?:^|[^a-z0-9])premium(?:$|[^a-z0-9])/i.test(label);
  });
}
